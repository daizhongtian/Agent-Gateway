import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";

const PROJECT_TOOLS = ["Read", "Glob", "Grep"];

function insideProject(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function projectReadHook(root) {
  return async ({ tool_name: tool, tool_input: input }) => {
    const deny = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "Read-only access is limited to the selected project.",
      },
    };
    if (!PROJECT_TOOLS.includes(tool) || !input || typeof input !== "object") return deny;
    const supplied = tool === "Read" ? input.file_path : (input.path ?? root);
    if (typeof supplied !== "string" || !supplied || path.isAbsolute(supplied) && supplied.startsWith("\\\\")) return deny;
    if (tool === "Glob" && (typeof input.pattern !== "string" || path.isAbsolute(input.pattern)
      || input.pattern.split(/[\\/]/).includes(".."))) return deny;
    const candidate = path.resolve(root, supplied);
    if (!insideProject(root, candidate)) return deny;
    try {
      return insideProject(root, await realpath(candidate)) ? {} : deny;
    } catch {
      return deny;
    }
  };
}

function usageForGateway(usage) {
  const cached = usage.cache_read_input_tokens ?? 0;
  return {
    input_tokens: (usage.input_tokens ?? 0) + cached + (usage.cache_creation_input_tokens ?? 0),
    cached_input_tokens: cached,
    output_tokens: usage.output_tokens ?? 0,
    reasoning_output_tokens: 0,
  };
}

function packagedExecutable() {
  if (!process.resourcesPath || process.platform !== "win32") return null;
  const file = path.join(process.resourcesPath, "app.asar.unpacked", "node_modules", "@anthropic-ai",
    `claude-agent-sdk-win32-${process.arch}`, "claude.exe");
  return existsSync(file) ? file : null;
}

export async function executeClaudeTask(task, {
  loadSdk = () => import("@anthropic-ai/claude-agent-sdk"),
  environment = process.env,
  abortController = new AbortController(),
  emit = () => {},
} = {}) {
  if (!environment.ANTHROPIC_API_KEY) throw new Error("Claude API key missing.");
  if (task.permission !== "read-only") throw new Error("Claude tasks require read-only access.");
  const { query } = await loadSdk();
  const root = await realpath(task.projectPath);
  const executable = packagedExecutable();
  const stream = query({
    prompt: task.prompt,
    options: {
      cwd: root,
      model: task.model,
      abortController,
      env: environment,
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
      ...(task.outputSchema ? { outputFormat: { type: "json_schema", schema: task.outputSchema } } : {}),
      tools: task.projectless ? [] : PROJECT_TOOLS,
      hooks: { PreToolUse: [{ hooks: [projectReadHook(root)] }] },
      settingSources: [],
      strictMcpConfig: true,
      permissionMode: "dontAsk",
      persistSession: false,
      includePartialMessages: true,
      maxTurns: task.projectless ? 1 : 8,
    },
  });
  let finalResult;
  let threadId = null;
  let itemId = "claude-message-0";
  let messages = 0;
  const sdkEvent = (event) => emit({ kind: "sdk", event });
  sdkEvent({ type: "turn.started" });
  for await (const message of stream) {
    if (message.type === "system" && message.subtype === "init") {
      threadId = message.session_id;
      sdkEvent({ type: "thread.started", thread_id: threadId });
    } else if (message.type === "stream_event") {
      const event = message.event;
      if (event?.type === "message_start") itemId = `claude-message-${++messages}`;
      if (!task.outputSchema && event?.type === "content_block_delta" && event.delta?.type === "text_delta") {
        sdkEvent({ type: "item.delta", item: { id: itemId, type: "agent_message" }, delta: event.delta.text });
      }
    } else if (message.type === "result") {
      finalResult = message;
    }
  }
  const succeeded = finalResult?.subtype === "success" && !finalResult.is_error;
  const usage = finalResult?.usage ? usageForGateway(finalResult.usage) : null;
  if (succeeded || usage) sdkEvent({ type: succeeded ? "turn.completed" : "turn.failed", usage });
  abortController.signal.throwIfAborted();
  if (!succeeded) {
    throw new Error(finalResult?.errors?.join(" ") || finalResult?.result || "Claude task failed.");
  }
  return {
    content: finalResult.structured_output === undefined
      ? finalResult.result ?? ""
      : JSON.stringify(finalResult.structured_output),
    threadId: threadId ?? finalResult.session_id ?? null,
    usage,
  };
}

export function publicClaudeError(error) {
  const message = error?.message ?? "";
  if (/401|unauthori[sz]ed|authentication|api key|login/i.test(message)) {
    return { code: "CLAUDE_AUTH_FAILED", message: "Claude authentication failed. Check the Claude Console API key." };
  }
  if (/429|rate.?limit/i.test(message)) {
    return { code: "CLAUDE_RATE_LIMITED", message: "Claude usage is temporarily limited." };
  }
  if (/network|timed? out|ECONN|ENET|dns|certificate|tls/i.test(message)) {
    return { code: "CLAUDE_NETWORK_FAILED", message: "Claude could not reach the model service." };
  }
  if (/model.*(?:not found|unsupported|unavailable)|invalid.*model/i.test(message)) {
    return { code: "CLAUDE_MODEL_UNAVAILABLE", message: "The selected Claude model is unavailable for this account." };
  }
  return { code: "CLAUDE_RUN_FAILED", message: "Claude could not complete this task." };
}
