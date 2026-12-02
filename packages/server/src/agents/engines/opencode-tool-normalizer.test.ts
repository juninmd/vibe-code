import { describe, expect, it } from "bun:test";
import {
  extractApplyPatchFiles,
  extractToolDiff,
  isCommandToolName,
  isOpenCodeCommandFailed,
  isOpenCodeToolInterrupted,
  safeTruncate,
  splitsSurrogatePair,
  unwrapNativeReadOutput,
} from "./opencode-tool-normalizer";

describe("unwrapNativeReadOutput", () => {
  it("strips file envelope and preserves trailing instructions", () => {
    const raw =
      "<path>src/app.ts</path>\n<type>file</type>\n<content>\n1: const a = 1;\n2: export { a };\n</content>\n(Truncated — use offset to read more)";
    expect(unwrapNativeReadOutput(raw)).toBe(
      "1: const a = 1;\n2: export { a };\n(Truncated — use offset to read more)"
    );
  });

  it("handles inline content immediately after <content> tag (real CLI fixture shape)", () => {
    const raw =
      "<path>C:/repo/workdir/hello.txt</path>\n<type>file</type>\n<content>1: hello from opencode\n\n(End of file - total 1 lines)\n</content>";
    expect(unwrapNativeReadOutput(raw)).toBe(
      "1: hello from opencode\n\n(End of file - total 1 lines)"
    );
  });

  it("strips directory entries envelope", () => {
    const raw = "<path>src</path>\n<type>directory</type>\n<entries>\nindex.ts\nutils/\n</entries>";
    expect(unwrapNativeReadOutput(raw)).toBe("index.ts\nutils/");
  });

  it("returns plain non-enveloped text unchanged", () => {
    expect(unwrapNativeReadOutput("plain output")).toBe("plain output");
  });
});

describe("isCommandToolName / isOpenCodeCommandFailed", () => {
  it("detects command tools and ignores MCP and file tools", () => {
    expect(isCommandToolName("bash")).toBe(true);
    expect(isCommandToolName("shell")).toBe(true);
    expect(isCommandToolName("run_command")).toBe(true);
    expect(isCommandToolName("terminal")).toBe(true);
    expect(isCommandToolName("read")).toBe(false);
    expect(isCommandToolName("edit")).toBe(false);
    expect(isCommandToolName("mcp__bash_runner")).toBe(false);
  });

  it("flags non-zero exit/exitCode only for command tools", () => {
    expect(isOpenCodeCommandFailed("bash", { exit: 1 })).toBe(true);
    expect(isOpenCodeCommandFailed("shell", { exitCode: 127 })).toBe(true);
    expect(isOpenCodeCommandFailed("bash", { exitCode: 0 })).toBe(false);
    expect(isOpenCodeCommandFailed("read", { exitCode: 1 })).toBe(false);
    expect(isOpenCodeCommandFailed("mcp__bash", { exit: 2 })).toBe(false);
  });
});

describe("isOpenCodeToolInterrupted", () => {
  it("recognizes metadata.interrupted and OpenCode abort/cancel messages", () => {
    expect(isOpenCodeToolInterrupted("bash", "anything", { interrupted: true })).toBe(true);
    expect(isOpenCodeToolInterrupted("bash", "Tool interrupted")).toBe(true);
    expect(isOpenCodeToolInterrupted("bash", "Tool execution aborted")).toBe(true);
    expect(isOpenCodeToolInterrupted("task", "Task cancelled")).toBe(true);
    expect(isOpenCodeToolInterrupted("bash", "Task cancelled")).toBe(false);
    expect(isOpenCodeToolInterrupted("bash", "Command failed")).toBe(false);
  });
});

describe("extractApplyPatchFiles / extractToolDiff", () => {
  it("extracts added, modified, and moved files from apply_patch metadata", () => {
    const metadata = {
      files: [
        { type: "add", filePath: "src/new.ts" },
        { type: "move", filePath: "src/old.ts", movePath: "src/renamed.ts" },
        { type: "update" }, // missing filePath -> skipped
      ],
      diff: "--- a/src/old.ts\n+++ b/src/renamed.ts",
    };
    expect(extractApplyPatchFiles(metadata)).toEqual([
      { operation: "add", path: "src/new.ts" },
      { operation: "move", path: "src/renamed.ts", oldPath: "src/old.ts" },
    ]);
    expect(extractToolDiff(metadata)).toBe("--- a/src/old.ts\n+++ b/src/renamed.ts");
  });

  it("falls back to metadata.patch when diff is absent", () => {
    expect(extractToolDiff({ patch: "@@ -1 +1 @@" })).toBe("@@ -1 +1 @@");
    expect(extractToolDiff({})).toBeUndefined();
  });
});

describe("safeTruncate / splitsSurrogatePair", () => {
  it("avoids splitting UTF-16 surrogate pairs at the cutoff boundary", () => {
    const emoji = "😀"; // 2 UTF-16 code units
    const text = `abc${emoji}def`; // indices: 0:a 1:b 2:c 3:high 4:low 5:d ...
    expect(splitsSurrogatePair(text, 4)).toBe(true);
    expect(splitsSurrogatePair(text, 5)).toBe(false);

    const clipped = safeTruncate(text, 4);
    expect(clipped).toEqual({ text: "abc", truncated: true });
    expect(safeTruncate(text, 5)).toEqual({ text: `abc${emoji}`, truncated: true });
    expect(safeTruncate(text, 20)).toEqual({ text, truncated: false });
  });
});
