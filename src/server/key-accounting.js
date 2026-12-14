import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { usageTokens } from "./api-key-store.js";
import { writeJson } from "./store-json.js";

const RESERVATION = /^reservation_[a-f0-9-]{36}$/;

// A reserved task can settle only once. The key store atomically removes the
// reservation with the debit, so replay after a crash or by another process is safe.
export class KeyAccounting {
  constructor(store) {
    this.store = store;
    this.directory = store.filePath ? store.filePath + ".pending" : null;
    this.memory = new Map();
  }

  settle(id, usage, reservationId) {
    if (!id) return;
    try {
      this.store.recordTokens(id, usage, reservationId);
    } catch (error) {
      // Never retain prompts, completions or credentials in the retry queue.
      const entry = { id, reservationId, tokens: usageTokens(usage) };
      this.memory.set(reservationId, entry);
      if (this.directory && RESERVATION.test(reservationId)) {
        writeJson(path.join(this.directory, reservationId + ".json"), entry);
        this.memory.delete(reservationId);
      }
      throw error;
    }
  }

  flush() {
    for (const [reservationId, entry] of this.memory) {
      this.store.recordTokens(entry.id, { input_tokens: entry.tokens }, reservationId);
      this.memory.delete(reservationId);
    }
    if (!this.directory || !existsSync(this.directory)) return;
    for (const item of readdirSync(this.directory, { withFileTypes: true })) {
      const reservationId = item.name.slice(0, -5);
      if (!item.isFile() || !item.name.endsWith(".json") || !RESERVATION.test(reservationId)) continue;
      const file = path.join(this.directory, item.name);
      let entry;
      try {
        entry = JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT") continue; // Already recovered by another process.
        throw error;
      }
      if (entry?.reservationId !== reservationId || typeof entry.id !== "string" || !entry.id.startsWith("key_")
        || !Number.isSafeInteger(entry.tokens) || entry.tokens < 0) {
        throw new Error("Invalid pending Gateway Key accounting entry.");
      }
      this.store.recordTokens(entry.id, { input_tokens: entry.tokens }, reservationId);
      rmSync(file, { force: true });
    }
  }
}
