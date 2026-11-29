import { createHash } from "node:crypto";
import type { ServeHandle, ServeStarter, StartServeOptions } from "./process";

export const SERVE_IDLE_MS = 120_000;

interface Entry {
  handle: Promise<ServeHandle>;
  refs: number;
  timer?: ReturnType<typeof setTimeout>;
  dead: boolean;
}

export interface ServePool {
  start: ServeStarter;
  /** Stops every server now (shutdown, tests). */
  closeAll(): void;
  size(): number;
}

/** Same worktree, binary and environment means the same server; the env is hashed, never stored. */
function keyOf(options: StartServeOptions): string {
  const env = Object.entries(options.env)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  const digest = createHash("sha256").update(JSON.stringify(env)).digest("hex").slice(0, 16);
  return `${options.cwd}\0${options.binary}\0${digest}`;
}

/**
 * Turns a per-turn starter into one that shares a server per worktree: leases are refcounted,
 * the last release arms an idle timer, and a server that exited is replaced on the next turn.
 */
export function createServePool(start: ServeStarter, idleMs = SERVE_IDLE_MS): ServePool {
  const entries = new Map<string, Entry>();

  const drop = (key: string, entry: Entry) => {
    if (entries.get(key) === entry) entries.delete(key);
    if (entry.timer) clearTimeout(entry.timer);
    entry.dead = true;
    void entry.handle.then((handle) => handle.close()).catch(() => {});
  };

  const pooled: ServeStarter = async (options) => {
    const key = keyOf(options);
    let entry = entries.get(key);
    if (!entry || entry.dead) {
      const created: Entry = { handle: start(options), refs: 0, dead: false };
      entry = created;
      entries.set(key, created);
      created.handle.then(
        (handle) =>
          void handle.exited.then(() => {
            created.dead = true;
            if (entries.get(key) === created) entries.delete(key);
          }),
        () => {
          if (entries.get(key) === created) entries.delete(key);
        }
      );
    }
    const mine = entry;
    if (mine.timer) clearTimeout(mine.timer);
    mine.timer = undefined;
    mine.refs++;
    let handle: ServeHandle;
    try {
      handle = await mine.handle;
    } catch (error) {
      mine.refs--;
      throw error;
    }
    let released = false;
    return {
      ...handle,
      close() {
        if (released) return;
        released = true;
        mine.refs--;
        if (mine.refs > 0 || mine.dead) {
          if (mine.dead && mine.refs <= 0) drop(key, mine);
          return;
        }
        mine.timer = setTimeout(() => drop(key, mine), idleMs);
        mine.timer.unref?.();
      },
    };
  };

  return {
    start: pooled,
    closeAll() {
      for (const [key, entry] of [...entries]) drop(key, entry);
    },
    size: () => entries.size,
  };
}
