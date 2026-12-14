import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import lockfile from "proper-lockfile";
import { writeJson } from "./store-json.js";

const STORE_VERSION = 1;
const DEFAULT_LOCK_STALE_MS = 30_000;
const FINISHED_STATUSES = new Set(["completed", "failed", "cancelled"]);
const PENDING_FILE = /^[a-f0-9]{64}\.json$/;

function now() {
  return new Date().toISOString();
}

function counter(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function usageFrom(task) {
  const source = task?.usage && typeof task.usage === "object" ? task.usage : {};
  const inputTokens = counter(source.input_tokens ?? source.inputTokens ?? source.input);
  const cachedInputTokens = counter(source.cached_input_tokens ?? source.cachedInputTokens ?? source.cached);
  const outputTokens = counter(source.output_tokens ?? source.outputTokens ?? source.output);
  const reasoningOutputTokens = counter(source.reasoning_output_tokens ?? source.reasoningOutputTokens ?? source.reasoning);
  const reported = [
    "input_tokens", "inputTokens", "input",
    "cached_input_tokens", "cachedInputTokens", "cached",
    "output_tokens", "outputTokens", "output",
    "reasoning_output_tokens", "reasoningOutputTokens", "reasoning",
  ].some((key) => Object.prototype.hasOwnProperty.call(source, key));
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens: inputTokens + outputTokens,
    reported,
  };
}

function emptyState(generation = randomUUID(), timestamp = now()) {
  return {
    version: STORE_VERSION,
    generation,
    resetAt: timestamp,
    updatedAt: timestamp,
    taskCount: 0,
    completedCount: 0,
    failedCount: 0,
    cancelledCount: 0,
    tasksWithUsage: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
    totalTokens: 0,
    models: {},
    credentials: {},
  };
}

function aggregateRecord(value = {}) {
  return {
    tasks: counter(value.tasks),
    inputTokens: counter(value.inputTokens),
    cachedInputTokens: counter(value.cachedInputTokens),
    outputTokens: counter(value.outputTokens),
    reasoningOutputTokens: counter(value.reasoningOutputTokens),
    totalTokens: counter(value.totalTokens),
  };
}

function modelRecord(value) {
  const count = aggregateRecord(value);
  if (!value?.modelId || !value.provider || typeof value.modelLabel !== "string") return count;
  return { ...count, provider: value.provider, modelId: value.modelId, modelLabel: value.modelLabel };
}

function aggregateMap(value, normalize = aggregateRecord) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([key, record]) => [key, normalize(record)]));
}

function storedState(value) {
  if (!value || typeof value !== "object" || value.version !== STORE_VERSION) {
    throw new Error("The usage store has an unsupported format.");
  }
  if (typeof value.generation !== "string" || !value.generation) throw new Error("The usage store generation is invalid.");
  if (Number.isNaN(Date.parse(value.resetAt)) || Number.isNaN(Date.parse(value.updatedAt))) {
    throw new Error("The usage store timestamp is invalid.");
  }
  const pendingApplied = Array.isArray(value.pendingApplied)
    ? value.pendingApplied.filter((name) => typeof name === "string" && PENDING_FILE.test(name))
    : [];
  return {
    version: STORE_VERSION,
    generation: value.generation,
    resetAt: value.resetAt,
    updatedAt: value.updatedAt,
    taskCount: counter(value.taskCount),
    completedCount: counter(value.completedCount),
    failedCount: counter(value.failedCount),
    cancelledCount: counter(value.cancelledCount),
    tasksWithUsage: counter(value.tasksWithUsage),
    inputTokens: counter(value.inputTokens),
    cachedInputTokens: counter(value.cachedInputTokens),
    outputTokens: counter(value.outputTokens),
    reasoningOutputTokens: counter(value.reasoningOutputTokens),
    totalTokens: counter(value.totalTokens),
    models: aggregateMap(value.models, modelRecord),
    credentials: aggregateMap(value.credentials),
    ...(pendingApplied.length ? { pendingApplied } : {}),
  };
}

export function normalizeStoredUsageState(value) {
  return storedState(value);
}

function modelFrom(task, fallback = "") {
  const modelLabel = String(task?.modelLabel || task?.model || fallback).trim();
  // Preserve old aggregates which contain only a display name. Guessing their
  // provider could merge unrelated models.
  if (!task?.model || !task.provider) return { modelKey: modelLabel };
  return {
    modelKey: task.provider + ":" + task.model,
    identity: { provider: task.provider, modelId: task.model, modelLabel },
  };
}

function addModelTask(record) {
  const target = aggregateRecord(record);
  target.tasks += 1;
  return target;
}

function addUsage(record, usage, { incrementTasks = true } = {}) {
  const target = aggregateRecord(record);
  if (incrementTasks) target.tasks += 1;
  target.inputTokens += usage.inputTokens;
  target.cachedInputTokens += usage.cachedInputTokens;
  target.outputTokens += usage.outputTokens;
  target.reasoningOutputTokens += usage.reasoningOutputTokens;
  target.totalTokens += usage.totalTokens;
  return target;
}

function copyState(state) {
  return { ...state, updatedAt: now(), models: { ...state.models }, credentials: { ...state.credentials } };
}

function applyChange(state, change) {
  if (change.kind === "created") {
    state.taskCount += 1;
    if (change.modelKey) {
      state.models[change.modelKey] = { ...addModelTask(state.models[change.modelKey]), ...change.identity };
    }
    return;
  }
  if (change.status === "completed") state.completedCount += 1;
  else if (change.status === "failed") state.failedCount += 1;
  else state.cancelledCount += 1;
  const { usage, modelKey, credentialId } = change;
  state.models[modelKey] = {
    ...addUsage(state.models[modelKey], usage, { incrementTasks: change.incrementModelTasks }),
    ...change.identity,
  };
  if (credentialId) state.credentials[credentialId] = addUsage(state.credentials[credentialId], usage);
  if (usage.reported) {
    state.tasksWithUsage += 1;
    state.inputTokens += usage.inputTokens;
    state.cachedInputTokens += usage.cachedInputTokens;
    state.outputTokens += usage.outputTokens;
    state.reasoningOutputTokens += usage.reasoningOutputTokens;
    state.totalTokens += usage.totalTokens;
  }
}

function pendingFileName(change, taskId) {
  const identity = JSON.stringify([change.generation, taskId ?? randomUUID(), change.kind]);
  return `${createHash("sha256").update(identity).digest("hex")}.json`;
}

export class UsageStore {
  constructor(options = {}) {
    this.filePath = options.filePath ? path.resolve(options.filePath) : null;
    this.pendingPath = this.filePath ? `${this.filePath}.pending` : null;
    this.lockStaleMs = Number.isFinite(options.lockStaleMs)
      ? Math.max(5_000, Number(options.lockStaleMs))
      : DEFAULT_LOCK_STALE_MS;
    // Writers can agree on the first generation even before the file exists.
    this.state = emptyState(this.filePath ? "initial" : undefined);
    this.inactiveCredentials = options.inactiveCredentials;
    this.#load();
    this.#pruneInactive();
  }

  #load() {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      this.state = normalizeStoredUsageState(JSON.parse(readFileSync(this.filePath, "utf8")));
    } catch (error) {
      throw new Error(`Usage statistics could not be read: ${error instanceof Error ? error.message : "invalid JSON"}`);
    }
  }

  #inactive() {
    return this.inactiveCredentials?.(Object.keys(this.state.credentials)) ?? [];
  }

  #pruneInactive() {
    const inactive = this.#inactive();
    if (!inactive.length) return inactive;
    try {
      this.#withWriteLock(() => {
        const next = copyState(this.state);
        for (const id of this.#inactive()) delete next.credentials[id];
        this.#persist(next);
        this.state = next;
      });
    } catch {
      // Snapshot filtering keeps stale rows hidden until a subsequent retry.
      return inactive;
    }
    return [];
  }

  #apply(state, change) {
    const id = change.credentialId;
    const inactive = id && this.inactiveCredentials?.([id])?.length;
    applyChange(state, inactive ? { ...change, credentialId: null } : change);
  }

  #persist(state) {
    if (this.filePath) writeJson(this.filePath, state);
  }

  #pendingFiles() {
    if (!this.pendingPath || !existsSync(this.pendingPath)) return [];
    return readdirSync(this.pendingPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && PENDING_FILE.test(entry.name))
      .map((entry) => entry.name);
  }

  #recoverPending() {
    const files = this.#pendingFiles();
    const recovered = new Set(this.state.pendingApplied);
    if (!files.length) {
      delete this.state.pendingApplied;
      return recovered;
    }
    const next = copyState(this.state);
    const applied = new Set();
    const acknowledged = [];
    let updated = false;
    for (const name of files) {
      const file = path.join(this.pendingPath, name);
      if (recovered.has(name)) {
        applied.add(name);
      } else {
        let change;
        try {
          change = JSON.parse(readFileSync(file, "utf8"));
        } catch {
          // Leave unreadable entries in place and recover the other tasks.
          continue;
        }
        if (change?.generation === next.generation) {
          this.#apply(next, change);
          applied.add(name);
          recovered.add(name);
          updated = true;
        }
      }
      acknowledged.push(name);
    }
    // Commit the counters and replay IDs together before acknowledging the pending files.
    if (updated) {
      next.pendingApplied = [...applied];
      this.#persist(next);
      this.state = next;
    }
    for (const name of acknowledged) {
      try {
        rmSync(path.join(this.pendingPath, name), { force: true });
        applied.delete(name);
      } catch {
        // Keep the replay ID until the file can be removed.
      }
    }
    if (applied.size) this.state.pendingApplied = [...applied];
    else delete this.state.pendingApplied;
    return recovered;
  }

  #record(change, taskId) {
    let committed = false;
    try {
      return this.#withWriteLock((recovered) => {
        change.generation ??= this.state.generation;
        if (change.generation !== this.state.generation) return false;
        if (recovered?.size && recovered.has(pendingFileName(change, taskId))) {
          committed = true;
          return true;
        }
        const next = copyState(this.state);
        this.#apply(next, change);
        this.#persist(next);
        this.state = next;
        committed = true;
        return true;
      });
    } catch (error) {
      if (committed) return true;
      if (!this.pendingPath) throw error;
      change.generation ??= this.generation;
      writeJson(path.join(this.pendingPath, pendingFileName(change, taskId)), change);
      return true;
    }
  }

  #withWriteLock(callback) {
    if (!this.filePath) return callback();
    mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    let release;
    try {
      release = lockfile.lockSync(this.filePath, {
        realpath: false,
        stale: this.lockStaleMs,
        update: Math.max(1_000, Math.floor(this.lockStaleMs / 3)),
        retries: 0,
      });
    } catch (error) {
      if (error?.code === "ELOCKED") throw new Error("The usage store is busy; try again.");
      throw error;
    }
    try {
      this.#load();
      return callback(this.#recoverPending());
    } finally {
      release();
    }
  }

  get generation() {
    this.#load();
    return this.state.generation;
  }

  recordCreated(task) {
    const change = { kind: "created", ...modelFrom(task) };
    this.#record(change, task?.id);
    if (task && typeof task === "object" && change.modelKey) task.usageModelRecorded = true;
    return change.generation;
  }

  recordFinished(task, generation) {
    if (!generation || !FINISHED_STATUSES.has(task?.status)) return false;
    return this.#record({
      generation,
      kind: "finished",
      status: task.status,
      ...modelFrom(task, "Unknown"),
      incrementModelTasks: task.usageModelRecorded !== true,
      credentialId: task.credentialId,
      usage: usageFrom(task),
    }, task.id);
  }

  snapshot(options = {}) {
    this.#load();
    try {
      if (this.#pendingFiles().length) this.#withWriteLock(() => {});
    } catch {
      // Another writer may still hold the lock. The next read or write can retry.
    }
    return this.#snapshot(options, new Set(this.#pruneInactive()));
  }

  #snapshot(options = {}, inactive = new Set()) {
    const finishedCount = this.state.completedCount + this.state.failedCount + this.state.cancelledCount;
    return {
      resetAt: this.state.resetAt,
      updatedAt: this.state.updatedAt,
      taskCount: this.state.taskCount,
      activeCount: counter(options.activeCount),
      finishedCount,
      completedCount: this.state.completedCount,
      failedCount: this.state.failedCount,
      cancelledCount: this.state.cancelledCount,
      tasksWithUsage: this.state.tasksWithUsage,
      inputTokens: this.state.inputTokens,
      cachedInputTokens: this.state.cachedInputTokens,
      outputTokens: this.state.outputTokens,
      reasoningOutputTokens: this.state.reasoningOutputTokens,
      totalTokens: this.state.totalTokens,
      models: Object.entries(this.state.models).map(([key, record]) => ({
        ...modelRecord(record), model: record.modelLabel || key,
      })),
      credentials: Object.entries(this.state.credentials)
        .filter(([id]) => !inactive.has(id))
        .map(([credentialId, record]) => ({ credentialId, ...aggregateRecord(record) })),
    };
  }

  deleteCredential(credentialId) {
    if (typeof credentialId !== "string" || !credentialId) return false;
    return this.#withWriteLock(() => {
      if (!Object.prototype.hasOwnProperty.call(this.state.credentials, credentialId)) return false;
      const credentials = { ...this.state.credentials };
      delete credentials[credentialId];
      const next = {
        ...this.state,
        credentials,
        updatedAt: now(),
      };
      this.#persist(next);
      this.state = next;
      return true;
    });
  }

  reset() {
    return this.#withWriteLock(() => {
      const next = emptyState();
      this.#persist(next);
      this.state = next;
      return this.#snapshot();
    });
  }
}
