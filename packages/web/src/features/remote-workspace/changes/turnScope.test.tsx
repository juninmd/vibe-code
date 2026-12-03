import { describe, expect, it } from "vitest";
import { turnScopes } from "./turnScope";

describe("turnScopes", () => {
  it("keeps only turns with a checkpoint that were not undone, oldest first", () => {
    const runs = [
      { id: "c", startedAt: "2026-01-01T12:00:00Z", checkpoint: "sha3" },
      { id: "b", startedAt: "2026-01-01T11:00:00Z", checkpoint: "sha2", rewoundAt: "x" },
      { id: "a", startedAt: "2026-01-01T10:00:00Z", checkpoint: "sha1" },
      { id: "n", startedAt: "2026-01-01T09:00:00Z", checkpoint: null },
    ];
    const scopes = turnScopes(runs, () => "hh");
    expect(scopes.map((s) => s.id)).toEqual(["a", "c"]);
    expect(scopes[1].label).toBe("Turno 2 · hh");
  });
});
