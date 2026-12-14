import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { startServer } from "../src/server/app.js";

const ADMIN_TOKEN = "openai-compat-admin-token-1234567890";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zlq8AAAAASUVORK5CYII=",
  "base64",
);

function imageDataUrl(buffer = PNG, mimeType = "image/png") {
  return `data:${mimeType};base64,${buffer.toString("base64")}`;
}

class StreamingFakeRunner {
  constructor() {
    this.calls = 0;
  }

  run(_task, options = {}) {
    this.calls += 1;
    const call = this.calls;
    let cancelled = false;
    const content = "Hello from Codex";
    const usage = {
      input_tokens: 12,
      cached_input_tokens: 3,
      output_tokens: 4,
      reasoning_output_tokens: 1,
    };
    const promise = (async () => {
      await new Promise((resolve) => setImmediate(resolve));
      if (cancelled) throw new Error("cancelled");
      options.onEvent?.({
        kind: "sdk",
        event: { type: "thread.started", thread_id: `thread_${call}` },
      });
      options.onEvent?.({ kind: "sdk", event: { type: "turn.started" } });
      options.onEvent?.({
        kind: "sdk",
        event: { type: "item.started", item: { id: `message_${call}`, type: "agent_message", text: "" } },
      });
      options.onEvent?.({
        kind: "sdk",
        event: { type: "item.updated", item: { id: `message_${call}`, type: "agent_message", text: "Hello " } },
      });
      await new Promise((resolve) => setImmediate(resolve));
      options.onEvent?.({
        kind: "sdk",
        event: { type: "item.updated", item: { id: `message_${call}`, type: "agent_message", text: "Hello from " } },
      });
      options.onEvent?.({
        kind: "sdk",
        event: { type: "item.completed", item: { id: `message_${call}`, type: "agent_message", text: content } },
      });
      options.onEvent?.({ kind: "sdk", event: { type: "turn.completed", usage } });
      return { content, usage, threadId: `thread_${call}` };
    })();
    return {
      promise,
      cancel: () => {
        if (cancelled) return false;
        cancelled = true;
        return true;
      },
    };
  }

  async close() {}
}

class FailingRunner {
  run() {
    const error = new Error("private backend failure details");
    error.code = "CODEX_TEST_FAILURE";
    return { promise: Promise.reject(error), cancel: () => false };
  }

  async close() {}
}

class ToolDecisionRunner {
  constructor(decisions) {
    this.decisions = [...decisions];
    this.tasks = [];
  }

  run(task, options = {}) {
    this.tasks.push(task);
    const call = this.tasks.length;
    const decision = this.decisions.shift();
    const content = JSON.stringify(decision);
    const usage = { input_tokens: 20, output_tokens: 8 };
    const promise = (async () => {
      await new Promise((resolve) => setImmediate(resolve));
      options.onEvent?.({ kind: "sdk", event: { type: "thread.started", thread_id: `tool_thread_${call}` } });
      options.onEvent?.({ kind: "sdk", event: { type: "turn.started" } });
      options.onEvent?.({
        kind: "sdk",
        event: { type: "item.completed", item: { id: `tool_message_${call}`, type: "agent_message", text: content } },
      });
      options.onEvent?.({ kind: "sdk", event: { type: "turn.completed", usage } });
      return { content, usage, threadId: `tool_thread_${call}` };
    })();
    return { promise, cancel: () => false };
  }

  async close() {}
}

class ImageCapturingRunner extends StreamingFakeRunner {
  constructor() {
    super();
    this.tasks = [];
    this.imageReads = [];
  }

  run(task, options = {}) {
    this.tasks.push(task);
    const imageRead = Promise.all((task.imagePaths ?? []).map((imagePath) => readFile(imagePath)));
    this.imageReads.push(imageRead);
    const execution = super.run(task, options);
    return {
      ...execution,
      promise: Promise.all([imageRead, execution.promise]).then(([, result]) => result),
    };
  }
}

async function jsonRequest(baseUrl, pathname, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (options.body && typeof options.body !== "string") {
    headers.set("content-type", "application/json");
    options = { ...options, body: JSON.stringify(options.body) };
  }
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

async function createGatewayKey(handle, model = "gpt-5.6-terra") {
  const { response, payload } = await jsonRequest(handle.url, "/api/v1/api-keys", {
    method: "POST",
    headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    body: {
      name: "OpenAI compatibility test",
      model,
      effort: "high",
      speed: "standard",
      permission: "read-only",
    },
  });
  assert.equal(response.status, 201);
  return payload.key;
}

function gatewayHeaders(key) {
  return { authorization: `Bearer ${key}` };
}

function parseResponseEvents(source) {
  return source
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const event = block.split(/\r?\n/).find((line) => line.startsWith("event: "))?.slice(7);
      const data = block.split(/\r?\n/).find((line) => line.startsWith("data: "))?.slice(6);
      return event && data ? { event, data: JSON.parse(data) } : null;
    })
    .filter(Boolean);
}

function parseChatData(source) {
  return source
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice(6))
    .map((data) => (data === "[DONE]" ? data : JSON.parse(data)));
}

async function startCompatibilityServer(options = {}) {
  return startServer({
    mode: "desktop",
    port: 0,
    authMode: "token",
    apiToken: ADMIN_TOKEN,
    runner: new StreamingFakeRunner(),
    ...options,
  });
}

test("unsupported sampling and output limits are rejected before creating a model task", async () => {
  const runner = new StreamingFakeRunner();
  const handle = await startCompatibilityServer({ runner });
  try {
    const headers = gatewayHeaders(await createGatewayKey(handle));
    const responses = { model: "test-model", input: "Say hello" };
    const chat = { model: responses.model, messages: [{ role: "user", content: "Say hello" }] };
    for (const [pathname, body, param] of [
      ["/v1/responses", responses, "temperature"],
      ["/v1/responses", responses, "top_p"],
      ["/v1/chat/completions", chat, "temperature"],
      ["/v1/chat/completions", chat, "top_p"],
      ["/v1/responses", responses, "max_output_tokens"],
      ["/v1/chat/completions", chat, "max_completion_tokens"],
      ["/v1/chat/completions", chat, "max_tokens"],
    ]) {
      const { response, payload } = await jsonRequest(handle.url, pathname, {
        method: "POST", headers, body: { ...body, stream: true, [param]: 1 },
      });
      assert.equal(response.status, 400);
      assert.equal(payload.error.code, "unsupported_parameter");
      assert.equal(payload.error.param, param);
    }
    assert.equal(runner.calls, 0);
    const allowed = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST", headers, body: { ...responses, max_output_tokens: null },
    });
    assert.equal(allowed.response.status, 200);
    assert.equal(allowed.payload.max_output_tokens, null);
    assert.equal(runner.calls, 1);
  } finally {
    await handle.close();
  }
});

test("OpenAI models, Responses, and Chat Completions return compatible non-streaming objects", async () => {
  const handle = await startCompatibilityServer();
  try {
    const key = await createGatewayKey(handle);
    const headers = gatewayHeaders(key);

    const { response: modelsResponse, payload: models } = await jsonRequest(handle.url, "/v1/models", { headers });
    assert.equal(modelsResponse.status, 200);
    assert.match(modelsResponse.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
    assert.deepEqual(models, {
      object: "list",
      data: [{
        id: "gpt-5.6-terra",
        object: "model",
        created: 1_735_689_600,
        owned_by: "agent-gateway",
      }],
    });

    const { response: responseResult, payload: responseBody } = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers,
      body: { model: "unchanged-client-model", input: "Say hello" },
    });
    assert.equal(responseResult.status, 200);
    assert.match(responseResult.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
    assert.equal(responseBody.object, "response");
    assert.equal(responseBody.status, "completed");
    assert.equal(responseBody.model, "gpt-5.6-terra");
    assert.equal(responseBody.output[0].content[0].text, "Hello from Codex");
    assert.deepEqual(responseBody.usage, {
      input_tokens: 12,
      input_tokens_details: { cached_tokens: 3 },
      output_tokens: 4,
      output_tokens_details: { reasoning_tokens: 1 },
      total_tokens: 16,
    });

    const { response: chatResult, payload: chatBody } = await jsonRequest(handle.url, "/v1/chat/completions", {
      method: "POST",
      headers,
      body: {
        model: "unchanged-client-model",
        messages: [
          { role: "system", content: "Be concise" },
          { role: "user", content: "Say hello" },
        ],
      },
    });
    assert.equal(chatResult.status, 200);
    assert.equal(chatBody.object, "chat.completion");
    assert.equal(chatBody.model, "gpt-5.6-terra");
    assert.equal(chatBody.choices[0].message.content, "Hello from Codex");
    assert.equal(chatBody.choices[0].finish_reason, "stop");
    assert.deepEqual(chatBody.usage, {
      prompt_tokens: 12,
      completion_tokens: 4,
      total_tokens: 16,
      prompt_tokens_details: { cached_tokens: 3 },
      completion_tokens_details: { reasoning_tokens: 1 },
    });

    const { response: nativeResponse, payload: nativeTask } = await jsonRequest(
      handle.url,
      "/api/v1/external/tasks",
      {
        method: "POST",
        headers,
        body: { prompt: "Native API remains available", projectless: true },
      },
    );
    assert.equal(nativeResponse.status, 202);
    assert.ok(["queued", "running"].includes(nativeTask.status));
  } finally {
    await handle.close();
  }
});

test("Responses and Chat Completions stream compatible SSE events and usage", async () => {
  const handle = await startCompatibilityServer();
  try {
    const key = await createGatewayKey(handle, "gpt-5.6-sol");
    const headers = { ...gatewayHeaders(key), "content-type": "application/json" };

    const responsesStream = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "client-model", input: "Say hello", stream: true }),
    });
    assert.equal(responsesStream.status, 200);
    assert.match(responsesStream.headers.get("content-type"), /^text\/event-stream/);
    const responseEvents = parseResponseEvents(await responsesStream.text());
    assert.equal(responseEvents[0].event, "response.created");
    assert.equal(responseEvents.at(-1).event, "response.completed");
    assert.deepEqual(
      responseEvents.map((entry) => entry.data.sequence_number),
      responseEvents.map((_entry, index) => index),
    );
    assert.equal(
      responseEvents
        .filter((entry) => entry.event === "response.output_text.delta")
        .map((entry) => entry.data.delta)
        .join(""),
      "Hello from Codex",
    );
    assert.equal(responseEvents.at(-1).data.response.output[0].content[0].text, "Hello from Codex");

    const chatStream = await fetch(`${handle.url}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        messages: [{ role: "user", content: "Say hello" }],
        stream: true,
        stream_options: { include_usage: true },
      }),
    });
    assert.equal(chatStream.status, 200);
    const chunks = parseChatData(await chatStream.text());
    assert.deepEqual(chunks[0].choices[0].delta, { role: "assistant", content: "" });
    assert.equal(
      chunks
        .filter((chunk) => chunk !== "[DONE]" && chunk.choices?.[0]?.delta?.content)
        .map((chunk) => chunk.choices[0].delta.content)
        .join(""),
      "Hello from Codex",
    );
    assert.equal(chunks.find((chunk) => chunk !== "[DONE]" && chunk.choices?.[0]?.finish_reason === "stop").object,
      "chat.completion.chunk");
    const usageChunk = chunks.find((chunk) => chunk !== "[DONE]" && chunk.choices?.length === 0);
    assert.equal(usageChunk.usage.total_tokens, 16);
    assert.equal(chunks.at(-1), "[DONE]");
  } finally {
    await handle.close();
  }
});

test("OpenAI image data URLs reach Codex tasks for normal and streaming Responses and Chat calls", async () => {
  const runner = new ImageCapturingRunner();
  const handle = await startCompatibilityServer({ runner });
  try {
    const key = await createGatewayKey(handle, "gpt-5.6-sol");
    const headers = { ...gatewayHeaders(key), "content-type": "application/json" };
    const largePng = Buffer.concat([PNG, Buffer.alloc(1_100_000)]);

    const responseNormal = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        input: [{
          role: "user",
          content: [
            { type: "input_text", text: "Describe this image" },
            { type: "input_image", image_url: imageDataUrl(largePng), detail: "high" },
          ],
        }],
      }),
    });
    assert.equal(responseNormal.status, 200);
    assert.equal((await responseNormal.json()).status, "completed");

    const responseStream = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        input: [{ type: "input_image", image_url: imageDataUrl() }],
        stream: true,
      }),
    });
    assert.equal(responseStream.status, 200);
    assert.equal(parseResponseEvents(await responseStream.text()).at(-1).event, "response.completed");

    const chatNormal = await fetch(`${handle.url}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "What is shown?" },
            { type: "image_url", image_url: { url: imageDataUrl(), detail: "auto" } },
          ],
        }],
      }),
    });
    assert.equal(chatNormal.status, 200);
    assert.equal((await chatNormal.json()).object, "chat.completion");

    const chatStream = await fetch(`${handle.url}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        messages: [{
          role: "user",
          content: [{ type: "image_url", image_url: imageDataUrl() }],
        }],
        stream: true,
      }),
    });
    assert.equal(chatStream.status, 200);
    assert.equal(parseChatData(await chatStream.text()).at(-1), "[DONE]");

    assert.equal(runner.tasks.length, 4);
    assert.deepEqual(runner.tasks.map((task) => task.imagePaths.length), [1, 1, 1, 1]);
    assert.match(runner.tasks[0].prompt, /Describe this image/);
    assert.match(runner.tasks[0].prompt, /\[Image 1 attached\]/);
    assert.match(runner.tasks[1].prompt, /\[Image 1 attached\]/);
    const captured = await Promise.all(runner.imageReads);
    assert.equal(captured[0][0].length, largePng.length);
    assert.deepEqual(captured.slice(1).map((entry) => entry[0]), [PNG, PNG, PNG]);
    for (const task of runner.tasks) {
      await assert.rejects(readFile(task.imagePaths[0]), (error) => error?.code === "ENOENT");
    }
  } finally {
    await handle.close();
  }
});

test("OpenAI compatibility errors include the OpenAI shape and request ID", async () => {
  const handle = await startCompatibilityServer();
  try {
    const unauthorized = await fetch(`${handle.url}/v1/models`);
    assert.equal(unauthorized.status, 401);
    assert.match(unauthorized.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
    assert.match(unauthorized.headers.get("www-authenticate"), /^Bearer /);
    assert.deepEqual(await unauthorized.json(), {
      error: {
        message: "A valid Bearer API key is required.",
        type: "authentication_error",
        param: null,
        code: "invalid_api_key",
      },
    });

    const key = await createGatewayKey(handle);
    const headers = { ...gatewayHeaders(key), "content-type": "application/json" };
    const invalid = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "client-model", input: [{ type: "input_image", image_url: "x" }] }),
    });
    assert.equal(invalid.status, 400);
    assert.match(invalid.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
    const invalidBody = await invalid.json();
    assert.equal(invalidBody.error.type, "invalid_request_error");
    assert.equal(invalidBody.error.code, "remote_image_url_unsupported");
    assert.equal(invalidBody.error.param, "input[0].image_url");

    const invalidImage = await fetch(`${handle.url}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        messages: [{
          role: "user",
          content: [{
            type: "image_url",
            image_url: { url: "data:image/png;base64,not-valid-base64" },
          }],
        }],
      }),
    });
    assert.equal(invalidImage.status, 400);
    const invalidImageBody = await invalidImage.json();
    assert.equal(invalidImageBody.error.code, "invalid_image_data");
    assert.equal(invalidImageBody.error.param, "messages[0].content[0].image_url.url");

    const partiallyValid = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        input: [{
          role: "user",
          content: [
            { type: "input_image", image_url: imageDataUrl() },
            { type: "input_image", image_url: "data:image/png;base64,invalid" },
          ],
        }],
      }),
    });
    assert.equal(partiallyValid.status, 400);
    assert.equal((await partiallyValid.json()).error.code, "invalid_image_data");
    assert.equal(handle.attachmentStore.uploads.size, 0);

    const tooManyImages = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        input: Array.from({ length: 5 }, () => ({ type: "input_image", image_url: imageDataUrl() })),
      }),
    });
    assert.equal(tooManyImages.status, 400);
    assert.equal((await tooManyImages.json()).error.code, "too_many_images");
    assert.equal(handle.attachmentStore.uploads.size, 0);

    const malformed = await fetch(`${handle.url}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: "{bad-json",
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, "invalid_json");

    const missing = await fetch(`${handle.url}/v1/not-a-route`, {
      headers: gatewayHeaders(key),
    });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, "not_found");

    const disabled = await jsonRequest(handle.url, "/api/v1/gateway", {
      method: "POST",
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      body: { enabled: false },
    });
    assert.equal(disabled.response.status, 200);
    const unavailable = await fetch(`${handle.url}/v1/models`, { headers: gatewayHeaders(key) });
    assert.equal(unavailable.status, 503);
    assert.match(unavailable.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
    const unavailableBody = await unavailable.json();
    assert.equal(unavailableBody.error.type, "server_error");
    assert.equal(unavailableBody.error.code, "gateway_disabled");
    assert.equal(unavailableBody.error.message, "The external API Host is currently turned off.");
  } finally {
    await handle.close();
  }
});

test("Responses lets the model choose a function and accepts the caller's result on the next turn", async () => {
  const runner = new ToolDecisionRunner([
    {
      type: "function_calls",
      content: "",
      calls: [{ name: "get_weather", arguments: { location: "Paris" } }],
    },
    { type: "message", content: "Paris is 25°C and sunny.", calls: [] },
  ]);
  const handle = await startCompatibilityServer({ runner });
  try {
    const key = await createGatewayKey(handle);
    const headers = gatewayHeaders(key);
    const tools = [{
      type: "function",
      name: "get_weather",
      description: "Get current weather for a city.",
      strict: true,
      parameters: {
        type: "object",
        properties: { location: { type: "string" } },
        required: ["location"],
        additionalProperties: false,
      },
    }];

    const first = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers,
      body: {
        model: "client-model",
        input: "What is the weather in Paris?",
        tools,
        tool_choice: "auto",
      },
    });
    assert.equal(first.response.status, 200);
    assert.equal(first.payload.output.length, 1);
    assert.equal(first.payload.output[0].type, "function_call");
    assert.equal(first.payload.output[0].name, "get_weather");
    assert.deepEqual(JSON.parse(first.payload.output[0].arguments), { location: "Paris" });
    assert.match(first.payload.output[0].call_id, /^call_/);
    assert.deepEqual(first.payload.tools, tools);
    assert.equal(runner.tasks[0].outputSchema.properties.calls.maxItems, 8);
    assert.match(runner.tasks[0].prompt, /do not execute these functions yourself/i);

    const second = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers,
      body: {
        model: "client-model",
        input: [
          { role: "user", content: "What is the weather in Paris?" },
          ...first.payload.output,
          {
            type: "function_call_output",
            call_id: first.payload.output[0].call_id,
            output: { temperature: 25, unit: "C", conditions: "sunny" },
          },
        ],
        tools,
        tool_choice: "auto",
      },
    });
    assert.equal(second.response.status, 200);
    assert.equal(second.payload.output[0].type, "message");
    assert.equal(second.payload.output[0].content[0].text, "Paris is 25°C and sunny.");
    assert.match(runner.tasks[1].prompt, /FUNCTION RESULT/);
  } finally {
    await handle.close();
  }
});

test("Chat Completions returns tool_calls and accepts tool-role results", async () => {
  const runner = new ToolDecisionRunner([
    {
      type: "function_calls",
      content: "",
      calls: [{ name: "lookup_order", arguments: { order_id: "A-42" } }],
    },
    { type: "message", content: "Order A-42 has shipped.", calls: [] },
  ]);
  const handle = await startCompatibilityServer({ runner });
  try {
    const key = await createGatewayKey(handle);
    const headers = gatewayHeaders(key);
    const tools = [{
      type: "function",
      function: {
        name: "lookup_order",
        description: "Look up an order.",
        parameters: {
          type: "object",
          properties: { order_id: { type: "string" } },
          required: ["order_id"],
          additionalProperties: false,
        },
      },
    }];
    const first = await jsonRequest(handle.url, "/v1/chat/completions", {
      method: "POST",
      headers,
      body: {
        model: "client-model",
        messages: [{ role: "user", content: "Where is order A-42?" }],
        tools,
        tool_choice: "auto",
      },
    });
    assert.equal(first.response.status, 200);
    assert.equal(first.payload.choices[0].finish_reason, "tool_calls");
    const assistant = first.payload.choices[0].message;
    assert.equal(assistant.content, null);
    assert.equal(assistant.tool_calls[0].function.name, "lookup_order");
    assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), { order_id: "A-42" });

    const second = await jsonRequest(handle.url, "/v1/chat/completions", {
      method: "POST",
      headers,
      body: {
        model: "client-model",
        messages: [
          { role: "user", content: "Where is order A-42?" },
          assistant,
          { role: "tool", tool_call_id: assistant.tool_calls[0].id, content: { status: "shipped" } },
        ],
        tools,
      },
    });
    assert.equal(second.response.status, 200);
    assert.equal(second.payload.choices[0].finish_reason, "stop");
    assert.equal(second.payload.choices[0].message.content, "Order A-42 has shipped.");
  } finally {
    await handle.close();
  }
});

test("function calling validates tool definitions, choices, and result linkage", async () => {
  const handle = await startCompatibilityServer();
  try {
    const key = await createGatewayKey(handle);
    const headers = gatewayHeaders(key);
    const requiredWithoutTools = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers,
      body: { model: "client-model", input: "test", tool_choice: "required" },
    });
    assert.equal(requiredWithoutTools.response.status, 400);
    assert.equal(requiredWithoutTools.payload.error.code, "tool_choice_without_tools");

    const invalidName = await jsonRequest(handle.url, "/v1/chat/completions", {
      method: "POST",
      headers,
      body: {
        model: "client-model",
        messages: [{ role: "user", content: "test" }],
        tools: [{ type: "function", function: { name: "bad name", parameters: { type: "object" } } }],
      },
    });
    assert.equal(invalidName.response.status, 400);
    assert.equal(invalidName.payload.error.code, "invalid_tool_name");

    const unknownResult = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers,
      body: {
        model: "client-model",
        input: [{ type: "function_call_output", call_id: "call_missing", output: "result" }],
        tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
      },
    });
    assert.equal(unknownResult.response.status, 400);
    assert.equal(unknownResult.payload.error.code, "unknown_tool_call");
  } finally {
    await handle.close();
  }
});

test("tool_choice none preserves the existing plain-text execution path", async () => {
  const runner = new StreamingFakeRunner();
  const handle = await startCompatibilityServer({ runner });
  try {
    const key = await createGatewayKey(handle);
    const result = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers: gatewayHeaders(key),
      body: {
        model: "client-model",
        input: "Answer without tools",
        tool_choice: "none",
        tools: [{ type: "function", name: "unused", parameters: { type: "object" } }],
      },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.payload.output[0].type, "message");
    assert.equal(result.payload.output[0].content[0].text, "Hello from Codex");
  } finally {
    await handle.close();
  }
});

test("Responses and Chat Completions stream function calls without exposing the internal JSON decision", async () => {
  const runner = new ToolDecisionRunner([
    { type: "function_calls", content: "", calls: [{ name: "ping", arguments: { value: "one" } }] },
    { type: "function_calls", content: "", calls: [{ name: "ping", arguments: { value: "two" } }] },
  ]);
  const handle = await startCompatibilityServer({ runner });
  try {
    const key = await createGatewayKey(handle);
    const headers = { ...gatewayHeaders(key), "content-type": "application/json" };
    const responseStream = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        input: "call ping",
        stream: true,
        tools: [{
          type: "function",
          name: "ping",
          parameters: {
            type: "object",
            properties: { value: { type: "string" } },
            required: ["value"],
            additionalProperties: false,
          },
        }],
      }),
    });
    const responseEvents = parseResponseEvents(await responseStream.text());
    assert.equal(responseEvents.some((entry) => entry.event === "response.function_call_arguments.delta"), true);
    assert.equal(responseEvents.at(-1).event, "response.completed");
    assert.equal(responseEvents.at(-1).data.response.output[0].type, "function_call");
    assert.deepEqual(JSON.parse(responseEvents.at(-1).data.response.output[0].arguments), { value: "one" });
    assert.equal(responseEvents.some((entry) => entry.event === "response.output_text.delta"), false);

    const chatStream = await fetch(`${handle.url}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "client-model",
        messages: [{ role: "user", content: "call ping" }],
        stream: true,
        tools: [{
          type: "function",
          function: { name: "ping", parameters: { type: "object" } },
        }],
      }),
    });
    const chatData = parseChatData(await chatStream.text());
    const toolChunk = chatData.find((entry) => entry !== "[DONE]" && entry.choices[0]?.delta?.tool_calls);
    assert.equal(toolChunk.choices[0].delta.tool_calls[0].function.name, "ping");
    assert.deepEqual(JSON.parse(toolChunk.choices[0].delta.tool_calls[0].function.arguments), { value: "two" });
    assert.equal(chatData.find((entry) => entry !== "[DONE]" && entry.choices[0]?.finish_reason === "tool_calls") !== undefined, true);
    assert.equal(chatData.at(-1), "[DONE]");
  } finally {
    await handle.close();
  }
});

test("per-key token limits block new OpenAI-compatible inference requests with a request ID", async () => {
  const handle = await startCompatibilityServer();
  try {
    const { response: keyResponse, payload: createdKey } = await jsonRequest(handle.url, "/api/v1/api-keys", {
      method: "POST",
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      body: {
        name: "Limited OpenAI compatibility key",
        model: "gpt-5.6-terra",
        effort: "high",
        speed: "standard",
        permission: "read-only",
        tokenLimit: 1,
      },
    });
    assert.equal(keyResponse.status, 201);
    assert.equal(createdKey.tokenLimit, 1);
    assert.equal(createdKey.tokensUsed, 0);
    const headers = gatewayHeaders(createdKey.key);

    const first = await jsonRequest(handle.url, "/v1/responses", {
      method: "POST",
      headers,
      body: { model: "client-model", input: "Use the remaining quota" },
    });
    assert.equal(first.response.status, 200);

    const listed = await jsonRequest(handle.url, "/api/v1/api-keys", {
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    const limited = listed.payload.apiKeys.find((key) => key.id === createdKey.id);
    assert.equal(limited.tokensUsed, 16);
    assert.equal(limited.tokensRemaining, 0);
    assert.equal(limited.limitReached, true);

    for (const pathname of ["/v1/responses", "/v1/chat/completions"]) {
      const requestBody = pathname.endsWith("responses")
        ? { model: "client-model", input: "This must be rejected" }
        : { model: "client-model", messages: [{ role: "user", content: "This must be rejected" }] };
      const blocked = await jsonRequest(handle.url, pathname, {
        method: "POST",
        headers,
        body: requestBody,
      });
      assert.equal(blocked.response.status, 429);
      assert.match(blocked.response.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
      assert.deepEqual(blocked.payload, {
        error: {
          message: "This Gateway API key has reached its token limit.",
          type: "rate_limit_error",
          param: null,
          code: "api_key_token_limit_reached",
        },
      });
    }

    const models = await fetch(`${handle.url}/v1/models`, { headers });
    assert.equal(models.status, 200);

    const raised = await jsonRequest(
      handle.url,
      `/api/v1/api-keys/${encodeURIComponent(createdKey.id)}`,
      {
        method: "PATCH",
        headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        body: { tokenLimit: 100 },
      },
    );
    assert.equal(raised.response.status, 200);
    assert.equal(raised.payload.tokenLimit, 100);
    assert.equal(raised.payload.tokensUsed, 16);
    assert.equal(raised.payload.limitReached, false);

    const allowed = await jsonRequest(handle.url, "/v1/chat/completions", {
      method: "POST",
      headers,
      body: { model: "client-model", messages: [{ role: "user", content: "Allowed again" }] },
    });
    assert.equal(allowed.response.status, 200);
  } finally {
    await handle.close();
  }
});

test("model execution failures are converted for non-streaming and streaming clients", async () => {
  const handle = await startCompatibilityServer({
    runner: new FailingRunner(),
    logger: { error() {}, debug() {} },
  });
  try {
    const key = await createGatewayKey(handle);
    const headers = { ...gatewayHeaders(key), "content-type": "application/json" };
    const failed = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "client-model", input: "Fail" }),
    });
    assert.equal(failed.status, 500);
    assert.match(failed.headers.get("x-request-id"), /^req_[a-f0-9]{32}$/);
    assert.deepEqual(await failed.json(), {
      error: {
        message: "The model failed to generate a response.",
        type: "server_error",
        param: null,
        code: "codex_test_failure",
      },
    });

    const streamed = await fetch(`${handle.url}/v1/responses`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "client-model", input: "Fail", stream: true }),
    });
    assert.equal(streamed.status, 200);
    const events = parseResponseEvents(await streamed.text());
    assert.equal(events.at(-1).event, "response.failed");
    assert.equal(events.at(-1).data.response.status, "failed");
    assert.equal(events.at(-1).data.response.error.code, "codex_test_failure");
    assert.equal(events.at(-1).data.response.error.message, "The model failed to generate a response.");
  } finally {
    await handle.close();
  }
});
