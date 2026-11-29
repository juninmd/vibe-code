import { describe, expect, it } from "bun:test";
import { createServePool } from "./pool";
import type { ServeHandle, StartServeOptions } from "./process";

const opts = (cwd: string, env = {}): StartServeOptions => ({ binary: "opencode", cwd, env });

function fake() {
  const started: string[] = [];
  const closed: string[] = [];
  const exits: Array<() => void> = [];
  const start = async (o: StartServeOptions): Promise<ServeHandle> => {
    started.push(o.cwd);
    const id = `${o.cwd}#${started.length}`;
    return {
      url: `http://x/${id}`,
      authorization: "a",
      exited: new Promise<number>((r) => exits.push(() => r(1))),
      close: () => void closed.push(id),
    };
  };
  return { start, started, closed, exits };
}

describe("createServePool", () => {
  it("shares one server per worktree and stops it only after the idle TTL", async () => {
    const f = fake();
    const pool = createServePool(f.start, 20);
    const [a, b] = await Promise.all([pool.start(opts("/w")), pool.start(opts("/w"))]);
    expect(f.started).toHaveLength(1);
    expect(a.url).toBe(b.url);
    a.close();
    b.close();
    b.close();
    expect(f.closed).toEqual([]);
    await Bun.sleep(40);
    expect(f.closed).toHaveLength(1);
    expect(pool.size()).toBe(0);
  });

  it("keeps servers of different worktrees or environments apart", async () => {
    const f = fake();
    const pool = createServePool(f.start, 1000);
    await pool.start(opts("/a"));
    await pool.start(opts("/b"));
    await pool.start(opts("/a", { K: "v" }));
    expect(f.started).toHaveLength(3);
    pool.closeAll();
    await Bun.sleep(0);
    expect(f.closed).toHaveLength(3);
  });

  it("replaces a server that died and reuses a lease taken while idle", async () => {
    const f = fake();
    const pool = createServePool(f.start, 1000);
    const first = await pool.start(opts("/w"));
    first.close();
    const again = await pool.start(opts("/w"));
    expect(f.started).toHaveLength(1);
    f.exits[0]();
    await Bun.sleep(0);
    const fresh = await pool.start(opts("/w"));
    expect(f.started).toHaveLength(2);
    expect(fresh.url).not.toBe(again.url);
    again.close();
    await Bun.sleep(0);
    expect(f.closed).toHaveLength(1);
    pool.closeAll();
  });

  it("does not cache a failed start", async () => {
    let n = 0;
    const pool = createServePool(async () => {
      if (n++ === 0) throw new Error("boom");
      return { url: "u", authorization: "a", exited: new Promise<number>(() => {}), close() {} };
    });
    await expect(pool.start(opts("/w"))).rejects.toThrow("boom");
    expect((await pool.start(opts("/w"))).url).toBe("u");
    pool.closeAll();
  });
});
