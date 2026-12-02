// Inspired by T3 Code adapter::abortDescendants

import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";

export const ABORT_TREE_TIMEOUT_MS = 10_000;
export const ABORT_TREE_CONCURRENCY = 8;

export interface AbortSessionTreeOptions {
  timeoutMs?: number;
  concurrency?: number;
}

export interface AbortSessionTreeResult {
  aborted: string[];
  failed: string[];
  timedOut: boolean;
}

function isNotFoundError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === "object") {
    const record = error as { name?: unknown; status?: unknown; statusCode?: unknown };
    if (record.status === 404 || record.statusCode === 404) return true;
    if (typeof record.name === "string" && /notfound/i.test(record.name)) return true;
  }
  try {
    return /not ?found/i.test(typeof error === "string" ? error : JSON.stringify(error));
  } catch {
    return false;
  }
}

/** Simple counting semaphore so wide subagent trees bound concurrent SDK calls. */
class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

/**
 * Aborts `rootSessionId` and recursively walks `client.session.children({ sessionID })` to abort
 * every spawned descendant subagent session. Cycle-guarded, concurrency-bounded, tolerates
 * NotFound/missing methods, and bounded by a deadline so teardown can never hang.
 */
export async function abortSessionTree(
  client: OpencodeClient,
  rootSessionId: string,
  options: AbortSessionTreeOptions = {}
): Promise<AbortSessionTreeResult> {
  const timeoutMs = options.timeoutMs ?? ABORT_TREE_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency ?? ABORT_TREE_CONCURRENCY);
  const semaphore = new Semaphore(concurrency);
  const visited = new Set<string>([rootSessionId]);
  const aborted: string[] = [];
  const failed: string[] = [];
  let expired = false;

  const abortOne = async (sessionID: string): Promise<void> => {
    if (expired || typeof client.session?.abort !== "function") return;
    try {
      const response = (await semaphore.run(() => client.session.abort({ sessionID }))) as
        | { error?: unknown }
        | undefined;
      if (response?.error) {
        if (!isNotFoundError(response.error)) failed.push(sessionID);
      } else {
        aborted.push(sessionID);
      }
    } catch (error) {
      if (!isNotFoundError(error)) failed.push(sessionID);
    }
  };

  const listChildren = async (sessionID: string): Promise<string[]> => {
    if (expired || typeof client.session?.children !== "function") return [];
    try {
      const response = (await semaphore.run(() => client.session.children({ sessionID }))) as
        | { error?: unknown; data?: Array<{ id?: unknown }> }
        | undefined;
      if (response?.error || !Array.isArray(response?.data)) return [];
      const fresh: string[] = [];
      for (const child of response.data) {
        if (typeof child?.id !== "string" || !child.id || visited.has(child.id)) continue;
        visited.add(child.id);
        fresh.push(child.id);
      }
      return fresh;
    } catch {
      return [];
    }
  };

  const visit = async (sessionID: string): Promise<void> => {
    if (expired) return;
    const [, children] = await Promise.all([abortOne(sessionID), listChildren(sessionID)]);
    if (expired || children.length === 0) return;
    await Promise.all(children.map((childId) => visit(childId)));
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = visit(rootSessionId);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    await work;
    return { aborted, failed, timedOut: false };
  }

  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve("timeout");
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    const outcome = await Promise.race([work.then(() => "done" as const), timeout]);
    return { aborted, failed, timedOut: outcome === "timeout" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
