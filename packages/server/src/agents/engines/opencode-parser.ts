import type { AgentEvent } from "../engine";
import { humanizeOpenCodeError } from "./opencode-errors";
import {
  extractApplyPatchFiles,
  isOpenCodeCommandFailed,
  isOpenCodeToolInterrupted,
  unwrapNativeReadOutput,
} from "./opencode-tool-normalizer";

// Maps raw tool names to readable labels and extracts the most useful arg
function humanizeToolCall(tool: string, input: Record<string, unknown>): string {
  const t = tool.toLowerCase();
  const path = stringifyOpenCodeValue(
    input.filePath ?? input.path ?? input.file_path ?? input.file ?? input.filename
  );
  const cmd = stringifyOpenCodeValue(input.command ?? input.cmd);
  const query = stringifyOpenCodeValue(input.query ?? input.pattern ?? input.glob ?? input.search);
  const url = stringifyOpenCodeValue(input.url);

  if (t.includes("read") || t === "view_file" || t === "cat") return `  Reading ${path || "file"}`;
  if (t.includes("write") || t.includes("create_file") || t === "touch")
    return `  Writing ${path || "file"}`;
  if (t.includes("edit") || t.includes("str_replace") || t.includes("patch"))
    return `  Editing ${path || "file"}`;
  if (t.includes("delete") || t.includes("remove_file")) return `  Deleting ${path || "file"}`;
  if (t.includes("move") || t.includes("rename")) return `  Moving ${path || "file"}`;
  if (t === "bash" || t.includes("run_command") || t.includes("execute") || t.includes("shell"))
    return `  Running: ${cmd || "(command)"}`;
  if (t.includes("list") || t.includes("ls") || t.includes("directory"))
    return `  Listing ${path || "directory"}`;
  if (t.includes("grep") || t.includes("search") || t.includes("find") || t.includes("glob"))
    return `  Searching ${query ? `"${query}"` : ""}${path ? ` in ${path}` : ""}`;
  if (t.includes("web") || t.includes("browser") || t.includes("fetch"))
    return `  Fetching ${url || "URL"}`;
  if (t.includes("git")) return `  Git: ${cmd || t}`;

  const readable = tool.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const detail = path || cmd || query || url;
  return `  ${readable}${detail ? `: ${detail}` : ""}`;
}

function humanizeToolResult(tool: string, output: unknown): string | null {
  if (output == null) return null;
  const t = tool.toLowerCase();
  const text = typeof output === "string" ? output : JSON.stringify(output);
  const lines = text.split("\n").filter((l) => l.trim()).length;
  const preview = text.slice(0, 120).replace(/\n/g, " ").trim();

  if (t === "bash" || t.includes("run_command") || t.includes("execute")) {
    if (!text.trim()) return "    Command completed with no output";
    return `    Command output: ${preview}${text.length > 120 ? ` ... (${lines} lines)` : ""}`;
  }
  if (t.includes("read") || t === "view_file") {
    return `    Read ${lines} non-empty line${lines !== 1 ? "s" : ""}`;
  }
  if (t.includes("search") || t.includes("grep") || t.includes("glob")) {
    return `    Found ${lines} match${lines !== 1 ? "es" : ""}`;
  }
  if (
    t.includes("write") ||
    t.includes("edit") ||
    t.includes("create") ||
    t.includes("str_replace")
  ) {
    return "    File saved";
  }
  if (t.includes("web") || t.includes("fetch")) {
    return `    Fetched ${lines} non-empty line${lines !== 1 ? "s" : ""}`;
  }
  if (text.length <= 80) return `    ${preview}`;
  return null;
}

export function stringifyOpenCodeValue(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Error) return v.message;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export interface OpenCodeAccumulators {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cached: number;
  input_cost: number;
  output_cost: number;
  total_cost: number;
  /** Optional part-ID set used to deduplicate repeated step-finish events. */
  seenStepIds?: Set<string>;
}

const REJECTED_BY_OPERATOR = /user rejected permission/i;

function* readJsonFrames(line: string): Generator<string> {
  // Try to extract multiple JSON objects from the line using brace counting
  let braceCount = 0;
  let inString = false;
  let escaped = false;
  let start = -1;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"' && braceCount > 0) {
      inString = true;
      continue;
    }

    if (char === "{") {
      if (braceCount === 0) start = i;
      braceCount++;
    } else if (char === "}" && braceCount > 0) {
      braceCount--;
      if (braceCount === 0 && start !== -1) {
        yield line.slice(start, i + 1);
        start = -1;
      }
    }
  }
}

export function parseOpenCodeLine(line: string, accumulators?: OpenCodeAccumulators): AgentEvent[] {
  const results: AgentEvent[] = [];

  // Skip empty lines
  const trimmed = line.trim();
  if (!trimmed) return results;

  const jsonObjects = [...readJsonFrames(line)];
  // Some versions still print operator-facing diagnostics as plain text.
  if (jsonObjects.length === 0) {
    if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      // Skip known non-content lines
      if (
        trimmed.startsWith("INFO") ||
        trimmed.startsWith("DEBUG") ||
        trimmed.startsWith("TRACE") ||
        trimmed.startsWith("WARN") ||
        trimmed.startsWith("[") ||
        trimmed.includes("model loaded") ||
        trimmed.includes("initialized")
      ) {
        return results;
      }
      results.push({ type: "log", stream: "stdout", content: trimmed });
    }
    return results;
  }

  for (const jsonStr of jsonObjects) {
    try {
      const raw = JSON.parse(jsonStr) as Record<string, unknown>;
      // OpenCode run emits sessionID on text/tool/step events as well as session events.
      // Keep processing the event so capturing the conversation never drops its text.
      const nested = (raw.part ?? raw.data ?? {}) as Record<string, unknown>;
      const embeddedSession =
        raw.sessionID ?? raw.sessionId ?? nested.sessionID ?? nested.sessionId;
      if (typeof embeddedSession === "string" && embeddedSession) {
        results.push({ type: "session", sessionId: embeddedSession });
      }

      // Handle JSON-RPC 2.0 style messages
      if (raw.jsonrpc === "2.0" && raw.method) {
        const method = String(raw.method);
        const params = (raw.params ?? {}) as Record<string, unknown>;

        if (method === "session/started" || method === "session/resumed") {
          const sessionId = String(params.sessionId ?? params.id ?? "");
          if (sessionId) {
            results.push({ type: "session", sessionId });
            results.push({
              type: "log",
              stream: "system",
              content: `[opencode] session: ${sessionId}`,
            });
          }
          continue;
        }

        if (method === "tool/use") {
          const toolName = String(params.tool ?? "unknown");
          const callId = String(params.callId ?? params.id ?? "");
          results.push({
            type: "tool_use",
            toolUse: {
              toolId: callId,
              toolName,
              parameters: (params.input ?? {}) as Record<string, unknown>,
            },
          });
          results.push({
            type: "log",
            stream: "stdout",
            content: humanizeToolCall(toolName, (params.input ?? {}) as Record<string, unknown>),
          });
          continue;
        }

        if (method === "tool/result" || method === "tool/completed") {
          const callId = String(params.callId ?? params.id ?? "");
          const output = params.output ?? params.result ?? "";
          const status = params.error ? "error" : "success";
          results.push({
            type: "tool_result",
            toolResult: { toolId: callId, output: String(output), status },
          });
          continue;
        }

        if (method === "cost" || method === "usage") {
          const costStats = params as Record<string, unknown>;
          if (costStats.total_tokens || costStats.input_tokens || costStats.output_tokens) {
            if (accumulators) {
              accumulators.total_tokens = Math.max(
                accumulators.total_tokens,
                Number(costStats.total_tokens ?? 0)
              );
              accumulators.input_tokens = Math.max(
                accumulators.input_tokens,
                Number(costStats.input_tokens ?? 0)
              );
              accumulators.output_tokens = Math.max(
                accumulators.output_tokens,
                Number(costStats.output_tokens ?? 0)
              );
              accumulators.cached = Math.max(accumulators.cached, Number(costStats.cached ?? 0));
              accumulators.input_cost = Math.max(
                accumulators.input_cost,
                Number(costStats.input ?? 0)
              );
              accumulators.output_cost = Math.max(
                accumulators.output_cost,
                Number(costStats.output ?? 0)
              );
              accumulators.total_cost = Math.max(
                accumulators.total_cost,
                Number(costStats.total ?? 0)
              );
              results.push({
                type: "cost",
                costStats: {
                  total_tokens: accumulators.total_tokens,
                  input_tokens: accumulators.input_tokens,
                  output_tokens: accumulators.output_tokens,
                  cached: accumulators.cached || undefined,
                  input: accumulators.input_cost,
                  output: accumulators.output_cost,
                  total: accumulators.total_cost,
                },
              });
            } else {
              results.push({ type: "cost", costStats: costStats as AgentEvent["costStats"] });
            }
          }
          continue;
        }

        if (method === "error" || method === "tool/error") {
          const msg = stringifyOpenCodeValue(params.message ?? params.error ?? "Unknown error");
          results.push({ type: "log", stream: "stderr", content: `[opencode] ${msg}` });
          results.push({ type: "error", content: msg });
          continue;
        }

        // Log other methods as system info
        results.push({ type: "log", stream: "system", content: `[opencode] ${method}` });
        continue;
      }

      // Handle direct message format with type field
      const eventType = String(raw.type ?? raw.event ?? "");
      const part = (raw.part ?? raw.data ?? raw.message ?? raw) as Record<string, unknown>;

      // session events
      if (eventType === "session" || part.type === "session") {
        const sessionId = String(
          raw.sessionID ?? raw.sessionId ?? part.sessionID ?? part.sessionId ?? part.id ?? ""
        );
        if (sessionId) {
          results.push({ type: "session", sessionId });
          results.push({
            type: "log",
            stream: "system",
            content: `[opencode] session: ${sessionId}`,
          });
        }
        continue;
      }

      // cost events
      if (eventType === "cost" || part.type === "cost" || raw.total_tokens) {
        const costStats = (raw.costStats ?? raw.usage ?? raw) as Record<string, unknown>;
        if (costStats.total_tokens || costStats.input_tokens || costStats.output_tokens) {
          if (accumulators) {
            accumulators.total_tokens = Math.max(
              accumulators.total_tokens,
              Number(costStats.total_tokens ?? 0)
            );
            accumulators.input_tokens = Math.max(
              accumulators.input_tokens,
              Number(costStats.input_tokens ?? 0)
            );
            accumulators.output_tokens = Math.max(
              accumulators.output_tokens,
              Number(costStats.output_tokens ?? 0)
            );
            accumulators.cached = Math.max(accumulators.cached, Number(costStats.cached ?? 0));
            accumulators.input_cost = Math.max(
              accumulators.input_cost,
              Number(costStats.input ?? 0)
            );
            accumulators.output_cost = Math.max(
              accumulators.output_cost,
              Number(costStats.output ?? 0)
            );
            accumulators.total_cost = Math.max(
              accumulators.total_cost,
              Number(costStats.total ?? 0)
            );
            results.push({
              type: "cost",
              costStats: {
                total_tokens: accumulators.total_tokens,
                input_tokens: accumulators.input_tokens,
                output_tokens: accumulators.output_tokens,
                cached: accumulators.cached || undefined,
                input: accumulators.input_cost,
                output: accumulators.output_cost,
                total: accumulators.total_cost,
              },
            });
          } else {
            results.push({ type: "cost", costStats: costStats as AgentEvent["costStats"] });
          }
        }
        continue;
      }

      // text content
      if (
        (eventType === "text" || eventType === "content" || part.type === "text") &&
        (part.text || part.content || part.message)
      ) {
        if (part.synthetic || part.ignored || raw.role === "user" || part.role === "user") continue;
        const text = String(part.text ?? part.content ?? part.message ?? "");
        if (text.trim()) {
          results.push({ type: "log", stream: "stdout", content: text });
        }
        continue;
      }

      // tool_use events
      if (
        eventType === "tool_use" ||
        eventType === "tool" ||
        part.type === "tool" ||
        part.type === "tool_use" ||
        part.type === "tool_call" ||
        part.type === "function_call"
      ) {
        const toolName = String(part.tool ?? part.name ?? part.function ?? "unknown");
        const callId = String(part.callId ?? part.callID ?? part.id ?? part.call_id ?? "");
        const state = (part.state ?? part.arguments ?? part.input ?? {}) as Record<string, unknown>;
        const status = String(part.status ?? state.status ?? "calling");
        const input = state.input ?? state.arguments ?? state ?? part;
        const output = state.output ?? part.output ?? part.result;
        const error = state.error ?? part.error;

        if (
          status === "calling" ||
          status === "pending" ||
          status === "running" ||
          !status ||
          status === "active"
        ) {
          results.push({
            type: "tool_use",
            toolUse: { toolId: callId, toolName, parameters: input as Record<string, unknown> },
          });
          const label = humanizeToolCall(toolName, input as Record<string, unknown>);
          results.push({ type: "status", content: label });
          results.push({ type: "log", stream: "stdout", content: label });
        } else if (status === "completed" || status === "success" || status === "done") {
          const metadata = (state.metadata ?? part.metadata ?? {}) as Record<string, unknown>;
          const rawExit = metadata.exitCode ?? metadata.exit;
          const exit =
            typeof rawExit === "number" && Number.isFinite(rawExit) ? rawExit : undefined;
          // OpenCode reports a shell command as completed whatever its exit code.
          const commandFailed = isOpenCodeCommandFailed(toolName, metadata);
          const inputRecord = (input ?? {}) as Record<string, unknown>;
          const patchFiles =
            toolName.toLowerCase() === "apply_patch" ? extractApplyPatchFiles(metadata) : [];
          const labelInput =
            patchFiles.length > 0 &&
            !stringifyOpenCodeValue(inputRecord.filePath ?? inputRecord.path)
              ? {
                  ...inputRecord,
                  filePath:
                    patchFiles.length === 1
                      ? patchFiles[0].path
                      : `${patchFiles[0].path} (+${patchFiles.length - 1} more)`,
                }
              : inputRecord;
          const callLabel = humanizeToolCall(toolName, labelInput);
          const label = humanizeToolResult(toolName, output);
          const rawOutput = typeof output === "string" ? output : JSON.stringify(output ?? "");
          const normalizedOutput =
            toolName.toLowerCase() === "read" && typeof output === "string"
              ? unwrapNativeReadOutput(rawOutput)
              : rawOutput;

          results.push({ type: "log", stream: "stdout", content: callLabel });
          results.push({
            type: "tool_result",
            toolResult: {
              toolId: callId,
              output: normalizedOutput,
              status: error || commandFailed ? "error" : "success",
              toolName,
              parameters: inputRecord,
              ...(exit !== undefined ? { exitCode: exit } : {}),
            },
          });
          if (label) results.push({ type: "log", stream: "stdout", content: label });

          if (commandFailed && exit !== undefined) {
            results.push({
              type: "log",
              stream: "stderr",
              content: `  Command exited with code ${exit}`,
            });
          }
        } else if (status === "failed" || status === "error" || error) {
          const metadata = (state.metadata ?? part.metadata ?? {}) as Record<string, unknown>;
          const msg = error
            ? typeof error === "string"
              ? error
              : humanizeOpenCodeError(error)
            : String(part.errorMessage ?? "Failed");
          const interrupted = isOpenCodeToolInterrupted(toolName, msg, metadata);
          const toolOutput =
            interrupted && !isOpenCodeToolInterrupted(toolName, msg) ? "Tool interrupted" : msg;
          results.push({
            type: "tool_result",
            toolResult: {
              toolId: callId,
              output: toolOutput,
              status: "error",
              toolName,
              parameters: input as Record<string, unknown>,
            },
          });
          if (REJECTED_BY_OPERATOR.test(msg)) {
            // A refusal is the operator's decision, not a harness error: keep it in the work log.
            results.push({
              type: "log",
              stream: "stdout",
              content: humanizeToolCall(toolName, input as Record<string, unknown>),
            });
            results.push({ type: "log", stream: "stdout", content: "    Recusado por você" });
          } else {
            results.push({
              type: "log",
              stream: "stderr",
              content: `  Error in ${toolName}: ${msg}`,
            });
          }
        }
        continue;
      }

      // thinking / reasoning events
      if (
        (eventType === "thinking" ||
          eventType === "reasoning" ||
          part.type === "thinking" ||
          part.type === "thought" ||
          part.type === "reasoning") &&
        (part.text || part.content || part.thought)
      ) {
        results.push({ type: "status", content: "Thinking..." });
        const thought = String(part.text ?? part.content ?? part.thought ?? "");
        if (thought.trim() && typeof part.id === "string" && part.id) {
          results.push({
            type: "live_text",
            live: {
              partId: part.id,
              partType: "reasoning",
              text: thought.slice(0, 64_000),
              done: true,
            },
          });
        } else if (thought.trim() && thought.length < 500) {
          results.push({ type: "log", stream: "stdout", content: `💭 ${thought}` });
        }
        continue;
      }

      // step events
      if (
        eventType === "step_start" ||
        eventType === "step-start" ||
        part.type === "step_start" ||
        part.type === "step-start"
      ) {
        results.push({ type: "status", content: "Working..." });
        continue;
      }
      if (
        eventType === "step_finish" ||
        eventType === "step-finish" ||
        part.type === "step_finish" ||
        part.type === "step-finish"
      ) {
        const stepId = typeof part.id === "string" && part.id ? part.id : undefined;
        if (accumulators && stepId) {
          if (!accumulators.seenStepIds) accumulators.seenStepIds = new Set<string>();
          if (accumulators.seenStepIds.has(stepId)) continue;
          accumulators.seenStepIds.add(stepId);
        }

        const tokens = (part.tokens ?? part.usage ?? raw) as {
          input?: number;
          output?: number;
          reasoning?: number;
          total?: number;
          cache?: { read?: number; write?: number };
        };
        const input = Number(tokens?.input ?? 0);
        const output = Number(tokens?.output ?? 0);
        const reasoning = Number(tokens?.reasoning ?? 0);
        const effectiveOutput = output + reasoning;
        const cacheRead = Number(tokens?.cache?.read ?? 0);
        const cacheWrite = Number(tokens?.cache?.write ?? 0);
        const total = Number(tokens?.total ?? input + effectiveOutput);

        // cost in USD for this step
        const stepCostUsd = Number(part.cost ?? 0);
        const stepCostMicro = Math.round(stepCostUsd * 1_000_000);

        // split cost proportional to input vs output tokens
        const stepTotalTokens = input + effectiveOutput;
        const inputRatio = stepTotalTokens > 0 ? input / stepTotalTokens : 0.5;
        const stepInputCost = Math.round(stepCostMicro * inputRatio);
        const stepOutputCost = stepCostMicro - stepInputCost;

        if (accumulators) {
          accumulators.input_tokens += input;
          accumulators.output_tokens += effectiveOutput;
          accumulators.total_tokens += total;
          accumulators.cached += cacheRead;
          accumulators.input_cost += stepInputCost;
          accumulators.output_cost += stepOutputCost;
          accumulators.total_cost += stepCostMicro;

          results.push({
            type: "cost",
            costStats: {
              total_tokens: accumulators.total_tokens,
              input_tokens: accumulators.input_tokens,
              output_tokens: accumulators.output_tokens,
              cached: accumulators.cached || undefined,
              input: accumulators.input_cost,
              output: accumulators.output_cost,
              total: accumulators.total_cost,
            },
          });
        } else {
          // fallback if no accumulator (e.g. standard tests)
          if (input || effectiveOutput || cacheRead || cacheWrite || total) {
            results.push({
              type: "cost",
              costStats: {
                total_tokens: total,
                input_tokens: input,
                output_tokens: effectiveOutput,
                cached: cacheRead || undefined,
                input: stepInputCost || undefined,
                output: stepOutputCost || undefined,
                total: stepCostMicro || undefined,
              },
            });
          }
        }

        if (input || effectiveOutput || cacheRead || cacheWrite || total) {
          const cacheNote =
            cacheRead || cacheWrite
              ? `  (cache r:${cacheRead.toLocaleString("en-US")} w:${cacheWrite.toLocaleString("en-US")})`
              : "";
          results.push({
            type: "log",
            stream: "system",
            content: `  tokens in:${input.toLocaleString("en-US")} out:${effectiveOutput.toLocaleString("en-US")}${cacheNote}`,
          });
        }
        continue;
      }

      // error events
      if (eventType === "error" || part.type === "error" || raw.error) {
        const msg = humanizeOpenCodeError(raw.error ?? part.error ?? part);
        results.push({ type: "log", stream: "stderr", content: msg });
        results.push({ type: "error", content: msg });
        continue;
      }

      // question / confirmation events
      if (
        eventType === "question" ||
        part.type === "question" ||
        eventType === "confirm" ||
        part.type === "confirm" ||
        part.type === "approval"
      ) {
        const msg = String(part.text ?? part.content ?? part.message ?? "Waiting for input...");
        results.push({ type: "status", content: "Awaiting input..." });
        results.push({ type: "log", stream: "stdout", content: `\n[?] ${msg}` });
        continue;
      }

      // progress / status events
      if (
        eventType === "progress" ||
        part.type === "progress" ||
        eventType === "status" ||
        part.type === "status"
      ) {
        const msg = String(part.message ?? part.text ?? part.content ?? "Working...");
        results.push({ type: "status", content: msg });
        results.push({ type: "log", stream: "system", content: `  ${msg}` });
        continue;
      }

      // message / log events
      if (eventType === "message" || eventType === "log" || part.type === "log") {
        const msg = String(part.message ?? part.text ?? part.content ?? JSON.stringify(raw));
        if (msg.trim()) {
          const stream = String(part.level ?? part.severity ?? "").toLowerCase();
          results.push({
            type: "log",
            stream: stream === "error" || stream === "warn" ? "stderr" : "stdout",
            content: msg,
          });
        }
        continue;
      }

      // unknown event — try to extract useful text
      const content = part.content ?? part.text ?? part.message ?? raw.content;
      if (typeof content === "string" && content.trim()) {
        results.push({ type: "log", stream: "stdout", content: content });
      }
    } catch {
      // Malformed or unsupported frames can be interleaved with valid events.
    }
  }
  return results;
}
