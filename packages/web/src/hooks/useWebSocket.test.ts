import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWebSocket } from "./useWebSocket";

vi.mock("@vibe-code/core", () => ({
  useCurrentWorkspace: () => ({ workspaceId: "workspace" }),
}));

class TestSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static latest: TestSocket;
  readyState = 0;
  onopen?: () => void;
  onclose?: () => void;
  send = vi.fn();

  constructor() {
    TestSocket.latest = this;
  }

  open() {
    this.readyState = TestSocket.OPEN;
    this.onopen?.();
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("terminal WebSocket subscriptions", () => {
  it("subscribes only to the current session when the connection opens", () => {
    vi.stubGlobal("WebSocket", TestSocket);
    const { result, unmount } = renderHook(() => useWebSocket(vi.fn()));
    act(() => {
      result.current.subscribe("old");
      result.current.unsubscribe("old");
      result.current.subscribe("current");
      result.current.send({ type: "subscribe", taskId: "current" });
      TestSocket.latest.open();
    });
    expect(TestSocket.latest.send.mock.calls).toEqual([
      [JSON.stringify({ type: "subscribe", taskId: "current" })],
    ]);
    unmount();
  });

  it("replays each active subscription once after a reconnect", () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    const { result, unmount } = renderHook(() => useWebSocket(vi.fn()));
    act(() => {
      TestSocket.latest.open();
      result.current.subscribe("old");
      TestSocket.latest.close();
      result.current.send({ type: "terminal_input", taskId: "old", input: "typed offline" });
      result.current.send({ type: "terminal_close", taskId: "old" });
      result.current.send({ type: "unsubscribe", taskId: "old" });
      result.current.subscribe("current");
      vi.advanceTimersToNextTimer();
      TestSocket.latest.open();
    });
    expect(TestSocket.latest.send.mock.calls).toEqual([
      [JSON.stringify({ type: "subscribe", taskId: "current" })],
    ]);
    unmount();
  });

  it("reconnects at once when the browser comes back online", () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    const { result, unmount } = renderHook(() => useWebSocket(vi.fn()));
    act(() => {
      TestSocket.latest.open();
      TestSocket.latest.close();
    });
    expect(result.current.connected).toBe(false);
    const dropped = TestSocket.latest;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(TestSocket.latest).not.toBe(dropped);
    act(() => TestSocket.latest.open());
    expect(result.current.connected).toBe(true);
    unmount();
  });

  it("ignores a closing socket once a newer one is current", () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    const { unmount } = renderHook(() => useWebSocket(vi.fn()));
    act(() => TestSocket.latest.open());
    const stale = TestSocket.latest;
    // CLOSING: retryNow opens a replacement while the old socket is still draining.
    stale.readyState = 2;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    const live = TestSocket.latest;
    expect(live).not.toBe(stale);
    act(() => live.open());
    act(() => stale.onclose?.());
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    // No third socket, and the live socket keeps its keepalive ping.
    expect(TestSocket.latest).toBe(live);
    expect(live.send).toHaveBeenCalledWith(JSON.stringify({ type: "ping" }));
    unmount();
  });
});
