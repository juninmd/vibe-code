/**
 * ScheduleRunner.tick must survive a failing backlog sweep or hygiene report:
 * a rejection there must not skip the conflict check or leak as an unhandled rejection.
 */
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { createDb } from "../db";
import { ScheduleRunner } from "./schedule-runner";

type Db = ReturnType<typeof createDb>;

type TickableRunner = {
  tick(): Promise<void>;
  conflictResolver: { check: () => Promise<void> };
};

describe("ScheduleRunner tick", () => {
  let db: Db;
  let savedAutoSweep: string | undefined;

  beforeEach(() => {
    db = createDb(":memory:");
    savedAutoSweep = process.env.VIBE_CODE_AUTO_SWEEP;
    process.env.VIBE_CODE_AUTO_SWEEP = "true";
  });

  afterEach(() => {
    if (savedAutoSweep === undefined) delete process.env.VIBE_CODE_AUTO_SWEEP;
    else process.env.VIBE_CODE_AUTO_SWEEP = savedAutoSweep;
  });

  it("resolves and still runs the conflict check when sweepBacklog rejects", async () => {
    const orchestrator = {
      sweepBacklog: mock(async () => {
        throw new Error("sweep failed");
      }),
    } as any;
    const runner = new ScheduleRunner(db, orchestrator) as unknown as TickableRunner;
    const check = mock(async () => {});
    runner.conflictResolver.check = check;

    await expect(runner.tick()).resolves.toBeUndefined();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("resolves when generateHygieneReport rejects", async () => {
    const orchestrator = { sweepBacklog: mock(async () => {}) } as any;
    const skillRegistry = {
      generateHygieneReport: mock(async () => {
        throw new Error("hygiene failed");
      }),
    } as any;
    const runner = new ScheduleRunner(db, orchestrator, skillRegistry) as unknown as TickableRunner;
    runner.conflictResolver.check = mock(async () => {});

    await expect(runner.tick()).resolves.toBeUndefined();
  });
});
