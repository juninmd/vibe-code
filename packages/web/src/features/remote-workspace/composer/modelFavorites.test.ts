import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FAVORITES_STORAGE_KEY,
  loadFavoriteModels,
  parseFavoriteModels,
  saveFavoriteModels,
  toggleFavoriteModel,
  useFavoriteModels,
} from "./modelFavorites";

describe("modelFavorites", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("parses valid JSON arrays, deduplicating and skipping blanks", () => {
    expect(parseFavoriteModels(null)).toEqual([]);
    expect(parseFavoriteModels("invalid")).toEqual([]);
    expect(parseFavoriteModels(JSON.stringify(["a/1", " ", 42, "a/1", "b/2"]))).toEqual([
      "a/1",
      "b/2",
    ]);
  });

  it("toggles favorites by prepending new pins and removing existing ones", () => {
    const added = toggleFavoriteModel(["b/2"], "a/1");
    expect(added).toEqual(["a/1", "b/2"]);
    expect(toggleFavoriteModel(added, "a/1")).toEqual(["b/2"]);
  });

  it("round-trips through localStorage", () => {
    saveFavoriteModels(["opencode-go/glm-5.3"]);
    expect(window.localStorage.getItem(FAVORITES_STORAGE_KEY)).toBe('["opencode-go/glm-5.3"]');
    expect(loadFavoriteModels()).toEqual(["opencode-go/glm-5.3"]);
  });

  describe("useFavoriteModels under StrictMode", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    // StrictMode double-invokes state updaters; side effects inside them run twice.
    it("writes storage and dispatches the sync event exactly once per toggle", () => {
      const setItem = vi.spyOn(Storage.prototype, "setItem");
      const dispatch = vi.spyOn(window, "dispatchEvent");
      const { result } = renderHook(() => useFavoriteModels(), { wrapper: StrictMode });
      setItem.mockClear();
      dispatch.mockClear();

      act(() => {
        result.current.toggleFavorite("opencode-go/glm-5.3");
      });

      const syncEvents = dispatch.mock.calls.filter(
        ([event]) => event instanceof CustomEvent && event.type === "rw:favorite-models-changed"
      );
      expect(syncEvents).toHaveLength(1);
      expect(setItem.mock.calls.filter(([key]) => key === FAVORITES_STORAGE_KEY)).toHaveLength(1);
      expect(result.current.favorites).toEqual(["opencode-go/glm-5.3"]);
    });
  });
});
