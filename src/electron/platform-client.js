import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_PLATFORM_URL, normalizePlatformUrl } from "./platform-connection.js";
import { RelayAgent, safeRelayUrl } from "./relay-agent.js";

export { DEFAULT_PLATFORM_URL };

class PlatformRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "PlatformRequestError";
    this.status = status;
    this.code = code;
  }
}

function validateCredentials(email, password, { registration = false } = {}) {
  const normalizedEmail = String(email ?? "").trim().toLowerCase();
  const normalizedPassword = String(password ?? "");
  if (normalizedEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("Enter a valid email address.");
  }
  if (!normalizedPassword || normalizedPassword.length > 72 || (registration && normalizedPassword.length < 12)) {
    throw new Error(registration ? "The password must contain at least 12 characters." : "Enter your password.");
  }
  return { email: normalizedEmail, password: normalizedPassword };
}

export class PlatformClient {
  constructor({
    userDataPath,
    secretProtector,
    fetchImpl = globalThis.fetch,
    baseUrl = process.env.CODING_AGENT_PLATFORM_URL || DEFAULT_PLATFORM_URL,
    scope,
    appVersion = "0.0.0",
    deviceName = os.hostname(),
    localPortProvider = () => 4310,
    relayAgent = new RelayAgent(),
  }) {
    if (!userDataPath || !secretProtector?.encrypt || !secretProtector?.decrypt || typeof fetchImpl !== "function") {
      throw new Error("PlatformClient requires storage, encryption, and fetch support.");
    }
    this.userDataPath = userDataPath;
    this.secretProtector = secretProtector;
    this.fetchImpl = fetchImpl;
    this.baseUrl = normalizePlatformUrl(baseUrl);
    this.scope = scope ?? (this.baseUrl !== DEFAULT_PLATFORM_URL && this.baseUrl.startsWith("https:") ? "public" : "official");
    this.relayConfigured = null;
    const serverId = createHash("sha256").update(this.baseUrl).digest("hex");
    this.sessionPath = path.join(userDataPath, `platform-session-${serverId}.json`);
    this.appVersion = String(appVersion).slice(0, 40);
    this.deviceName = String(deviceName || "Windows PC").trim().slice(0, 80) || "Windows PC";
    if (this.deviceName.length < 2) this.deviceName = "Windows PC";
    if (typeof localPortProvider !== "function" || !relayAgent?.start || !relayAgent?.stop) {
      throw new Error("PlatformClient requires Relay agent support.");
    }
    this.localPortProvider = localPortProvider;
    this.relayAgent = relayAgent;
    this.session = this.#load();
    this.refreshPromise = null;
  }

  async register(email, password, { termsAccepted = false, termsVersion = "" } = {}) {
    const credentials = validateCredentials(email, password, { registration: true });
    const response = await this.#request("/api/v1/auth/register", {
      method: "POST",
      body: { ...credentials, clientType: "desktop", termsAccepted: termsAccepted === true, termsVersion },
      auth: false,
    });
    this.#acceptAuth(response);
    return this.status();
  }

  async login(email, password, { termsAccepted = false, termsVersion = "" } = {}) {
    const credentials = validateCredentials(email, password);
    const response = await this.#request("/api/v1/auth/login", {
      method: "POST",
      body: { ...credentials, clientType: "desktop", termsAccepted: termsAccepted === true, termsVersion },
      auth: false,
    });
    this.#acceptAuth(response);
    return this.status();
  }

  async exchangeDesktopAuthorization(code, codeVerifier) {
    const response = await this.#request("/api/v1/auth/desktop/exchange", {
      method: "POST",
      body: { code, codeVerifier },
      auth: false,
    });
    this.#acceptAuth(response);
    return this.status();
  }

  async checkServer() {
    const config = await this.#request("/api/v1/platform/config", { auth: false, timeoutMs: 8_000 });
    if (config?.relayProtocolVersion !== 1 || typeof config.relayEnabled !== "boolean"
      || typeof config.localProxyEnabled !== "boolean" || !Array.isArray(config.allowedPublicRoutes)
      || !config.allowedPublicRoutes.includes("GET /v1/models")) {
      throw new PlatformRequestError(0, "PLATFORM_NOT_COMPATIBLE", "This address does not serve a compatible Agent Gateway Platform.");
    }
    this.relayConfigured = config.relayEnabled && !config.localProxyEnabled;
    if (this.relayConfigured) {
      try {
        const relayUrl = safeRelayUrl(config.relayUrl);
        this.relayConfigured = new URL(relayUrl).protocol === "wss:" || this.scope === "official";
      } catch {
        this.relayConfigured = false;
      }
    }
    return this.status();
  }

  async logout() {
    this.relayAgent.stop();
    if (this.session?.accessToken) {
      try {
        await this.#request("/api/v1/auth/logout", { method: "POST" });
      } catch {
        // Local sign-out must still succeed when the platform is temporarily offline.
      }
    }
    this.#clear();
    return this.status();
  }

  async getStatus() {
    if (!this.session?.refreshToken) return this.status();
    try {
      const session = await this.#request("/api/v1/auth/session");
      this.session.user = session.user;
      this.#save();
      const hosts = await this.#request("/api/v1/hosts");
      const host = this.#selectHost(hosts);
      this.session.host = host;
      if (host) this.session.hostId = host.id;
      this.#save();
      return this.status();
    } catch (error) {
      if (error instanceof PlatformRequestError && [401, 403].includes(error.status)) this.#clear();
      return this.status({ error: { code: error.code || "PLATFORM_UNREACHABLE", message: error.message } });
    }
  }

  async setOnline(enabled) {
    if (!this.session?.refreshToken) {
      throw new PlatformRequestError(401, "PLATFORM_LOGIN_REQUIRED", "Sign in to the platform first.");
    }
    if (enabled && this.scope !== "official") {
      await this.checkServer();
      if (!this.relayConfigured) {
        throw new PlatformRequestError(503, "RELAY_NOT_READY", "Enable the WSS Relay on the self-hosted platform.");
      }
    }
    const host = enabled ? await this.#ensureOnlineHost() : await this.#disableOnlineHost();
    return this.status({ host });
  }

  async resumeOnlineHost() {
    const status = await this.getStatus();
    if (!status.signedIn || status.error || !status.sharingRequested) return status;
    try {
      const host = await this.#ensureRelayConnection(status.host);
      return this.status({ host });
    } catch (error) {
      return this.status({
        host: status.host,
        error: { code: error.code || "RELAY_UNREACHABLE", message: error.message },
      });
    }
  }

  disconnectRelay() {
    return this.relayAgent.stop();
  }

  suspendSharing() {
    this.relayAgent.stop();
    if (this.session?.refreshToken && !this.session.sharingSuspended) {
      this.session.sharingSuspended = true;
      this.#save();
    }
    return this.status();
  }

  close() {
    if (this.relayAgent.close) this.relayAgent.close();
    else this.disconnectRelay();
  }

  status({ host = null, error = null } = {}) {
    const selectedHost = host || this.session?.host || null;
    const sharingRequested = Boolean(selectedHost?.desiredOnline && !this.session?.sharingSuspended);
    return Object.freeze({
      signedIn: Boolean(this.session?.refreshToken && this.session?.user),
      platformUrl: this.baseUrl,
      platformScope: this.scope,
      user: this.session?.user || null,
      host: selectedHost,
      sharingRequested,
      online: sharingRequested && selectedHost?.status === "online",
      devicePaired: Boolean(this.session?.deviceId && this.session?.deviceSecret),
      relayConnected: this.relayAgent.status?.().ready === true,
      relayConfigured: this.relayConfigured,
      error,
    });
  }

  async #ensureOnlineHost() {
    const devices = await this.#request("/api/v1/devices");
    let device = devices.find((item) => item.id === this.session.deviceId && item.status !== "revoked");
    if (!device) {
      device = await this.#request("/api/v1/devices", {
        method: "POST",
        body: { name: this.deviceName, platform: "windows" },
      });
      Object.assign(this.session, { deviceId: device.id, deviceSecret: null, devicePrivateKey: null, hostId: null, host: null });
      this.#save();
    }
    if (device.status !== "active" || !this.session.deviceSecret) {
      const pairing = await this.#request(`/api/v1/devices/${device.id}/pairing-code`, { method: "POST" });
      const keys = generateKeyPairSync("ed25519");
      const publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
      const privateKey = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      const paired = await this.#request("/api/v1/desktop/pair", {
        method: "POST",
        auth: false,
        body: { code: pairing.code, publicKey, appVersion: this.appVersion, platform: "windows" },
      });
      if (paired?.deviceId !== device.id || !paired.deviceSecret) {
        throw new PlatformRequestError(502, "DEVICE_PAIR_FAILED", "The platform did not return this desktop's pairing credentials.");
      }
      this.session.deviceSecret = paired.deviceSecret;
      this.session.devicePrivateKey = privateKey;
      this.#save();
    }

    const hosts = await this.#request("/api/v1/hosts");
    let host = this.#selectHost(hosts, device.id);
    if (!host) {
      host = await this.#request("/api/v1/hosts", {
        method: "POST",
        body: { deviceId: device.id, displayName: `${this.deviceName} Host`.slice(0, 80) },
      });
    }
    if (host.status === "disabled") {
      host = await this.#request(`/api/v1/hosts/${host.id}/enable`, { method: "POST" });
    }
    host = await this.#request(`/api/v1/hosts/${host.id}`, {
      method: "PATCH",
      body: { displayName: host.displayName, desiredOnline: true },
    });
    this.session.hostId = host.id;
    this.session.host = host;
    this.session.sharingSuspended = false;
    this.#save();
    if (host.status === "online" && (host.relayReady !== true || this.relayAgent.status?.().ready === true)) return host;
    return this.#ensureRelayConnection(host);
  }

  async #disableOnlineHost() {
    this.suspendSharing();
    const hosts = await this.#request("/api/v1/hosts");
    const host = this.#selectHost(hosts);
    if (!host) {
      this.session.host = null;
      this.session.hostId = null;
      this.#save();
      return null;
    }
    const updated = await this.#request(`/api/v1/hosts/${host.id}`, {
      method: "PATCH",
      body: { displayName: host.displayName, desiredOnline: false },
    });
    this.session.host = updated;
    this.#save();
    return updated;
  }

  async #ensureRelayConnection(host) {
    const config = await this.#request("/api/v1/platform/config", { auth: false });
    if (this.session?.sharingSuspended) return host;
    if (config?.relayEnabled !== true || config?.localProxyEnabled === true || host?.relayReady !== true) {
      this.relayConfigured = false;
      throw new PlatformRequestError(503, "RELAY_NOT_READY", "The platform Relay is not ready.");
    }
    this.relayConfigured = true;
    if (!this.session?.deviceId || !this.session?.deviceSecret || !host?.id) {
      throw new PlatformRequestError(401, "DEVICE_CREDENTIAL_REQUIRED", "Pair this desktop with the platform again.");
    }
    const port = Number(this.localPortProvider());
    try {
      await this.relayAgent.start({
        localPort: port,
        getTicket: async () => {
          const ticket = await this.#request("/api/v1/desktop/tunnel-token", {
            method: "POST",
            body: {
              deviceId: this.session.deviceId,
              hostId: host.id,
              deviceSecret: this.session.deviceSecret,
            },
          });
          if (this.scope !== "official" && new URL(safeRelayUrl(ticket?.relayUrl)).protocol !== "wss:") {
            throw new PlatformRequestError(503, "RELAY_NOT_READY", "The self-hosted Relay must use WSS.");
          }
          return ticket;
        },
      });
    } catch (error) {
      if (error?.code === "INVALID_DEVICE_CREDENTIAL") {
        this.relayAgent.stop();
        this.session.deviceSecret = null;
        this.session.devicePrivateKey = null;
        this.#save();
      }
      if (error instanceof PlatformRequestError) throw error;
      throw new PlatformRequestError(503, "RELAY_UNREACHABLE", "The desktop could not open the Relay connection.");
    }
    const online = await this.#waitForOnlineHost(host.id);
    this.session.host = online;
    this.#save();
    return online;
  }

  async #waitForOnlineHost(hostId) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const hosts = await this.#request("/api/v1/hosts");
      const host = hosts.find((item) => item.id === hostId);
      if (host?.desiredOnline && host.status === "online") return host;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new PlatformRequestError(504, "RELAY_PRESENCE_TIMEOUT", "The Relay connected, but Host presence did not become online.");
  }

  #selectHost(hosts, deviceId = this.session?.deviceId) {
    if (!Array.isArray(hosts) || !deviceId) return null;
    const owned = hosts.filter((item) => item.deviceId === deviceId);
    return owned.find((item) => item.id === this.session?.hostId)
      || owned.find((item) => item.status !== "disabled")
      || owned[0]
      || null;
  }

  async #request(pathname, { method = "GET", body, auth = true, retry = true, timeoutMs = 15_000 } = {}) {
    const headers = { Accept: "application/json", "User-Agent": `Agent-Gateway/${this.appVersion}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth && this.session?.accessToken) headers.Authorization = `Bearer ${this.session.accessToken}`;
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const cause = `${error?.message} ${error?.cause?.code || ""}`;
      if (/CERT_|SELF_SIGNED|VERIFY_LEAF_SIGNATURE|ERR_TLS/i.test(cause)) {
        throw new PlatformRequestError(0, "PLATFORM_CERTIFICATE_INVALID", "This computer does not trust the platform's HTTPS certificate.");
      }
      throw new PlatformRequestError(0, "PLATFORM_UNREACHABLE", "The Agent Gateway platform is not reachable.");
    }
    const payload = response.status === 204 ? null : await response.json().catch(() => null);
    if (response.status === 401 && auth && retry && this.session?.refreshToken
      && payload?.error?.code !== "INVALID_DEVICE_CREDENTIAL") {
      await this.#refresh();
      return this.#request(pathname, { method, body, auth, retry: false, timeoutMs });
    }
    if (!response.ok) {
      throw new PlatformRequestError(
        response.status,
        payload?.error?.code || `PLATFORM_HTTP_${response.status}`,
        payload?.error?.message || `Platform request failed (${response.status}).`,
      );
    }
    return payload;
  }

  async #refresh() {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = (async () => {
      const response = await this.#request("/api/v1/auth/refresh", {
        method: "POST",
        auth: false,
        retry: false,
        body: { refreshToken: this.session.refreshToken, clientType: "desktop" },
      });
      this.#acceptAuth(response);
    })();
    try {
      await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  #acceptAuth(response) {
    if (!response?.accessToken || !response?.refreshToken || !response?.user) {
      throw new Error("The platform returned an incomplete desktop session.");
    }
    if (this.session?.user?.id && response.user.id !== this.session.user.id) {
      this.relayAgent.stop();
      this.session = null;
    }
    this.session = {
      ...(this.session || {}),
      platformUrl: this.baseUrl,
      user: response.user,
      accessToken: response.accessToken,
      refreshToken: response.refreshToken,
      accessExpiresAt: response.accessExpiresAt,
      refreshExpiresAt: response.refreshExpiresAt,
    };
    this.#save();
  }

  #load() {
    try {
      const envelope = JSON.parse(readFileSync(this.sessionPath, "utf8"));
      if (envelope?.version !== 1 || typeof envelope?.encrypted !== "string") return null;
      const session = JSON.parse(this.secretProtector.decrypt(envelope.encrypted));
      // Earlier releases could move an unbound session into a server-specific file.
      return session?.platformUrl === this.baseUrl ? session : null;
    } catch {
      return null;
    }
  }

  #save() {
    mkdirSync(this.userDataPath, { recursive: true });
    const temporary = `${this.sessionPath}.tmp`;
    const envelope = { version: 1, encrypted: this.secretProtector.encrypt(JSON.stringify(this.session)) };
    writeFileSync(temporary, `${JSON.stringify(envelope)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(temporary, this.sessionPath);
  }

  #clear() {
    this.relayAgent.stop();
    this.session = null;
    try {
      unlinkSync(this.sessionPath);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}

export { PlatformRequestError };
