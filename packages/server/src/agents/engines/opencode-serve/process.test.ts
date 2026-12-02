import { describe, expect, it } from "bun:test";
import type { Subprocess } from "bun";
import type { OpenCodeServerLedger, TrackServerInput } from "./ledger";
import {
  basicAuth,
  isDatabaseLockedError,
  parseServerUrlFromOutput,
  startOpencodeServe,
  stopProcessGroup,
} from "./process";

const encoder = new TextEncoder();

function streamOf(chunks: string[], keepOpen = false): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!keepOpen) controller.close();
    },
  });
}

function fakeServerProc(opts: {
  pid?: number;
  stdoutChunks?: string[];
  stderrChunks?: string[];
  stderrStream?: ReadableStream<Uint8Array>;
  keepStdoutOpen?: boolean;
  exitImmediately?: number;
}): {
  proc: Subprocess;
  killed: Array<number | NodeJS.Signals | undefined>;
  resolveExit: (code: number) => void;
} {
  let resolveExit!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });
  const killed: Array<number | NodeJS.Signals | undefined> = [];
  if (opts.exitImmediately !== undefined) resolveExit(opts.exitImmediately);
  const proc = {
    pid: opts.pid ?? 0,
    exited,
    stdout: streamOf(opts.stdoutChunks ?? [], opts.keepStdoutOpen ?? false),
    stderr: opts.stderrStream ?? streamOf(opts.stderrChunks ?? [], false),
    kill(sig?: number | NodeJS.Signals) {
      killed.push(sig);
      resolveExit(143);
    },
  } as unknown as Subprocess;
  return { proc, killed, resolveExit };
}

describe("stopProcessGroup", () => {
  it("signals the whole group, then force-kills what outlived the grace period", async () => {
    if (process.platform === "win32") return;
    // A wrapper whose child ignores SIGTERM, like a CLI shim around the real server.
    const proc = Bun.spawn(["sh", "-c", "sh -c 'trap \"\" TERM; sleep 30' & echo $!; wait"], {
      stdout: "pipe",
      detached: true,
    });
    const reader = proc.stdout.getReader();
    const { value } = await reader.read();
    const child = Number(new TextDecoder().decode(value).trim());
    // A killed orphan can linger as a zombie until init reaps it; that counts as gone.
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
      } catch {
        return false;
      }
      const stat = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]).stdout.toString();
      return stat.trim() !== "" && !stat.trim().startsWith("Z");
    };
    expect(alive(child)).toBe(true);
    stopProcessGroup(proc);
    await proc.exited;
    // The grandchild ignored SIGTERM: only the group SIGKILL reaches it.
    await Bun.sleep(1300);
    expect(alive(child)).toBe(false);
  });

  it("falls back to the process itself when it leads no group", () => {
    const sent: string[] = [];
    stopProcessGroup(
      { pid: 42, kill: (sig?: number | NodeJS.Signals) => void sent.push(`self:${sig}`) },
      () => {
        throw new Error("ESRCH");
      }
    );
    expect(sent).toEqual(["self:SIGTERM"]);
  });
});

describe("parseServerUrlFromOutput & isDatabaseLockedError", () => {
  it("matches only complete newline-terminated lines", () => {
    expect(parseServerUrlFromOutput("opencode server listening on http://127.0.0.1:40")).toBeNull();
    expect(parseServerUrlFromOutput("opencode server listening on http://127.0.0.1:4096\n")).toBe(
      "http://127.0.0.1:4096"
    );
    expect(
      parseServerUrlFromOutput(
        "booting...\r\nopencode server listening on http://127.0.0.1:4097\r\n"
      )
    ).toBe("http://127.0.0.1:4097");
  });

  it("detects SQLITE_BUSY and database is locked errors", () => {
    expect(isDatabaseLockedError("Error: SQLITE_BUSY: database is locked")).toBe(true);
    expect(isDatabaseLockedError("database is locked")).toBe(true);
    expect(isDatabaseLockedError("ENOENT: missing binary")).toBe(false);
  });
});

describe("startOpencodeServe", () => {
  it("waits for complete newline before returning URL and sets both v1 and v2 password env vars", async () => {
    let capturedEnv: Record<string, string | undefined> | undefined;
    const { proc } = fakeServerProc({
      stdoutChunks: ["opencode server listening on http://127.0.0.1:40", "96\n"],
      keepStdoutOpen: true,
    });

    const handle = await startOpencodeServe({
      binary: "opencode",
      cwd: "/tmp",
      env: { EXISTING: "1" },
      spawn: (_args, _cwd, env) => {
        capturedEnv = env;
        return proc;
      },
    });

    expect(handle.url).toBe("http://127.0.0.1:4096");
    expect(capturedEnv?.OPENCODE_SERVER_PASSWORD).toBeDefined();
    expect(capturedEnv?.OPENCODE_PASSWORD).toBe(capturedEnv?.OPENCODE_SERVER_PASSWORD);
    expect(handle.authorization).toBe(basicAuth(capturedEnv?.OPENCODE_PASSWORD ?? ""));
    handle.close();
  });

  it("attaches version and generation from verify and kills server if verify fails", async () => {
    const ok = fakeServerProc({
      stdoutChunks: ["opencode server listening on http://127.0.0.1:5001\n"],
      keepStdoutOpen: true,
    });
    const verified = await startOpencodeServe({
      binary: "opencode",
      cwd: "/tmp",
      env: {},
      spawn: () => ok.proc,
      verify: async (url, auth) => {
        expect(url).toBe("http://127.0.0.1:5001");
        expect(auth.startsWith("Basic ")).toBe(true);
        return { generation: "v2", version: "2.1.0" };
      },
    });
    expect(verified.version).toBe("2.1.0");
    expect(verified.generation).toBe("v2");
    verified.close();

    const bad = fakeServerProc({
      stdoutChunks: ["opencode server listening on http://127.0.0.1:5002\n"],
      keepStdoutOpen: true,
    });
    await expect(
      startOpencodeServe({
        binary: "opencode",
        cwd: "/tmp",
        env: {},
        spawn: () => bad.proc,
        verify: async () => {
          throw new Error("unauthorized");
        },
      })
    ).rejects.toThrow("unauthorized");
    expect(bad.killed).toContain("SIGTERM");
  });

  it("retries transient SQLITE_BUSY startup failures up to maxStartupAttempts", async () => {
    let attempts = 0;
    const delays: number[] = [];

    const handle = await startOpencodeServe({
      binary: "opencode",
      cwd: "/tmp",
      env: {},
      maxStartupAttempts: 3,
      retryDelayMs: 25,
      exitDrainMs: 0,
      sleep: async (ms) => {
        delays.push(ms);
      },
      spawn: () => {
        attempts++;
        if (attempts < 3) {
          return fakeServerProc({
            stdoutChunks: [],
            stderrChunks: ["Error: SQLITE_BUSY: database is locked"],
            exitImmediately: 1,
          }).proc;
        }
        return fakeServerProc({
          stdoutChunks: ["opencode server listening on http://127.0.0.1:5003\n"],
          keepStdoutOpen: true,
        }).proc;
      },
    });

    expect(attempts).toBe(3);
    expect(delays).toEqual([25, 25]);
    expect(handle.url).toBe("http://127.0.0.1:5003");
    handle.close();
  });

  it("does not retry non-lock startup failures and drains trailing stderr before failing", async () => {
    let attempts = 0;
    let closeStderr!: () => void;
    let pushStderr!: (text: string) => void;
    const delayedStderr = new ReadableStream<Uint8Array>({
      start(controller) {
        pushStderr = (text) => controller.enqueue(encoder.encode(text));
        closeStderr = () => controller.close();
      },
    });

    const startPromise = startOpencodeServe({
      binary: "opencode",
      cwd: "/tmp",
      env: {},
      maxStartupAttempts: 3,
      exitDrainMs: 500,
      sleep: async () => new Promise<void>(() => {}),
      spawn: () => {
        attempts++;
        queueMicrotask(() => {
          pushStderr("fatal: invalid config syntax");
          closeStderr();
        });
        return fakeServerProc({
          stdoutChunks: [],
          stderrStream: delayedStderr,
          exitImmediately: 1,
        }).proc;
      },
    });

    await expect(startPromise).rejects.toThrow("fatal: invalid config syntax");
    expect(attempts).toBe(1);
  });

  it("tracks spawned servers in the ledger and forgets them once stopped", async () => {
    const tracked: TrackServerInput[] = [];
    let forgotten = 0;
    const ledger: OpenCodeServerLedger = {
      async track(input) {
        tracked.push(input);
        return {
          async forget() {
            forgotten++;
          },
        };
      },
      async reapOrphans() {
        return 0;
      },
    };

    const { proc } = fakeServerProc({
      // Use a negative-safe fake PID; process.kill(-pid) falls back to proc.kill() on ESRCH.
      pid: 999999,
      stdoutChunks: ["opencode server listening on http://127.0.0.1:5004\n"],
      keepStdoutOpen: true,
    });

    const handle = await startOpencodeServe({
      binary: "opencode",
      cwd: "/tmp",
      env: {},
      ledger,
      spawn: () => proc,
    });

    expect(tracked).toHaveLength(1);
    expect(tracked[0]?.pid).toBe(999999);
    expect(tracked[0]?.args[0]).toBe("serve");
    expect(forgotten).toBe(0);

    handle.close();
    await handle.exited;
    // Allow microtask continuation after proc.exited to run forget().
    await Promise.resolve();
    expect(forgotten).toBe(1);
  });
});
