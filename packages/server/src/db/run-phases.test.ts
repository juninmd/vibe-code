import { describe, expect, it } from "bun:test";
import { createDb } from "./index";

function seedRun() {
  const db = createDb(":memory:");
  const repo = db.repos.create({ url: "https://github.com/test/phases.git" });
  const task = db.tasks.create({ title: "Phases", repoId: repo.id });
  const run = db.runs.create(task.id, "opencode");
  return { db, run };
}

describe("run phase timings", () => {
  it("closes the previous phase when the next one starts", () => {
    const { db, run } = seedRun();
    db.runPhases.switch(run.id, "setup");
    db.runPhases.switch(run.id, "generating");

    const phases = db.runPhases.listByRun(run.id);
    expect(phases).toHaveLength(2);
    expect(phases[0]).toMatchObject({ phase: "setup", status: "completed" });
    expect(phases[0].finishedAt).not.toBeNull();
    expect(phases[0].durationMs).not.toBeNull();
    expect(phases[1]).toMatchObject({ phase: "generating", status: "running" });
    expect(phases[1].finishedAt).toBeNull();
  });

  it("does not duplicate a repeated phase", () => {
    const { db, run } = seedRun();
    db.runPhases.switch(run.id, "generating");
    db.runPhases.switch(run.id, "generating");
    expect(db.runPhases.listByRun(run.id)).toHaveLength(1);
  });

  it("finishes the open phase with a classified error", () => {
    const { db, run } = seedRun();
    db.runPhases.switch(run.id, "validating");
    db.runPhases.finish(run.id, "failed", "validation_failed", "Verification failed: lint");

    const phase = db.runPhases.listByRun(run.id)[0];
    expect(phase).toMatchObject({
      phase: "validating",
      status: "failed",
      errorCode: "validation_failed",
    });
    expect(phase.finishedAt).not.toBeNull();
  });

  it("stores the failure code on the run", () => {
    const { db, run } = seedRun();
    db.runs.updateStatus(run.id, "failed", {
      failure_code: "agent_timeout",
      error_message: "Agent timed out",
    });
    const updated = db.runs.getById(run.id);
    expect(updated?.failureCode).toBe("agent_timeout");
  });
});
