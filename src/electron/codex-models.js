import { normalizeEffort } from "../runner/protocol.js";
import { withCodexAppServer } from "./codex-app-server.js";

function reasoningEffort(value) {
  if (typeof value !== "string") return null;
  try {
    return normalizeEffort(value);
  } catch {
    return null;
  }
}

function publicModel(row) {
  if (!row || row.hidden || typeof row.model !== "string") return null;
  const id = row.model.trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id)) return null;

  const efforts = Array.isArray(row.supportedReasoningEfforts)
    ? [...new Set(row.supportedReasoningEfforts.map((entry) => reasoningEffort(entry?.reasoningEffort)).filter(Boolean))]
    : [];
  const preferredEffort = reasoningEffort(row.defaultReasoningEffort);
  if (preferredEffort && !efforts.length) efforts.push(preferredEffort);
  if (!efforts.length) return null;
  const label = typeof row.displayName === "string"
    ? row.displayName.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 64)
    : "";

  return {
    id,
    label: label || id,
    default: row.isDefault === true,
    defaultEffort: efforts.includes(preferredEffort) ? preferredEffort : efforts[0],
    efforts,
  };
}

async function readModels({ request }) {
  const models = new Map();
  const cursors = new Set();
  let cursor;
  do {
    const { data, nextCursor } = await request("model/list", {
      limit: 100, includeHidden: false, ...(cursor ? { cursor } : {}),
    });
    if (!Array.isArray(data)) throw new Error("Codex returned an invalid model catalog.");
    for (const row of data) {
      const model = publicModel(row);
      if (model) models.set(model.id, model);
    }
    if (nextCursor && (typeof nextCursor !== "string" || cursors.has(nextCursor) || cursors.size >= 9)) {
      throw new Error("Codex returned invalid model catalog pagination.");
    }
    cursor = nextCursor;
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (!models.size) throw new Error("Codex returned no selectable models.");
  return [...models.values()];
}

async function readChatGptEmail({ request }) {
  const { account } = await request("account/read", { refreshToken: false });
  const email = account?.type === "chatgpt" && typeof account.email === "string" ? account.email : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

export function listCodexModels(runtime, options) {
  return withCodexAppServer(runtime, readModels, options);
}

export function readCodexProfile(runtime, options) {
  return withCodexAppServer(runtime, async (server) => {
    const [email, models] = await Promise.all([
      readChatGptEmail(server).catch(() => null),
      readModels(server),
    ]);
    return { email, models };
  }, options);
}
