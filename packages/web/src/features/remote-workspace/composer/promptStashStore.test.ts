import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addStashEntry,
  loadStash,
  removeStashEntry,
  restoreStashEntry,
  STASH_LIMIT,
  STASH_STORAGE_KEY,
  saveStash,
  stashSnippet,
  usePromptStash,
} from "./promptStashStore";

describe("promptStash", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("formats single-line snippets and truncates long prompts", () => {
    expect(stashSnippet("  linha 1\n\tlinha 2  ")).toBe("linha 1 linha 2");
    expect(stashSnippet("   ")).toBe("(vazio)");
    expect(stashSnippet("a".repeat(120), 20)).toBe(`${"a".repeat(19)}…`);
  });

  it("prepends entries, deduplicates identical text, and enforces STASH_LIMIT", () => {
    let entries = addStashEntry([], "primeiro", "1", "2026-06-01T10:00:00Z");
    entries = addStashEntry(entries, "segundo", "2", "2026-06-01T10:01:00Z");
    entries = addStashEntry(entries, "primeiro", "3", "2026-06-01T10:02:00Z");
    expect(entries.map((e) => e.id)).toEqual(["3", "2"]);

    let many = entries;
    for (let i = 0; i < STASH_LIMIT + 5; i++) {
      many = addStashEntry(many, `item ${i}`, `id-${i}`, "2026-06-01T10:03:00Z");
    }
    expect(many).toHaveLength(STASH_LIMIT);
  });

  it("restores non-destructively by swapping a non-empty draft into the stash", () => {
    const initial = addStashEntry([], "rascunho guardado", "1", "2026-06-01T10:00:00Z");
    const result = restoreStashEntry(
      initial,
      "1",
      "rascunho atual",
      "swap-1",
      "2026-06-01T10:05:00Z"
    );
    expect(result.restoredText).toBe("rascunho guardado");
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ id: "swap-1", text: "rascunho atual" });
  });

  it("removes entries and persists to localStorage", () => {
    const entries = addStashEntry([], "persistido", "1", "2026-06-01T10:00:00Z");
    saveStash(entries);
    expect(window.localStorage.getItem(STASH_STORAGE_KEY)).toContain("persistido");
    expect(loadStash()).toEqual(entries);
    expect(removeStashEntry(entries, "1")).toEqual([]);
  });

  describe("usePromptStash under StrictMode", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    // StrictMode double-invokes state updaters; side effects inside them run twice.
    it("writes storage and dispatches the sync event exactly once per commit", () => {
      const setItem = vi.spyOn(Storage.prototype, "setItem");
      const dispatch = vi.spyOn(window, "dispatchEvent");
      const { result } = renderHook(() => usePromptStash(), { wrapper: StrictMode });
      setItem.mockClear();
      dispatch.mockClear();

      act(() => {
        result.current.stash("uma vez");
      });

      const syncEvents = dispatch.mock.calls.filter(
        ([event]) => event instanceof CustomEvent && event.type === "rw:prompt-stash-changed"
      );
      expect(setItem).toHaveBeenCalledTimes(1);
      expect(syncEvents).toHaveLength(1);
      expect(result.current.entries.map((e) => e.text)).toEqual(["uma vez"]);
    });
  });
});
