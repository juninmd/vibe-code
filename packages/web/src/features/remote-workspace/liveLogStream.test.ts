import type { AgentLog, WsServerMessage } from "@vibe-code/shared";
import { describe, expect, it } from "vitest";
import {
  buildLiveLogLines,
  classifyLogKind,
  formatLiveLogsForCopy,
  formatLogTimestamp,
  mergeRawLogEntries,
  rawEntriesFromWsMessage,
  resolveDefaultTerminalMode,
} from "./liveLogStream";

describe("liveLogStream", () => {
  it("classifies stdout, stderr, system, stdin, and tool command lines", () => {
    expect(classifyLogKind("stdout", "plain response")).toBe("stdout");
    expect(classifyLogKind("stderr", "Error: boom")).toBe("stderr");
    expect(classifyLogKind("system", "Session started")).toBe("system");
    expect(classifyLogKind("review", "Review ready")).toBe("system");
    expect(classifyLogKind("stdin", "fix the bug")).toBe("stdin");
    expect(classifyLogKind("stdout", "  Running: bun test")).toBe("tool");
    expect(classifyLogKind("stdout", "  Reading src/index.ts")).toBe("tool");
    expect(classifyLogKind("stdout", "$ bash: git status")).toBe("tool");
  });

  it("extracts raw entries from agent_log, agent_logs_batch, agent_tool_use, and agent_tool_result", () => {
    const single: WsServerMessage = {
      type: "agent_log",
      taskId: "t1",
      runId: "r1",
      stream: "stdout",
      content: "hello",
      timestamp: "2026-11-28T12:00:00.000Z",
    };
    expect(rawEntriesFromWsMessage(single, "t1")).toHaveLength(1);
    expect(rawEntriesFromWsMessage(single, "other")).toEqual([]);

    const batch: WsServerMessage = {
      type: "agent_logs_batch",
      taskId: "t1",
      logs: [
        { runId: "r1", stream: "stdout", content: "a", timestamp: "2026-11-28T12:00:01.000Z" },
        { runId: "r1", stream: "stderr", content: "b", timestamp: "2026-11-28T12:00:02.000Z" },
      ],
    };
    expect(rawEntriesFromWsMessage(batch, "t1")).toHaveLength(2);

    const toolUse: WsServerMessage = {
      type: "agent_tool_use",
      taskId: "t1",
      runId: "r1",
      toolId: "tool-1",
      toolName: "bash",
      parameters: { command: "bun run lint" },
      timestamp: "2026-11-28T12:00:03.000Z",
    };
    expect(rawEntriesFromWsMessage(toolUse, "t1")).toEqual([
      {
        runId: "r1",
        stream: "stdout",
        content: "$ bash: bun run lint",
        timestamp: "2026-11-28T12:00:03.000Z",
      },
    ]);

    const toolErr: WsServerMessage = {
      type: "agent_tool_result",
      taskId: "t1",
      runId: "r1",
      toolId: "tool-1",
      output: "exit code 1",
      status: "error",
      timestamp: "2026-11-28T12:00:04.000Z",
    };
    expect(rawEntriesFromWsMessage(toolErr, "t1")).toEqual([
      {
        runId: "r1",
        stream: "stderr",
        content: "exit code 1",
        timestamp: "2026-11-28T12:00:04.000Z",
      },
    ]);
  });

  it("merges persisted logs and live WS entries without duplicating overlapping records", () => {
    const persisted: AgentLog[] = [
      {
        id: 1,
        runId: "r1",
        stream: "system",
        content: "Run started",
        timestamp: "2026-11-28T12:00:00.000Z",
      },
      {
        id: 2,
        runId: "r1",
        stream: "stdout",
        content: "Running: bun test",
        timestamp: "2026-11-28T12:00:01.000Z",
      },
    ];
    const streamed = [
      {
        runId: "r1",
        stream: "stdout" as const,
        content: "Running: bun test",
        timestamp: "2026-11-28T12:00:01.000Z",
      },
      {
        runId: "r1",
        stream: "stdout" as const,
        content: "All tests passed",
        timestamp: "2026-11-28T12:00:02.000Z",
      },
    ];
    const merged = mergeRawLogEntries(persisted, streamed);
    expect(merged.map((entry) => entry.content)).toEqual([
      "Run started",
      "Running: bun test",
      "All tests passed",
    ]);
  });

  it("preserves repeated log entries while removing overlap between sources", () => {
    const entry = {
      runId: "r1",
      stream: "stdout" as const,
      content: "retry",
      timestamp: "2026-11-28T12:00:01.000Z",
    };
    expect(mergeRawLogEntries([entry, entry], [entry])).toEqual([entry, entry]);
    expect(mergeRawLogEntries([entry], [entry, entry])).toEqual([entry, entry]);
  });

  it("strips ANSI codes, splits multiline entries, and formats lines for clipboard copy", () => {
    const esc = String.fromCharCode(27);
    const lines = buildLiveLogLines([
      {
        runId: "r1",
        stream: "stdout",
        content: `${esc}[32mRunning: bun test${esc}[0m\npassed 4 tests`,
        timestamp: "2026-11-28T12:00:05.000Z",
      },
      {
        runId: "r1",
        stream: "stderr",
        content: "   \n",
        timestamp: "2026-11-28T12:00:06.000Z",
      },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0].kind).toBe("tool");
    expect(lines[0].content).toBe("Running: bun test");
    expect(lines[1].kind).toBe("stdout");
    expect(lines[1].content).toBe("passed 4 tests");

    const ts = formatLogTimestamp("2026-11-28T12:00:05.000Z");
    expect(ts).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(formatLogTimestamp("invalid")).toBe("");

    const copied = formatLiveLogsForCopy(lines);
    expect(copied).toBe(`[${ts}] [stdout] Running: bun test\n[${ts}] [stdout] passed 4 tests`);
  });

  it("defaults to live mode unless an interactive PTY is already running", () => {
    expect(resolveDefaultTerminalMode({ ptyLive: false })).toBe("live");
    expect(resolveDefaultTerminalMode({ ptyLive: true })).toBe("pty");
  });
});
