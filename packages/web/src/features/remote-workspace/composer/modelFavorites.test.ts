import { beforeEach, describe, expect, it } from "vitest";
import {
  FAVORITES_STORAGE_KEY,
  loadFavoriteModels,
  parseFavoriteModels,
  saveFavoriteModels,
  toggleFavoriteModel,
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
});
