import { describe, expect, it } from "vitest";
import { lineAnchor, parsePatch } from "./diffParse";
import { buildSplitRows } from "./diffSplit";

const SAMPLE = `diff --git a/app.ts b/app.ts
--- a/app.ts
+++ b/app.ts
@@ -1,5 +1,6 @@
 const a = 1;
-const b = 2;
-const c = 3;
+const b = 20;
+const c = 30;
+const d = 40;
 export { a };
\\ No newline at end of file
`;

describe("buildSplitRows", () => {
  it("pairs contiguous deletions and additions and pads unequal runs with null", () => {
    const parsed = parsePatch(SAMPLE);
    const rows = buildSplitRows(parsed.hunks[0]);

    expect(rows).toHaveLength(6);
    expect(rows[0].left?.kind).toBe("ctx");
    expect(rows[0].right?.kind).toBe("ctx");

    expect(rows[1].left).toMatchObject({ kind: "del", text: "const b = 2;", oldNo: 2 });
    expect(rows[1].right).toMatchObject({ kind: "add", text: "const b = 20;", newNo: 2 });

    expect(rows[2].left).toMatchObject({ kind: "del", text: "const c = 3;", oldNo: 3 });
    expect(rows[2].right).toMatchObject({ kind: "add", text: "const c = 30;", newNo: 3 });

    expect(rows[3].left).toBeNull();
    expect(rows[3].right).toMatchObject({ kind: "add", text: "const d = 40;", newNo: 4 });

    expect(rows[4].left?.kind).toBe("ctx");
    expect(rows[4].right?.kind).toBe("ctx");
    expect(rows[5].left?.kind).toBe("meta");
    expect(rows[5].right?.kind).toBe("meta");
  });

  it("preserves lineAnchor compatibility on both left and right sides", () => {
    const parsed = parsePatch(SAMPLE);
    const rows = buildSplitRows(parsed.hunks[0]);

    expect(rows[1].left && lineAnchor(rows[1].left)).toEqual({ side: "old", no: 2 });
    expect(rows[1].right && lineAnchor(rows[1].right)).toEqual({ side: "new", no: 2 });
    expect(rows[0].right && lineAnchor(rows[0].right)).toEqual({ side: "new", no: 1 });
  });

  it("flushes when a deletion follows an addition without context", () => {
    const rows = buildSplitRows({
      header: "@@ -1,2 +1,2 @@",
      lines: [
        { kind: "add", text: "first", newNo: 1 },
        { kind: "del", text: "old", oldNo: 1 },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ left: null, right: { kind: "add", text: "first", newNo: 1 } });
    expect(rows[1]).toEqual({ left: { kind: "del", text: "old", oldNo: 1 }, right: null });
  });
});
