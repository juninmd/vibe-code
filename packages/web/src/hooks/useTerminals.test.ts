import { act, renderHook } from "@testing-library/react";
import type { TerminalLiveSession } from "@vibe-code/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTerminals } from "./useTerminals";

const { list } = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("../api/client", () => ({ api: { terminal: { list } } }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const session = (taskId: string) => ({ taskId }) as TerminalLiveSession;

afterEach(() => {
  vi.useRealTimers();
  list.mockReset();
});

describe("useTerminals polling", () => {
  it("keeps the newest response when an older poll resolves last", async () => {
    vi.useFakeTimers();
    const older = deferred<TerminalLiveSession[]>();
    const newer = deferred<TerminalLiveSession[]>();
    list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

    const { result } = renderHook(() => useTerminals(true, 3_000));
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    await act(async () => newer.resolve([session("new")]));
    await act(async () => older.resolve([session("old")]));

    expect(result.current.sessions.map((s) => s.taskId)).toEqual(["new"]);
  });
});
