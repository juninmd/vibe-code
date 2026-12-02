import { describe, expect, it } from "bun:test";
import type { OpencodeClient } from "@opencode-ai/sdk/v2/client";
import type { AgentEvent } from "../../engine";
import { OpenCodeEngine } from "../opencode";
import type { ServeHandle } from "./process";
import { MAX_RESUBSCRIBES } from "./resume";
import { deliverReply, runServeTurn, type ServeTurnInput } from "./run";

const SID = "ses_fake";

interface FakeOptions {
  events?: Array<Record<string, unknown>>;
  missingSession?: boolean;
  hang?: boolean;
  /** The SSE connection drops mid-turn. */
  dropStream?: boolean;
  /** What `provider.list` returns. */
  providers?: unknown;
  /** Events of each later subscription; a connection after the list runs out drops at once. */
  resumed?: unknown[][];
  /** What `session.status` reports; absent means the session is idle. */
  busy?: boolean;
  /** `permission.reply` fails every time. */
  replyFails?: boolean;
}

function fakeClient(options: FakeOptions) {
  const calls: Record<string, unknown[]> = {
    prompt: [],
    reply: [],
    reject: [],
    answer: [],
    providerList: [],
    abort: [],
    subscribeSignal: [],
    subscribes: [],
  };
  const client = {
    session: {
      get: async () =>
        options.missingSession ? { error: { name: "NotFound" } } : { data: { id: SID } },
      create: async () => ({ data: { id: SID } }),
      promptAsync: async (body: unknown) => {
        calls.prompt.push(body);
        return { data: undefined };
      },
      status: async () => ({ data: options.busy ? { [SID]: { type: "busy" } } : {} }),
      abort: async (body: unknown) => {
        calls.abort.push(body);
        return { data: true };
      },
    },
    permission: {
      reply: async (body: unknown) => {
        calls.reply.push(body);
        if (options.replyFails) throw new Error("connection refused");
      },
    },
    provider: {
      list: async () => {
        calls.providerList.push(1);
        return options.providers ?? { data: { all: [] } };
      },
    },
    question: {
      reject: async (body: unknown) => calls.reject.push(body),
      reply: async (body: unknown) => calls.answer.push(body),
    },
    event: {
      subscribe: async (_params: unknown, opts: { signal?: AbortSignal }) => {
        calls.subscribeSignal = [opts.signal];
        calls.subscribes.push(1);
        const nth = calls.subscribes.length - 1;
        if (nth > 0 && !options.resumed) throw new Error("connection refused");
        const events = nth === 0 ? options.events : options.resumed?.[nth - 1];
        return {
          stream: (async function* () {
            for (const event of events ?? []) yield event;
            if (nth > 0 && !events) throw new Error("socket closed");
            // Like a live SSE stream: never ends on its own.
            if (options.dropStream) throw new Error("socket closed");
            if (options.hang) await new Promise<void>(() => {});
          })(),
        };
      },
    },
  };
  return { client: client as unknown as OpencodeClient, calls };
}

function input(fake: ReturnType<typeof fakeClient>, extra: Partial<ServeTurnInput> = {}) {
  let closed = false;
  const server: ServeHandle = {
    url: "http://127.0.0.1:1",
    authorization: "Basic x",
    exited: new Promise<number>(() => {}),
    close: () => {
      closed = true;
    },
  };
  const engine = new OpenCodeEngine(60_000);
  return {
    isClosed: () => closed,
    value: {
      prompt: "faça",
      workdir: "/tmp/w",
      binary: "opencode",
      env: {},
      model: "opencode/big-pickle",
      parse: (line: Record<string, unknown>) => engine.parseLine(JSON.stringify(line)),
      start: async () => server,
      connect: () => fake.client,
      sleep: async () => {},
      ...extra,
    } satisfies ServeTurnInput,
  };
}

async function collect(gen: AsyncGenerator<AgentEvent>) {
  const out: AgentEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

const textDone = {
  type: "message.part.updated",
  properties: {
    sessionID: SID,
    part: { id: "p1", type: "text", text: "Pronto.", time: { start: 1, end: 2 } },
  },
};
const writeDone = {
  type: "message.part.updated",
  properties: {
    sessionID: SID,
    part: {
      id: "p2",
      type: "tool",
      tool: "write",
      state: { status: "completed", input: { filePath: "a.txt" }, output: "ok" },
    },
  },
};
const idle = { type: "session.idle", properties: { sessionID: SID } };

describe("runServeTurn", () => {
  it("streams the turn through the run parser and stops the server when idle", async () => {
    const fake = fakeClient({ events: [writeDone, textDone, idle] });
    const turn = input(fake);
    const events = await collect(runServeTurn(turn.value));
    expect(events[0]).toEqual({ type: "session", sessionId: SID });
    const stdout = events.filter((e) => e.stream === "stdout").map((e) => e.content);
    expect(stdout).toContain("Pronto.");
    expect(stdout.some((line) => line?.includes("a.txt"))).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
    expect(fake.calls.prompt[0]).toMatchObject({
      sessionID: SID,
      model: { providerID: "opencode", modelID: "big-pickle" },
      parts: [{ type: "text", text: "faça" }],
    });
    expect(turn.isClosed()).toBe(true);
  });

  it("fails instead of silently starting over when the resumed session is gone", async () => {
    const fake = fakeClient({ missingSession: true });
    const events = await collect(runServeTurn(input(fake, { resumeSessionId: "ses_old" }).value));
    expect(events.some((e) => e.type === "error" && e.content?.includes("ses_old"))).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 1 });
    expect(fake.calls.prompt).toHaveLength(0);
  });

  it("answers permission asks with the decision and rejects questions so the turn never hangs", async () => {
    const ask = {
      type: "permission.asked",
      properties: {
        id: "per_1",
        sessionID: SID,
        permission: "bash",
        patterns: ["ls"],
        metadata: {},
      },
    };
    const question = {
      type: "question.asked",
      properties: { id: "q_1", sessionID: SID, questions: [{ question: "Qual?" }] },
    };
    const fake = fakeClient({ events: [ask, question, idle] });
    const events = await collect(runServeTurn(input(fake).value));
    await Bun.sleep(0);
    expect(fake.calls.reply).toEqual([{ requestID: "per_1", reply: "once" }]);
    expect(fake.calls.reject).toEqual([{ requestID: "q_1" }]);
    expect(events.some((e) => e.content?.includes("question skipped: Qual?"))).toBe(true);
  });

  describe("context usage", () => {
    const step = (id: string) => ({
      type: "message.part.updated",
      properties: {
        sessionID: SID,
        part: {
          id,
          sessionID: SID,
          type: "step-finish",
          cost: 0,
          tokens: { input: 900, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
        },
      },
    });
    const providers = {
      data: { all: [{ id: "anthropic", models: { sonnet: { limit: { context: 200_000 } } } }] },
    };

    it("looks the window up once, off the stream, so the first step goes without it", async () => {
      const fake = fakeClient({ events: [step("s1"), step("s2"), idle], providers });
      const events = await collect(runServeTurn(input(fake, { model: "anthropic/sonnet" }).value));
      const usage = events.filter((event) => event.type === "usage");
      expect(usage).toHaveLength(2);
      expect(usage[0].usage?.contextUsed).toBe(1000);
      expect(usage[0].usage?.contextLimit).toBeUndefined();
      expect(usage[1].usage?.contextLimit).toBe(200_000);
      expect(fake.calls.providerList).toHaveLength(1);
    });

    it("still reports usage, without a limit, when the model is unknown", async () => {
      const fake = fakeClient({ events: [step("s1"), idle], providers });
      const events = await collect(runServeTurn(input(fake).value));
      const [usage] = events.filter((event) => event.type === "usage");
      expect(usage.usage?.contextUsed).toBe(1000);
      expect(usage.usage?.contextLimit).toBeUndefined();
    });
  });

  describe("interactive questions", () => {
    const asked = {
      type: "question.asked",
      properties: {
        id: "q_1",
        sessionID: SID,
        questions: [
          {
            question: "Qual banco?",
            header: "Banco",
            options: [{ label: "SQLite", description: "local" }],
          },
        ],
      },
    };

    it("hands the question to the operator and sends the answers back to OpenCode", async () => {
      const fake = fakeClient({ events: [asked, idle] });
      const seen: unknown[] = [];
      const events = await collect(
        runServeTurn(
          input(fake, {
            ask: async (request) => {
              seen.push(request.questions);
              return [["SQLite"]];
            },
          }).value
        )
      );
      await Bun.sleep(0);
      expect(fake.calls.answer).toEqual([{ requestID: "q_1", answers: [["SQLite"]] }]);
      expect(fake.calls.reject).toEqual([]);
      expect(seen[0]).toEqual([
        {
          question: "Qual banco?",
          header: "Banco",
          options: [{ label: "SQLite", description: "local" }],
        },
      ]);
      expect(events.some((e) => e.content === "[opencode] question: Qual banco?")).toBe(true);
    });

    it("rejects the question when the operator skips it", async () => {
      const fake = fakeClient({ events: [asked, idle] });
      await collect(runServeTurn(input(fake, { ask: async () => null }).value));
      await Bun.sleep(0);
      expect(fake.calls.reject).toEqual([{ requestID: "q_1" }]);
      expect(fake.calls.answer).toEqual([]);
    });

    it("rejects an ask it could not parse instead of showing a card nobody can answer", async () => {
      const bad = {
        type: "question.asked",
        properties: { id: "q_2", sessionID: SID, questions: [{ question: "" }] },
      };
      const fake = fakeClient({ events: [bad, idle] });
      let asked = false;
      await collect(
        runServeTurn(
          input(fake, {
            ask: async () => {
              asked = true;
              return [["x"]];
            },
          }).value
        )
      );
      await Bun.sleep(0);
      expect(asked).toBe(false);
      expect(fake.calls.reject).toEqual([{ requestID: "q_2" }]);
    });

    it("rejects instead of hanging when asking the operator throws", async () => {
      const fake = fakeClient({ events: [asked, idle] });
      await collect(
        runServeTurn(
          input(fake, {
            ask: async () => {
              throw new Error("broker gone");
            },
          }).value
        )
      );
      await Bun.sleep(0);
      expect(fake.calls.reject).toEqual([{ requestID: "q_1" }]);
    });
  });

  it("marks the turn failed on a session error", async () => {
    const error = {
      type: "session.error",
      properties: { sessionID: SID, error: { name: "APIError", data: { message: "bad key" } } },
    };
    const events = await collect(runServeTurn(input(fakeClient({ events: [error] })).value));
    expect(events.some((e) => e.type === "error" && e.content === "bad key")).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 1 });
  });

  it("aborts the OpenCode session when the run is stopped", async () => {
    const fake = fakeClient({ hang: true });
    const controller = new AbortController();
    const turn = input(fake, { signal: controller.signal });
    const done = collect(runServeTurn(turn.value));
    await Bun.sleep(10);
    controller.abort();
    const events = await done;
    expect(fake.calls.abort).toEqual([{ sessionID: SID }]);
    // Passing the signal to the SDK leaks an unhandled AbortError that kills the server.
    expect(fake.calls.subscribeSignal).toEqual([undefined]);
    // 130 means "stopped by the operator": no error is reported and the server is shut down.
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(turn.isClosed()).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 130 });
  });

  it("fails the turn once the event stream cannot be resumed", async () => {
    const fake = fakeClient({ dropStream: true, busy: true });
    const turn = input(fake);
    const events = await collect(runServeTurn(turn.value));
    expect(events.some((e) => e.type === "error" && e.content?.includes("event stream lost"))).toBe(
      true
    );
    expect(fake.calls.subscribes).toHaveLength(1 + MAX_RESUBSCRIBES);
    expect(fake.calls.abort).toEqual([]);
    expect(turn.isClosed()).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 1 });
  });

  it("resubscribes after a dropped stream and keeps the turn going", async () => {
    const fake = fakeClient({ dropStream: true, busy: true, resumed: [[idle]] });
    const events = await collect(runServeTurn(input(fake).value));
    expect(fake.calls.subscribes).toHaveLength(2);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.some((e) => e.content?.includes("reconnecting"))).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });

  it("finishes when the session went idle while the stream was down", async () => {
    const fake = fakeClient({ dropStream: true, busy: false });
    const events = await collect(runServeTurn(input(fake).value));
    expect(fake.calls.subscribes).toHaveLength(1);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });

  it("does not resubscribe when the serve process is gone", async () => {
    const fake = fakeClient({ dropStream: true, busy: true });
    const base = input(fake).value;
    const events = await collect(
      runServeTurn({
        ...base,
        start: async () => ({
          url: "http://127.0.0.1:1",
          authorization: "Basic x",
          exited: Promise.resolve(137),
          close: () => {},
        }),
      })
    );
    expect(fake.calls.subscribes).toHaveLength(1);
    expect(events.some((e) => e.type === "error" && e.content?.includes("exited"))).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 1 });
  });

  it("reports a server that cannot start", async () => {
    const fake = fakeClient({});
    const events = await collect(
      runServeTurn(
        input(fake, {
          start: async () => {
            throw new Error("opencode serve exited before listening: boom");
          },
        }).value
      )
    );
    expect(events.some((e) => e.content?.includes("boom"))).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 1 });
  });

  const ask = {
    type: "permission.asked",
    properties: {
      id: "per_1",
      sessionID: SID,
      permission: "bash",
      patterns: ["rm -rf x"],
      metadata: {},
    },
  };

  it("declines with a note so the agent continues without retrying the call", async () => {
    const fake = fakeClient({ events: [ask, idle] });
    await collect(runServeTurn(input(fake, { decide: async () => "reject" }).value));
    await Bun.sleep(0);
    // A reject without a message stops OpenCode's whole run instead of only that call.
    expect(fake.calls.reply).toEqual([
      {
        requestID: "per_1",
        reply: "reject",
        message: expect.stringContaining("Do not retry it"),
      },
    ]);
    expect((fake.calls.reply[0] as { message: string }).message).toContain(
      "bash request (rm -rf x)"
    );
  });

  it("ends the turn instead of hanging when an answer cannot be delivered", async () => {
    const fake = fakeClient({ events: [ask], hang: true, replyFails: true });
    const events = await collect(runServeTurn(input(fake).value));
    // One retry, then OpenCode would wait forever, so the session is stopped.
    expect(fake.calls.reply).toHaveLength(2);
    expect(fake.calls.abort).toEqual([{ sessionID: SID }]);
    expect(events.some((e) => e.type === "error" && e.content?.includes("could not deliver"))).toBe(
      true
    );
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 1 });
  });

  it("treats an aborted message as a stop, not a failure", async () => {
    const aborted = {
      type: "session.error",
      properties: { sessionID: SID, error: { name: "MessageAbortedError", data: {} } },
    };
    const events = await collect(runServeTurn(input(fakeClient({ events: [aborted] })).value));
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 130 });
  });

  it("keeps the turn alive through a context overflow OpenCode compacts", async () => {
    const overflow = {
      type: "session.error",
      properties: {
        sessionID: SID,
        error: { name: "ContextOverflowError", data: { message: "too long" } },
      },
    };
    const compacted = { type: "session.compacted", properties: { sessionID: SID } };
    const events = await collect(
      runServeTurn(input(fakeClient({ events: [overflow, compacted, textDone, idle] })).value)
    );
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.filter((e) => e.stream === "stdout").map((e) => e.content)).toContain("Pronto.");
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });

  it("closes a tool that was still running when the turn stopped", async () => {
    const running = {
      type: "message.part.updated",
      properties: {
        sessionID: SID,
        part: {
          id: "p9",
          type: "tool",
          tool: "bash",
          callID: "c9",
          state: { status: "running", input: { command: "sleep 60" } },
        },
      },
    };
    const fake = fakeClient({ events: [running], hang: true });
    const controller = new AbortController();
    const done = collect(runServeTurn(input(fake, { signal: controller.signal }).value));
    await Bun.sleep(10);
    controller.abort();
    const events = await done;
    const started = events.find((e) => e.type === "tool_use");
    expect(started?.toolUse).toMatchObject({
      toolId: "c9",
      toolName: "bash",
      parameters: { command: "sleep 60" },
    });
    const result = events.find((e) => e.type === "tool_result");
    expect(result?.toolResult).toMatchObject({ status: "error", output: "Tool interrupted" });
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 130 });
  });

  it("validates model #variant against provider.list and strips unsupported variants", async () => {
    const providers = {
      data: {
        all: [
          {
            id: "anthropic",
            models: {
              sonnet: { variants: { low: {}, high: {} }, limit: { input: 190_000 } },
            },
          },
        ],
      },
    };
    const unsupported = fakeClient({ events: [idle], providers });
    await collect(runServeTurn(input(unsupported, { model: "anthropic/sonnet#xhigh" }).value));
    expect(unsupported.calls.prompt[0]).toEqual({
      sessionID: SID,
      model: { providerID: "anthropic", modelID: "sonnet" },
      parts: [{ type: "text", text: "faça" }],
    });

    const supported = fakeClient({ events: [idle], providers });
    await collect(runServeTurn(input(supported, { model: "anthropic/sonnet#high" }).value));
    expect(supported.calls.prompt[0]).toEqual({
      sessionID: SID,
      model: { providerID: "anthropic", modelID: "sonnet" },
      variant: "high",
      parts: [{ type: "text", text: "faça" }],
    });
  });

  it("aborts descendant subagent sessions recursively when stopped", async () => {
    const aborted: string[] = [];
    const fake = fakeClient({ hang: true });
    const client = fake.client as unknown as {
      session: {
        abort: (body: { sessionID: string }) => Promise<{ data: boolean }>;
        children?: (body: { sessionID: string }) => Promise<{ data: Array<{ id: string }> }>;
      };
    };
    client.session.abort = async ({ sessionID }) => {
      aborted.push(sessionID);
      return { data: true };
    };
    client.session.children = async ({ sessionID }) => ({
      data: sessionID === SID ? [{ id: "ses_child" }] : [],
    });

    const controller = new AbortController();
    const done = collect(runServeTurn(input(fake, { signal: controller.signal }).value));
    await Bun.sleep(10);
    controller.abort();
    const events = await done;
    await Bun.sleep(0);
    expect(aborted.sort()).toEqual(["ses_child", SID].sort());
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 130 });
  });

  it("dispatches bare /compact to session.summarize and completes cleanly", async () => {
    const summarizeCalls: unknown[] = [];
    const fake = fakeClient({ hang: true });
    (
      fake.client.session as unknown as {
        summarize: (body: unknown) => Promise<{ data: boolean }>;
      }
    ).summarize = async (body: unknown) => {
      summarizeCalls.push(body);
      return { data: true };
    };

    const events = await collect(
      runServeTurn(input(fake, { prompt: "/compact", model: "anthropic/sonnet" }).value)
    );
    expect(summarizeCalls).toEqual([
      { sessionID: SID, providerID: "anthropic", modelID: "sonnet", auto: false },
    ]);
    expect(fake.calls.prompt).toHaveLength(0);
    expect(events.some((e) => e.content === "[opencode] context compacted")).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });

  it("dispatches matched slash commands through session.command and streams SSE until idle", async () => {
    const commandCalls: unknown[] = [];
    const fake = fakeClient({ events: [textDone, idle] });
    const raw = fake.client as unknown as {
      command: { list: () => Promise<{ data: Array<{ name: string }> }> };
      session: { command: (body: unknown) => Promise<{ data: Record<string, never> }> };
    };
    raw.command = { list: async () => ({ data: [{ name: "review" }] }) };
    raw.session.command = async (body: unknown) => {
      commandCalls.push(body);
      return { data: {} };
    };

    const events = await collect(
      runServeTurn(input(fake, { prompt: "/review src/index.ts", model: "openai/gpt-5" }).value)
    );
    expect(commandCalls).toEqual([
      {
        sessionID: SID,
        command: "review",
        arguments: "src/index.ts",
        model: "openai/gpt-5",
      },
    ]);
    expect(fake.calls.prompt).toHaveLength(0);
    expect(events.some((e) => e.content === "[opencode] running command /review")).toBe(true);
    expect(events.some((e) => e.stream === "stdout" && e.content === "Pronto.")).toBe(true);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });

  it("reconciles missed permissions and questions on reconnect and skips settled or foreign asks", async () => {
    const fake = fakeClient({ dropStream: true, busy: true, resumed: [[idle]] });
    const raw = fake.client as unknown as {
      permission: { list: () => Promise<{ data: unknown[] }> };
      question: { list: () => Promise<{ data: unknown[] }> };
    };
    raw.permission = {
      ...raw.permission,
      list: async () => ({
        data: [
          { id: "per_missed", sessionID: SID, permission: "bash", patterns: ["ls"], metadata: {} },
          {
            id: "per_other",
            sessionID: "ses_other",
            permission: "edit",
            patterns: ["x"],
            metadata: {},
          },
        ],
      }),
    };
    raw.question = {
      ...raw.question,
      list: async () => ({
        data: [{ id: "q_missed", sessionID: SID, questions: [{ question: "Continue?" }] }],
      }),
    };

    const events = await collect(runServeTurn(input(fake).value));
    await Bun.sleep(0);
    expect(fake.calls.reply).toEqual([{ requestID: "per_missed", reply: "once" }]);
    expect(fake.calls.reject).toEqual([{ requestID: "q_missed" }]);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });

  it("skips sending a reply when permission.replied already settled the ask externally", async () => {
    let resolveDecision!: (reply: "once") => void;
    const settled = {
      type: "permission.replied",
      properties: { sessionID: SID, requestID: "per_1" },
    };
    const fake = fakeClient({ events: [ask, settled, idle] });
    const done = collect(
      runServeTurn(
        input(fake, {
          decide: () =>
            new Promise<"once">((resolve) => {
              resolveDecision = resolve;
            }),
        }).value
      )
    );
    const events = await done;
    resolveDecision("once");
    await Bun.sleep(0);
    expect(fake.calls.reply).toEqual([]);
    expect(events.at(-1)).toEqual({ type: "complete", exitCode: 0 });
  });
});

describe("deliverReply", () => {
  it("counts a retry that finds the request gone as delivered", async () => {
    let calls = 0;
    const ok = await deliverReply(async () => {
      calls++;
      if (calls === 1) await Bun.sleep(50);
      return { error: { name: "NotFoundError" } };
    }, 10);
    expect(ok).toBe(true);
  });

  it("fails after two errors", async () => {
    expect(await deliverReply(async () => ({ error: { name: "ServerError" } }), 10)).toBe(false);
  });
});
