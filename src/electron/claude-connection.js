import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const MODELS_URL = "https://api.anthropic.com/v1/models";

export async function listClaudeModels(apiKey, { fetchImpl = globalThis.fetch } = {}) {
  const models = new Map();
  const cursors = new Set();
  const signal = AbortSignal.timeout(12_000);
  let cursor;
  do {
    const url = new URL(MODELS_URL);
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("after_id", cursor);
    const response = await fetchImpl(url, {
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      redirect: "error",
      signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error("Claude API Key 未通过认证。");
    }
    if (!response.ok) throw new Error(`Claude 模型列表请求失败（HTTP ${response.status}）。`);
    const { data, has_more: more, last_id: next } = await response.json();
    if (!Array.isArray(data)) throw new Error("Claude 返回了无效的模型列表。");
    for (const row of data) {
      if (typeof row?.id !== "string" || !/^claude-[a-z0-9._-]{1,120}$/i.test(row.id)) continue;
      const label = typeof row.display_name === "string"
        ? row.display_name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 64)
        : "";
      models.set(row.id, { id: row.id, label: label || row.id, efforts: ["none"], defaultEffort: "none" });
    }
    cursor = more ? next : null;
    if (more && (typeof cursor !== "string" || !cursor || cursors.has(cursor) || cursors.size >= 9)) {
      throw new Error("Claude 返回了无效的模型分页信息。");
    }
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (!models.size) throw new Error("此 Claude API Key 没有可用的 Claude 模型。");
  return [...models.values()];
}

export function createClaudeConnection({ filePath, secretProtector, environment = process.env, loadModels = listClaudeModels }) {
  let apiKey = environment.ANTHROPIC_API_KEY ?? "";
  try {
    const saved = JSON.parse(readFileSync(filePath, "utf8"));
    if (saved.version === 1) apiKey = secretProtector.decrypt(saved.encrypted);
  } catch {
    // Keep an explicitly configured environment key when no local key can be loaded.
  }
  let models = [];
  let pending = null;
  const status = () => ({ configured: Boolean(apiKey), modelCount: models.length });

  return {
    status,
    getApiKey: () => apiKey,
    async sync(input) {
      if (input !== undefined && (typeof input !== "string" || input.length > 1024 || /\s/.test(input))) {
        throw new Error("请输入有效的 Claude Console API Key。");
      }
      if (pending) {
        if (input === undefined) return pending;
        throw new Error("Claude 正在同步模型，请稍后重试。");
      }
      const next = input ?? apiKey;
      if (!next) return models;
      pending = (async () => {
        const discovered = await loadModels(next);
        if (input !== undefined) {
          mkdirSync(path.dirname(filePath), { recursive: true });
          const temporary = `${filePath}.tmp`;
          const encrypted = secretProtector.encrypt(next);
          writeFileSync(temporary, JSON.stringify({ version: 1, encrypted }), { encoding: "utf8", mode: 0o600 });
          renameSync(temporary, filePath);
          apiKey = next;
        }
        models = discovered;
        return models;
      })();
      try {
        return await pending;
      } finally {
        pending = null;
      }
    },
  };
}
