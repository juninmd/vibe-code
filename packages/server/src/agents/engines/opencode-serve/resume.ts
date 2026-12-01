import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import type { ServeHandle } from "./process";

export const MAX_RESUBSCRIBES = 5;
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
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
 * The SSE stream of one turn, resubscribed when the connection drops. A dropped stream is
 * not a finished turn: while the session is still busy we reconnect with backoff; once it is
 * idle the missed `idle` is synthesized; a dead server or exhausted retries end with the error.
 */
export async function* resilientEvents(options: ResilientEventsOptions): AsyncGenerator<unknown> {
  const sleep = options.sleep ?? wait;
  let failures = 0;
  let stream = options.wrap(options.initial);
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
        stream = options.wrap(await options.open());
        break;
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    }
  }
}
