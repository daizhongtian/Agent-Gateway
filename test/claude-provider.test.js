import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createClaudeConnection, listClaudeModels } from "../src/electron/claude-connection.js";
import { executeClaudeTask, publicClaudeError } from "../src/runner/claude-agent.js";
import { createAesSecretProtector } from "../src/server/secret-protector.js";

const HAIKU = { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", efforts: ["none"], defaultEffort: "none" };

test("Claude sync authenticates model requests and follows the account's pagination", async () => {
  const cursors = [];
  const models = await listClaudeModels("fixture-key", {
    fetchImpl: async (url, options) => {
      assert.equal(url.origin, "https://api.anthropic.com");
      assert.equal(url.pathname, "/v1/models");
      assert.equal(options.headers["x-api-key"], "fixture-key");
      assert.equal(options.redirect, "error");
      const cursor = url.searchParams.get("after_id");
      cursors.push(cursor);
      return Response.json(cursor ? {
        data: [{ id: HAIKU.id, display_name: HAIKU.label }], has_more: false,
      } : {
        data: [{ id: "claude-sonnet-5-5", display_name: "Sonnet" }], has_more: true, last_id: "claude-sonnet-5-5",
      });
    },
  });
  assert.deepEqual(cursors, [null, "claude-sonnet-5-5"]);
  assert.deepEqual(models[1], HAIKU);
});

test("Claude model sync rejects unusable and repeated catalog responses", async () => {
  const fixtures = [
    [() => new Response(null, { status: 401 }), /未通过认证/],
    [() => new Response(null, { status: 403 }), /未通过认证/],
    [() => new Response(null, { status: 429 }), /HTTP 429/],
    [() => Response.json({ data: {} }), /无效的模型列表/],
    [() => Response.json({ data: [null, { id: "unknown" }] }), /没有可用/],
    [() => Response.json({ data: [], has_more: true, last_id: 1 }), /无效的模型分页/],
    [() => Response.json({ data: [], has_more: true, last_id: "" }), /无效的模型分页/],
    [() => Response.json({ data: [], has_more: true, last_id: HAIKU.id }), /无效的模型分页/],
  ];
  for (const [fetchImpl, expected] of fixtures) {
    await assert.rejects(listClaudeModels("fixture-key", { fetchImpl }), expected);
  }
  const [unlabelled] = await listClaudeModels("fixture-key", {
    fetchImpl: () => Response.json({ data: [{ id: HAIKU.id }] }),
  });
  assert.equal(unlabelled.label, HAIKU.id);
});

test("Claude connection encrypts a validated key and keeps it when a replacement fails", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "gateway-test-claude-"));
  const filePath = path.join(temporary, "claude-connection.json");
  const options = {
    filePath,
    secretProtector: createAesSecretProtector("test-only-secret-encryption-with-more-than-32-characters"),
    environment: {},
    loadModels: async (key) => {
      if (key !== "fixture-key") throw new Error("Claude API key invalid");
      return [HAIKU];
    },
  };
  try {
    const connection = createClaudeConnection(options);
    assert.deepEqual(await connection.sync(), []);
    for (const invalidKey of [42, "x".repeat(1025), "key with whitespace"]) {
      await assert.rejects(connection.sync(invalidKey), /有效的 Claude Console API Key/);
    }
    const connecting = connection.sync("fixture-key");
    const refresh = connection.sync();
    await assert.rejects(connection.sync("other-key"), /正在同步/);
    assert.deepEqual(await connecting, [HAIKU]);
    assert.deepEqual(await refresh, [HAIKU]);
    assert.doesNotMatch(await readFile(filePath, "utf8"), /fixture-key/);
    assert.deepEqual(connection.status(), { configured: true, modelCount: 1 });
    await assert.rejects(connection.sync("invalid-key"), /invalid/);
    assert.equal(connection.getApiKey(), "fixture-key");
    const reloaded = createClaudeConnection(options);
    assert.deepEqual(await reloaded.sync(), [HAIKU]);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("Claude SDK execution streams text and enforces the declared read-only tool scope", async () => {
  const events = [];
  const result = await executeClaudeTask({
    model: HAIKU.id, permission: "read-only", projectPath: process.cwd(), prompt: "Describe this project.",
  }, {
    environment: { ANTHROPIC_API_KEY: "fixture-key" },
    emit: ({ event }) => events.push(event),
    loadSdk: async () => ({
      async *query({ options }) {
        assert.equal(options.model, HAIKU.id);
        assert.equal(options.permissionMode, "dontAsk");
        assert.deepEqual(options.tools, ["Read", "Glob", "Grep"]);
        const [check] = options.hooks.PreToolUse[0].hooks;
        assert.deepEqual(await check({ tool_name: "Read", tool_input: { file_path: "package.json" } }), {});
        assert.deepEqual(await check({ tool_name: "Glob", tool_input: { pattern: "**/*.js" } }), {});
        assert.deepEqual(await check({ tool_name: "Grep", tool_input: { pattern: "query", path: "src" } }), {});
        const deniedReads = [
          { tool_name: "Read", tool_input: { file_path: "../outside.txt" } },
          { tool_name: "Read", tool_input: { file_path: "" } },
          { tool_name: "Read", tool_input: { file_path: "fixture-missing-file" } },
          { tool_name: "Read", tool_input: null },
          { tool_name: "Write", tool_input: {} },
          { tool_name: "Glob", tool_input: { pattern: "../*.json" } },
          { tool_name: "Glob", tool_input: { pattern: path.resolve("*.json") } },
          { tool_name: "Glob", tool_input: {} },
        ];
        for (const input of deniedReads) {
          assert.equal((await check(input)).hookSpecificOutput.permissionDecision, "deny");
        }
        yield { type: "system", subtype: "init", session_id: "claude-test-session" };
        yield { type: "stream_event", event: { type: "message_start" } };
        yield { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "OK" } } };
        yield { type: "result", subtype: "success", result: "OK", usage: { input_tokens: 4, output_tokens: 1 } };
      },
    }),
  });
  assert.equal(events.find(({ type }) => type === "item.delta").delta, "OK");
  assert.equal(result.content, "OK");
  assert.equal(result.threadId, "claude-test-session");
  assert.equal(result.usage.input_tokens, 4);
});

test("Claude structured results have no text deltas or token totals without reported usage", async () => {
  const outputSchema = { type: "object", properties: { ready: { type: "boolean" } }, required: ["ready"] };
  const task = { model: HAIKU.id, permission: "read-only", projectPath: process.cwd(), projectless: true, prompt: "Check readiness.", outputSchema };
  const environment = { ANTHROPIC_API_KEY: "fixture-key" };
  await assert.rejects(executeClaudeTask(task, { environment: {} }), /API key missing/);
  await assert.rejects(executeClaudeTask({ ...task, permission: "workspace-write" }, { environment }), /read-only/);
  const events = [];
  const result = await executeClaudeTask(task, {
    environment,
    emit: ({ event }) => events.push(event),
    loadSdk: async () => ({
      async *query({ options }) {
        assert.deepEqual(options.tools, []);
        assert.equal(options.maxTurns, 1);
        assert.deepEqual(options.outputFormat, { type: "json_schema", schema: outputSchema });
        yield { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Working" } } };
        yield { type: "result", subtype: "success", structured_output: { ready: true }, session_id: "structured-session" };
      },
    }),
  });
  assert.deepEqual(JSON.parse(result.content), { ready: true });
  assert.equal(result.threadId, "structured-session");
  assert.equal(result.usage, null);
  assert.deepEqual(events.map(({ type }) => type), ["turn.started", "turn.completed"]);
});

test("Claude public failures identify authentication, rate, network, and model errors safely", () => {
  const fixtures = [
    [new Error("401 unauthorized"), "CLAUDE_AUTH_FAILED"],
    [new Error("429 rate limit"), "CLAUDE_RATE_LIMITED"],
    [new Error("ECONNRESET"), "CLAUDE_NETWORK_FAILED"],
    [new Error("The model is unavailable"), "CLAUDE_MODEL_UNAVAILABLE"],
    [undefined, "CLAUDE_RUN_FAILED"],
  ];
  for (const [error, code] of fixtures) {
    assert.equal(publicClaudeError(error).code, code);
  }
  const secret = "sk-ant-api03-fixture-only";
  assert.doesNotMatch(publicClaudeError(new Error(`Upstream payload: ${secret}`)).message, /fixture-only/);
});
