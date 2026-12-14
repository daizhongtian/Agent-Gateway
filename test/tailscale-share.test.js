import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import net from "node:net";
import test from "node:test";
import { createApiSharing } from "../src/electron/api-sharing.js";
import { LanShare } from "../src/electron/lan-share.js";
import { TailscaleShare } from "../src/electron/tailscale-share.js";
import { startServer } from "../src/server/app.js";

const NAME = "test-host.test-network.ts.net";
const HOST_AND_PORT = `${NAME}:8443`;
const RUNNING = {
  BackendState: "Running",
  Self: { Online: true, DNSName: `${NAME}.` },
  CurrentTailnet: { MagicDNSEnabled: true },
  CertDomains: [NAME],
};
const enabledGateway = { port: 1, apiKeyStore: { gatewayStatus: () => ({ enabled: true }) } };

function fixture(t, options = {}) {
  const state = { network: RUNNING, config: {}, ready: true, starts: [] };
  const share = new TailscaleShare({
    candidates: ["test-tailscale"],
    runCommand: async (command, args) => {
      assert.equal(command, "test-tailscale");
      if (state.commandError) throw state.commandError;
      assert.ok(args[0] === "status" || args.join(" ") === "serve status --json");
      return { stdout: JSON.stringify(args[0] === "status" ? state.network : state.config) };
    },
    startServe(command, args) {
      assert.equal(command, "test-tailscale");
      state.starts.push(args);
      state.target = args.at(-1);
      state.child = new EventEmitter();
      state.child.kill = () => {
        state.child.killed = true;
        if (state.config.Foreground) delete state.config.Foreground["test-lease"];
        state.child.emit("close");
      };
      if (state.ready) {
        state.config.Foreground ??= {};
        state.config.Foreground["test-lease"] = {
          TCP: { 8443: { HTTPS: true } },
          Web: { [HOST_AND_PORT]: { Handlers: { "/": { Proxy: state.target } } } },
        };
      }
      return state.child;
    },
    readyTimeoutMs: 1_000,
    pollMs: 10,
    checkIntervalMs: 100,
    ...options,
  });
  t.after(() => share.stop());
  return { share, state };
}

test("private sharing detects missing installation, login, and HTTPS setup before publishing an address", async (t) => {
  const { share, state } = fixture(t);
  state.commandError = { code: "ENOENT" };
  assert.deepEqual(await share.status(), {
    installed: false, connected: false, active: false, baseUrl: null, error: { code: "TAILSCALE_NOT_INSTALLED" },
  });
  delete state.commandError;
  state.network = { BackendState: "NeedsLogin", Self: null };
  assert.equal((await share.status()).error.code, "TAILSCALE_NOT_CONNECTED");
  await assert.rejects(share.start(enabledGateway), { code: "TAILSCALE_NOT_CONNECTED" });
  state.network = { ...RUNNING, CertDomains: null };
  assert.equal((await share.status()).error.code, "TAILSCALE_HTTPS_REQUIRED");
  assert.deepEqual(state.starts, []);
});

test("private sharing respects existing persistent and foreground listeners on port 8443", async (t) => {
  const { share, state } = fixture(t);
  for (const config of [
    { TCP: { 8443: { HTTPS: true } } },
    { Foreground: { anotherLease: { Web: { [HOST_AND_PORT]: { Handlers: {} } } } } },
    { AllowFunnel: { [HOST_AND_PORT]: true } },
  ]) {
    state.config = config;
    await assert.rejects(share.start(enabledGateway), { code: "TAILSCALE_SERVE_CONFLICT" });
    assert.equal(state.config, config);
    assert.equal(share.active, false);
  }
  assert.deepEqual(state.starts, []);
});

test("private Serve targets the model-only proxy, which validates Gateway Keys and closes sockets on stop", async (t) => {
  const { share, state } = fixture(t);
  const existing = { 443: { HTTPS: true } };
  state.config = { TCP: existing };
  const runner = {
    run(task) {
      assert.equal(task.provider, "codex");
      assert.equal(task.projectless, true);
      return {
        promise: Promise.resolve({ content: "OK from private share", usage: { input_tokens: 3, output_tokens: 2 } }),
        cancel() {},
      };
    },
    async close() {},
  };
  const gateway = await startServer({ port: 0, mode: "desktop", desktopSessionToken: "fixture-desktop-session", runner });
  t.after(() => gateway.close());
  const model = "gpt-6.2-sol";
  gateway.providerModels.get("codex").replace([{ id: model, label: "GPT-6.2 Sol", efforts: ["medium"], defaultEffort: "medium" }]);
  const key = gateway.apiKeyStore.create({ name: "Private test", model, tokenLimit: 5 });
  assert.deepEqual(await share.start(gateway), {
    installed: true, connected: true, active: true, baseUrl: `https://${HOST_AND_PORT}/v1`,
  });
  const target = new URL(state.target);
  assert.equal(target.hostname, "127.0.0.1");
  assert.notEqual(target.port, String(gateway.port));
  assert.deepEqual(state.starts, [["serve", "--https=8443", state.target]]);

  const headers = { authorization: `Bearer ${key.key}`, "content-type": "application/json" };
  const route = (pathname, options) => fetch(new URL(pathname, target), options);
  assert.equal((await route("/v1/models", { headers })).status, 200);
  assert.equal((await route("/v1/models", { headers: { authorization: "Bearer invalid" } })).status, 401);
  assert.equal((await route("/v1/models", { headers: { cookie: "codex_desktop_session=fixture-desktop-session" } })).status, 401);
  assert.equal((await route("/api/v1/api-keys", { headers })).status, 404);
  assert.equal((await route("/", { headers })).status, 404);
  const request = () => route("/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({ model: key.preset.model, messages: [{ role: "user", content: "Reply OK." }] }),
  });
  const response = await request();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, "OK from private share");
  assert.equal(gateway.usageStore.snapshot().credentials.find((entry) => entry.credentialId === key.id).totalTokens, 5);
  assert.equal((await request()).status, 429);
  gateway.apiKeyStore.remove(key.id);
  assert.equal((await route("/v1/models", { headers })).status, 401);

  const connection = net.createConnection({ host: target.hostname, port: Number(target.port) });
  await once(connection, "connect");
  const closed = once(connection, "close", { signal: AbortSignal.timeout(2_000) });
  assert.equal((await share.stop()).active, false);
  await closed;
  assert.equal(state.child.killed, true);
  assert.deepEqual(state.config.TCP, existing);
  assert.deepEqual(state.config.Foreground, {});
  await assert.rejects(route("/v1/models", { headers, signal: AbortSignal.timeout(2_000) }), /fetch failed/);
});

test("private sharing shuts down if the live mapping allows public Funnel access", async (t) => {
  const { share, state } = fixture(t);
  await share.start(enabledGateway);
  const closed = once(state.child, "close", { signal: AbortSignal.timeout(2_000) });
  state.config.Foreground["test-lease"].AllowFunnel = { [HOST_AND_PORT]: true };
  await closed;
  assert.equal((await share.status()).error.code, "TAILSCALE_SERVE_STOPPED");
  await assert.rejects(fetch(`${state.target}/v1/models`, { signal: AbortSignal.timeout(2_000) }), /fetch failed/);
});

test("an unverified Serve start rolls back its proxy and child process", async (t) => {
  const { share, state } = fixture(t, { readyTimeoutMs: 60 });
  state.ready = false;
  await assert.rejects(share.start(enabledGateway), { code: "TAILSCALE_SERVE_NOT_READY" });
  assert.equal(state.child.killed, true);
  assert.equal((await share.status()).baseUrl, null);
  await assert.rejects(fetch(`${state.target}/v1/models`, { signal: AbortSignal.timeout(2_000) }), /fetch failed/);
});

test("failed switches keep the working share and successful switches leave one active mode", async (t) => {
  const { share, state } = fixture(t);
  const lan = new LanShare({ port: 0, adapters: () => [{ name: "test", address: "127.0.0.1", prefix: 8 }] });
  let sharingRequested = true;
  const sharing = createApiSharing({
    gateway: () => enabledGateway,
    platform: () => ({ sharingRequested }),
    suspendRelay: () => { sharingRequested = false; },
    lan, tailscale: share, funnel: { status: async () => ({ active: false }) },
  });
  t.after(() => sharing.stopPrivate());
  const missing = await sharing.change("lan", "192.0.2.1");
  assert.equal(missing.mode, "public");
  assert.equal(missing.error.code, "LAN_ADAPTER_UNAVAILABLE");
  assert.equal(sharing.allowRelay(), true);

  const local = await sharing.change("lan", "127.0.0.1");
  assert.equal(local.mode, "lan");
  assert.equal(sharingRequested, false);
  assert.equal(sharing.allowRelay(), false);
  state.config = { TCP: { 8443: { HTTPS: true } } };
  const conflict = await sharing.change("tailscale");
  assert.equal(conflict.error.code, "TAILSCALE_SERVE_CONFLICT");
  assert.equal(conflict.mode, "lan");
  assert.equal(conflict.lan.baseUrl, local.lan.baseUrl);
  const probe = await fetch(local.lan.baseUrl + "/admin");
  assert.equal(probe.status, 404);

  state.config = {};
  const switched = await sharing.change("tailscale");
  assert.equal(switched.mode, "tailscale");
  assert.equal(switched.lan.active, false);
  assert.equal(sharing.allowRelay(), false);
  sharingRequested = true;
  await sharing.activateRelay();
  assert.equal(share.active, false);
  assert.equal((await sharing.snapshot()).mode, "public");
  assert.equal(sharing.allowRelay(), true);
  assert.equal((await sharing.change("local")).mode, "local");
});

test("legacy Funnel is visible and only a dedicated Gateway mapping can be stopped", async () => {
  let status = { connected: true, active: true, publicUrl: "https://gateway.test", hasOtherHandlers: true };
  const sharing = createApiSharing({
    gateway: () => enabledGateway,
    platform: () => ({ sharingRequested: false }),
    suspendRelay() {},
    funnel: {
      status: async () => status,
      disable: async () => { status = { active: false }; return status; },
    },
  });
  await sharing.inspectLegacy();
  assert.equal((await sharing.snapshot()).mode, "legacy");
  assert.equal(sharing.allowRelay(), false);
  const blocked = await sharing.change("local");
  assert.equal(blocked.error.code, "SHARING_STOP_FAILED");
  assert.equal(blocked.mode, "legacy");
  status.hasOtherHandlers = false;
  assert.equal((await sharing.change("local")).mode, "local");
  assert.equal(status.active, false);
});
