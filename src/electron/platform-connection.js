import { isLoopbackHost } from "../server/config.js";

export const DEFAULT_PLATFORM_URL = "https://platform.agentgatewayplatform.cc";
export const PLATFORM_PROVIDER = Object.freeze({
  id: "coding-agent-platform",
  label: "Agent Gateway Platform",
});

export function normalizePlatformUrl(value) {
  const parsed = new URL(String(value || DEFAULT_PLATFORM_URL).trim());
  const loopback = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
  if ((parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback))
    || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Platform URL must use HTTPS, except for an HTTP loopback development address.");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed.href.replace(/\/$/, "");
}

export function normalizePlatformConnection(value) {
  if (value?.scope === "official") return { scope: "official", baseUrl: DEFAULT_PLATFORM_URL };
  if (["lan", "public"].includes(value?.scope) && typeof value.baseUrl === "string" && value.baseUrl.length <= 2048) {
    try {
      const url = new URL(value.baseUrl.trim());
      if (url.protocol === "https:" && url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password) {
        return { scope: value.scope, baseUrl: url.origin };
      }
    } catch {
      // Report a form-specific error for invalid and incomplete addresses.
    }
  }
  throw Object.assign(new Error("Enter the HTTPS address of your Agent Gateway platform."), { code: "PLATFORM_ADDRESS_INVALID" });
}

export function platformHostProbeProvider(status) {
  if (!status?.online || !status.host?.openAiBaseUrl) return null;
  const baseUrl = new URL(status.host.openAiBaseUrl);
  const pathname = baseUrl.pathname.replace(/\/+$/, "");
  if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash
    || isLoopbackHost(baseUrl.hostname) || baseUrl.hostname.endsWith(".localhost") || !pathname.endsWith("/v1")) {
    throw Object.assign(new Error("The platform did not return a valid HTTPS API address ending in /v1."), {
      code: "PLATFORM_API_ADDRESS_INVALID",
    });
  }
  baseUrl.pathname = pathname;
  const lan = status.platformScope === "lan";
  return {
    ...PLATFORM_PROVIDER,
    label: status.platformScope === "official" ? PLATFORM_PROVIDER.label : "Self-hosted Platform",
    baseUrl: baseUrl.href,
    healthUrl: new URL(pathname.slice(0, -3) + "/health", baseUrl).href,
    modelsUrl: baseUrl.href + "/models",
    forcePublicDns: !lan,
    requirePublicOrigin: !lan,
  };
}
