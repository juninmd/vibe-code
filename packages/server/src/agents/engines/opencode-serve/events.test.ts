import { describe, expect, it } from "bun:test";
import {
  errorMessage,
  parseQuestions,
  promptModel,
  providerFailureHint,
  ServeEventMapper,
} from "./events";

const SID = "ses_main";
const part = (p: Record<string, unknown>) => ({
  type: "message.part.updated",
  properties: { sessionID: SID, part: { id: "prt_1", sessionID: SID, ...p } },
});

describe("ServeEventMapper", () => {
  it("emits text once, only after it finished streaming", () => {
    const mapper = new ServeEventMapper(SID);
    const lines = (events: ReturnType<typeof mapper.map>) =>
      events.filter((event) => event.kind === "line");
    expect(lines(mapper.map(part({ type: "text", text: "Vou", time: { start: 1 } })))).toEqual([]);
    const done = part({ type: "text", text: "Vou criar.", time: { start: 1, end: 2 } });
    expect(lines(mapper.map(done))).toEqual([
      { kind: "line", line: { type: "text", part: done.properties.part } },
    ]);
    // The bus repeats a finished part on later updates.
    expect(lines(mapper.map(done))).toEqual([]);
  });

  it("skips the prompt echo, which has no timing", () => {
    expect(new ServeEventMapper(SID).map(part({ type: "text", text: "Create it" }))).toEqual([]);
  });

  it("emits live tool_start once on running and emits the run line once on completion or error", () => {
    const mapper = new ServeEventMapper(SID);
    const running = part({
      type: "tool",
      tool: "write",
      callID: "call_w1",
      state: { status: "running", input: { filePath: "a.ts" } },
    });
    expect(mapper.map(running)).toEqual([
      {
        kind: "tool_start",
        toolId: "call_w1",
        toolName: "write",
        parameters: { filePath: "a.ts" },
      },
    ]);
    // Repeat running updates do not spam duplicate tool_start events.
    expect(mapper.map(running)).toEqual([]);
    const [line] = mapper.map(part({ type: "tool", tool: "write", state: { status: "error" } }));
    expect(line).toMatchObject({ kind: "line", line: { type: "tool_use" } });
  });

  it("ignores parts from other sessions but still surfaces their permission asks", () => {
    const mapper = new ServeEventMapper(SID);
    const other = {
      type: "message.part.updated",
      properties: { sessionID: "ses_child", part: { id: "x", type: "step-start" } },
    };
    expect(mapper.map(other)).toEqual([]);
    mapper.map({
      type: "session.created",
      properties: { sessionID: "ses_child", info: { id: "ses_child", parentID: SID } },
    });
    const ask = {
      type: "permission.asked",
      properties: { id: "per_1", sessionID: "ses_child", permission: "edit", patterns: ["a"] },
    };
    expect(mapper.map(ask)).toEqual([{ kind: "permission", request: ask.properties as never }]);
  });

  it("ignores asks from sessions of other turns sharing the server", () => {
    const mapper = new ServeEventMapper(SID);
    const foreign = { id: "per_9", sessionID: "ses_other", permission: "edit", patterns: [] };
    expect(mapper.map({ type: "permission.asked", properties: foreign })).toEqual([]);
    expect(
      mapper.map({
        type: "question.asked",
        properties: { id: "q9", sessionID: "ses_other", questions: [{ question: "?" }] },
      })
    ).toEqual([]);
  });

  it("logs each retry once and turns an operator action into an error instead of retrying forever", () => {
    const mapper = new ServeEventMapper(SID);
    const retry = {
      type: "session.status",
      properties: {
        sessionID: SID,
        status: { type: "retry", attempt: 1, message: "rate limited" },
      },
    };
    expect(mapper.map(retry)).toHaveLength(1);
    expect(mapper.map(retry)).toEqual([]);
    const blocked = {
      type: "session.status",
      properties: {
        sessionID: SID,
        status: {
          type: "retry",
          attempt: 1,
          message: "Free usage exceeded",
          action: { title: "Free limit reached", message: "Subscribe" },
        },
      },
    };
    expect(mapper.map(blocked)).toEqual([
      { kind: "error", message: "Free limit reached: Subscribe" },
    ]);
  });

  it("ends the turn on idle and reports session errors", () => {
    const mapper = new ServeEventMapper(SID);
    expect(mapper.map({ type: "session.idle", properties: { sessionID: SID } })).toEqual([
      { kind: "idle" },
    ]);
    expect(mapper.map({ type: "session.idle", properties: { sessionID: "other" } })).toEqual([]);
    expect(
      mapper.map({
        type: "session.error",
        properties: { sessionID: SID, error: { name: "APIError", data: { message: "bad key" } } },
      })
    ).toEqual([{ kind: "error", message: "bad key" }]);
  });

  it("joins question texts so the skipped question stays visible", () => {
    const [mapped] = new ServeEventMapper(SID).map({
      type: "question.asked",
      properties: { id: "q1", sessionID: SID, questions: [{ question: "Qual banco?" }] },
    });
    expect(mapped).toEqual({
      kind: "question",
      request: {
        id: "q1",
        sessionID: SID,
        text: "Qual banco?",
        questions: [{ question: "Qual banco?", header: "", options: [] }],
      },
    });
  });
});

describe("usage and provider failures", () => {
  const finish = (tokens: Record<string, unknown>, cost = 0) => ({
    type: "message.part.updated",
    properties: {
      sessionID: SID,
      part: { id: "prt_fin", sessionID: SID, type: "step-finish", cost, tokens },
    },
  });

  it("reports the context a finished step holds, with the model the bus named", () => {
    const mapper = new ServeEventMapper(SID);
    mapper.map({
      type: "message.updated",
      properties: { sessionID: SID, info: { role: "assistant", providerID: "p", modelID: "m" } },
    });
    const out = mapper.map(
      finish({ input: 1000, output: 200, reasoning: 50, cache: { read: 3000, write: 100 } }, 0.02)
    );
    expect(out.map((event) => event.kind)).toEqual(["line", "usage"]);
    expect(out[1]).toEqual({
      kind: "usage",
      usage: {
        contextUsed: 4350,
        input: 1000,
        output: 200,
        reasoning: 50,
        cacheRead: 3000,
        cacheWrite: 100,
        costUsd: 0.02,
        model: { providerID: "p", modelID: "m" },
      },
    });
  });

  it("ignores a step that reports no tokens, and a user message's model", () => {
    const mapper = new ServeEventMapper(SID);
    mapper.map({
      type: "message.updated",
      properties: { sessionID: SID, info: { role: "user", providerID: "x", modelID: "y" } },
    });
    const out = mapper.map(finish({ input: 0, output: 0, cache: { read: 0, write: 0 } }));
    expect(out.map((event) => event.kind)).toEqual(["line"]);
  });

  it("tells running out of credit from being rate limited", () => {
    expect(providerFailureHint(402, "Payment required")).toMatch(/Sem crédito/);
    expect(providerFailureHint(undefined, "Your credit balance is too low")).toMatch(/Sem crédito/);
    expect(providerFailureHint(429, "Too Many Requests")).toMatch(/Limite do provedor/);
    // A 429 whose text mentions credit is still a wait, not a billing problem.
    expect(providerFailureHint(429, "insufficient quota, retry later")).toMatch(
      /Limite do provedor/
    );
    expect(providerFailureHint(500, "boom")).toBeUndefined();
  });

  it("puts the hint in session errors and retry logs", () => {
    const mapper = new ServeEventMapper(SID);
    expect(
      mapper.map({
        type: "session.error",
        properties: {
          sessionID: SID,
          error: { name: "APIError", data: { message: "Too Many Requests", statusCode: 429 } },
        },
      })
    ).toEqual([
      {
        kind: "error",
        message: "Limite do provedor atingido; tente de novo em instantes: Too Many Requests",
      },
    ]);
    const [retry] = mapper.map({
      type: "session.status",
      properties: {
        sessionID: SID,
        status: { type: "retry", attempt: 2, message: "rate limit hit" },
      },
    });
    expect(retry).toMatchObject({
      kind: "log",
      content: expect.stringContaining("Limite do provedor"),
    });
  });
});

describe("parseQuestions", () => {
  it("keeps options, multiple and custom flags and bounds what the agent wrote", () => {
    const [q] = parseQuestions([
      {
        question: "  Qual?  ",
        header: "H".repeat(100),
        options: [
          { label: "A", description: "d" },
          ...Array.from({ length: 30 }, (_, i) => ({ label: `o${i}`, description: "" })),
        ],
        multiple: true,
        custom: false,
      },
    ]);
    expect(q.question).toBe("Qual?");
    expect(q.header).toHaveLength(60);
    expect(q.options).toHaveLength(20);
    expect(q.options[0]).toEqual({ label: "A", description: "d" });
    expect(q).toMatchObject({ multiple: true, custom: false });
  });

  it("makes the whole ask unusable when it would have to be altered, so answers never misalign", () => {
    const ok = { question: "Q", options: [{ label: "A", description: "" }] };
    expect(parseQuestions("x")).toEqual([]);
    expect(parseQuestions([ok, { question: "" }, ok])).toEqual([]);
    expect(parseQuestions([ok, null])).toEqual([]);
    expect(parseQuestions(Array.from({ length: 11 }, () => ok))).toEqual([]);
    expect(parseQuestions([{ question: "Q", options: [{ label: "" }] }])).toEqual([]);
    expect(parseQuestions([{ question: "Q", options: [{ label: "x".repeat(201) }] }])).toEqual([]);
  });
});

describe("promptModel", () => {
  it("splits on the first slash so model ids keep theirs", () => {
    expect(promptModel("litellm/cloud/auto#high")).toEqual({
      model: { providerID: "litellm", modelID: "cloud/auto" },
      variant: "high",
    });
  });

  it("leaves the model to OpenCode when none or no provider is given", () => {
    expect(promptModel(undefined)).toEqual({});
    expect(promptModel("auto-free")).toEqual({});
    expect(promptModel("gpt")).toEqual({});
    expect(promptModel("/x")).toEqual({});
  });
});

describe("ServeEventMapper turn endings", () => {
  const error = (name: string) => ({
    type: "session.error",
    properties: { sessionID: SID, error: { name, data: { message: "msg" } } },
  });

  it("fails an overflow only when OpenCode idles without compacting", () => {
    const mapper = new ServeEventMapper(SID);
    expect(mapper.map(error("ContextOverflowError"))[0]).toMatchObject({ kind: "log" });
    expect(mapper.map({ type: "session.idle", properties: { sessionID: SID } })).toEqual([
      { kind: "error", message: "Context window exceeded and OpenCode did not compact: msg" },
    ]);
  });

  it("reports an aborted message as a stop", () => {
    expect(new ServeEventMapper(SID).map(error("MessageAbortedError"))).toEqual([
      { kind: "aborted" },
    ]);
  });

  it("closes only tools that never finished", () => {
    const mapper = new ServeEventMapper(SID);
    mapper.map(part({ id: "a", type: "tool", tool: "bash", state: { status: "running" } }));
    mapper.map(part({ id: "b", type: "tool", tool: "read", state: { status: "running" } }));
    mapper.map(part({ id: "b", type: "tool", tool: "read", state: { status: "completed" } }));
    const closed = mapper.interruptedTools();
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({
      line: { part: { id: "a", state: { status: "error", error: "Tool interrupted" } } },
    });
    expect(mapper.interruptedTools()).toEqual([]);
  });

  describe("live text", () => {
    const withDelta = (p: Record<string, unknown>, delta?: string) => ({
      type: "message.part.updated",
      properties: { sessionID: SID, delta, part: { id: "prt_1", sessionID: SID, ...p } },
    });

    it("streams text as growing snapshots and marks the last one done", () => {
      const mapper = new ServeEventMapper(SID);
      const grow = (text: string, delta: string) =>
        mapper.map(withDelta({ type: "text", text, time: { start: 1 } }, delta));
      expect(grow("Vou", "Vou")).toEqual([
        { kind: "stream", partId: "prt_1", partType: "text", text: "Vou", done: false },
      ]);
      expect(grow("Vou criar", " criar")[0]).toMatchObject({ text: "Vou criar", done: false });
      const end = mapper.map(
        withDelta({ type: "text", text: "Vou criar.", time: { start: 1, end: 2 } })
      );
      expect(end.map((event) => event.kind)).toEqual(["stream", "line"]);
      expect(end[0]).toMatchObject({ text: "Vou criar.", done: true });
    });

    it("builds the snapshot from deltas when the part carries no text", () => {
      const mapper = new ServeEventMapper(SID);
      mapper.map(withDelta({ type: "reasoning", time: { start: 1 } }, "Pen"));
      const [next] = mapper.map(withDelta({ type: "reasoning", time: { start: 1 } }, "sando"));
      expect(next).toEqual({
        kind: "stream",
        partId: "prt_1",
        partType: "reasoning",
        text: "Pensando",
        done: false,
      });
    });

    it("persists delta-only text on completion and ignores replayed updates", () => {
      const mapper = new ServeEventMapper(SID);
      mapper.map(withDelta({ type: "text", time: { start: 1 } }, "Resposta"));
      const end = withDelta({ type: "text", time: { start: 1, end: 2 } });
      expect(mapper.map(end)).toMatchObject([
        { kind: "stream", text: "Resposta", done: true },
        { kind: "line", line: { part: { text: "Resposta" } } },
      ]);
      expect(mapper.map(end)).toEqual([]);
      expect(mapper.map(withDelta({ type: "text", time: { start: 1 } }, "replay"))).toEqual([]);
    });

    it("uses the message role to exclude timed prompt echoes", () => {
      const mapper = new ServeEventMapper(SID);
      mapper.map({
        type: "message.updated",
        properties: { info: { id: "prompt", sessionID: SID, role: "user" } },
      });
      expect(
        mapper.map(withDelta({ type: "text", messageID: "prompt", text: "echo", time: { end: 2 } }))
      ).toEqual([]);
    });

    it("never streams the prompt echo or a part with nothing new", () => {
      const mapper = new ServeEventMapper(SID);
      expect(mapper.map(withDelta({ type: "text", text: "Create it" }, "Create it"))).toEqual([]);
      expect(mapper.map(withDelta({ type: "reasoning", time: { start: 1 } }))).toEqual([]);
    });

    it("keeps reasoning out of the log lines", () => {
      const mapper = new ServeEventMapper(SID);
      const out = mapper.map(
        withDelta({ type: "reasoning", text: "ok", time: { start: 1, end: 2 } })
      );
      expect(out.map((event) => event.kind)).toEqual(["stream"]);
    });

    it("handles incremental message.part.delta events for registered text and reasoning parts", () => {
      const mapper = new ServeEventMapper(SID);
      // Initial empty registration from OpenCode 1.15+
      expect(mapper.map(withDelta({ id: "prt_t", type: "text", time: { start: 1 } }))).toEqual([]);
      expect(
        mapper.map({
          type: "message.part.delta",
          properties: { sessionID: SID, partID: "prt_t", field: "text", delta: "Hel" },
        })
      ).toEqual([{ kind: "stream", partId: "prt_t", partType: "text", text: "Hel", done: false }]);
      expect(
        mapper.map({
          type: "message.part.delta",
          properties: { sessionID: SID, partID: "prt_t", field: "text", delta: "lo" },
        })
      ).toEqual([
        { kind: "stream", partId: "prt_t", partType: "text", text: "Hello", done: false },
      ]);
      // Non-text fields and unregistered parts are ignored.
      expect(
        mapper.map({
          type: "message.part.delta",
          properties: { sessionID: SID, partID: "prt_t", field: "other", delta: "!" },
        })
      ).toEqual([]);
      expect(
        mapper.map({
          type: "message.part.delta",
          properties: { sessionID: SID, partID: "prt_unknown", field: "text", delta: "x" },
        })
      ).toEqual([]);
      // Reasoning delta preserves partType: "reasoning".
      mapper.map(withDelta({ id: "prt_r", type: "reasoning", time: { start: 1 } }));
      expect(
        mapper.map({
          type: "message.part.delta",
          properties: { sessionID: SID, partID: "prt_r", field: "text", delta: "Plan" },
        })
      ).toEqual([
        { kind: "stream", partId: "prt_r", partType: "reasoning", text: "Plan", done: false },
      ]);
    });
  });

  describe("todo.updated, settlement events, and session family", () => {
    it("emits deduplicated status summaries on todo.updated", () => {
      const mapper = new ServeEventMapper(SID);
      const todoEvent = {
        type: "todo.updated",
        properties: {
          sessionID: SID,
          todos: [
            { content: "Read code", status: "completed" },
            { content: "Write tests", status: "in_progress" },
            { content: "Ship", status: "pending" },
          ],
        },
      };
      expect(mapper.map(todoEvent)).toEqual([
        { kind: "status", content: "Tasks 1/3: Write tests" },
      ]);
      expect(mapper.map(todoEvent)).toEqual([]);
      expect(
        mapper.map({
          type: "todo.updated",
          properties: {
            sessionID: SID,
            todos: [
              { content: "Read code", status: "completed" },
              { content: "Write tests", status: "completed" },
            ],
          },
        })
      ).toEqual([{ kind: "status", content: "Tasks 2/2" }]);
    });

    it("maps permission.replied, question.replied, and question.rejected for own family only", () => {
      const mapper = new ServeEventMapper(SID);
      mapper.map({
        type: "session.created",
        properties: { sessionID: "ses_sub", info: { id: "ses_sub", parentID: SID } },
      });
      expect(mapper.isOwnSession(SID)).toBe(true);
      expect(mapper.isOwnSession("ses_sub")).toBe(true);
      expect(mapper.isOwnSession("ses_foreign")).toBe(false);

      expect(
        mapper.map({
          type: "permission.replied",
          properties: { sessionID: "ses_sub", requestID: "per_1" },
        })
      ).toEqual([{ kind: "permission_settled", requestId: "per_1" }]);
      expect(
        mapper.map({
          type: "question.replied",
          properties: { sessionID: SID, requestID: "q_1" },
        })
      ).toEqual([{ kind: "question_settled", requestId: "q_1", rejected: false }]);
      expect(
        mapper.map({
          type: "question.rejected",
          properties: { sessionID: SID, requestID: "q_2" },
        })
      ).toEqual([{ kind: "question_settled", requestId: "q_2", rejected: true }]);
      expect(
        mapper.map({
          type: "permission.replied",
          properties: { sessionID: "ses_foreign", requestID: "per_9" },
        })
      ).toEqual([]);
    });
  });

  describe("errorMessage", () => {
    it("extracts HTML titles and HTTP status fallbacks when message is <none> or empty", () => {
      expect(
        errorMessage({
          name: "APIError",
          data: {
            message: "<none>",
            statusCode: 502,
            responseBody: "<html><head><title> 502 Bad   Gateway </title></head></html>",
          },
        })
      ).toBe("502 Bad Gateway (HTTP 502)");

      expect(
        errorMessage({
          name: "APIError",
          data: { message: "<none>", statusCode: 503 },
        })
      ).toBe("The model provider failed the request (HTTP 503)");

      expect(
        errorMessage({
          name: "APIError",
          data: { message: "<none>" },
        })
      ).toBe("The model provider failed the request and did not include an error message");

      // Preserves Portuguese 402/429 hints alongside fallback descriptions.
      expect(
        errorMessage({
          name: "APIError",
          data: { message: "<none>", statusCode: 429 },
        })
      ).toBe(
        "Limite do provedor atingido; tente de novo em instantes: The model provider failed the request (HTTP 429)"
      );
      expect(
        errorMessage({
          name: "APIError",
          data: { message: "<none>", statusCode: 402 },
        })
      ).toBe(
        "Sem crédito ou plano esgotado no provedor: The model provider failed the request (HTTP 402)"
      );
    });
  });
});
