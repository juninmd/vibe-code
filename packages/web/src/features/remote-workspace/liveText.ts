import type { WsServerMessage } from "@vibe-code/shared";
import type { Message } from "./model";

export interface LivePart {
  runId: string;
  partId: string;
  kind: "text" | "reasoning";
  /** The whole part so far: the server sends snapshots, so a lost message heals on the next. */
  text: string;
  done: boolean;
}

/** Parts kept per session; the oldest go first so a long run cannot grow this without bound. */
const MAX_LIVE_PARTS = 24;

/** Fold one `agent_live_text` message into the parts held for `taskId`. */
export function applyLiveText(
  parts: ReadonlyMap<string, LivePart>,
  msg: WsServerMessage,
  taskId: string
): ReadonlyMap<string, LivePart> {
  if (msg.type !== "agent_live_text" || msg.taskId !== taskId) return parts;
  const next = new Map(parts);
  // Re-insert so the map stays ordered by last update, which is when the part last moved.
  next.delete(msg.partId);
  next.set(msg.partId, {
    runId: msg.runId,
    partId: msg.partId,
    kind: msg.partType,
    text: msg.text,
    done: msg.done,
  });
  while (next.size > MAX_LIVE_PARTS) {
    const oldest = next.keys().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  return next;
}

const norm = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Live replies after the persisted ones. A finished part stays until the log carries its text,
 * so the reply never blinks out between the stream and the next history fetch.
 */
export function withLiveParts(
  messages: Message[],
  parts: ReadonlyMap<string, LivePart>,
  working: boolean
): Message[] {
  if (parts.size === 0) return messages;
  // Only the current turn's replies can hold a finished part; an earlier "Pronto." must not hide it.
  const lastUser = messages.map((message) => message.role).lastIndexOf("user");
  const saved = messages
    .slice(lastUser + 1)
    .filter((message) => message.role === "assistant")
    .map((message) => norm(message.text));
  const live: Message[] = [];
  for (const part of parts.values()) {
    const text = norm(part.text);
    if (!text) continue;
    // Reasoning is never persisted, so it goes when it ends or the session stops working.
    if (part.kind === "reasoning" && (part.done || !working)) continue;
    // Once idle, an unfinished part belongs to an aborted turn; a finished one waits for the log.
    if (!working && !part.done) continue;
    // A partial cannot be in the log yet, and a short one would match any earlier reply.
    if (part.kind === "text" && part.done && saved.some((entry) => entry.includes(text))) continue;
    live.push({
      id: `live-${part.partId}`,
      role: "assistant",
      text: part.text,
      runId: part.runId,
      reasoning: part.kind === "reasoning",
    });
  }
  return live.length ? [...messages, ...live] : messages;
}
