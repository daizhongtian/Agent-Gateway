import { execFile, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { openModelShareProxy, requireLocalGateway } from "./model-share-proxy.js";
import { tailscaleCommandCandidates } from "./tailscale-funnel.js";

const execFileAsync = promisify(execFile);
const HTTPS_PORT = 8443;
const SERVE_READY_TIMEOUT_MS = 15_000;
const HTTPS_SETUP_PROMPT = /https certificates|https is not enabled|error enabling https feature|login\.tailscale\.com\/f\/https/i;

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function readCommand(command, args, { signal } = {}) {
  return execFileAsync(command, args, {
    encoding: "utf8", windowsHide: true, timeout: 5_000, maxBuffer: 1024 * 1024, signal,
  });
}

function launchServe(command, args) {
  return spawn(command, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

function dnsName(value) {
  const name = typeof value === "string" ? value.toLowerCase().replace(/\.$/, "") : "";
  return name.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/.test(name) ? name : "";
}

function serveConfigs(config) {
  return [config, ...Object.values(config.Foreground ?? {})];
}

function usesSharePort(config) {
  return Boolean(config.TCP?.[HTTPS_PORT])
    || Object.keys(config.Web ?? {}).some((host) => host.endsWith(`:${HTTPS_PORT}`))
    || Object.entries(config.AllowFunnel ?? {}).some(([host, allowed]) => allowed && host.endsWith(`:${HTTPS_PORT}`));
}

function ownsPrivateRoute(config, session) {
  const foreground = Object.values(config.Foreground ?? {});
  const owners = serveConfigs(config).filter(usesSharePort);
  if (owners.length !== 1 || !foreground.includes(owners[0])) return false;
  const [owner] = owners;
  const host = `${session.name}:${HTTPS_PORT}`;
  const handlers = owner.Web?.[host]?.Handlers ?? {};
  return owner.TCP?.[HTTPS_PORT]?.HTTPS === true
    && Object.keys(owner.Web ?? {}).length === 1
    && Object.keys(handlers).length === 1
    && handlers["/"]?.Proxy === session.target
    && !Object.entries(owner.AllowFunnel ?? {}).some(([address, allowed]) => allowed && address.endsWith(`:${HTTPS_PORT}`));
}

export class TailscaleShare {
  constructor({
    runCommand = readCommand,
    startServe = launchServe,
    candidates = tailscaleCommandCandidates(),
    readyTimeoutMs = SERVE_READY_TIMEOUT_MS,
    pollMs = 250,
    checkIntervalMs = 5_000,
  } = {}) {
    this.runCommand = runCommand;
    this.startServe = startServe;
    this.candidates = candidates;
    this.readyTimeoutMs = readyTimeoutMs;
    this.pollMs = pollMs;
    this.checkIntervalMs = checkIntervalMs;
    this.command = null;
    this.session = null;
    this.error = null;
  }

  get active() {
    return Boolean(this.session?.baseUrl);
  }

  async #read(args, signal) {
    for (const command of this.command ? [this.command] : this.candidates) {
      try {
        const { stdout } = await this.runCommand(command, args, { signal });
        this.command = command;
        const data = JSON.parse(stdout);
        if (data === null && args[0] === "serve") return {};
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Unrecognized Tailscale response.");
        return data;
      } catch (error) {
        signal?.throwIfAborted();
        if (error.code === "ENOENT") {
          this.command = null;
          continue;
        }
        throw failure("TAILSCALE_SHARE_UNAVAILABLE", "Could not read Tailscale status.");
      }
    }
    throw failure("TAILSCALE_NOT_INSTALLED", "Install Tailscale for Windows.");
  }

  async #network(signal) {
    const network = await this.#read(["status", "--json", "--peers=false"], signal);
    if (network.BackendState !== "Running" || network.Self?.Online === false) {
      throw failure("TAILSCALE_NOT_CONNECTED", "Sign in and connect in the Tailscale app.");
    }
    const name = dnsName(network.Self?.DNSName);
    if (!name || network.CurrentTailnet?.MagicDNSEnabled === false
      || (Object.hasOwn(network, "CertDomains") && !network.CertDomains?.some((domain) => dnsName(domain) === name))) {
      throw failure("TAILSCALE_HTTPS_REQUIRED", "Enable MagicDNS and HTTPS in Tailscale.");
    }
    return name;
  }

  async status() {
    if (this.active) return { installed: true, connected: true, active: true, baseUrl: this.session.baseUrl };
    try {
      await this.#network();
      return { installed: true, connected: true, active: false, baseUrl: null, error: this.error };
    } catch (error) {
      return {
        installed: error.code !== "TAILSCALE_NOT_INSTALLED",
        connected: false,
        active: false,
        baseUrl: null,
        error: { code: error.code || "TAILSCALE_SHARE_UNAVAILABLE" },
      };
    }
  }

  async start(gateway, { beforeActivate } = {}) {
    requireLocalGateway(gateway);
    if (this.active) return this.status();
    if (this.session) throw failure("TAILSCALE_SHARE_BUSY", "Tailscale sharing is starting.");
    const session = { controller: new AbortController(), baseUrl: null };
    const { signal } = session.controller;
    this.session = session;
    this.error = null;
    try {
      session.name = await this.#network(signal);
      const config = await this.#read(["serve", "status", "--json"], signal);
      if (serveConfigs(config).some(usesSharePort)) {
        throw failure("TAILSCALE_SERVE_CONFLICT", `Tailscale port ${HTTPS_PORT} is already in use.`);
      }

      // A prepared Serve mapping cannot forward requests until verification
      // and the previous sharing mode's shutdown have both succeeded.
      const proxy = await openModelShareProxy(gateway, {
        allowPeer: () => this.session === session && Boolean(session.baseUrl),
      });
      session.proxy = proxy;
      signal.throwIfAborted();
      session.target = `http://127.0.0.1:${proxy.port}`;
      // The foreground lease expires with this CLI session. Leave persistent Serve and Funnel settings alone.
      session.child = this.startServe(this.command, ["serve", `--https=${HTTPS_PORT}`, session.target]);
      let output = "";
      const rememberOutput = (chunk) => {
        output = (output + chunk.toString("utf8")).slice(-4_096);
      };
      session.child.stdout?.on("data", rememberOutput);
      session.child.stderr?.on("data", rememberOutput);
      const onExit = () => {
        if (signal.aborted) return;
        session.exitCode = HTTPS_SETUP_PROMPT.test(output)
          ? "TAILSCALE_HTTPS_REQUIRED" : "TAILSCALE_SERVE_STOPPED";
        this.error = { code: session.exitCode };
        void this.#close(session);
      };
      session.child.on("error", onExit);
      session.child.once("close", onExit);

      const deadline = Date.now() + this.readyTimeoutMs;
      while (Date.now() < deadline) {
        const updated = await this.#read(["serve", "status", "--json"], signal);
        if (ownsPrivateRoute(updated, session)) {
          signal.throwIfAborted();
          await beforeActivate?.();
          signal.throwIfAborted();
          session.baseUrl = `https://${session.name}:${HTTPS_PORT}/v1`;
          session.check = setInterval(() => void this.#verify(session), this.checkIntervalMs);
          session.check.unref?.();
          return this.status();
        }
        if (HTTPS_SETUP_PROMPT.test(output)) {
          throw failure("TAILSCALE_HTTPS_REQUIRED", "Enable HTTPS certificates in Tailscale.");
        }
        await delay(this.pollMs, undefined, { signal });
      }
      throw failure("TAILSCALE_SERVE_NOT_READY", "Could not verify the private Tailscale mapping.");
    } catch (error) {
      await this.#close(session);
      if (session.exitCode) throw failure(session.exitCode, "The Tailscale Serve session exited.");
      if (error.name === "AbortError") throw failure("TAILSCALE_SERVE_STOPPED", "Tailscale sharing was stopped.");
      throw error;
    }
  }

  async #verify(session) {
    if (this.session !== session || session.checking) return;
    session.checking = true;
    try {
      const signal = session.controller.signal;
      const name = await this.#network(signal);
      const config = await this.#read(["serve", "status", "--json"], signal);
      if (name === session.name && ownsPrivateRoute(config, session)) return;
      throw failure("TAILSCALE_SERVE_STOPPED", "The private Tailscale mapping changed.");
    } catch (error) {
      if (this.session !== session) return;
      this.error = { code: error.code || "TAILSCALE_SERVE_STOPPED" };
      await this.#close(session);
    } finally {
      session.checking = false;
    }
  }

  #close(session) {
    if (this.session === session) this.session = null;
    clearInterval(session.check);
    session.controller.abort();
    const closing = session.proxy?.close();
    if (session.child && !session.child.killed) session.child.kill();
    return closing;
  }

  async stop() {
    this.error = null;
    if (this.session) await this.#close(this.session);
    return { installed: null, connected: false, active: false, baseUrl: null };
  }
}
