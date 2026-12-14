import assert from "node:assert/strict";
import test from "node:test";
import { LanShare, listLanAdapters } from "../src/electron/lan-share.js";
import { startServer } from "../src/server/app.js";

test("LAN sharing offers private IPv4 adapters and ranks physical adapters before virtual adapters", () => {
  const networks = {
    "vEthernet (WSL)": [{ address: "172.28.1.2", cidr: "172.28.1.2/20" }],
    "Wi-Fi": [
      { address: "192.168.10.5", cidr: "192.168.10.5/24" },
      { address: "2001:4860::10", cidr: "2001:4860::10/64" },
    ],
    WAN: [{ address: "1.1.1.1", cidr: "1.1.1.1/24" }],
    Loopback: [{ address: "127.0.0.1", cidr: "127.0.0.1/8", internal: true }],
    Disconnected: [{ address: "169.254.1.2", cidr: "169.254.1.2/16" }],
  };
  assert.deepEqual(listLanAdapters(networks), [
    { name: "Wi-Fi", address: "192.168.10.5", prefix: 24 },
    { name: "vEthernet (WSL)", address: "172.28.1.2", prefix: 20 },
  ]);
});

test("LAN listener forwards model requests with real Gateway Keys, enforces policy, and closes on stop", async (t) => {
  const tasks = [];
  const runner = {
    run(task) {
      tasks.push({ provider: task.provider, model: task.model, projectless: task.projectless });
      return {
        promise: Promise.resolve({ content: "OK from LAN", usage: { input_tokens: 6, output_tokens: 2 } }),
        cancel() {},
      };
    },
    async close() {},
  };
  const gateway = await startServer({ port: 0, mode: "desktop", desktopSessionToken: "fake-desktop-session", runner });
  const share = new LanShare({
    // Use a dedicated test listener while leaving real network interfaces untouched.
    adapters: () => [{ name: "Test LAN", address: "127.0.0.1", prefix: 8 }],
    port: 0,
  });
  t.after(async () => {
    await share.stop();
    await gateway.close();
  });
  assert.equal(share.status().active, false);
  gateway.providerModels.get("claude").replace([{ id: "claude-haiku-5-5", label: "Haiku 5.5", efforts: ["none"], defaultEffort: "none" }]);
  const key = gateway.apiKeyStore.create({ name: "LAN Haiku", provider: "claude", model: "claude-haiku-5-5", tokenLimit: 8 });
  const { baseUrl } = await share.start({ gateway, address: "127.0.0.1" });
  assert.notEqual(new URL(baseUrl).port, String(gateway.port));
  const headers = { Authorization: `Bearer ${key.key}`, "Content-Type": "application/json" };
  const models = await fetch(baseUrl + "/models", { headers });
  assert.equal(models.status, 200);
  assert.equal((await models.json()).data[0].id, "claude-haiku-5-5");
  assert.equal((await fetch(baseUrl + "/models", { headers: { Cookie: "codex_desktop_session=fake-desktop-session" } })).status, 401);
  assert.equal((await fetch(new URL("/api/v1/api-keys", baseUrl), { headers })).status, 404);
  assert.equal((await fetch(new URL("/", baseUrl), { headers })).status, 404);

  const request = () => fetch(baseUrl + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({ model: "claude-haiku-5-5", messages: [{ role: "user", content: "Reply OK." }], stream: true }),
  });
  const response = await request();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const events = await response.text();
  assert.match(events, /OK from LAN/);
  assert.match(events, /\[DONE\]/);
  assert.deepEqual(tasks, [{ provider: "claude", model: "claude-haiku-5-5", projectless: true }]);
  assert.equal(gateway.usageStore.snapshot().credentials.find((entry) => entry.credentialId === key.id).totalTokens, 8);
  assert.equal((await request()).status, 429);

  gateway.apiKeyStore.remove(key.id);
  assert.equal((await fetch(baseUrl + "/models", { headers })).status, 401);
  await share.stop();
  assert.equal(share.status().active, false);
  await assert.rejects(() => fetch(baseUrl + "/models", { headers, signal: AbortSignal.timeout(2_000) }), /fetch failed/);
});
