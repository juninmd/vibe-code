import { act, renderHook } from "@testing-library/react";
import type { SessionBoardResponse } from "@vibe-code/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSessions } from "./useSessions";

const { list } = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("../api/client", () => ({ api: { sessions: { list } } }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const board = (scannedAt: string) =>
  ({ cards: [], sources: [], scannedAt }) as SessionBoardResponse;

afterEach(() => {
  vi.useRealTimers();
  list.mockReset();
});

describe("useSessions polling", () => {
  it("keeps the newest response when an older poll resolves last", async () => {
    vi.useFakeTimers();
    const older = deferred<SessionBoardResponse>();
    const newer = deferred<SessionBoardResponse>();
    list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

    const { result } = renderHook(() => useSessions(true, 10_000));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    await act(async () => newer.resolve(board("new")));
    await act(async () => older.resolve(board("old")));

    expect(result.current.board.scannedAt).toBe("new");
  });
});
