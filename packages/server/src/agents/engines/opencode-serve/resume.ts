// Inspired by T3 Code OpenCode2Client silent stream timeout & v2/adapter reconnect recovery

import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import type { ServeHandle } from "./process";

export const MAX_RESUBSCRIBES = 5;
export const SILENT_STREAM_TIMEOUT_MS = 45_000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 8_000;

export interface ResilientEventsOptions {
  client: OpencodeClient;
  sessionID: string;
  server: Pick<ServeHandle, "exited">;
  signal: AbortSignal;
  /** The connection opened before the prompt went out, so no early event is missed. */
  initial: AsyncGenerator<unknown>;
  /** Opens one SSE connection; a fresh one per call. */
  open: () => Promise<AsyncGenerator<unknown>>;
  /** Wraps a stream so it stops on abort. */
  wrap: (stream: AsyncGenerator<unknown>) => AsyncGenerator<unknown>;
  /** Called before each reconnect so the operator sees why the turn paused. */
  onReconnect?: (attempt: number, reason: string) => void;
  /** Called right after a fresh SSE stream is opened so pending asks can be reconciled. */
  onResubscribed?: (attempt: number) => void | Promise<void>;
  /**
   * Max silence before assuming the SSE socket hung and triggering reconnect.
   * Defaults to `SILENT_STREAM_TIMEOUT_MS` (45s). Pass `0` or `Infinity` to disable.
   */
  silentTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const SILENT = Symbol("silent");

/**
 * Throws when a live SSE stream sends nothing for `timeoutMs`, so half-open sockets trigger
 * reconnect + `session.status()` verification instead of waiting on the 300s inactivity watchdog.
 */
async function* withSilentTimeout<T>(
  stream: AsyncGenerator<T>,
  timeoutMs: number,
  signal: AbortSignal
): AsyncGenerator<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    yield* stream;
    return;
  }
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const next = stream.next();
      next.catch(() => {});
      const timeout = new Promise<typeof SILENT>((resolve) => {
        timer = setTimeout(() => resolve(SILENT), timeoutMs);
        timer.unref?.();
      });
      let result: IteratorResult<T> | typeof SILENT;
      try {
        result = await Promise.race([next, timeout]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (result === SILENT) {
        if (signal.aborted) return;
        throw new Error(`event stream silent for ${timeoutMs}ms`);
      }
      if (result.done) return;
      yield result.value;
    }
  } finally {
    stream.return(undefined).catch(() => {});
  }
}

/** A server that already exited cannot be resumed: its session is gone with it. */
async function serverGone(server: Pick<ServeHandle, "exited">): Promise<boolean> {
  const alive = Symbol("alive");
  const result = await Promise.race([
    server.exited.catch(() => -1),
    new Promise<symbol>((resolve) => setTimeout(() => resolve(alive), 0)),
  ]);
  return result !== alive;
}

/** Absent from the status map means idle, as in OpenCode's own clients. */
async function sessionBusy(client: OpencodeClient, sessionID: string): Promise<boolean> {
  const status = await client.session.status();
  if (status.error) throw new Error("could not read the session status");
  const current = (status.data as Record<string, { type?: string }> | undefined)?.[sessionID];
  return !!current && current.type !== "idle";
}

/**
 * The SSE stream of one turn, resubscribed when the connection drops or goes silent. A dropped
 * stream is not a finished turn: while the session is still busy we reconnect with backoff; once
 * it is idle the missed `idle` is synthesized; a dead server or exhausted retries end with the error.
 */
export async function* resilientEvents(options: ResilientEventsOptions): AsyncGenerator<unknown> {
  const sleep = options.sleep ?? wait;
  const silentTimeoutMs = options.silentTimeoutMs ?? SILENT_STREAM_TIMEOUT_MS;
  let failures = 0;
  let stream = withSilentTimeout(options.wrap(options.initial), silentTimeoutMs, options.signal);
  for (;;) {
    let reason = "event stream ended";
    try {
      for await (const event of stream) {
        failures = 0;
        yield event;
      }
    } catch (error) {
      if (options.signal.aborted) return;
      reason = error instanceof Error ? error.message : String(error);
    }
    if (options.signal.aborted) return;
    if (await serverGone(options.server)) throw new Error(`opencode serve exited (${reason})`);
    for (;;) {
      if (failures >= MAX_RESUBSCRIBES) throw new Error(`event stream lost: ${reason}`);
      await sleep(Math.min(BACKOFF_BASE_MS * 2 ** failures, BACKOFF_MAX_MS));
      failures++;
      if (options.signal.aborted) return;
      options.onReconnect?.(failures, reason);
      try {
        if (!(await sessionBusy(options.client, options.sessionID))) {
          yield { type: "session.idle", properties: { sessionID: options.sessionID } };
          return;
        }
        stream = withSilentTimeout(
          options.wrap(await options.open()),
          silentTimeoutMs,
          options.signal
        );
        try {
          await options.onResubscribed?.(failures);
        } catch {
          // Reconciliation is best-effort; never fail a healthy reconnect over it.
        }
        break;
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    }
  }
}
