import { randomUUID } from "node:crypto";
import http from "node:http";
import { bearerToken } from "../server/auth.js";
import { isSharedModelRoute } from "./relay-agent.js";

const REQUEST_HEADERS = ["authorization", "content-type", "content-length", "accept", "openai-beta", "openai-organization", "openai-project", "x-client-request-id"];
const RESPONSE_HEADERS = ["content-type", "cache-control", "x-request-id", "www-authenticate", "x-accel-buffering", "retry-after"];

function selectedHeaders(headers, names) {
  return Object.fromEntries(names.filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]]));
}

function replyError(response, status, code, message) {
  if (response.destroyed) return;
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Request-Id": `req_${randomUUID().replaceAll("-", "")}`,
    ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
  }).end(JSON.stringify({ error: { code, message } }));
}

export function requireLocalGateway(gateway) {
  if (!gateway?.port || !gateway.apiKeyStore.gatewayStatus().enabled) {
    throw Object.assign(new Error("Enable the local Gateway before sharing."), { code: "LOCAL_GATEWAY_DISABLED" });
  }
}

export async function openModelShareProxy(gateway, { address = "127.0.0.1", port = 0, allowPeer } = {}) {
  requireLocalGateway(gateway);
  let closing;
  const server = http.createServer({ headersTimeout: 10_000 }, (request, response) => {
    if (closing) return replyError(response, 503, "sharing_disabled", "Sharing is stopped.");
    if (allowPeer && !allowPeer(request, server.address()?.port)) {
      return replyError(response, 403, "lan_access_denied", "This listener accepts requests on its local subnet.");
    }
    if (!isSharedModelRoute(request.method, request.url)) {
      return replyError(response, 404, "not_found", "This listener serves OpenAI-compatible model routes.");
    }
    const key = bearerToken(request.headers.authorization);
    try {
      if (!gateway.apiKeyStore.gatewayStatus().enabled) {
        return replyError(response, 503, "gateway_disabled", "The local Gateway is disabled.");
      }
      if (!key || !gateway.apiKeyStore.resolve(key)) {
        return replyError(response, 401, "invalid_api_key", "A valid Gateway Key is required.");
      }
    } catch {
      return replyError(response, 503, "gateway_unavailable", "Gateway Key validation is temporarily unavailable.");
    }

    const upstream = http.request({
      host: "127.0.0.1",
      port: gateway.port,
      method: request.method,
      path: request.url,
      headers: selectedHeaders(request.headers, REQUEST_HEADERS),
      timeout: 31 * 60_000,
    }, (result) => {
      if (response.destroyed) {
        result.destroy();
        return;
      }
      response.writeHead(result.statusCode, selectedHeaders(result.headers, RESPONSE_HEADERS));
      result.on("error", () => response.destroy());
      result.pipe(response);
    });
    upstream.on("timeout", () => upstream.destroy());
    upstream.on("error", () => {
      if (response.headersSent) response.destroy();
      else replyError(response, 502, "gateway_unreachable", "The local Gateway could not complete the request.");
    });
    response.once("close", () => upstream.destroy());
    request.once("error", () => upstream.destroy());
    request.pipe(upstream);
  });
  server.maxConnections = 64;

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return {
    port: server.address().port,
    close() {
      closing ??= new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
