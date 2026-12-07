import { listClaudeModels } from "../electron/claude-connection.js";
import { listCodexModels } from "../electron/codex-models.js";
import { findInstalledCodexRuntime } from "../electron/codex-readiness.js";
import { startServer } from "./app.js";
import { createProviderModels } from "./providers.js";

async function discoverCodexModels() {
  const runtime = findInstalledCodexRuntime();
  if (!runtime) throw new Error("The installed Codex runtime is unavailable.");
  return listCodexModels(runtime);
}

export async function startStandaloneServer({
  getClaudeApiKey = () => process.env.ANTHROPIC_API_KEY,
  loadCodexModels = discoverCodexModels,
  loadClaudeModels = listClaudeModels,
  logger = console,
  ...options
} = {}) {
  const providerModels = createProviderModels();
  const syncModels = async (provider, load, failureMessage) => {
    try {
      providerModels.get(provider).replace(await load());
    } catch {
      logger.warn?.(failureMessage);
    }
  };
  const claudeKey = getClaudeApiKey();
  await Promise.all([
    syncModels("codex", loadCodexModels, "[models] Codex discovery failed. Using the built-in catalog."),
    claudeKey ? syncModels("claude", () => loadClaudeModels(claudeKey),
      "[models] Claude discovery failed. Check the API key and network connection.") : undefined,
  ]);
  return startServer({ ...options, mode: "standalone", getClaudeApiKey, providerModels, logger });
}
