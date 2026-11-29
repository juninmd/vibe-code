import { describe, expect, it } from "bun:test";
import {
  OPENCODE_RUN_PERMISSION,
  OPENCODE_SUPERVISED_PERMISSION,
  OpenCodeEngine,
} from "./opencode";

describe("OpenCode permission rules", () => {
  it("never lets an unattended run read .env files, but keeps examples readable", () => {
    // OpenCode applies the last matching pattern, so the catch-all must come first.
    expect(Object.entries(OPENCODE_RUN_PERMISSION.read as Record<string, string>)).toEqual([
      ["*", "allow"],
      ["*.env", "deny"],
      ["*.env.*", "deny"],
      ["*.env.example", "allow"],
    ]);
  });

  it("asks before a supervised run reads .env files", () => {
    const read = OPENCODE_SUPERVISED_PERMISSION.read as Record<string, string>;
    expect(read["*.env"]).toBe("ask");
    expect(read["*.env.*"]).toBe("ask");
    expect(read["*.env.example"]).toBe("allow");
  });
});

describe("OpenCode shell exit codes", () => {
  it("reports a command that exited non-zero as a failed tool", () => {
    const engine = new OpenCodeEngine();
    const events = engine.parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          tool: "bash",
          callID: "c1",
          state: {
            status: "completed",
            input: { command: "bun test" },
            output: "1 fail",
            metadata: { exit: 1 },
          },
        },
      })
    );
    // OpenCode marks the call completed whatever the exit code.
    expect(events.find((e) => e.type === "tool_result")?.toolResult?.status).toBe("error");
  });

  it("keeps a zero exit a success", () => {
    const events = new OpenCodeEngine().parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          tool: "bash",
          state: {
            status: "completed",
            input: { command: "ls" },
            output: "",
            metadata: { exit: 0 },
          },
        },
      })
    );
    expect(events.find((e) => e.type === "tool_result")?.toolResult?.status).toBe("success");
  });

  it("hands the stored tool item the name, input and exit code of a finished call", () => {
    const events = new OpenCodeEngine().parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          tool: "bash",
          callID: "c9",
          state: {
            status: "completed",
            input: { command: "bun test" },
            output: "1 fail",
            metadata: { exit: 2 },
          },
        },
      })
    );
    expect(events.find((e) => e.type === "tool_result")?.toolResult).toMatchObject({
      toolId: "c9",
      toolName: "bash",
      parameters: { command: "bun test" },
      exitCode: 2,
    });
  });
});
