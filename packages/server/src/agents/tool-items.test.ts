import { describe, expect, it } from "bun:test";
import { createDb } from "../db";
import { handleAgentEvent } from "./orchestrator/event-handler";
import { clipOutput, TOOL_OUTPUT_LIMIT, toolKind, toolStatus } from "./tool-items";

// Built at runtime so secret scanners do not flag this fake fixture.
const FAKE_PAT = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");

describe("toolKind", () => {
  it("groups engine tool names by what they do", () => {
    expect(toolKind("bash")).toBe("command");
    expect(toolKind("Edit")).toBe("file_change");
    expect(toolKind("grep")).toBe("file_search");
    expect(toolKind("webfetch")).toBe("web");
    expect(toolKind("task")).toBe("subagent");
    expect(toolKind("github_create_issue")).toBe("mcp");
    expect(toolKind("mystery")).toBe("other");
    expect(toolKind("")).toBe("other");
  });
});

describe("toolStatus / clipOutput", () => {
  it("tells an interrupted call from a failed one", () => {
    expect(toolStatus({ status: "error", output: "Tool interrupted" })).toBe("interrupted");
    expect(toolStatus({ status: "error", output: "Tool execution aborted" })).toBe("interrupted");
    expect(toolStatus({ status: "error", output: "Task cancelled", toolName: "task" })).toBe(
      "interrupted"
    );
    expect(toolStatus({ status: "error", output: "Task cancelled", toolName: "bash" })).toBe(
      "failed"
    );
    expect(
      toolStatus({ status: "error", output: "stopped", metadata: { interrupted: true } })
    ).toBe("interrupted");
    expect(toolStatus({ status: "error", output: "boom" })).toBe("failed");
    expect(toolStatus({ output: "ok" })).toBe("completed");
  });

  it("bounds stored output safely without splitting UTF-16 surrogate pairs", () => {
    expect(clipOutput("short")).toEqual({ text: "short", truncated: false });
    const long = clipOutput("x".repeat(TOOL_OUTPUT_LIMIT + 5));
    expect(long.text).toHaveLength(TOOL_OUTPUT_LIMIT);
    expect(long.truncated).toBe(true);

    const withBoundaryEmoji = `${"a".repeat(TOOL_OUTPUT_LIMIT - 1)}😀tail`;
    const safe = clipOutput(withBoundaryEmoji);
    expect(safe.truncated).toBe(true);
    expect(safe.text).toHaveLength(TOOL_OUTPUT_LIMIT - 1);
  });
});

describe("tool items from agent events", () => {
  const hub = { broadcastToTask() {}, broadcastAll() {} } as never;

  function setup() {
    const db = createDb(":memory:");
    const repo = db.repos.create({ url: "https://github.com/test/repo.git" });
    const task = db.tasks.create({ title: "t", repoId: repo.id });
    const run = db.runs.create(task.id, "opencode");
    return { db, task, run };
  }

  it("keeps one row per call, updated from running to its result", async () => {
    const { db, task, run } = setup();
    await handleAgentEvent(
      {
        type: "tool_use",
        toolUse: { toolId: "c1", toolName: "bash", parameters: { command: "ls" } },
      },
      run.id,
      task.id,
      db,
      hub
    );
    expect(db.toolItems.listByRun(run.id)[0]).toMatchObject({ status: "running", kind: "command" });
    await handleAgentEvent(
      { type: "tool_result", toolResult: { toolId: "c1", output: "a.txt", status: "success" } },
      run.id,
      task.id,
      db,
      hub
    );
    const items = db.toolItems.listByRun(run.id);
    expect(items).toHaveLength(1);
    // The result carried no name or input, so the call's own are kept.
    expect(items[0]).toMatchObject({
      status: "completed",
      toolName: "bash",
      input: { command: "ls" },
      output: "a.txt",
    });
  });

  it("stores a finished call that never had a tool_use, with its exit code", async () => {
    const { db, task, run } = setup();
    await handleAgentEvent(
      {
        type: "tool_result",
        toolResult: {
          toolId: "c2",
          output: "1 fail",
          status: "error",
          toolName: "bash",
          parameters: { command: "bun test" },
          exitCode: 1,
        },
      },
      run.id,
      task.id,
      db,
      hub
    );
    expect(db.toolItems.listByRun(run.id)[0]).toMatchObject({
      status: "failed",
      kind: "command",
      exitCode: 1,
    });
  });

  it("redacts secrets in stored output", async () => {
    const { db, task, run } = setup();
    await handleAgentEvent(
      {
        type: "tool_result",
        toolResult: {
          toolId: "c3",
          output: `token=${FAKE_PAT}`,
          toolName: "bash",
        },
      },
      run.id,
      task.id,
      db,
      hub
    );
    expect(db.toolItems.listByRun(run.id)[0].output).not.toContain("ghp_abcdefghij");
  });

  it("closes calls still running when the run ends", async () => {
    const { db, task, run } = setup();
    await handleAgentEvent(
      { type: "tool_use", toolUse: { toolId: "c4", toolName: "bash", parameters: {} } },
      run.id,
      task.id,
      db,
      hub
    );
    db.runs.updateStatus(run.id, "failed");
    expect(db.toolItems.listByRun(run.id)[0]).toMatchObject({ status: "interrupted" });
  });

  it("never moves a finished call back to running or clears its truncated flag", () => {
    const { db, run } = setup();
    const base = { runId: run.id, toolId: "c5", toolName: "bash", kind: "command" as const };
    db.toolItems.upsert({ ...base, status: "completed", output: "x", truncated: true });
    db.toolItems.upsert({ ...base, status: "running" });
    expect(db.toolItems.listByRun(run.id)[0]).toMatchObject({
      status: "completed",
      truncated: true,
      output: "x",
    });
  });

  it("redacts and bounds the stored input", () => {
    const { db, run } = setup();
    db.toolItems.upsert({
      runId: run.id,
      toolId: "c6",
      toolName: "write",
      kind: "file_change",
      status: "completed",
      input: {
        filePath: "a.txt",
        content: "y".repeat(50_000),
        header: `Authorization: Bearer ${FAKE_PAT}`,
      },
    });
    const [item] = db.toolItems.listByRun(run.id);
    expect(item.input.filePath).toBe("a.txt");
    expect(String(item.input.content).length).toBeLessThan(2_100);
    expect(JSON.stringify(item.input)).not.toContain("ghp_abcdefghij");
  });

  it("stores nothing for a call with no id, so no orphan stays running", async () => {
    const { db, task, run } = setup();
    await handleAgentEvent(
      { type: "tool_use", toolUse: { toolId: "", toolName: "bash", parameters: {} } },
      run.id,
      task.id,
      db,
      hub
    );
    await handleAgentEvent(
      { type: "tool_result", toolResult: { toolId: "", output: "ok" } },
      run.id,
      task.id,
      db,
      hub
    );
    expect(db.toolItems.listByRun(run.id)).toEqual([]);
  });
});
