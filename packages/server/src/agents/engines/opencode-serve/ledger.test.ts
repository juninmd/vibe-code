import { afterEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpenCodeServerLedger,
  matchesServeArgs,
  type ObservedProcess,
  OpenCodeServerLedgerEntrySchema,
  parseDarwinPsOutput,
  parseLinuxProcStat,
} from "./ledger";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vibe-opencode-ledger-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("process observation parsers", () => {
  it("parses Linux /proc/<pid>/stat including spaces and parentheses in comm", () => {
    // Fields after `comm)`: state(0) ppid(1) pgrp(2) ... starttime(19)
    const afterComm = [
      "S",
      "1",
      "4242",
      "4242",
      "0",
      "-1",
      "4194304",
      "100",
      "0",
      "0",
      "0",
      "10",
      "5",
      "0",
      "0",
      "20",
      "0",
      "4",
      "0",
      "987654",
      "12345678",
    ].join(" ");
    const stat = `4242 (opencode (v2) bin) ${afterComm}`;
    expect(parseLinuxProcStat(stat)).toEqual({
      pgid: 4242,
      startTime: "987654",
      zombie: false,
    });

    const zombieStat = `4243 (opencode) ${afterComm.replace(/^S/, "Z")}`;
    expect(parseLinuxProcStat(zombieStat)?.zombie).toBe(true);
    expect(parseLinuxProcStat("malformed")).toBeUndefined();
  });

  it("parses macOS ps output with UTC lstart and full args", () => {
    const output = [
      "  101   101 Ss   Wed Dec  2 10:15:00 2026 /usr/local/bin/opencode serve --hostname 127.0.0.1 --port 4096",
      "  102   101 Z+   Wed Dec  2 10:15:01 2026 <defunct>",
      "bad line",
    ].join("\n");
    expect(parseDarwinPsOutput(output)).toEqual([
      {
        pid: 101,
        pgid: 101,
        zombie: false,
        startTime: "Wed Dec  2 10:15:00 2026",
        command: "/usr/local/bin/opencode serve --hostname 127.0.0.1 --port 4096",
      },
      {
        pid: 102,
        pgid: 101,
        zombie: true,
        startTime: "Wed Dec  2 10:15:01 2026",
        command: "<defunct>",
      },
    ]);
  });

  it("matches serve arguments across wrapper and exec command lines", () => {
    const args = ["serve", "--hostname", "127.0.0.1", "--port", "4096"];
    expect(matchesServeArgs("/opt/bin/opencode serve --hostname 127.0.0.1 --port 4096", args)).toBe(
      true
    );
    expect(
      matchesServeArgs("node /shim/opencode serve --hostname 127.0.0.1 --port 4096", args)
    ).toBe(true);
    expect(matchesServeArgs("/usr/bin/python3 -m http.server 4096", args)).toBe(false);
    expect(matchesServeArgs("/opt/bin/opencode", [])).toBe(false);
  });
});

describe("createOpenCodeServerLedger", () => {
  const serveArgs = ["serve", "--hostname", "127.0.0.1", "--port", "4321"];

  it("atomically writes a Zod-valid entry on track and removes it on forget", async () => {
    const stateDir = await makeTempDir();
    const procs = new Map<number, ObservedProcess>([
      [
        100,
        { pid: 100, pgid: 100, startTime: "owner-t0", command: "bun src/index.ts", zombie: false },
      ],
      [
        200,
        {
          pid: 200,
          pgid: 200,
          startTime: "srv-t1",
          command: `opencode ${serveArgs.join(" ")}`,
          zombie: false,
        },
      ],
    ]);

    const ledger = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      ownerPid: 100,
      observe: async (pid) => procs.get(pid),
      observeGroup: async (pgid) => [...procs.values()].filter((p) => p.pgid === pgid),
    });

    const handle = await ledger.track({ pid: 200, port: 4321, args: serveArgs });
    const entryDir = join(stateDir, "opencode-servers");
    const files = await readdir(entryDir);
    expect(files).toEqual(["200.json"]);

    const entryPath = join(entryDir, "200.json");
    const parsed = OpenCodeServerLedgerEntrySchema.parse(
      JSON.parse(await readFile(entryPath, "utf8"))
    );
    expect(parsed).toEqual({
      version: 1,
      pgid: 200,
      pid: 200,
      startTime: "srv-t1",
      command: `opencode ${serveArgs.join(" ")}`,
      args: serveArgs,
      port: 4321,
      stateDir,
      owner: { pid: 100, startTime: "owner-t0" },
    });

    await handle.forget();
    expect(existsSync(entryPath)).toBe(false);
    // Double forget is idempotent.
    await handle.forget();
  });

  it("is a no-op on win32", async () => {
    const stateDir = await makeTempDir();
    const ledger = createOpenCodeServerLedger(stateDir, { platform: "win32" });
    const handle = await ledger.track({ pid: 200, port: 4321, args: serveArgs });
    expect(existsSync(join(stateDir, "opencode-servers"))).toBe(false);
    await handle.forget();
    expect(await ledger.reapOrphans()).toBe(0);
  });

  it("skips entries whose owner process is still alive", async () => {
    const stateDir = await makeTempDir();
    const procs = new Map<number, ObservedProcess>([
      [
        100,
        { pid: 100, pgid: 100, startTime: "owner-t0", command: "bun src/index.ts", zombie: false },
      ],
      [
        200,
        {
          pid: 200,
          pgid: 200,
          startTime: "srv-t1",
          command: `opencode ${serveArgs.join(" ")}`,
          zombie: false,
        },
      ],
    ]);
    const signals: Array<{ pgid: number; sig: NodeJS.Signals }> = [];

    const ledger = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      ownerPid: 100,
      observe: async (pid) => procs.get(pid),
      observeGroup: async () => [],
      signalGroup: (pgid, sig) => void signals.push({ pgid, sig }),
      groupExists: () => true,
      sleep: async () => {},
    });

    await ledger.track({ pid: 200, port: 4321, args: serveArgs });
    expect(await ledger.reapOrphans()).toBe(0);
    expect(signals).toEqual([]);
    expect(existsSync(join(stateDir, "opencode-servers", "200.json"))).toBe(true);
  });

  it("reaps orphaned server with SIGTERM then SIGKILL when owner died and identity matches", async () => {
    const stateDir = await makeTempDir();
    const procs = new Map<number, ObservedProcess>([
      [
        100,
        { pid: 100, pgid: 100, startTime: "owner-t0", command: "bun src/index.ts", zombie: false },
      ],
      [
        200,
        {
          pid: 200,
          pgid: 200,
          startTime: "srv-t1",
          command: `opencode ${serveArgs.join(" ")}`,
          zombie: false,
        },
      ],
    ]);

    const writer = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      ownerPid: 100,
      observe: async (pid) => procs.get(pid),
      observeGroup: async () => [],
    });
    await writer.track({ pid: 200, port: 4321, args: serveArgs });

    // Previous owner crashed (removed from process table), orphan server still runs and ignores SIGTERM.
    procs.delete(100);
    const signals: Array<{ pgid: number; sig: NodeJS.Signals }> = [];
    let sleeps = 0;

    const reaper = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      ownerPid: 999,
      observe: async (pid) => procs.get(pid),
      observeGroup: async () => [],
      signalGroup: (pgid, sig) => void signals.push({ pgid, sig }),
      groupExists: () => true,
      sleep: async () => {
        sleeps++;
      },
      stopPollAttempts: 3,
      stopPollIntervalMs: 1,
    });

    expect(await reaper.reapOrphans()).toBe(1);
    expect(signals).toEqual([
      { pgid: 200, sig: "SIGTERM" },
      { pgid: 200, sig: "SIGKILL" },
    ]);
    expect(sleeps).toBe(3);
    expect(existsSync(join(stateDir, "opencode-servers", "200.json"))).toBe(false);
  });

  it("does not escalate to SIGKILL when orphan exits after SIGTERM", async () => {
    const stateDir = await makeTempDir();
    const procs = new Map<number, ObservedProcess>([
      [
        100,
        { pid: 100, pgid: 100, startTime: "owner-t0", command: "bun src/index.ts", zombie: false },
      ],
      [
        200,
        {
          pid: 200,
          pgid: 200,
          startTime: "srv-t1",
          command: `opencode ${serveArgs.join(" ")}`,
          zombie: false,
        },
      ],
    ]);
    const writer = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      ownerPid: 100,
      observe: async (pid) => procs.get(pid),
    });
    await writer.track({ pid: 200, port: 4321, args: serveArgs });

    // Owner PID was recycled by an unrelated process with a different startTime.
    procs.set(100, {
      pid: 100,
      pgid: 100,
      startTime: "owner-recycled",
      command: "bash",
      zombie: false,
    });
    let alive = true;
    const signals: NodeJS.Signals[] = [];

    const reaper = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      ownerPid: 999,
      observe: async (pid) => procs.get(pid),
      signalGroup: (_pgid, sig) => {
        signals.push(sig);
        if (sig === "SIGTERM") alive = false;
      },
      groupExists: () => alive,
      sleep: async () => {},
    });

    expect(await reaper.reapOrphans()).toBe(1);
    expect(signals).toEqual(["SIGTERM"]);
  });

  it("never signals a recycled target PID when startTime, pgid, or command mismatches", async () => {
    const stateDir = await makeTempDir();
    const entryDir = join(stateDir, "opencode-servers");
    await mkdir(entryDir, { recursive: true });

    const baseEntry = {
      version: 1,
      pgid: 300,
      pid: 300,
      startTime: "orig-t1",
      command: `opencode ${serveArgs.join(" ")}`,
      args: serveArgs,
      port: 4321,
      stateDir,
      owner: { pid: 100, startTime: "dead-owner" },
    };

    const cases: Array<{ name: string; observed: ObservedProcess }> = [
      {
        name: "different startTime",
        observed: {
          pid: 300,
          pgid: 300,
          startTime: "recycled-t2",
          command: baseEntry.command,
          zombie: false,
        },
      },
      {
        name: "different pgid",
        observed: {
          pid: 300,
          pgid: 999,
          startTime: "orig-t1",
          command: baseEntry.command,
          zombie: false,
        },
      },
      {
        name: "unrelated command",
        observed: {
          pid: 300,
          pgid: 300,
          startTime: "orig-t1",
          command: "/usr/bin/postgres",
          zombie: false,
        },
      },
      {
        name: "zombie process",
        observed: {
          pid: 300,
          pgid: 300,
          startTime: "orig-t1",
          command: baseEntry.command,
          zombie: true,
        },
      },
    ];

    for (const testCase of cases) {
      await writeFile(join(entryDir, "300.json"), JSON.stringify(baseEntry));
      const signals: NodeJS.Signals[] = [];
      const reaper = createOpenCodeServerLedger(stateDir, {
        platform: "linux",
        ownerPid: 999,
        observe: async (pid) => (pid === 300 ? testCase.observed : undefined),
        signalGroup: (_pgid, sig) => void signals.push(sig),
        groupExists: () => true,
        sleep: async () => {},
      });
      expect(await reaper.reapOrphans()).toBe(0);
      expect(signals).toEqual([]);
      expect(existsSync(join(entryDir, "300.json"))).toBe(false);
    }
  });

  it("cleans up corrupt ledger files without failing", async () => {
    const stateDir = await makeTempDir();
    const entryDir = join(stateDir, "opencode-servers");
    await mkdir(entryDir, { recursive: true });
    await writeFile(join(entryDir, "400.json"), "{not-json");
    await writeFile(join(entryDir, "401.json"), JSON.stringify({ version: 99 }));

    const reaper = createOpenCodeServerLedger(stateDir, {
      platform: "linux",
      observe: async () => undefined,
    });

    expect(await reaper.reapOrphans()).toBe(0);
    expect(existsSync(join(entryDir, "400.json"))).toBe(false);
    expect(existsSync(join(entryDir, "401.json"))).toBe(false);
  });
});
