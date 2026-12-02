import { describe, expect, it } from "bun:test";
import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import { resilientEvents } from "./resume";
import { untilAborted } from "./run";

const SID = "ses_resume";

function clientWithStatus(statuses: boolean[]): OpencodeClient {
  let index = 0;
  return {
    session: {
      status: async () => {
        const busy = statuses[Math.min(index++, statuses.length - 1)];
        return { data: busy ? { [SID]: { type: "busy" } } : {} };
      },
    },
  } as unknown as OpencodeClient;
}

async function collect(gen: AsyncGenerator<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

describe("resilientEvents", () => {
  it("triggers reconnect when a live stream goes silent past silentTimeoutMs", async () => {
    const controller = new AbortController();
    const reconnects: Array<{ attempt: number; reason: string }> = [];
    const resubscribed: number[] = [];

    const initial = (async function* () {
      yield { type: "step", n: 1 };
      // Simulate a half-open socket that never closes and never sends another frame.
      await new Promise<void>(() => {});
    })();

    const recovered = (async function* () {
      yield { type: "session.idle", properties: { sessionID: SID } };
    })();

    const events = await collect(
      resilientEvents({
        client: clientWithStatus([true]),
        sessionID: SID,
        server: { exited: new Promise<number>(() => {}) },
        signal: controller.signal,
        initial,
        open: async () => recovered,
        wrap: (stream) => untilAborted(stream, controller.signal),
        silentTimeoutMs: 20,
        sleep: async () => {},
        onReconnect: (attempt, reason) => reconnects.push({ attempt, reason }),
        onResubscribed: (attempt) => {
          resubscribed.push(attempt);
          // Finish once idle arrives on the recovered stream.
          controller.abort();
        },
      })
    );

    expect(events[0]).toEqual({ type: "step", n: 1 });
    expect(reconnects).toHaveLength(1);
    expect(reconnects[0].reason).toContain("silent");
    expect(resubscribed).toEqual([1]);
  });

  it("synthesizes session.idle when a silent stream checks status and finds the session idle", async () => {
    const controller = new AbortController();
    let opens = 0;
    const initial = (async function* () {
      await new Promise<void>(() => {});
    })();

    const events = await collect(
      resilientEvents({
        client: clientWithStatus([false]),
        sessionID: SID,
        server: { exited: new Promise<number>(() => {}) },
        signal: controller.signal,
        initial,
        open: async () => {
          opens++;
          return (async function* () {})();
        },
        wrap: (stream) => untilAborted(stream, controller.signal),
        silentTimeoutMs: 15,
        sleep: async () => {},
      })
    );

    expect(opens).toBe(0);
    expect(events).toEqual([{ type: "session.idle", properties: { sessionID: SID } }]);
  });

  it("invokes onResubscribed after opening a new stream and survives callback errors", async () => {
    const controller = new AbortController();
    const order: string[] = [];
    const initial: AsyncGenerator<unknown> = {
      async next() {
        throw new Error("socket reset");
      },
      async return(value) {
        return { done: true, value };
      },
      async throw(error) {
        throw error;
      },
      [Symbol.asyncIterator]() {
        return this;
      },
      async [Symbol.asyncDispose]() {},
    };

    const events = await collect(
      resilientEvents({
        client: clientWithStatus([true, false]),
        sessionID: SID,
        server: { exited: new Promise<number>(() => {}) },
        signal: controller.signal,
        initial,
        open: async () => {
          order.push("open");
          return (async function* () {
            yield { type: "recovered" };
          })();
        },
        wrap: (stream) => untilAborted(stream, controller.signal),
        silentTimeoutMs: 0,
        sleep: async () => {},
        onResubscribed: async (attempt) => {
          order.push(`resubscribed:${attempt}`);
          throw new Error("reconcile failed");
        },
      })
    );

    expect(order).toEqual(["open", "resubscribed:1"]);
    expect(events[0]).toEqual({ type: "recovered" });
    expect(events.at(-1)).toEqual({ type: "session.idle", properties: { sessionID: SID } });
  });
});
