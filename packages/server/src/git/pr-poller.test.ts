import { describe, expect, it, mock, spyOn } from "bun:test";
import type { Db } from "../db";
import type { BroadcastHub } from "../ws/broadcast";
import { PrPoller } from "./pr-poller";

type PollFn = { poll(): Promise<void> };

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(err: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function task(id: string) {
  return {
    id,
    title: `task ${id}`,
    status: "review",
    prUrl: `https://github.com/acme/app/pull/${id}`,
    repoId: "repo-1",
  };
}

type IsPrMerged = (token: string, url: string) => Promise<boolean>;

function setup(opts: { tasks: ReturnType<typeof task>[]; isPrMerged: IsPrMerged }) {
  const updates: { id: string; patch: unknown }[] = [];
  const db = {
    raw: { query: () => ({ get: () => null }) },
    tasks: {
      list: () => opts.tasks,
      update: (id: string, patch: unknown) => {
        updates.push({ id, patch });
        return { id, ...(patch as object) };
      },
    },
  } as unknown as Db;
  const hub = { broadcastAll: mock(() => {}) } as unknown as BroadcastHub;
  const poller = new PrPoller(db, hub);
  poller.setProviderRegistry({
    resolve: () => ({ token: "t", adapter: { isPrMerged: opts.isPrMerged } }),
  } as never);
  return { poller: poller as unknown as PollFn, updates };
}

describe("PrPoller.poll", () => {
  it("does not start a second sweep while the previous tick is still in flight", async () => {
    const gate = deferred<boolean>();
    const isPrMerged = mock(() => gate.promise);
    const { poller } = setup({ tasks: [task("1")], isPrMerged });

    // Two ticks fire while the first sweep waits on the provider.
    const first = poller.poll();
    void poller.poll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isPrMerged).toHaveBeenCalledTimes(1);

    gate.resolve(false);
    await first;
    await poller.poll();
    expect(isPrMerged).toHaveBeenCalledTimes(2);
  });

  it("logs adapter errors with the task context instead of swallowing them", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { poller, updates } = setup({
        tasks: [task("2")],
        isPrMerged: () => Promise.reject(new Error("upstream 500")),
      });
      await poller.poll();
      const messages = warn.mock.calls.map((args) => String(args[0]));
      expect(messages.some((m) => m.includes("upstream 500") && m.includes("task 2"))).toBe(true);
      expect(updates).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it("marks a merged PR as done and keeps polling other tasks when one check fails", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { poller, updates } = setup({
        tasks: [task("3"), task("4")],
        isPrMerged: (_token: string, url: string) =>
          url.endsWith("/3") ? Promise.reject(new Error("flaky")) : Promise.resolve(true),
      });
      await poller.poll();
      expect(updates.map((u) => u.id)).toEqual(["4"]);
    } finally {
      warn.mockRestore();
    }
  });
});
