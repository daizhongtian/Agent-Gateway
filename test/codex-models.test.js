import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import test from "node:test";
import { listCodexModels, readCodexProfile } from "../src/electron/codex-models.js";

function fakeRuntime(respond) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  const input = createInterface({ input: child.stdin });
  let stopped = false;
  child.kill = () => {
    stopped = true;
    input.close();
    child.stdin.destroy();
    child.stdout.destroy();
  };
  input.on("line", (line) => {
    const response = respond(JSON.parse(line));
    if (response) child.stdout.write(`${JSON.stringify(response)}\n`);
  });
  return { spawnProcess: () => child, stopped: () => stopped };
}

test("Codex discovery initializes once and reads the available models and efforts from every page", async () => {
  const requests = [];
  const runtime = fakeRuntime((request) => {
    requests.push(request);
    if (request.method === "initialize") return { id: request.id, result: {} };
    if (request.method !== "model/list") return null;

    const model = (name, hidden = false) => ({
      model: name,
      displayName: name.replace("gpt", "GPT"),
      hidden,
      isDefault: name === "gpt-6.2-sol",
      defaultReasoningEffort: "low",
      supportedReasoningEfforts: [
        { reasoningEffort: "low" }, { reasoningEffort: "max" }, { reasoningEffort: "unknown" },
      ],
    });
    const data = request.params.cursor
      ? [model("gpt-6.2-astra")]
      : [model("gpt-6.2-sol"), model("hidden-model", true)];
    return { id: request.id, result: { data, nextCursor: request.params.cursor ? null : "page-two" } };
  });
  const models = await listCodexModels({ executablePath: "codex" }, runtime);

  assert.deepEqual(requests.map(({ method }) => method), ["initialize", "initialized", "model/list", "model/list"]);
  assert.deepEqual(requests[2].params, { limit: 100, includeHidden: false });
  assert.equal(requests[3].params.cursor, "page-two");
  assert.deepEqual(models.map((model) => [model.id, model.default, model.defaultEffort, model.efforts]), [
    ["gpt-6.2-sol", true, "low", ["low", "max"]],
    ["gpt-6.2-astra", false, "low", ["low", "max"]],
  ]);
  assert.equal(runtime.stopped(), true);
});

test("Codex discovery stops the subprocess when it cannot read the catalog", async () => {
  const runtime = fakeRuntime(() => null);
  await assert.rejects(listCodexModels({ executablePath: "codex" }, {
    ...runtime,
    timeoutMs: 30,
  }), /timed out/);
  assert.equal(runtime.stopped(), true);
});

test("the desktop profile exposes the account email and model metadata", async () => {
  const runtime = fakeRuntime((request) => {
    if (request.method === "initialize") return { id: request.id, result: {} };
    if (request.method === "account/read") {
      assert.deepEqual(request.params, { refreshToken: false });
      return { id: request.id, result: { account: {
        type: "chatgpt", email: "tester@example.test", accessToken: "fixture-not-for-renderer",
      } } };
    }
    if (request.method === "model/list") {
      return { id: request.id, result: { data: [{ model: "gpt-6.2-sol", defaultReasoningEffort: "low" }] } };
    }
    return null;
  });
  const result = await readCodexProfile({ executablePath: "codex" }, runtime);
  assert.equal(result.email, "tester@example.test");
  assert.equal(result.models[0].id, "gpt-6.2-sol");
  assert.deepEqual(Object.keys(result), ["email", "models"]);
});
