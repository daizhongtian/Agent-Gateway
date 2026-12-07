import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_PLATFORM_URL,
  PlatformClient,
  PlatformRequestError,
} from "../src/electron/platform-client.js";
import { normalizePlatformConnection, platformHostProbeProvider } from "../src/electron/platform-connection.js";
import { checkOnlineHost } from "../src/electron/online-host-checker.js";

const protector = Object.freeze({
  encrypt: (value) => Buffer.from(value, "utf8").toString("base64"),
  decrypt: (value) => Buffer.from(value, "base64").toString("utf8"),
});

function jsonResponse(body, status = 200) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? {} : { "content-type": "application/json" },
  });
}

function authResponse() {
  return {
    user: { id: "user-1", email: "owner@example.com", displayName: "owner" },
    accessToken: "ccc_at_secret-access",
    refreshToken: "ccc_rt_secret-refresh",
    accessExpiresAt: "2026-07-27T22:00:00Z",
    refreshExpiresAt: "2026-08-27T22:00:00Z",
  };
}

function writeSession(file, session) {
  writeFileSync(file, JSON.stringify({
    version: 1, encrypted: protector.encrypt(JSON.stringify(session)),
  }));
}

test("packaged desktop defaults to the production platform", () => {
  assert.equal(DEFAULT_PLATFORM_URL, "https://platform.agentgatewayplatform.cc");
  const client = new PlatformClient({
    userDataPath: os.tmpdir(),
    secretProtector: protector,
  });
  assert.equal(client.status().platformUrl, "https://platform.agentgatewayplatform.cc");
});

test("desktop platform registration sends explicit legal consent and restores the encrypted session", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-session-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const pathname = new URL(url).pathname;
    if (pathname.endsWith("/auth/register")) return jsonResponse(authResponse(), 201);
    if (pathname.endsWith("/auth/session")) return jsonResponse({ user: authResponse().user, accessExpiresAt: null });
    if (pathname.endsWith("/hosts")) return jsonResponse([]);
    return jsonResponse({ error: { code: "UNEXPECTED", message: pathname } }, 500);
  };

  const first = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl,
    baseUrl: "http://localhost:8088",
    appVersion: "3.0.0",
  });
  const registered = await first.register("Owner@Example.com", "a-secure-password", {
    termsAccepted: true,
    termsVersion: "2026-07-29",
  });
  assert.equal(registered.signedIn, true);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    email: "owner@example.com",
    password: "a-secure-password",
    clientType: "desktop",
    termsAccepted: true,
    termsVersion: "2026-07-29",
  });
  const stored = readFileSync(first.sessionPath, "utf8");
  assert.equal(stored.includes("ccc_rt_secret-refresh"), false);

  const unrelated = new PlatformClient({ userDataPath: directory, secretProtector: protector, fetchImpl, baseUrl: DEFAULT_PLATFORM_URL });
  assert.equal((await unrelated.getStatus()).signedIn, false);
  writeFileSync(unrelated.sessionPath, stored);
  const misplaced = new PlatformClient({ userDataPath: directory, secretProtector: protector, fetchImpl, baseUrl: DEFAULT_PLATFORM_URL });
  assert.equal((await misplaced.getStatus()).signedIn, false);
  assert.equal(calls.length, 1, "an alternate server must not receive the stored session");
  const restored = new PlatformClient({ userDataPath: directory, secretProtector: protector, fetchImpl, baseUrl: "http://localhost:8088/" });
  const status = await restored.getStatus();
  assert.equal(status.signedIn, true);
  assert.equal(status.user.email, "owner@example.com");
  assert.equal(calls[1].init.headers.Authorization, "Bearer ccc_at_secret-access");
});

test("previously saved sessions without an authenticated platform address require a new sign-in", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-unbound-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = {
    userDataPath: directory,
    secretProtector: protector,
    baseUrl: "https://gateway.office.test",
    fetchImpl: async () => assert.fail("startup must not make authenticated calls with an unbound session"),
  };
  const legacyPath = path.join(directory, "platform-session.json");
  writeSession(legacyPath, authResponse());
  const client = new PlatformClient(options);
  assert.equal((await client.resumeOnlineHost()).signedIn, false);
  assert.ok(readFileSync(legacyPath, "utf8"));
  writeSession(client.sessionPath, authResponse());
  assert.equal((await new PlatformClient(options).resumeOnlineHost()).signedIn, false);
});

test("signing in as another user drops the previous user's host and pairing", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-account-switch-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const original = authResponse();
  const replacement = { ...original, user: { ...original.user, id: "another-user", email: "other@example.com" } };
  let stops = 0;
  const options = {
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async () => jsonResponse(replacement),
    relayAgent: { start: async () => assert.fail("unexpected Relay start"), stop: () => { stops += 1; } },
  };
  const seed = new PlatformClient(options);
  writeSession(seed.sessionPath, {
    platformUrl: seed.baseUrl,
    ...original,
    deviceId: "previous-device",
    deviceSecret: "fixture-pairing",
    host: { id: "previous-host", desiredOnline: true, status: "online" },
  });
  const client = new PlatformClient(options);
  assert.equal(client.status().devicePaired, true);
  await client.login("other@example.com", "a-secure-password");
  assert.equal(stops, 1);
  const restored = new PlatformClient(options).status();
  assert.equal(restored.user.id, replacement.user.id);
  assert.equal(restored.devicePaired, false);
  assert.equal(restored.host, null);
  client.close();
  assert.equal(stops, 2);
});

test("an invalid advertised Relay or untrusted certificate does not replace a valid session", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-connection-errors-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let trusted = true;
  let relayClosed = false;
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    baseUrl: "https://gateway.office.test",
    relayAgent: { start: async () => assert.fail("unexpected Relay start"), stop() {}, close: () => { relayClosed = true; } },
    fetchImpl: async (url) => {
      if (url.endsWith("/auth/login")) return jsonResponse(authResponse());
      if (!trusted) throw new TypeError("fetch failed", { cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } });
      return jsonResponse({
        relayProtocolVersion: 1, relayEnabled: true, localProxyEnabled: false,
        allowedPublicRoutes: ["GET /v1/models"], relayUrl: "invalid address",
      });
    },
  });
  await client.login("owner@example.com", "a-secure-password");
  assert.equal((await client.checkServer()).relayConfigured, false);
  await assert.rejects(() => client.setOnline(true), { code: "RELAY_NOT_READY" });
  trusted = false;
  assert.equal((await client.getStatus()).error.code, "PLATFORM_CERTIFICATE_INVALID");
  assert.equal(client.status().signedIn, true);
  client.close();
  assert.equal(relayClosed, true);
});

test("platform credentials can use HTTP only for the localhost development platform", () => {
  assert.throws(
    () => new PlatformClient({
      userDataPath: os.tmpdir(),
      secretProtector: protector,
      baseUrl: "http://platform.example.com",
    }),
    /must use HTTPS/,
  );
  assert.doesNotThrow(() => new PlatformClient({
    userDataPath: os.tmpdir(),
    secretProtector: protector,
    baseUrl: "http://127.0.0.1:8088",
  }));

  for (const baseUrl of [
    "ftp://platform.example.com",
    "https://owner:secret@platform.example.com",
    "https://platform.example.com?tenant=other",
    "https://platform.example.com#session",
  ]) {
    assert.throws(
      () => new PlatformClient({ userDataPath: os.tmpdir(), secretProtector: protector, baseUrl }),
      /must use HTTPS/,
    );
  }
  assert.throws(() => new PlatformClient({ secretProtector: protector }), /requires storage/);
  assert.throws(
    () => new PlatformClient({ userDataPath: os.tmpdir(), secretProtector: {}, fetchImpl: null }),
    /requires storage/,
  );
});

test("platform credential validation rejects malformed and unsafe account input", async () => {
  const client = new PlatformClient({
    userDataPath: os.tmpdir(),
    secretProtector: protector,
    fetchImpl: async () => assert.fail("invalid credentials must not reach the platform"),
  });

  await assert.rejects(() => client.login("not-an-email", "secret"), /valid email/);
  await assert.rejects(() => client.login(`${"a".repeat(315)}@x.test`, "secret"), /valid email/);
  await assert.rejects(() => client.login("owner@example.com", ""), /Enter your password/);
  await assert.rejects(() => client.login("owner@example.com", "x".repeat(73)), /Enter your password/);
  await assert.rejects(() => client.register("owner@example.com", "too-short"), /at least 12/);
});

test("desktop browser authorization exchanges only the one-time code and PKCE verifier", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-browser-exchange-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(authResponse());
    },
  });

  const status = await client.exchangeDesktopAuthorization("ccc_dac_one-time", "a".repeat(64));

  assert.equal(status.signedIn, true);
  assert.equal(new URL(calls[0].url).pathname, "/api/v1/auth/desktop/exchange");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    code: "ccc_dac_one-time",
    codeVerifier: "a".repeat(64),
  });
  assert.equal(calls[0].init.headers.Authorization, undefined);
});

test("Online Host automatically enrolls the desktop, pairs it, creates a Host, and enables it", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-online-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const paths = [];
  const host = {
    id: "host-1",
    deviceId: "device-1",
    displayName: "Test PC Host",
    status: "offline",
    desiredOnline: false,
    openAiBaseUrl: "http://localhost:8088/h/h-test/v1",
  };
  const fetchImpl = async (url, init) => {
    const pathname = new URL(url).pathname;
    paths.push(`${init.method} ${pathname}`);
    if (pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
    if (pathname.endsWith("/devices") && init.method === "GET") return jsonResponse([]);
    if (pathname.endsWith("/devices") && init.method === "POST") {
      return jsonResponse({ id: "device-1", name: "Test PC", status: "pending" }, 201);
    }
    if (pathname.endsWith("/pairing-code")) return jsonResponse({ code: "ABCD-1234", deviceId: "device-1" });
    if (pathname.endsWith("/desktop/pair")) return jsonResponse({ deviceId: "device-1", deviceSecret: "device-secret" });
    if (pathname.endsWith("/hosts") && init.method === "GET") return jsonResponse([]);
    if (pathname.endsWith("/hosts") && init.method === "POST") return jsonResponse(host, 201);
    if (pathname.endsWith("/hosts/host-1") && init.method === "PATCH") {
      return jsonResponse({ ...host, status: "online", desiredOnline: true });
    }
    return jsonResponse({ error: { code: "UNEXPECTED", message: pathname } }, 500);
  };
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl,
    deviceName: "Test PC",
    appVersion: "3.0.0",
  });
  await client.login("owner@example.com", "a-secure-password", {
    termsAccepted: true,
    termsVersion: "2026-07-29",
  });
  const result = await client.setOnline(true);

  assert.equal(result.online, true);
  assert.equal(result.host.openAiBaseUrl, "http://localhost:8088/h/h-test/v1");
  assert.deepEqual(paths, [
    "POST /api/v1/auth/login",
    "GET /api/v1/devices",
    "POST /api/v1/devices",
    "POST /api/v1/devices/device-1/pairing-code",
    "POST /api/v1/desktop/pair",
    "GET /api/v1/hosts",
    "POST /api/v1/hosts",
    "PATCH /api/v1/hosts/host-1",
  ]);
});

test("expired access tokens refresh once and retry with the new access token", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-refresh-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  let sessionAttempts = 0;
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async (url, init) => {
      const pathname = new URL(url).pathname;
      calls.push({ pathname, authorization: init.headers.Authorization, body: init.body });
      if (pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
      if (pathname.endsWith("/auth/refresh")) {
        return jsonResponse({ ...authResponse(), accessToken: "ccc_at_refreshed" });
      }
      if (pathname.endsWith("/auth/session") && sessionAttempts++ === 0) {
        return jsonResponse({ error: { code: "ACCESS_EXPIRED", message: "expired" } }, 401);
      }
      if (pathname.endsWith("/auth/session")) return jsonResponse({ user: authResponse().user });
      if (pathname.endsWith("/hosts")) return jsonResponse([]);
      return jsonResponse(null, 204);
    },
  });

  await client.login("owner@example.com", "a-secure-password");
  const status = await client.getStatus();

  assert.equal(status.signedIn, true);
  assert.deepEqual(JSON.parse(calls[2].body), {
    refreshToken: "ccc_rt_secret-refresh",
    clientType: "desktop",
  });
  assert.equal(calls[4].authorization, "Bearer ccc_at_refreshed");
  assert.equal(calls.filter((call) => call.pathname.endsWith("/auth/refresh")).length, 1);
});

test("invalid platform sessions are cleared while temporary outages preserve sign-in", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-status-errors-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let behavior = "login";
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async (url) => {
      const pathname = new URL(url).pathname;
      if (pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
      if (behavior === "offline") throw new Error("network down");
      if (behavior === "forbidden") {
        return jsonResponse({ error: { code: "SESSION_REVOKED", message: "revoked" } }, 403);
      }
      return jsonResponse({ error: { code: "UNEXPECTED", message: pathname } }, 500);
    },
  });

  await client.login("owner@example.com", "a-secure-password");
  behavior = "offline";
  const offline = await client.getStatus();
  assert.equal(offline.signedIn, true);
  assert.equal(offline.error.code, "PLATFORM_UNREACHABLE");

  behavior = "forbidden";
  const revoked = await client.getStatus();
  assert.equal(revoked.signedIn, false);
  assert.equal(revoked.error.code, "SESSION_REVOKED");
});

test("logout always clears local credentials and incomplete sessions are rejected", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-logout-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let offline = false;
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async (url) => {
      if (offline) throw new Error("platform unavailable");
      if (new URL(url).pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
      return jsonResponse(null, 204);
    },
  });
  await client.login("owner@example.com", "a-secure-password");
  offline = true;
  assert.equal((await client.logout()).signedIn, false);

  const incomplete = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async () => jsonResponse({ accessToken: "only-one-field" }),
  });
  await assert.rejects(
    () => incomplete.login("owner@example.com", "a-secure-password"),
    /incomplete desktop session/,
  );
});

test("Online Host reuses devices and hosts, enables disabled hosts, and can disable them", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-existing-host-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const requests = [];
  const device = { id: "device-existing", name: "Office PC", status: "active" };
  const peer = { id: "other-device", name: "Another PC", status: "active" };
  const disabledHost = {
    id: "host-existing",
    deviceId: device.id,
    displayName: "Office Host",
    status: "disabled",
    desiredOnline: false,
  };
  const otherHost = { id: "other-host", deviceId: peer.id, status: "online", desiredOnline: true };
  let desiredOnline = false;
  const options = {
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async (url, init) => {
      const pathname = new URL(url).pathname;
      requests.push(`${init.method} ${pathname}`);
      if (pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
      if (pathname.endsWith("/devices")) return jsonResponse([peer, device]);
      if (pathname.endsWith("/hosts") && init.method === "GET") {
        return jsonResponse([otherHost, { ...disabledHost, status: desiredOnline ? "online" : "disabled", desiredOnline }]);
      }
      if (pathname.endsWith("/enable")) return jsonResponse({ ...disabledHost, status: "offline" });
      if (pathname.endsWith("/hosts/host-existing") && init.method === "PATCH") {
        desiredOnline = JSON.parse(init.body).desiredOnline;
        return jsonResponse({ ...disabledHost, status: desiredOnline ? "online" : "offline", desiredOnline });
      }
      return jsonResponse({ error: { code: "UNEXPECTED", message: pathname } }, 500);
    },
  };
  const seed = new PlatformClient(options);
  writeSession(seed.sessionPath, {
    platformUrl: seed.baseUrl, ...authResponse(), deviceId: device.id, deviceSecret: "saved-device-secret",
  });
  const client = new PlatformClient(options);

  await client.login("owner@example.com", "a-secure-password");
  const shared = await client.setOnline(true);
  assert.equal(shared.online, true);
  assert.equal(shared.host.id, disabledHost.id);
  assert.equal(shared.devicePaired, true);
  assert.equal((await client.setOnline(false)).online, false);
  assert.equal(requests.some((entry) => entry.includes("pairing-code")), false);
  assert.equal(requests.includes("POST /api/v1/hosts/host-existing/enable"), true);
  assert.equal(requests.some((entry) => entry.includes("other-host")), false);
});

test("Online Host requires authentication and handles absent hosts during disable", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-disable-empty-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    fetchImpl: async (url) => {
      if (new URL(url).pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
      return jsonResponse([]);
    },
  });

  await assert.rejects(
    () => client.setOnline(true),
    (error) => error instanceof PlatformRequestError
      && error.status === 401
      && error.code === "PLATFORM_LOGIN_REQUIRED",
  );
  await client.login("owner@example.com", "a-secure-password");
  const result = await client.setOnline(false);
  assert.equal(result.host, null);
  assert.equal(result.online, false);
});

test("corrupt or unsupported persisted sessions are ignored safely", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-corrupt-session-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sessionPath = new PlatformClient({ userDataPath: directory, secretProtector: protector }).sessionPath;

  for (const content of [
    "not json",
    JSON.stringify({ version: 2, encrypted: "ignored" }),
    JSON.stringify({ version: 1, encrypted: protector.encrypt("not json") }),
  ]) {
    writeFileSync(sessionPath, content, "utf8");
    const client = new PlatformClient({ userDataPath: directory, secretProtector: protector });
    assert.equal(client.status().signedIn, false);
  }
});

test("production Online Host obtains a single-use Tunnel Token and waits for Relay presence", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-relay-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const requests = [];
  const relayStarts = [];
  let relayFailure = null;
  const device = { id: "device-relay", name: "Relay PC", status: "pending" };
  const baseHost = {
    id: "host-relay",
    deviceId: device.id,
    displayName: "Relay Host",
    status: "offline",
    desiredOnline: true,
    relayReady: true,
    openAiBaseUrl: "https://api.example.test/h/h-relay/v1",
  };
  let hostsRead = 0;
  const relayAgent = {
    async start(options) {
      if (relayFailure) throw relayFailure;
      relayStarts.push({ localPort: options.localPort, ticket: await options.getTicket() });
      return { ready: true };
    },
    stop() { return { ready: false }; },
  };
  const client = new PlatformClient({
    userDataPath: directory,
    secretProtector: protector,
    relayAgent,
    fetchImpl: async (url, init) => {
      const pathname = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      requests.push({ method: init.method, pathname, body });
      if (pathname.endsWith("/auth/login")) return jsonResponse(authResponse());
      if (pathname.endsWith("/auth/session")) return jsonResponse({ user: authResponse().user });
      if (pathname.endsWith("/devices") && init.method === "GET") return jsonResponse([]);
      if (pathname.endsWith("/devices") && init.method === "POST") return jsonResponse(device, 201);
      if (pathname.endsWith("/pairing-code")) return jsonResponse({ code: "ABCD-1234" });
      if (pathname.endsWith("/desktop/pair")) return jsonResponse({ deviceId: device.id, deviceSecret: "ccc_dev_relay-secret" });
      if (pathname.endsWith("/hosts") && init.method === "GET") {
        hostsRead += 1;
        if (hostsRead === 1) return jsonResponse([]);
        return jsonResponse([{ ...baseHost, status: "online" }]);
      }
      if (pathname.endsWith("/hosts") && init.method === "POST") return jsonResponse({ ...baseHost, desiredOnline: false }, 201);
      if (pathname.endsWith("/hosts/host-relay") && init.method === "PATCH") return jsonResponse(baseHost);
      if (pathname.endsWith("/platform/config")) return jsonResponse({ relayEnabled: true, localProxyEnabled: false });
      if (pathname.endsWith("/desktop/tunnel-token")) {
        return jsonResponse({
          token: "ccc_tunnel_one-time",
          relayUrl: "wss://relay.example.test/agent",
          protocolVersion: 1,
        });
      }
      return jsonResponse({ error: { code: "UNEXPECTED", message: pathname } }, 500);
    },
  });

  await client.login("owner@example.com", "a-secure-password");
  const result = await client.setOnline(true);

  assert.equal(result.online, true);
  assert.equal(relayStarts.length, 1);
  assert.equal(relayStarts[0].localPort, 4310);
  assert.equal(relayStarts[0].ticket.token, "ccc_tunnel_one-time");
  const tokenRequest = requests.find(({ pathname }) => pathname.endsWith("/desktop/tunnel-token"));
  assert.deepEqual(tokenRequest.body, {
    deviceId: device.id,
    hostId: baseHost.id,
    deviceSecret: "ccc_dev_relay-secret",
  });

  const resumed = await client.resumeOnlineHost();
  assert.equal(resumed.online, true);
  assert.equal(relayStarts.length, 2);

  relayFailure = new PlatformRequestError(503, "RELAY_UNREACHABLE", "Relay unavailable");
  const failedResume = await client.resumeOnlineHost();
  assert.equal(failedResume.online, true);
  assert.equal(failedResume.error.code, "RELAY_UNREACHABLE");
  assert.deepEqual(client.disconnectRelay(), { ready: false });
});

test("self-hosted preflight checks the platform and secure Relay without sending platform credentials", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-preflight-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  let relayUrl = "wss://relay.office.internal/agent";
  let compatible = true;
  const client = new PlatformClient({
    userDataPath: directory, secretProtector: protector, baseUrl: "https://office.internal", scope: "lan",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/auth/login")) return jsonResponse(authResponse());
      return jsonResponse(compatible ? {
        relayUrl, relayProtocolVersion: 1, relayEnabled: true, localProxyEnabled: false,
        allowedPublicRoutes: ["GET /v1/models"],
      } : { ok: true });
    },
  });
  await client.login("owner@example.com", "a-secure-password");
  assert.equal((await client.checkServer()).relayConfigured, true);
  const probe = calls.at(-1);
  assert.equal(probe.url, "https://office.internal/api/v1/platform/config");
  assert.equal(probe.init.headers.Authorization, undefined);
  assert.equal(probe.init.credentials, "omit");
  assert.equal(probe.init.redirect, "error");
  relayUrl = "ws://localhost/agent";
  assert.equal((await client.checkServer()).relayConfigured, false);
  await assert.rejects(() => client.setOnline(true), { code: "RELAY_NOT_READY" });
  compatible = false;
  await assert.rejects(() => client.checkServer(), { code: "PLATFORM_NOT_COMPATIBLE" });
});

test("self-hosted route checks use system DNS for LAN and public DNS for public scope", async () => {
  const requestId = `req_${"1".repeat(32)}`;
  for (const scope of ["lan", "public"]) {
    const calls = [];
    const baseUrl = scope === "lan" ? "https://gateway.office.internal" : "https://api.example.test";
    assert.deepEqual(normalizePlatformConnection({ scope, baseUrl: baseUrl + "/" }), { scope, baseUrl });
    const provider = platformHostProbeProvider({
      online: true, platformScope: scope, host: { openAiBaseUrl: baseUrl + "/h/h-test/v1/" },
    });
    const probe = (url, init) => {
      assert.equal(new Headers(init.headers).has("Authorization"), false);
      calls.push(new URL(url).pathname);
      return url.endsWith("/health") ? jsonResponse({ ok: true }) : new Response(
        JSON.stringify({ error: { code: "invalid_api_key" } }),
        { status: 401, headers: { "content-type": "application/json", "www-authenticate": "Bearer", "x-request-id": requestId } },
      );
    };
    const result = await checkOnlineHost(provider, {
      fetchImpl: (url, init) => { assert.equal(scope, "lan"); return probe(url, init); },
      resolvePublicAddresses: (hostname) => {
        assert.equal(scope, "public");
        assert.equal(hostname, "api.example.test");
        return ["1.1.1.1"];
      },
      publicFetchImpl: probe,
    });
    assert.deepEqual(calls, ["/h/h-test/health", "/h/h-test/v1/models"]);
    assert.equal(result.ok, true);
    assert.equal(result.networkPath, scope === "lan" ? "system-dns" : "public-edge");
  }
  for (const baseUrl of ["http://10.1.1.15", "https://user:pass@gateway.local", "https://gateway.local/api", "https://gateway.local/?key=1"]) {
    assert.throws(() => normalizePlatformConnection({ scope: "lan", baseUrl }), { code: "PLATFORM_ADDRESS_INVALID" });
  }
  assert.throws(() => platformHostProbeProvider({
    online: true, platformScope: "lan", host: { openAiBaseUrl: "https://127.0.0.1/v1" },
  }), { code: "PLATFORM_API_ADDRESS_INVALID" });
});

test("stopping Relay sharing while the platform is unavailable does not resume it on the next launch", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "cag-platform-offline-stop-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const host = { id: "host-existing", deviceId: "device-here", status: "online", desiredOnline: true };
  let relayClosed = false;
  const options = {
    userDataPath: directory, secretProtector: protector,
    fetchImpl: async () => { throw new Error("offline"); },
    relayAgent: { start: async () => assert.fail("unexpected start"), stop: () => { relayClosed = true; } },
  };
  const seed = new PlatformClient(options);
  writeSession(seed.sessionPath, {
    platformUrl: seed.baseUrl, ...authResponse(), deviceId: host.deviceId, deviceSecret: "saved-device-secret", host,
  });
  const stopped = new PlatformClient(options);
  await assert.rejects(() => stopped.setOnline(false), { code: "PLATFORM_UNREACHABLE" });
  assert.equal(relayClosed, true);
  const restored = new PlatformClient({
    userDataPath: directory, secretProtector: protector,
    fetchImpl: async (url) => url.endsWith("/auth/session") ? jsonResponse({ user: authResponse().user }) : jsonResponse([host]),
    relayAgent: { start: async () => assert.fail("sharing was stopped locally"), stop() {} },
  });
  const account = await restored.resumeOnlineHost();
  assert.equal(account.sharingRequested, false);
  assert.equal(account.online, false);
});
