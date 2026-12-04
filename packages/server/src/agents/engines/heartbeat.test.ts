import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { AgentEvent } from "../engine";
import { getHeartbeatIntervalMs, withHeartbeat } from "./heartbeat";

describe("heartbeat", () => {
  describe("getHeartbeatIntervalMs", () => {
    let oldEnv: string | undefined;

    beforeEach(() => {
      oldEnv = process.env.VIBE_CODE_HEARTBEAT_MS;
    });

    afterEach(() => {
      if (oldEnv !== undefined) {
        process.env.VIBE_CODE_HEARTBEAT_MS = oldEnv;
      } else {
        delete process.env.VIBE_CODE_HEARTBEAT_MS;
      }
    });

    it("returns default 30000 when env not set", () => {
      delete process.env.VIBE_CODE_HEARTBEAT_MS;
      expect(getHeartbeatIntervalMs()).toBe(30_000);
    });

    it("returns env value if set", () => {
      process.env.VIBE_CODE_HEARTBEAT_MS = "5000";
      expect(getHeartbeatIntervalMs()).toBe(5000);
    });
  });

  describe("withHeartbeat", () => {
    it("yields events without heartbeat if they arrive quickly", async () => {
      async function* source(): AsyncGenerator<AgentEvent> {
        yield { type: "log", content: "hello" };
        yield { type: "log", content: "world" };
      }

      const events: AgentEvent[] = [];
      for await (const ev of withHeartbeat(source(), 1000)) {
        events.push(ev);
      }

      expect(events).toHaveLength(2);
      expect(events[0]).toEqual({ type: "log", content: "hello" });
      expect(events[1]).toEqual({ type: "log", content: "world" });
    });

    it("yields heartbeat if events are delayed", async () => {
      async function* source(): AsyncGenerator<AgentEvent> {
        yield { type: "log", content: "first" };
        await new Promise((r) => setTimeout(r, 150));
        yield { type: "log", content: "second" };
      }

      const events: AgentEvent[] = [];
      for await (const ev of withHeartbeat(source(), 50)) {
        events.push(ev);
      }

      // Should have at least one heartbeat
      const heartbeats = events.filter(
        (e) => e.type === "log" && e.stream === "system" && e.content?.includes("Still running")
      );
      expect(heartbeats.length).toBeGreaterThan(0);

      const normalLogs = events.filter((e) => e.content === "first" || e.content === "second");
      expect(normalLogs).toHaveLength(2);
    });

    it("stops when source finishes", async () => {
      async function* source(): AsyncGenerator<AgentEvent> {
        yield { type: "log", content: "done" };
      }

      const events: AgentEvent[] = [];
      for await (const ev of withHeartbeat(source(), 50)) {
        events.push(ev);
      }

      expect(events).toHaveLength(1);
    });

    it("aborts when signal is aborted", async () => {
      const ac = new AbortController();
      async function* source(): AsyncGenerator<AgentEvent> {
        yield { type: "log", content: "first" };
        await new Promise((r) => setTimeout(r, 200));
        yield { type: "log", content: "never" };
      }

      const gen = withHeartbeat(source(), 50, ac.signal);

      const events: AgentEvent[] = [];
      setTimeout(() => ac.abort(), 100);

      for await (const ev of gen) {
        events.push(ev);
      }

      expect(events.some((e) => e.content === "first")).toBe(true);
      expect(events.some((e) => e.content === "never")).toBe(false);
    });

    it("does not accumulate abort listeners or timers across many events", async () => {
      const ac = new AbortController();
      const addSpy = spyOn(ac.signal, "addEventListener");
      const removeSpy = spyOn(ac.signal, "removeEventListener");
      const setSpy = spyOn(globalThis, "setTimeout");
      const clearSpy = spyOn(globalThis, "clearTimeout");

      try {
        async function* source(): AsyncGenerator<AgentEvent> {
          for (let i = 0; i < 200; i++) {
            await Promise.resolve();
            yield { type: "log", content: `e${i}` };
          }
        }

        const events: AgentEvent[] = [];
        // Long interval: every wait must end by event, not by timer.
        for await (const ev of withHeartbeat(source(), 60_000, ac.signal)) {
          events.push(ev);
        }

        const abortAdds = addSpy.mock.calls.filter((c) => c[0] === "abort").length;
        const abortRemoves = removeSpy.mock.calls.filter((c) => c[0] === "abort").length;
        expect(events).toHaveLength(200);
        // Listeners are released as each wait ends: none may outlive the loop.
        expect(abortAdds - abortRemoves).toBe(0);
        // Every timer armed for a wait must be cleared when that wait ends.
        expect(clearSpy.mock.calls.length).toBeGreaterThanOrEqual(setSpy.mock.calls.length);
      } finally {
        addSpy.mockRestore();
        removeSpy.mockRestore();
        setSpy.mockRestore();
        clearSpy.mockRestore();
      }
    });
  });
});
