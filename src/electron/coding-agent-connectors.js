import { withCodexAppServer } from "./codex-app-server.js";
import { findBundledCodexRuntime } from "./codex-readiness.js";

const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60 * 1_000;
const OPENAI_SIGN_IN_HOSTS = new Set(["auth.openai.com", "chatgpt.com"]);

export const CODING_AGENT_CONNECTORS = Object.freeze({
  "chatgpt-codex": Object.freeze({
    id: "chatgpt-codex",
    label: "ChatGPT",
  }),
});

function connectorError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function browserLoginUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || !OPENAI_SIGN_IN_HOSTS.has(url.hostname) || url.username || url.password || url.port) {
    return null;
  }
  return url.href;
}

export async function connectCodingAgent(providerId, {
  resourcesPath = process.resourcesPath,
  appPath = process.cwd(),
  platform = process.platform,
  arch = process.arch,
  environment = process.env,
  findRuntime = findBundledCodexRuntime,
  spawnProcess,
  openBrowser,
  signal,
  timeoutMs = DEFAULT_LOGIN_TIMEOUT_MS,
} = {}) {
  const connector = CODING_AGENT_CONNECTORS[String(providerId ?? "").trim().toLowerCase()];
  if (!connector) {
    throw connectorError("UNSUPPORTED_CODING_AGENT", "This coding agent connector is not supported.");
  }
  if (platform !== "win32") {
    throw connectorError("UNSUPPORTED_PLATFORM", "Coding agent connection is supported on Windows only.");
  }

  const runtime = findRuntime({ resourcesPath, appPath, platform, arch });
  if (!runtime?.executablePath) {
    throw connectorError("CODEX_RUNTIME_MISSING", "The bundled Codex runtime is unavailable.");
  }

  try {
    await withCodexAppServer(runtime, async ({ request, waitForNotification }) => {
      const login = await request("account/login/start", { type: "chatgpt" });
      const url = browserLoginUrl(login?.authUrl);
      if (login?.type !== "chatgpt" || typeof login.loginId !== "string" || !login.loginId || !url) {
        throw connectorError("LOGIN_FAILED", "Codex returned an invalid ChatGPT sign-in request.");
      }
      const completion = waitForNotification("account/login/completed", (event) => event?.loginId === login.loginId);
      const [, result] = await Promise.all([Promise.resolve().then(() => openBrowser(url)), completion]);
      if (result.success !== true) throw connectorError("LOGIN_FAILED", "ChatGPT sign-in was not completed.");
    }, { environment, spawnProcess, timeoutMs, signal });
  } catch (error) {
    if (signal?.aborted) throw connectorError("LOGIN_CANCELLED", "ChatGPT sign-in was cancelled.");
    if (error?.code === "CODEX_APP_SERVER_TIMEOUT") throw connectorError("LOGIN_TIMEOUT", "ChatGPT sign-in timed out.");
    throw connectorError("LOGIN_FAILED", "ChatGPT sign-in was not completed.");
  }
  return Object.freeze({ ok: true, providerId: connector.id, providerLabel: connector.label });
}
