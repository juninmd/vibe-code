import { describe, expect, it } from "vitest";
import {
  areAllDirectoriesCollapsed,
  buildDiffTree,
  collectDirectoryPaths,
  flattenTreeFilePaths,
  toggleAllDirectories,
} from "./diffTree";

describe("diffTree", () => {
  const files = [
    { path: "README.md", additions: 2, deletions: 1 },
    { path: "packages/web/src/features/a.ts", additions: 10, deletions: 3 },
    { path: "packages/web/src/features/b.ts", additions: 5, deletions: 2 },
    { path: "packages/web/src/utils/c.ts", additions: 4, deletions: 0 },
  ];

  it("compacts single-child directories and rolls up additions and deletions", () => {
    const tree = buildDiffTree(files);
    expect(tree).toHaveLength(2);

    const rootDir = tree[0];
    expect(rootDir.kind).toBe("directory");
    if (rootDir.kind !== "directory") throw new Error("expected directory");
    expect(rootDir.name).toBe("packages/web/src");
    expect(rootDir.path).toBe("packages/web/src");
    expect(rootDir.stat).toEqual({ additions: 19, deletions: 5 });
    expect(rootDir.children.map((c) => c.name)).toEqual(["features", "utils"]);

    const readme = tree[1];
    expect(readme.kind).toBe("file");
    expect(readme.name).toBe("README.md");
  });

  it("flattens file paths in visual tree order (directories before root files)", () => {
    const tree = buildDiffTree(files);
    expect(flattenTreeFilePaths(tree)).toEqual([
      "packages/web/src/features/a.ts",
      "packages/web/src/features/b.ts",
      "packages/web/src/utils/c.ts",
      "README.md",
    ]);
  });

  it("collects compacted directory paths and toggles collapse-all cleanly", () => {
    const tree = buildDiffTree(files);
    const dirs = collectDirectoryPaths(tree);
    expect(dirs).toEqual([
      "packages/web/src",
      "packages/web/src/features",
      "packages/web/src/utils",
    ]);

    const empty = new Set<string>();
    expect(areAllDirectoriesCollapsed(dirs, empty)).toBe(false);

    const collapsed = toggleAllDirectories(dirs, empty);
    expect(areAllDirectoriesCollapsed(dirs, collapsed)).toBe(true);
    expect([...collapsed]).toEqual(dirs);

    const expanded = toggleAllDirectories(dirs, collapsed);
    expect(areAllDirectoriesCollapsed(dirs, expanded)).toBe(false);
    expect(expanded.size).toBe(0);
  });

  it("returns an empty list for empty inputs and ignores blank paths", () => {
    expect(buildDiffTree([])).toEqual([]);
    expect(buildDiffTree([{ path: "", additions: 1, deletions: 0 }])).toEqual([]);
    expect(areAllDirectoriesCollapsed([], new Set())).toBe(false);
  });
});
