import { randomBytes } from "node:crypto";
import type { Subprocess } from "bun";
import type { OpenCodeServerLedger, TrackedServerHandle } from "./ledger";
import { type OpenCodeGeneration, type ProbedOpenCode, probeOpenCodeServer } from "./probe";

export interface ServeHandle {
  url: string;
  /** Basic auth header for the per-run password; nothing else on the host can drive the server. */
  authorization: string;
  exited: Promise<number>;
  /** Populated when post-listen server verification succeeds. */
  version?: string;
  /** OpenCode major generation detected during verification. */
  generation?: OpenCodeGeneration;
  close(): void;
}

export type ServeVerifier = (
  url: string,
  authorization: string
) => Promise<ProbedOpenCode | undefined>;

export interface StartServeOptions {
  binary: string;
  cwd: string;
  env: Record<string, string | undefined>;
  timeoutMs?: number;
  /** Optional crash-recovery ledger recording detached local servers on disk. */
  ledger?: OpenCodeServerLedger;
  /**
   * Post-listen health/version verification. Defaults to `probeOpenCodeServer` for real
   * spawns; set `false` to skip or pass a custom verifier.
   */
  verify?: ServeVerifier | false;
  /** Maximum startup attempts when OpenCode exits due to a transient SQLite lock (default 3). */
  maxStartupAttempts?: number;
  /** Delay between SQLite-lock retry attempts in milliseconds (default 250). */
  retryDelayMs?: number;
  /** Grace period to drain trailing stderr after stdout EOF on premature exit (default 500ms). */
  exitDrainMs?: number;
  /** Test seam: injectable sleep for retry/drain timing. */
  sleep?: (ms: number) => Promise<void>;
  /** Test seam: spawn a fake server. */
  spawn?: (args: string[], cwd: string, env: Record<string, string | undefined>) => Subprocess;
}

/** Starts the server a turn talks to: a local process, or a runner pod. */
export type ServeStarter = (options: StartServeOptions) => Promise<ServeHandle>;

const LISTENING_LINE = /listening on\s+(https?:\/\/[^\s]+)/i;
const DATABASE_LOCKED_RE = /SQLITE_BUSY|database is locked/i;
const STARTUP_MAX_OUTPUT_CHARS = 64 * 1024;
const DEFAULT_MAX_STARTUP_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 250;
const DEFAULT_EXIT_DRAIN_MS = 500;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Extracts the server URL only from complete newline-terminated lines so a stdout
 * chunk split mid-port never produces a truncated URL.
 */
export function parseServerUrlFromOutput(output: string): string | null {
  const lines = output.split(/\r?\n/);
  // The last element is an unfinished line; wait for its terminating newline.
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    if (!line) continue;
    const match = LISTENING_LINE.exec(line);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** Transient SQLite lock failures during concurrent OpenCode startups are safe to retry. */
export function isDatabaseLockedError(output: string): boolean {
  return DATABASE_LOCKED_RE.test(output);
}

/** Asks the OS for a free port; `opencode serve --port 0` falls back to 4096 instead. */
export function freePort(): number {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = probe.port;
  probe.stop(true);
  return port;
}

export function basicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`, "utf8").toString("base64")}`;
}

class StartupError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StartupError";
    this.retryable = retryable;
  }
}

async function startServeOnce(options: StartServeOptions): Promise<ServeHandle> {
  const password = randomBytes(24).toString("base64url");
  const port = freePort();
  const serveArgs = ["serve", "--hostname", "127.0.0.1", "--port", String(port)];
  const args = [options.binary, ...serveArgs];
  // Set both OPENCODE_SERVER_PASSWORD (1.x) and OPENCODE_PASSWORD (2.x).
  const env: Record<string, string | undefined> = {
    ...options.env,
    OPENCODE_SERVER_PASSWORD: password,
    OPENCODE_PASSWORD: password,
  };
  const proc = options.spawn
    ? options.spawn(args, options.cwd, env)
    : Bun.spawn(args, {
        cwd: options.cwd,
        env,
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
        // Own process group: the CLI is often a wrapper (shim, node) whose children outlive a plain kill.
        detached: process.platform !== "win32",
      });

  live.add(proc);
  let trackedPromise: Promise<TrackedServerHandle> | undefined;
  if (options.ledger && proc.pid > 0) {
    trackedPromise = options.ledger.track({
      pid: proc.pid,
      pgid: proc.pid,
      port,
      command: options.binary,
      args: serveArgs,
    });
  }

  let ledgerForgotten = false;
  const forgetLedger = () => {
    if (ledgerForgotten) return;
    ledgerForgotten = true;
    void trackedPromise?.then((tracked) => tracked.forget()).catch(() => {});
  };

  void proc.exited.then(() => {
    live.delete(proc);
    forgetLedger();
  });

  const close = () => {
    stopProcessGroup(proc);
    // Ensure ledger cleanup runs even if the handle exited before `track()` settled.
    void proc.exited.then(forgetLedger);
  };

  try {
    const stderr = drainTail(proc.stderr as ReadableStream<Uint8Array> | undefined);
    const url = await waitForUrl(
      proc,
      options.timeoutMs ?? 30_000,
      stderr,
      options.exitDrainMs ?? DEFAULT_EXIT_DRAIN_MS,
      options.sleep ?? defaultSleep
    );
    // Stop retaining startup stderr once ready while continuing to drain the pipe.
    stderr.release();

    const authorization = basicAuth(password);
    const verifyFn: ServeVerifier | undefined =
      options.verify === false
        ? undefined
        : (options.verify ??
          (options.spawn
            ? undefined
            : (serverUrl, auth) => probeOpenCodeServer(serverUrl, { authorization: auth })));

    const probed = verifyFn ? await verifyFn(url, authorization) : undefined;
    return {
      url,
      authorization,
      exited: proc.exited,
      ...(probed ? { version: probed.version, generation: probed.generation } : {}),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** Starts `opencode serve` bound to loopback with a random password and waits until it listens. */
export async function startOpencodeServe(options: StartServeOptions): Promise<ServeHandle> {
  const maxAttempts = Math.max(1, options.maxStartupAttempts ?? DEFAULT_MAX_STARTUP_ATTEMPTS);
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await startServeOnce(options);
    } catch (error) {
      lastError = error;
      const retryable = error instanceof StartupError && error.retryable;
      if (!retryable || attempt >= maxAttempts) {
        throw error;
      }
      await sleep(retryDelayMs);
    }
  }
  throw lastError;
}

const FORCE_KILL_AFTER_MS = 1000;

/** Servers still running; their own group no longer dies with vibe-code's, so exit takes them down. */
const live = new Set<Pick<Subprocess, "pid" | "kill">>();
process.once("exit", () => {
  for (const proc of live) {
    try {
      if (process.platform === "win32" || proc.pid <= 0) proc.kill("SIGKILL");
      else process.kill(-proc.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
});

/** SIGTERM the server's whole group, then SIGKILL whatever is left after a grace period. */
export function stopProcessGroup(
  proc: Pick<Subprocess, "pid" | "kill">,
  signal: (pid: number, sig: NodeJS.Signals) => void = process.kill
): void {
  live.delete(proc);
  const send = (sig: NodeJS.Signals) => {
    try {
      // pid 0 would signal vibe-code's own group.
      if (process.platform === "win32" || proc.pid <= 0) proc.kill(sig);
      else signal(-proc.pid, sig);
    } catch {
      // No such group (already gone, or not a group leader): fall back to the process itself.
      try {
        proc.kill(sig);
      } catch {
        // Already gone.
      }
    }
  };
  send("SIGTERM");
  // Not cancelled when the wrapper exits: its children may still hold the group.
  setTimeout(() => send("SIGKILL"), FORCE_KILL_AFTER_MS).unref?.();
}

interface DrainedTail {
  read(): string;
  release(): void;
  done: Promise<void>;
}

/** Keeps the last few KB of stderr during startup so a failed start can say why. */
function drainTail(stream: ReadableStream<Uint8Array> | undefined): DrainedTail {
  let tail: string | null = "";
  const done = stream
    ? (async () => {
        const decoder = new TextDecoder();
        try {
          for await (const chunk of stream) {
            if (tail !== null) {
              tail = (tail + decoder.decode(chunk, { stream: true })).slice(
                -STARTUP_MAX_OUTPUT_CHARS
              );
            }
          }
          if (tail !== null) {
            tail = (tail + decoder.decode()).slice(-STARTUP_MAX_OUTPUT_CHARS);
          }
        } catch {
          // Closed with the process.
        }
      })()
    : Promise.resolve();

  return {
    read: () => (tail ?? "").trim(),
    release: () => {
      tail = null;
    },
    done,
  };
}

async function waitForUrl(
  proc: Subprocess,
  timeoutMs: number,
  stderr: DrainedTail,
  exitDrainMs: number,
  sleep: (ms: number) => Promise<void>
): Promise<string> {
  const stdout = proc.stdout as ReadableStream<Uint8Array>;
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`opencode serve did not start within ${timeoutMs}ms`)),
      timeoutMs
    );
  });
  const read = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        seen += decoder.decode();
        // Wait briefly for trailing stderr diagnostics (e.g., SQLITE_BUSY) to flush.
        if (exitDrainMs > 0) {
          await Promise.race([stderr.done, sleep(exitDrainMs)]);
        } else {
          await stderr.done;
        }
        const errText = stderr.read();
        const detail = (errText || seen.trim()).slice(-1000);
        throw new StartupError(
          `opencode serve exited before listening: ${detail}`,
          isDatabaseLockedError(errText || seen)
        );
      }
      seen = (seen + decoder.decode(value, { stream: true })).slice(-STARTUP_MAX_OUTPUT_CHARS);
      const url = parseServerUrlFromOutput(seen);
      if (url) return url;
    }
  })();
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
    // Discard retained startup stdout while continuing to drain so a chatty server never blocks.
    seen = "";
    void (async () => {
      try {
        for (;;) if ((await reader.read()).done) break;
      } catch {
        // Closed with the process.
      }
    })();
  }
}
