import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { AgentEvent } from "../engine";
import { handleAgentEvent } from "./event-handler";

const mockDb = {
  logs: { create: mock() },
  runs: {
    getById: mock(),
    updateStatus: mock(),
    updateCostStats: mock(),
    updateSessionId: mock(),
  },
  toolItems: { upsert: mock() },
  settings: { get: mock() },
} as any;

const mockHub = {
  broadcastToTask: mock(),
  batchLog: mock(),
  batchLive: mock(),
  publishUsage: mock(),
  broadcastAll: mock(),
} as any;

describe("handleAgentEvent watchdog activity tracking", () => {
  beforeEach(() => {
    mockDb.logs.create.mockClear();
    mockDb.runs.getById.mockReset();
    mockDb.runs.updateStatus.mockClear();
    mockDb.runs.updateCostStats.mockClear();
    mockDb.runs.updateSessionId.mockClear();
    mockDb.toolItems.upsert.mockClear();
    mockHub.broadcastToTask.mockClear();
    mockHub.batchLog.mockClear();
    mockHub.batchLive.mockClear();
    mockHub.publishUsage.mockClear();
    mockHub.broadcastAll.mockClear();
  });

  it("resets inactivity on live_text streaming events", async () => {
    const onActivity = mock();
    const event: AgentEvent = {
      type: "live_text",
      live: { partId: "p1", partType: "text", text: "Working on fix", done: false },
    };
    await handleAgentEvent(event, "run-1", "task-1", mockDb, mockHub, onActivity);
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(mockHub.batchLive).toHaveBeenCalledTimes(1);
  });

  it("resets inactivity on usage events", async () => {
    const onActivity = mock();
    const event: AgentEvent = {
      type: "usage",
      usage: {
        contextUsed: 4_000,
        contextLimit: 200_000,
        step: { input: 3_000, output: 500, reasoning: 100, cacheRead: 400, cacheWrite: 0 },
      },
    };
    await handleAgentEvent(event, "run-1", "task-1", mockDb, mockHub, onActivity);
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(mockHub.publishUsage).toHaveBeenCalledTimes(1);
  });

  it("resets inactivity on cost events even when content is omitted", async () => {
    const onActivity = mock();
    const event: AgentEvent = {
      type: "cost",
      costStats: { total_tokens: 150, input_tokens: 100, output_tokens: 50 },
    };
    await handleAgentEvent(event, "run-1", "task-1", mockDb, mockHub, onActivity);
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(mockDb.runs.updateCostStats).toHaveBeenCalledTimes(1);
  });

  it("resets inactivity on tool_result events", async () => {
    const onActivity = mock();
    const event: AgentEvent = {
      type: "tool_result",
      toolResult: { toolId: "t1", toolName: "bash", output: "ok", status: "success" },
    };
    await handleAgentEvent(event, "run-1", "task-1", mockDb, mockHub, onActivity);
    expect(onActivity).toHaveBeenCalledTimes(1);
  });

  it("does NOT reset inactivity on system heartbeat logs", async () => {
    const onActivity = mock();
    const heartbeat: AgentEvent = {
      type: "log",
      stream: "system",
      content: "  Still running... 30s",
    };
    await handleAgentEvent(heartbeat, "run-1", "task-1", mockDb, mockHub, onActivity);
    expect(onActivity).not.toHaveBeenCalled();
  });
});
