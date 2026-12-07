import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import test from "node:test";

import { CODING_AGENT_CONNECTORS, connectCodingAgent } from "../src/electron/coding-agent-connectors.js";

function fakeLoginServer(authUrl = "https://auth.openai.com/oauth/authorize?state=test") {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  const lines = createInterface({ input: child.stdin });
  const requests = [];
  let closed = false;
  const send = (message) => child.stdout.write(`${JSON.stringify(message)}\n`);
  lines.on("line", (line) => {
    const request = JSON.parse(line);
    requests.push(request);
    if (request.method === "initialize") send({ id: request.id, result: {} });
    if (request.method === "account/login/start") {
      send({ id: request.id, result: { type: "chatgpt", loginId: "expected-login", authUrl } });
    }
  });
  child.kill = () => {
    closed = true;
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
  };
  return {
    child,
    requests,
    closed: () => closed,
    complete: (loginId, success) => send({ method: "account/login/completed", params: { loginId, success } }),
  };
}

test("the bundled App Server opens ChatGPT sign-in and waits for the matching completion", async () => {
  const calls = [];
  const server = fakeLoginServer();
  const runtime = {
    executablePath: "C:\\Gateway\\codex.exe",
    pathDirectory: "C:\\Gateway\\codex-path",
  };
  const result = await connectCodingAgent("chatgpt-codex", {
    platform: "win32",
    arch: "x64",
    environment: { Path: "C:\\Windows" },
    findRuntime: () => runtime,
    spawnProcess: (file, args, options) => {
      calls.push({ file, args, options });
      return server.child;
    },
    openBrowser: async (url) => {
      assert.equal(url, "https://auth.openai.com/oauth/authorize?state=test");
      server.complete("other-login", false);
      server.complete("expected-login", true);
    },
  });

  assert.deepEqual(result, { ok: true, providerId: "chatgpt-codex", providerLabel: "ChatGPT" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, runtime.executablePath);
  assert.deepEqual(calls[0].args, ["app-server", "--listen", "stdio://"]);
  assert.equal(calls[0].options.shell, false);
  assert.equal(calls[0].options.windowsHide, true);
  assert.match(calls[0].options.env.Path, /codex-path/);
  assert.deepEqual(server.requests.map(({ method }) => method), ["initialize", "initialized", "account/login/start"]);
  assert.deepEqual(server.requests[2].params, { type: "chatgpt" });
  assert.equal(server.closed(), true);
});

test("coding agent connector rejects unknown providers without spawning a process", async () => {
  let spawned = false;
  await assert.rejects(
    connectCodingAgent("arbitrary-command", {
      platform: "win32",
      findRuntime: () => ({ executablePath: "C:\\Gateway\\codex.exe" }),
      spawnProcess: () => {
        spawned = true;
        return fakeLoginServer().child;
      },
    }),
    (error) => error?.code === "UNSUPPORTED_CODING_AGENT",
  );
  assert.equal(spawned, false);
  assert.deepEqual(Object.keys(CODING_AGENT_CONNECTORS), ["chatgpt-codex"]);
});

test("ChatGPT connector reports an incomplete browser login", async () => {
  const server = fakeLoginServer();
  await assert.rejects(
    connectCodingAgent("chatgpt-codex", {
      platform: "win32",
      findRuntime: () => ({ executablePath: "C:\\Gateway\\codex.exe" }),
      spawnProcess: () => server.child,
      openBrowser: async () => server.complete("expected-login", false),
    }),
    (error) => error?.code === "LOGIN_FAILED",
  );
  assert.equal(server.closed(), true);
});

test("ChatGPT connector rejects a login URL outside OpenAI", async () => {
  const server = fakeLoginServer("https://auth.openai.com.example.test/oauth");
  let opened = false;
  await assert.rejects(connectCodingAgent("chatgpt-codex", {
    platform: "win32",
    findRuntime: () => ({ executablePath: "codex.exe" }),
    spawnProcess: () => server.child,
    openBrowser: async () => { opened = true; },
  }), (error) => error?.code === "LOGIN_FAILED");
  assert.equal(opened, false);
  assert.equal(server.closed(), true);
});

test("canceling browser sign-in stops the temporary Codex process", async () => {
  const server = fakeLoginServer();
  const controller = new AbortController();
  await assert.rejects(connectCodingAgent("chatgpt-codex", {
    platform: "win32",
    findRuntime: () => ({ executablePath: "codex.exe" }),
    spawnProcess: () => server.child,
    openBrowser: async () => controller.abort(),
    signal: controller.signal,
  }), (error) => error?.code === "LOGIN_CANCELLED");
  assert.equal(server.closed(), true);
});
