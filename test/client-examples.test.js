import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import { clientExample } from "../public/modules/client-examples.js";
import { startServer } from "../src/server/app.js";

const url = "https://gateway.example/h/host-a/v1";
const model = "gpt-5.6-terra";

test("configuration and examples keep the selected endpoint and omit credentials", () => {
  const app = JSON.parse(clientExample("app", url, model).text);
  assert.deepEqual(app, { base_url: url, model, api_key: "" });
  assert.match(clientExample("env", url, model).text, /^OPENAI_API_KEY=$/m);
  for (const format of ["powershell", "python", "node", "postman"]) {
    const { text } = clientExample(format, url, model);
    assert.ok(text.includes(url + "/chat/completions"));
    assert.ok(text.includes(model));
    assert.doesNotMatch(text, /ccc_live_|sk-ant-/);
  }
  assert.match(clientExample("postman", url, model).text, /Bearer \{\{gateway_key\}\}/);
  assert.match(clientExample("powershell", url, "test's").text, /model = 'test''s'/);
});

test("sample files reject malformed URLs, embedded credentials and multiline model IDs", () => {
  for (const base of ["about:blank", "https://id:pw@example.com/v1", url + "?x=1", url + "#x", url + "/admin"]) {
    assert.throws(() => clientExample("app", base, model));
  }
  for (const badModel of ["", "model\nother", "model\rname", "\0"]) {
    assert.throws(() => clientExample("env", url, badModel));
  }
});

test("the exported Node.js client works with a real local read-only Gateway key and a fake model", async (t) => {
  const runner = {
    async close() {},
    run() {
      return { promise: Promise.resolve({ content: "OK" }), cancel() {} };
    },
  };
  const host = await startServer({ mode: "desktop", host: "127.0.0.1", port: 0, runner });
  t.after(() => host.close());
  const { key } = host.apiKeyStore.create({ name: "Quick connect", model, permission: "read-only" });
  const sample = clientExample("node", host.url + "/v1", model);
  assert.ok(!sample.text.includes(key));
  const result = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", sample.text], {
    env: { AGENT_GATEWAY_KEY: key },
    timeout: 15_000,
  });
  assert.equal(result.stdout.trim(), "OK");
});
