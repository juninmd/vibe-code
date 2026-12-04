import { describe, expect, it } from "bun:test";
import { type OpenCodeAccumulators, OpenCodeEngine } from "./opencode";

describe("OpenCodeEngine.parseLine T3 protocol parity", () => {
  const engine = new OpenCodeEngine();

  it("recovers structured events after CLI diagnostics with quotes and stray braces", () => {
    const first = JSON.stringify({ type: "text", part: { text: 'Resposta com "aspas" e }' } });
    const second = JSON.stringify({ type: "text", part: { text: "Continuação" } });
    const logs = engine.parseLine(`diagnostic: } "unclosed ${first}{invalid}${second}`);
    expect(logs.map((event) => event.content)).toEqual(['Resposta com "aspas" e }', "Continuação"]);
  });

  it("renders identified CLI reasoning as a conversation part", () => {
    const events = engine.parseLine(
      JSON.stringify({ type: "reasoning", part: { id: "prt_reason", text: "Checking" } })
    );
    expect(events).toContainEqual({
      type: "live_text",
      live: { partId: "prt_reason", partType: "reasoning", text: "Checking", done: true },
    });
  });

  it("emits tool_use and status when a tool part enters running state", () => {
    const events = engine.parseLine(
      JSON.stringify({
        type: "part",
        part: {
          type: "tool",
          tool: "bash",
          callID: "call_run_1",
          state: { status: "running", input: { command: "bun test" } },
        },
      })
    );
    expect(events.find((e) => e.type === "tool_use")?.toolUse).toEqual({
      toolId: "call_run_1",
      toolName: "bash",
      parameters: { command: "bun test" },
    });
    expect(events.find((e) => e.type === "status")?.content).toBe("  Running: bun test");
  });

  it("handles part.type === 'reasoning' and hyphenated step-start / step-finish parts", () => {
    const reasoning = engine.parseLine(
      JSON.stringify({
        type: "part",
        part: { type: "reasoning", text: "Checking edge cases" },
      })
    );
    expect(reasoning.find((e) => e.type === "status")?.content).toBe("Thinking...");
    expect(reasoning.find((e) => e.type === "log")?.content).toBe("💭 Checking edge cases");

    const started = engine.parseLine(
      JSON.stringify({
        type: "part",
        part: { type: "step-start" },
      })
    );
    expect(started).toEqual([{ type: "status", content: "Working..." }]);

    const finished = engine.parseLine(
      JSON.stringify({
        type: "part",
        part: {
          id: "prt_step_1",
          type: "step-finish",
          tokens: { input: 1200, output: 300, reasoning: 150, cache: { read: 1000, write: 250 } },
        },
      })
    );
    expect(finished.find((e) => e.type === "cost")?.costStats).toMatchObject({
      input_tokens: 1200,
      output_tokens: 450,
      total_tokens: 1650,
      cached: 1000,
    });
    const sysLog = finished.find((e) => e.type === "log" && e.stream === "system")?.content;
    expect(sysLog).toBe("  tokens in:1,200 out:450  (cache r:1,000 w:250)");
  });

  it("deduplicates repeated step-finish parts by part.id when accumulating", () => {
    const acc: OpenCodeAccumulators = {
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      cached: 0,
      input_cost: 0,
      output_cost: 0,
      total_cost: 0,
    };
    const stepLine = JSON.stringify({
      type: "step_finish",
      part: {
        id: "prt_dup_1",
        type: "step-finish",
        tokens: { input: 100, output: 50, reasoning: 25 },
        cost: 0.002,
      },
    });

    const first = engine.parseLine(stepLine, acc);
    const second = engine.parseLine(stepLine, acc);
    expect(first.find((e) => e.type === "cost")?.costStats?.output_tokens).toBe(75);
    expect(second).toEqual([]);
    expect(acc.input_tokens).toBe(100);
    expect(acc.output_tokens).toBe(75);
    expect(acc.total_tokens).toBe(175);
  });

  it("unwraps OpenCode read XML envelope in toolResult.output", () => {
    const events = engine.parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          type: "tool",
          tool: "read",
          callID: "call_read_1",
          state: {
            status: "completed",
            input: { filePath: "src/index.ts" },
            output:
              "<path>src/index.ts</path>\n<type>file</type>\n<content>\n1: export const x = 1;\n</content>",
          },
        },
      })
    );
    expect(events.find((e) => e.type === "tool_result")?.toolResult?.output).toBe(
      "1: export const x = 1;"
    );
  });

  it("scopes non-zero exit code failures to command tools only", () => {
    const nonCommand = engine.parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          type: "tool",
          tool: "read",
          callID: "c_read",
          state: {
            status: "completed",
            input: { filePath: "README.md" },
            output: "hello",
            metadata: { exitCode: 1 },
          },
        },
      })
    );
    expect(nonCommand.find((e) => e.type === "tool_result")?.toolResult?.status).toBe("success");
    expect(nonCommand.some((e) => e.stream === "stderr")).toBe(false);
  });

  it("extracts changed file names for apply_patch labels", () => {
    const events = engine.parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          type: "tool",
          tool: "apply_patch",
          callID: "c_patch",
          state: {
            status: "completed",
            input: { patchText: "*** Begin Patch" },
            output: "Success",
            metadata: {
              files: [
                { type: "update", filePath: "src/a.ts" },
                { type: "add", filePath: "src/b.ts" },
              ],
            },
          },
        },
      })
    );
    expect(events.find((e) => e.type === "log" && e.stream === "stdout")?.content).toBe(
      "  Editing src/a.ts (+1 more)"
    );
  });

  it("marks metadata.interrupted tool errors with Tool interrupted marker", () => {
    const events = engine.parseLine(
      JSON.stringify({
        type: "tool_use",
        part: {
          type: "tool",
          tool: "bash",
          callID: "c_int",
          state: {
            status: "error",
            input: { command: "sleep 60" },
            error: "Process terminated",
            metadata: { interrupted: true },
          },
        },
      })
    );
    expect(events.find((e) => e.type === "tool_result")?.toolResult).toMatchObject({
      status: "error",
      output: "Tool interrupted",
    });
  });

  it("humanizes OpenCode APIError <none> responses using HTML title and status code", () => {
    const events = engine.parseLine(
      JSON.stringify({
        type: "error",
        error: {
          name: "APIError",
          data: {
            message: "<none>",
            statusCode: 502,
            responseBody: "<html><head><title>502 Bad Gateway</title></head></html>",
          },
        },
      })
    );
    expect(events.find((e) => e.type === "error")?.content).toBe("502 Bad Gateway (HTTP 502).");
  });
});
