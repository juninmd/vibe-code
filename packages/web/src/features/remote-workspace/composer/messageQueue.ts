import { useCallback, useEffect, useState } from "react";

export interface QueuedMessage {
  id: string;
  text: string;
}

const KEY = (sessionId: string) => `rw.queue.${sessionId}`;
const LIMIT = 20;

export function enqueue(queue: QueuedMessage[], text: string, id: string): QueuedMessage[] {
  const clean = text.trim();
  return clean ? [...queue, { id, text: clean }].slice(-LIMIT) : queue;
}
export const removeAt = (queue: QueuedMessage[], id: string) => queue.filter((m) => m.id !== id);
/** Moves one card by `delta` places (negative = earlier); stays put at the edges. */
export function move(queue: QueuedMessage[], id: string, delta: number): QueuedMessage[] {
  const from = queue.findIndex((m) => m.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= queue.length) return queue;
  const next = [...queue];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
export function toFront(queue: QueuedMessage[], id: string): QueuedMessage[] {
  const item = queue.find((m) => m.id === id);
  return item ? [item, ...removeAt(queue, id)] : queue;
}
export function parseQueue(raw: string | null): QueuedMessage[] {
  try {
    const value = JSON.parse(raw ?? "[]");
    return Array.isArray(value)
      ? value.filter((m) => typeof m?.id === "string" && typeof m?.text === "string")
      : [];
  } catch {
    return [];
  }
}

/** Messages typed while the agent works; kept per session in this browser and sent in order. */
export function useMessageQueue(sessionId: string | undefined) {
  const [queue, setQueueState] = useState<QueuedMessage[]>([]);
  useEffect(() => {
    try {
      setQueueState(sessionId ? parseQueue(localStorage.getItem(KEY(sessionId))) : []);
    } catch {
      setQueueState([]);
    }
  }, [sessionId]);
  const update = useCallback(
    (change: (current: QueuedMessage[]) => QueuedMessage[]) => {
      setQueueState((current) => {
        const next = change(current);
        try {
          if (sessionId) localStorage.setItem(KEY(sessionId), JSON.stringify(next));
        } catch {
          // The queue then only lives until the page closes.
        }
        return next;
      });
    },
    [sessionId]
  );
  return { queue, update };
}
