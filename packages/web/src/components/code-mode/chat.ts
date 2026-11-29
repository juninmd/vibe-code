import type { AgentLog, TaskWithRun } from "@vibe-code/shared";

export type ChatItem =
  | { kind: "prompt"; id: string; text: string; timestamp: string; runId?: string }
  | { kind: "assistant"; id: string; text: string; timestamp: string; runId?: string }
  | { kind: "error"; id: string; text: string; timestamp: string; runId?: string }
  | { kind: "system"; id: string; text: string; timestamp: string };

// ANSI CSI escape sequences, built from a string so no literal control
// character appears in the source.
const ESC = String.fromCharCode(27);
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, "g");

/** Remove ANSI color/cursor escapes so text can be rendered as markdown. */
export function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, "");
}

const MAX_ITEMS = 500;

function toSort(timestamp: string | null | undefined): number {
  if (!timestamp) return 0;
  const value = Date.parse(timestamp);
  return Number.isNaN(value) ? 0 : value;
}

/**
 * Fold a task plus its streamed logs into an ordered chat transcript.
 *
 * Consecutive log lines of the same stream collapse into one bubble so the
 * transcript reads like a conversation instead of one bubble per stdout line.
 */
export function buildChatItems(
  task: Pick<TaskWithRun, "id" | "description" | "goal" | "createdAt" | "title">,
  logs: AgentLog[]
): ChatItem[] {
  const items: ChatItem[] = [];

  const prompt = (task.description ?? "").trim() || (task.goal ?? "").trim();
  if (prompt) {
    items.push({
      kind: "prompt",
      id: `prompt-${task.id}`,
      text: prompt,
      timestamp: task.createdAt ?? new Date(0).toISOString(),
    });
  }

  const ordered = logs
    .map((log, index) => ({ log, index, sort: toSort(log.timestamp) }))
    .sort((a, b) => a.sort - b.sort || a.index - b.index);

  const ENGINE_PREFIX = /^\[[a-z-]+\]\s+/i;
  let buffer: {
    kind: "assistant" | "error";
    lines: string[];
    timestamp: string;
    runId?: string;
  } | null = null;
  let counter = 0;

  const flush = () => {
    if (!buffer) return;
    const text = buffer.lines.join("\n").trim();
    if (text) {
      items.push({
        kind: buffer.kind,
        id: `item-${counter++}`,
        text,
        timestamp: buffer.timestamp,
        ...(buffer.runId ? { runId: buffer.runId } : {}),
      });
    }
    buffer = null;
  };

  const push = (item: ChatItem) => {
    flush();
    items.push(item);
  };

  for (const { log } of ordered) {
    const content = stripAnsi(log.content ?? "").replace(/\s+$/, "");
    if (!content.trim()) continue;

    switch (log.stream) {
      case "stdout": {
        // A bubble never spans two runs, so tool items can be matched to it by run.
        if (buffer && (buffer.kind !== "assistant" || buffer.runId !== log.runId)) flush();
        buffer ??= { kind: "assistant", lines: [], timestamp: log.timestamp, runId: log.runId };
        buffer.lines.push(content);
        break;
      }
      case "stderr": {
        if (buffer && (buffer.kind !== "error" || buffer.runId !== log.runId)) flush();
        buffer ??= { kind: "error", lines: [], timestamp: log.timestamp, runId: log.runId };
        // The engine reports a failure as a prefixed log and a bare error event: show it once.
        const bare = content.replace(ENGINE_PREFIX, "");
        if (!buffer.lines.some((line) => line.replace(ENGINE_PREFIX, "") === bare)) {
          buffer.lines.push(content);
        }
        break;
      }
      case "stdin": {
        push({
          kind: "prompt",
          id: `user-${counter++}`,
          text: content,
          timestamp: log.timestamp,
          runId: log.runId,
        });
        break;
      }
      default: {
        // system / review / stdin are discrete notices, never merged.
        push({
          kind: "system",
          id: `sys-${counter++}`,
          text: content,
          timestamp: log.timestamp,
        });
      }
    }
  }
  flush();

  return items.length > MAX_ITEMS ? items.slice(items.length - MAX_ITEMS) : items;
}

/** Fold consecutive notices for a compact expandable activity row. */
export function groupChatActivity(items: ChatItem[]): ChatItem[] {
  const grouped: ChatItem[] = [];
  for (const item of items) {
    const previous = grouped[grouped.length - 1];
    if (item.kind === "system" && previous?.kind === "system") {
      grouped[grouped.length - 1] = { ...previous, text: `${previous.text}\n${item.text}` };
    } else grouped.push(item);
  }
  return grouped;
}

/** Short human label for a session row. */
export function sessionLabel(task: Pick<TaskWithRun, "title" | "description">): string {
  const title = task.title?.trim();
  if (title) return title;
  const first = (task.description ?? "").split(/\r?\n/).find((line) => line.trim());
  return first?.trim().slice(0, 80) || "Untitled session";
}
