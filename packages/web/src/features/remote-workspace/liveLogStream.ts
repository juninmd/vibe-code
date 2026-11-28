import type { AgentLog, LogStream, WsServerMessage } from "@vibe-code/shared";
import { stripAnsi } from "../../components/code-mode/chat";

export type LiveLogKind = "stdout" | "stderr" | "system" | "stdin" | "tool";

export interface RawLogEntry {
  runId: string;
  stream: LogStream;
  content: string;
  timestamp: string;
}

export interface LiveLogLine {
  key: string;
  runId: string;
  stream: LogStream;
  kind: LiveLogKind;
  content: string;
  timestamp: string;
}

export const MAX_LIVE_LOG_LINES = 2_000;

const TOOL_LINE_PATTERN =
  /^(?:\$\s+|(?:Reading|Writing|Editing|Deleting|Moving|Listing|Searching|Fetching)\s+|(?:Running|Git):|(?:File saved|Command output:|Command completed|Command exited with code|Read \d+ non-empty lines?|Found \d+ match|Fetched \d+ non-empty lines?))/;

/** Classify a log line for monospace terminal coloring. */
export function classifyLogKind(stream: LogStream, content: string): LiveLogKind {
  if (stream === "stderr") return "stderr";
  if (stream === "stdin") return "stdin";
  if (stream === "system" || stream === "review") return "system";
  const trimmed = content.trim();
  if (TOOL_LINE_PATTERN.test(trimmed)) return "tool";
  return "stdout";
}

/** Format an ISO timestamp as HH:MM:SS, or empty string if invalid. */
export function formatLogTimestamp(iso: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function entryFingerprint(entry: RawLogEntry): string {
  return `${entry.runId}\0${entry.stream}\0${entry.timestamp}\0${entry.content}`;
}

function toTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function summarizeToolParameters(parameters?: Record<string, unknown>): string {
  if (!parameters) return "";
  const direct =
    parameters.command ??
    parameters.filePath ??
    parameters.path ??
    parameters.pattern ??
    parameters.url;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  return "";
}

/** Extract live log entries from a WebSocket server message for a specific task. */
export function rawEntriesFromWsMessage(msg: WsServerMessage, taskId: string): RawLogEntry[] {
  if (!taskId) return [];
  if (msg.type === "agent_log" && msg.taskId === taskId) {
    return [
      {
        runId: msg.runId,
        stream: msg.stream,
        content: msg.content,
        timestamp: msg.timestamp,
      },
    ];
  }
  if (msg.type === "agent_logs_batch" && msg.taskId === taskId) {
    return msg.logs.map((log) => ({
      runId: log.runId,
      stream: log.stream,
      content: log.content,
      timestamp: log.timestamp,
    }));
  }
  if (msg.type === "agent_tool_use" && msg.taskId === taskId) {
    const detail = summarizeToolParameters(msg.parameters);
    const content = detail ? `$ ${msg.toolName}: ${detail}` : `$ ${msg.toolName}`;
    return [
      {
        runId: msg.runId,
        stream: "stdout",
        content,
        timestamp: msg.timestamp,
      },
    ];
  }
  if (msg.type === "agent_tool_result" && msg.taskId === taskId) {
    const trimmed = msg.output.trim();
    if (!trimmed) return [];
    return [
      {
        runId: msg.runId,
        stream: msg.status === "error" ? "stderr" : "stdout",
        content: trimmed,
        timestamp: msg.timestamp,
      },
    ];
  }
  return [];
}

/** Merge persisted `/api/runs/:id/logs` entries with live WS entries, deduplicating overlap. */
export function mergeRawLogEntries(
  persisted: ReadonlyArray<AgentLog | RawLogEntry>,
  streamed: ReadonlyArray<RawLogEntry>,
  maxEntries = MAX_LIVE_LOG_LINES
): RawLogEntry[] {
  const persistedCounts = new Map<string, number>();
  const combined: Array<{ entry: RawLogEntry; index: number; ts: number }> = [];

  const add = (entry: RawLogEntry) => {
    combined.push({ entry, index: combined.length, ts: toTimestampMs(entry.timestamp) });
  };

  for (const item of persisted) {
    const fingerprint = entryFingerprint(item);
    persistedCounts.set(fingerprint, (persistedCounts.get(fingerprint) ?? 0) + 1);
    add({
      runId: item.runId,
      stream: item.stream,
      content: item.content,
      timestamp: item.timestamp,
    });
  }
  for (const item of streamed) {
    const fingerprint = entryFingerprint(item);
    const remaining = persistedCounts.get(fingerprint) ?? 0;
    if (remaining > 0) {
      persistedCounts.set(fingerprint, remaining - 1);
    } else {
      add(item);
    }
  }

  combined.sort((a, b) => a.ts - b.ts || a.index - b.index);
  const sliced =
    combined.length > maxEntries ? combined.slice(combined.length - maxEntries) : combined;
  return sliced.map((item) => item.entry);
}

/** Expand raw log entries into displayable, ANSI-free terminal lines. */
export function buildLiveLogLines(
  entries: ReadonlyArray<RawLogEntry>,
  maxLines = MAX_LIVE_LOG_LINES
): LiveLogLine[] {
  const lines: LiveLogLine[] = [];
  for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    const entry = entries[entryIndex];
    const clean = stripAnsi(entry.content ?? "");
    if (!clean.trim()) continue;
    const parts = clean.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < parts.length; lineIndex++) {
      const content = parts[lineIndex].replace(/\s+$/, "");
      if (!content.trim()) continue;
      lines.push({
        key: `${entry.runId}-${entry.timestamp}-${entryIndex}-${lineIndex}`,
        runId: entry.runId,
        stream: entry.stream,
        kind: classifyLogKind(entry.stream, content),
        content,
        timestamp: entry.timestamp,
      });
    }
  }
  return lines.length > maxLines ? lines.slice(lines.length - maxLines) : lines;
}

/** Format terminal lines as plain text for clipboard copy. */
export function formatLiveLogsForCopy(lines: ReadonlyArray<LiveLogLine>): string {
  return lines
    .map((line) => {
      const time = formatLogTimestamp(line.timestamp);
      return time
        ? `[${time}] [${line.stream}] ${line.content}`
        : `[${line.stream}] ${line.content}`;
    })
    .join("\n");
}

/** Default to live execution output unless an interactive PTY is already running. */
export function resolveDefaultTerminalMode(options: { ptyLive: boolean }): "live" | "pty" {
  return options.ptyLive ? "pty" : "live";
}
