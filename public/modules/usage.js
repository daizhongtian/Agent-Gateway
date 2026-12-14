export function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

export function usageNumber(...values) {
  const value = firstDefined(...values);
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

export function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

export function unwrapPayload(payload) {
  if (!payload || typeof payload !== "object") return payload;
  if (payload.data !== undefined && Object.keys(payload).length <= 4) return payload.data;
  return payload;
}

export function emptyUsageSummary() {
  return {
    resetAt: null,
    updatedAt: null,
    tasks: 0,
    active: 0,
    finished: 0,
    succeeded: 0,
    reported: 0,
    input: 0,
    cached: 0,
    output: 0,
    reasoning: 0,
    total: 0,
    models: new Map(),
    credentials: new Map(),
  };
}

export function normalizedUsageAggregate(record = {}) {
  return {
    tasks: usageNumber(record.tasks),
    input: usageNumber(record.inputTokens, record.input_tokens),
    cached: usageNumber(record.cachedInputTokens, record.cached_input_tokens),
    output: usageNumber(record.outputTokens, record.output_tokens),
    reasoning: usageNumber(record.reasoningOutputTokens, record.reasoning_output_tokens),
    total: usageNumber(record.totalTokens, record.total_tokens),
  };
}

export function normalizeUsageSnapshot(payload) {
  const source = unwrapPayload(payload);
  if (!source || typeof source !== "object") return emptyUsageSummary();
  const models = new Map(asArray(source.models).map((record) => {
    const model = String(record?.model || record?.modelLabel || "Unknown");
    const aggregate = normalizedUsageAggregate(record);
    const identity = record.provider && record.modelId ? record.provider + ":" + record.modelId : model;
    const label = record.provider ? (record.provider === "claude" ? "Claude" : "Codex") + " · " + model : model;
    return [identity, { model: label, ...aggregate, tokens: aggregate.total }];
  }));
  const credentials = new Map(asArray(source.credentials).map((record) => [
    String(record?.credentialId || ""),
    normalizedUsageAggregate(record),
  ]).filter(([credentialId]) => credentialId));
  return {
    resetAt: source.resetAt || source.reset_at || null,
    updatedAt: source.updatedAt || source.updated_at || null,
    tasks: usageNumber(source.taskCount, source.task_count),
    active: usageNumber(source.activeCount, source.active_count),
    finished: usageNumber(source.finishedCount, source.finished_count),
    succeeded: usageNumber(source.completedCount, source.completed_count),
    reported: usageNumber(source.tasksWithUsage, source.tasks_with_usage),
    input: usageNumber(source.inputTokens, source.input_tokens),
    cached: usageNumber(source.cachedInputTokens, source.cached_input_tokens),
    output: usageNumber(source.outputTokens, source.output_tokens),
    reasoning: usageNumber(source.reasoningOutputTokens, source.reasoning_output_tokens),
    total: usageNumber(source.totalTokens, source.total_tokens),
    models,
    credentials,
  };
}
