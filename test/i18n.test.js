import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeLanguage, translateToEnglish } from "../public/i18n.js";
import { EN_TEXT } from "../public/modules/english.js";

const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

test("first run and settings offer English first and Simplified Chinese only", () => {
  for (const id of ["languageSelect", "termsLanguage"]) {
    const select = page.split('id="' + id + '"')[1].split("</select>")[0];
    assert.deepEqual([...select.matchAll(/option value="([^"]+)"/g)].map((match) => match[1]), ["en", "zh"]);
  }
  assert.doesNotMatch(page, /generated-i18n/);
  assert.match(page, /<html lang="en-US"/);
});

test("Windows packages include English and Simplified Chinese resources only", () => {
  const { build } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(build.electronLanguages, ["en-US", "zh-CN"]);
  assert.deepEqual(build.nsis.installerLanguages, ["en_US", "zh_CN"]);
  assert.ok(build.files.includes("!public/generated-i18n*.js"));
});

test("English is the default even for a retired locale, with saved Chinese respected", () => {
  for (const value of [undefined, null, "", "fr", "tr", "de-DE", "unknown", "en-US"]) {
    assert.equal(normalizeLanguage(value), "en");
  }
  for (const value of ["zh", "zh_CN", "zh-CN"]) assert.equal(normalizeLanguage(value), "zh");
});

test("every static desktop label, tooltip and accessibility label has an English version", () => {
  const sources = [...page.matchAll(/>([^<>]+)</g), ...page.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)];
  const missing = sources.map((match) => match[1].trim())
    .filter((text) => text !== "简体中文" && /[\u4e00-\u9fff]/u.test(translateToEnglish(text)));
  assert.deepEqual(missing, []);
});

test("desktop setup, testing and optional homepage labels have English text", () => {
  for (const label of ["网关总览", "模型连接", "创建 Gateway Key", "外部调用 Token", "发送测试消息", "测试成功",
    "快速接入", "调用密钥", "设置向导", "平台首页", "本地首页", "公网首页", "打开平台首页"]) {
    assert.ok(EN_TEXT[label], label);
    assert.equal(translateToEnglish(" " + label + " "), " " + EN_TEXT[label] + " ");
  }
});

test("desktop catalog translates dynamic counts and errors", () => {
  assert.equal(translateToEnglish("5 分钟前"), "5 min ago");
  assert.equal(translateToEnglish("22 个累计任务"), "22 cumulative tasks");
  assert.equal(translateToEnglish("请求失败（HTTP 429）"), "Request failed (HTTP 429)");
  assert.equal(translateToEnglish("Claude 模型列表请求失败（HTTP 429）。"), "Could not load Claude models (HTTP 429).");
  assert.equal(translateToEnglish("此 Claude API Key 没有可用的 Claude 模型。"), "No Claude models are available for this API key.");
});

test("model identifiers and arbitrary data are language neutral", () => {
  for (const value of ["5.6 Sol", "gpt-6.2-sol", "claude-haiku-5-5", "constructor", "__proto__"]) {
    assert.equal(translateToEnglish(value), value);
  }
});

test("every exact UI translation has priority over dynamic templates", () => {
  for (const [label, expected] of Object.entries(EN_TEXT)) {
    assert.equal(translateToEnglish(label), expected, label);
  }
});
