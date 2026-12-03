import { describe, expect, it } from "vitest";
import { changeKind, totalsByKind } from "./changeStats";
import { formatNotes, parseNotes } from "./diffNotes";
import { lineAnchor, parsePatch } from "./diffParse";

const PATCH = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -3,4 +3,4 @@ fn
 keep
-old
+new
 tail
\\ No newline at end of file
`;

describe("parsePatch", () => {
  it("renders a patch that has no hunk header yet", () => {
    const p = parsePatch("--- /dev/null\n+++ b/new.md\n+a\n+b\n");
    expect(p.preamble).toHaveLength(2);
    expect(p.hunks).toHaveLength(1);
    expect(p.hunks[0].lines).toMatchObject([
      { kind: "add", text: "a", newNo: 1 },
      { kind: "add", text: "b", newNo: 2 },
    ]);
  });

  it("numbers old and new lines per hunk", () => {
    const p = parsePatch(PATCH);
    expect(p.preamble).toHaveLength(4);
    const [keep, del, add, tail, marker] = p.hunks[0].lines;
    expect(keep).toMatchObject({ kind: "ctx", oldNo: 3, newNo: 3 });
    expect(del).toMatchObject({ kind: "del", oldNo: 4 });
    expect(add).toMatchObject({ kind: "add", newNo: 4 });
    expect(tail).toMatchObject({ oldNo: 5, newNo: 5 });
    expect(marker.kind).toBe("meta");
  });
  it("anchors removed lines to the old file and everything else to the new one", () => {
    const [, del, add] = parsePatch(PATCH).hunks[0].lines;
    expect(lineAnchor(del)).toEqual({ side: "old", no: 4 });
    expect(lineAnchor(add)).toEqual({ side: "new", no: 4 });
  });
  it("handles an empty patch", () => {
    expect(parsePatch("")).toEqual({ preamble: [], hunks: [] });
  });
});

describe("review notes", () => {
  it("sends only open notes and quotes the line", () => {
    const text = formatNotes([
      {
        id: "1",
        path: "a.ts",
        side: "new",
        line: 4,
        snippet: "  new",
        text: "renomear",
        resolved: false,
      },
      { id: "2", path: "b.ts", side: "old", line: 9, snippet: "x", text: "ok", resolved: true },
    ]);
    expect(text).toContain("(1)");
    expect(text).toContain("`a.ts:4`: renomear");
    expect(text).not.toContain("b.ts");
  });
  it("survives corrupt storage", () => {
    expect(parseNotes("nope")).toEqual([]);
    expect(parseNotes('[{"id":"1"}]')).toEqual([]);
  });
});

describe("changeKind", () => {
  it("separates tests and generated files from code", () => {
    expect(changeKind("src/a.test.ts")).toBe("test");
    expect(changeKind("e2e/x.spec.ts")).toBe("test");
    expect(changeKind("bun.lock")).toBe("generated");
    expect(changeKind("src/a.ts")).toBe("code");
    expect(totalsByKind([{ path: "a.test.ts", additions: 2, deletions: 1 }]).test).toEqual({
      add: 2,
      del: 1,
    });
  });
});
