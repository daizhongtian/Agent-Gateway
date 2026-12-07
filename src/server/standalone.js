import { startStandaloneServer } from "./start-standalone.js";
import { secretProtectorFromEnvironment } from "./secret-protector.js";

let handle = null;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await handle?.close();
    if (signal) console.log(`[server] stopped after ${signal}`);
  } catch (error) {
    console.error("[server] shutdown failed", error);
    process.exitCode = 1;
  }
}

try {
  handle = await startStandaloneServer({
    apiKeySecretProtector: secretProtectorFromEnvironment(),
  });
  console.log(`[server] Agent Gateway listening on ${handle.url}`);
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
} catch (error) {
  console.error("[server] failed to start", error);
  process.exitCode = 1;
}
