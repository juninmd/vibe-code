import { describe, expect, test } from "bun:test";
import { assertSafeRef, parseNameStatusZ, parseNumstatZ } from "./diff-z";

describe("parseNumstatZ", () => {
  test("keeps raw paths (unicode, spaces) and reads renames as old/new", () => {
    const out = "1\t2\tcafé.ts\0-\t-\timg bin.png\0" + "0\t0\t\0src/a.ts\0src/sub/b.ts\0";
    expect(parseNumstatZ(out)).toEqual([
      { additions: 1, deletions: 2, path: "café.ts", oldPath: undefined },
      { additions: 0, deletions: 0, path: "img bin.png", oldPath: undefined },
      { additions: 0, deletions: 0, path: "src/sub/b.ts", oldPath: "src/a.ts" },
    ]);
  });
});

describe("parseNameStatusZ", () => {
  test("maps statuses and rename old paths by the new path", () => {
    const m = parseNameStatusZ("M\0a.ts\0A\0b.ts\0D\0c.ts\0R100\0old.ts\0src/new.ts\0");
    expect(m.get("a.ts")?.status).toBe("modified");
    expect(m.get("b.ts")?.status).toBe("added");
    expect(m.get("c.ts")?.status).toBe("deleted");
    expect(m.get("src/new.ts")).toEqual({ status: "renamed", oldPath: "old.ts" });
  });
});

describe("assertSafeRef", () => {
  test("rejects option-like refs, accepts normal branches", () => {
    expect(() => assertSafeRef("--output=/tmp/x")).toThrow();
    expect(() => assertSafeRef("a b")).toThrow();
    expect(() => assertSafeRef("origin/feature/x-1")).not.toThrow();
  });
});
