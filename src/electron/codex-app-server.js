import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { runtimeEnvironment } from "./codex-readiness.js";

export function withCodexAppServer(runtime, operation, {
  environment = process.env,
  spawnProcess = spawn,
  timeoutMs = 12_000,
  signal,
} = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawnProcess(runtime.executablePath, ["app-server", "--listen", "stdio://"], {
      windowsHide: true,
      shell: false,
      env: runtimeEnvironment(runtime, environment),
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout });
    const requests = new Map();
    const notifications = new Set();
    let requestId = 0;
    let settled = false;
    const timer = setTimeout(() => {
      const error = new Error("Codex App Server timed out.");
      error.code = "CODEX_APP_SERVER_TIMEOUT";
      finish(error);
    }, timeoutMs);

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      lines.close();
      child.kill();
      const closed = error ?? new Error("Codex App Server was closed.");
      for (const waiter of requests.values()) waiter.reject(closed);
      for (const waiter of notifications) waiter.reject(closed);
      requests.clear();
      notifications.clear();
      if (error) reject(error);
      else resolve(result);
    }

    function abort() {
      finish(signal.reason);
    }

    function send(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    }

    function request(method, params) {
      return new Promise((resolveRequest, rejectRequest) => {
        if (settled) {
          rejectRequest(new Error("Codex App Server was closed."));
          return;
        }
        const id = ++requestId;
        requests.set(id, { resolve: resolveRequest, reject: rejectRequest });
        send({ id, method, params });
      });
    }

    function waitForNotification(method, matches) {
      return new Promise((resolveNotification, rejectNotification) => {
        if (settled) {
          rejectNotification(new Error("Codex App Server was closed."));
          return;
        }
        notifications.add({ method, matches, resolve: resolveNotification, reject: rejectNotification });
      });
    }

    signal?.addEventListener("abort", abort, { once: true });
    child.on("error", () => finish(new Error("Could not start Codex App Server.")));
    child.on("close", () => finish(new Error("Codex App Server exited before completing the request.")));
    child.stdin.on("error", () => finish(new Error("Could not write to Codex App Server.")));
    lines.on("error", () => finish(new Error("Could not read from Codex App Server.")));
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (settled || !message) return;
      if (message.method && message.id === undefined) {
        for (const waiter of notifications) {
          if (waiter.method !== message.method || !waiter.matches(message.params)) continue;
          notifications.delete(waiter);
          waiter.resolve(message.params);
        }
        return;
      }
      if (message.method) return;
      const waiter = requests.get(message.id);
      if (!waiter) return;
      requests.delete(message.id);
      if (message.error || message.result === undefined) {
        waiter.reject(new Error("Codex App Server rejected the request."));
      } else {
        waiter.resolve(message.result);
      }
    });

    request("initialize", { clientInfo: { name: "agent_gateway", version: "1" } })
      .then(() => {
        if (settled) return;
        send({ method: "initialized" });
        return operation({ request, waitForNotification });
      })
      .then((result) => finish(null, result), finish);
  });
}
