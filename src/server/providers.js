import { createModelCatalog } from "./models.js";

export const DEFAULT_PROVIDER = "codex";
const providers = ["codex", "claude"];

export function normalizeProvider(value = DEFAULT_PROVIDER) {
  if (!providers.includes(value)) throw new RangeError("Unknown model provider.");
  return value;
}

export function createProviderModels() {
  const catalogs = new Map([
    ["codex", createModelCatalog()],
    ["claude", createModelCatalog([])],
  ]);
  return {
    get: (provider = DEFAULT_PROVIDER) => catalogs.get(normalizeProvider(provider)),
    resolve: (value, provider = DEFAULT_PROVIDER) => catalogs.get(normalizeProvider(provider)).resolve(value),
    list: () => [...catalogs].flatMap(([provider, catalog]) => catalog.list().map((model) => (
      provider === DEFAULT_PROVIDER ? model : { ...model, provider }
    ))),
    infer(modelId) {
      if (typeof modelId !== "string") return DEFAULT_PROVIDER;
      const matches = [...catalogs].filter(([, catalog]) => catalog.list().some(({ id }) => id === modelId));
      return matches.length === 1 ? matches[0][0] : DEFAULT_PROVIDER;
    },
  };
}
