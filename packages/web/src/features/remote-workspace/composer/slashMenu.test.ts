import { describe, expect, it } from "vitest";
import { filterSlash, slashQuery } from "./slashMenu";

describe("slashQuery", () => {
  it("opens only while a bare /word is typed", () => {
    expect(slashQuery("/fro")).toBe("fro");
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/frontend-design fix")).toBeNull();
    expect(slashQuery("texto /x")).toBeNull();
  });
});
describe("filterSlash", () => {
  const items = [
    { name: "frontend-design", description: "UI" },
    { name: "test-writer", description: "write frontend tests" },
    { name: "db-admin", description: "sqlite" },
  ];
  it("puts prefix matches before description matches", () => {
    expect(filterSlash(items, "front").map((i) => i.name)).toEqual([
      "frontend-design",
      "test-writer",
    ]);
    expect(filterSlash(items, "zzz")).toEqual([]);
  });
});
