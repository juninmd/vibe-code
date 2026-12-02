import { describe, expect, it } from "bun:test";
import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import { abortSessionTree } from "./abort";

describe("abortSessionTree", () => {
  it("recursively aborts root and all descendant sessions", async () => {
    const tree: Record<string, string[]> = {
      root: ["c1", "c2"],
      c1: ["g1"],
      c2: [],
      g1: [],
    };
    const aborted: string[] = [];
    const client = {
      session: {
        abort: async ({ sessionID }: { sessionID: string }) => {
          aborted.push(sessionID);
          return { data: true };
        },
        children: async ({ sessionID }: { sessionID: string }) => ({
          data: (tree[sessionID] ?? []).map((id) => ({ id })),
        }),
      },
    } as unknown as OpencodeClient;

    const result = await abortSessionTree(client, "root");
    expect(result.timedOut).toBe(false);
    expect(result.failed).toEqual([]);
    expect(aborted.sort()).toEqual(["c1", "c2", "g1", "root"]);
    expect(result.aborted.sort()).toEqual(["c1", "c2", "g1", "root"]);
  });

  it("guards against cycles and duplicate child references", async () => {
    const tree: Record<string, string[]> = {
      root: ["a", "a"],
      a: ["b", "root"],
      b: ["a"],
    };
    const aborted: string[] = [];
    const client = {
      session: {
        abort: async ({ sessionID }: { sessionID: string }) => {
          aborted.push(sessionID);
          return { data: true };
        },
        children: async ({ sessionID }: { sessionID: string }) => ({
          data: (tree[sessionID] ?? []).map((id) => ({ id })),
        }),
      },
    } as unknown as OpencodeClient;

    const result = await abortSessionTree(client, "root");
    expect(result.timedOut).toBe(false);
    expect(aborted.sort()).toEqual(["a", "b", "root"]);
  });

  it("ignores NotFound errors while recording unexpected failures without stopping siblings", async () => {
    const client = {
      session: {
        abort: async ({ sessionID }: { sessionID: string }) => {
          if (sessionID === "gone") return { error: { name: "NotFoundError" } };
          if (sessionID === "broken") throw new Error("500 internal");
          return { data: true };
        },
        children: async ({ sessionID }: { sessionID: string }) => {
          if (sessionID === "root")
            return { data: [{ id: "gone" }, { id: "broken" }, { id: "ok" }] };
          if (sessionID === "gone") return { error: { name: "NotFoundError" } };
          return { data: [] };
        },
      },
    } as unknown as OpencodeClient;

    const result = await abortSessionTree(client, "root");
    expect(result.aborted.sort()).toEqual(["ok", "root"]);
    expect(result.failed).toEqual(["broken"]);
  });

  it("respects bounded concurrency", async () => {
    let active = 0;
    let peak = 0;
    const kids = Array.from({ length: 12 }, (_, i) => `c${i}`);
    const client = {
      session: {
        abort: async () => {
          active++;
          peak = Math.max(peak, active);
          await Promise.resolve();
          active--;
          return { data: true };
        },
        children: async ({ sessionID }: { sessionID: string }) => ({
          data: sessionID === "root" ? kids.map((id) => ({ id })) : [],
        }),
      },
    } as unknown as OpencodeClient;

    const result = await abortSessionTree(client, "root", { concurrency: 3 });
    expect(peak).toBeLessThanOrEqual(3);
    expect(result.aborted).toHaveLength(13);
  });

  it("bounds total wait with timeoutMs when a session call hangs", async () => {
    const client = {
      session: {
        abort: async () => await new Promise(() => {}),
        children: async () => await new Promise(() => {}),
      },
    } as unknown as OpencodeClient;

    const result = await abortSessionTree(client, "root", { timeoutMs: 15 });
    expect(result.timedOut).toBe(true);
  });

  it("works when client.session.children is absent", async () => {
    const aborted: string[] = [];
    const client = {
      session: {
        abort: async ({ sessionID }: { sessionID: string }) => {
          aborted.push(sessionID);
          return { data: true };
        },
      },
    } as unknown as OpencodeClient;

    const result = await abortSessionTree(client, "root");
    expect(aborted).toEqual(["root"]);
    expect(result.failed).toEqual([]);
  });
});
