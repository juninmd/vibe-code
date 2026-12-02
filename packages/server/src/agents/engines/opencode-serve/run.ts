import { createOpencodeClient, type OpencodeClient } from "@opencode-ai/sdk/v2/client";
import type { QuestionAnswers } from "@vibe-code/shared";
import type { AgentEvent } from "../../engine";
import { abortSessionTree } from "./abort";
import { OpenCodeCatalogCache, resolveServeVariant } from "./catalog";
import { dispatchServePrompt } from "./commands";
import {
  type MappedEvent,
  type PermissionAsk,
  parseQuestions,
  promptModel,
  type QuestionAsk,
  type ServeEvent,
  ServeEventMapper,
} from "./events";
import { type ServeHandle, type StartServeOptions, startOpencodeServe } from "./process";
import { resilientEvents } from "./resume";
import { openOpenCodeEventStream } from "./sse";

export type PermissionReply = "once" | "always" | "reject";

export interface ServeTurnInput {
  prompt: string;
  workdir: string;
  binary: string;
  env: Record<string, string | undefined>;
  model?: string;
  resumeSessionId?: string;
  signal?: AbortSignal;
  /** Parses a `run --format json` line (the engine's existing parser). */
  parse: (line: Record<string, unknown>) => AgentEvent[];
  /** Decides a permission request; the default keeps the non-interactive "allow" contract. */
  decide?: (request: PermissionAsk) => Promise<PermissionReply>;
  /**
   * Answers an agent question: the chosen answers, or null to skip. Without it the turn is
   * non-interactive and questions are rejected so the agent carries on.
   */
  ask?: (request: QuestionAsk) => Promise<QuestionAnswers | null>;
  start?: (options: StartServeOptions) => Promise<ServeHandle>;
  connect?: (server: ServeHandle, workdir: string) => OpencodeClient;
  /** Backoff wait between event stream reconnects; tests make it instant. */
  sleep?: (ms: number) => Promise<void>;
  /** Override silent SSE stream timeout (defaults to 45s; `0` or `Infinity` disables). */
  silentTimeoutMs?: number;
}

const allowOnce = async (): Promise<PermissionReply> => "once";

const REPLY_TIMEOUT_MS = 10_000;

/**
 * Sent with a refusal. Without a message OpenCode stops the whole run; with one the agent
 * keeps going, and naming the call stops it from asking for the same thing again.
 */
export function declinedNote(request: PermissionAsk): string {
  const target = request.patterns?.length ? ` (${request.patterns.join(", ")})` : "";
  return `The user declined the ${request.permission} request${target}. Do not retry it; continue without it or ask the user how to proceed.`;
}

function isNotFound(error: unknown): boolean {
  const name = (error as { name?: string } | undefined)?.name ?? "";
  return /notfound/i.test(name) || /not found/i.test(JSON.stringify(error));
}

/** One retry, each attempt bounded: OpenCode waits forever on a request nobody answers. */
export async function deliverReply(
  send: () => Promise<{ error?: unknown } | unknown>,
  timeoutMs = REPLY_TIMEOUT_MS
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    try {
      const result = await Promise.race([send(), timeout]);
      if (result !== "timeout") {
        const error = (result as { error?: unknown } | undefined)?.error;
        if (!error) return true;
        // A first attempt that timed out may still have landed: the request is then gone.
        if (attempt > 0 && isNotFound(error)) return true;
      }
    } catch {
      // Retried below.
    } finally {
      clearTimeout(timer);
    }
  }
  return false;
}

function connectClient(server: ServeHandle, workdir: string): OpencodeClient {
  return createOpencodeClient({
    baseUrl: server.url,
    directory: workdir,
    headers: { authorization: server.authorization },
  });
}

async function openSession(client: OpencodeClient, resume?: string): Promise<string> {
  if (resume) {
    const found = await client.session.get({ sessionID: resume });
    if (found.error || !found.data) throw new Error(`OpenCode session ${resume} was not found`);
    return resume;
  }
  const created = await client.session.create({});
  if (created.error || !created.data) throw new Error("OpenCode did not create a session");
  return created.data.id;
}

/** One conversational turn over `opencode serve`: prompt, stream until idle, then stop the server. */
export async function* runServeTurn(input: ServeTurnInput): AsyncGenerator<AgentEvent> {
  const decide = input.decide ?? allowOnce;
  const events = new AbortController();
  let server: ServeHandle | undefined;
  let client: OpencodeClient | undefined;
  let sessionID: string | undefined;
  let exitCode = 0;
  let mapper: ServeEventMapper | undefined;
  const pendingLogs: string[] = [];
  const catalog = new OpenCodeCatalogCache();
  const seenPermissions = new Set<string>();
  const settledPermissions = new Set<string>();
  const seenQuestions = new Set<string>();
  const settledQuestions = new Set<string>();

  const turn: TurnControl = {
    abandoned: undefined,
    done: false,
    stop: () => onAbort(),
    // Never awaited: a slow lookup must not stall the event stream. The step that asks first
    // goes out without a window; later steps have it, and failed lookups retry automatically.
    contextLimit: (model) => {
      if (!model || !client) return undefined;
      const known = catalog.peek(model);
      if (known !== undefined) return known?.contextLimit;
      catalog.prefetch(client, model, input.signal);
      return undefined;
    },
    seenPermissions,
    settledPermissions,
    seenQuestions,
    settledQuestions,
  };

  const onAbort = () => {
    if (client && sessionID) void abortSessionTree(client, sessionID).catch(() => {});
    events.abort();
  };
  input.signal?.addEventListener("abort", onAbort, { once: true });

  const reconcilePendingAsks = async (
    activeClient: OpencodeClient,
    activeMapper: ServeEventMapper
  ) => {
    if (typeof activeClient.permission?.list === "function") {
      try {
        const res = await activeClient.permission.list();
        const items = Array.isArray(res?.data) ? res.data : [];
        for (const item of items) {
          const req = item as unknown as PermissionAsk;
          if (!req?.id || !req.sessionID || !activeMapper.isOwnSession(req.sessionID)) continue;
          dispatchPermission(req, input, activeClient, decide, turn);
        }
      } catch {
        // Best-effort recovery; stream still receives new asks.
      }
    }
    if (typeof activeClient.question?.list === "function") {
      try {
        const res = await activeClient.question.list();
        const items = Array.isArray(res?.data) ? res.data : [];
        for (const item of items) {
          const raw = item as Record<string, unknown>;
          const id = typeof raw?.id === "string" ? raw.id : "";
          const reqSessionId = typeof raw?.sessionID === "string" ? raw.sessionID : "";
          if (!id || !reqSessionId || !activeMapper.isOwnSession(reqSessionId)) continue;
          const questions = parseQuestions(raw.questions);
          const req: QuestionAsk = {
            id,
            sessionID: reqSessionId,
            text: questions.map((q) => q.question).join(" / ") || "Pergunta",
            questions,
          };
          const log = dispatchQuestion(req, input, activeClient, turn);
          if (log) pendingLogs.push(log);
        }
      } catch {
        // Best-effort recovery; stream still receives new asks.
      }
    }
  };

  try {
    server = await (input.start ?? startOpencodeServe)({
      binary: input.binary,
      cwd: input.workdir,
      env: input.env,
    });
    client = (input.connect ?? connectClient)(server, input.workdir);
    sessionID = await openSession(client, input.resumeSessionId);
    yield { type: "session", sessionId: sessionID };
    yield { type: "log", stream: "system", content: `[opencode] serve session ${sessionID}` };

    mapper = new ServeEventMapper(sessionID);
    const activeMapper = mapper;

    // Default to our O(n) SSE reader (fixes @opencode-ai/sdk 1.19.6 O(n^2) buffer
    // rescan and unhandled abort rejection). Custom `input.connect` test seams keep
    // using `activeClient.event.subscribe`.
    const activeClient = client;
    const activeServer = server;
    const open = input.connect
      ? async () =>
          (await activeClient.event.subscribe(undefined, { sseMaxRetryAttempts: 1 }))
            .stream as AsyncGenerator<unknown>
      : () =>
          openOpenCodeEventStream({
            url: activeServer.url,
            directory: input.workdir,
            authorization: activeServer.authorization,
            signal: events.signal,
          });
    const events$ = resilientEvents({
      client,
      sessionID,
      server,
      signal: events.signal,
      initial: await open(),
      open,
      sleep: input.sleep,
      silentTimeoutMs: input.silentTimeoutMs,
      wrap: (stream) => untilAborted(stream, events.signal),
      onReconnect: (attempt, reason) => {
        pendingLogs.push(
          `[opencode] connection lost (${reason}); reconnecting, attempt ${attempt}`
        );
      },
      onResubscribed: () => reconcilePendingAsks(activeClient, activeMapper),
    });

    const parsedModel = promptModel(input.model);
    const resolvedVariant = await resolveServeVariant(
      client,
      parsedModel.model,
      parsedModel.variant,
      catalog,
      input.signal
    );

    const dispatched = await dispatchServePrompt({
      client,
      sessionID,
      prompt: input.prompt,
      model: parsedModel.model,
      variant: resolvedVariant,
      signal: input.signal,
    });

    if (dispatched.kind === "compacted") {
      yield { type: "log", stream: "system", content: "[opencode] context compacted" };
    } else {
      if (dispatched.kind === "command") {
        yield {
          type: "log",
          stream: "system",
          content: `[opencode] running command /${dispatched.name}`,
        };
        void dispatched.pending.catch((error: unknown) => {
          if (turn.abandoned || turn.done || input.signal?.aborted) return;
          turn.abandoned = error instanceof Error ? error.message : String(error);
          turn.stop();
        });
      }

      stream: for await (const raw of events$) {
        while (pendingLogs.length)
          yield { type: "log", stream: "system", content: pendingLogs.shift() as string };
        for (const mapped of activeMapper.map(raw as ServeEvent)) {
          const outcome = yield* handle(mapped, input, client, decide, turn);
          if (outcome === "idle") break stream;
          if (outcome === "aborted") {
            exitCode = 130;
            break stream;
          }
          if (outcome === "error") {
            exitCode = 1;
            break stream;
          }
        }
      }
      while (pendingLogs.length)
        yield { type: "log", stream: "system", content: pendingLogs.shift() as string };
    }
    yield* closeOpenTools(mapper, input);
    if (turn.abandoned && !input.signal?.aborted) {
      yield { type: "log", stream: "stderr", content: `[opencode] ${turn.abandoned}` };
      yield { type: "error", content: turn.abandoned };
      exitCode = 1;
    } else if (input.signal?.aborted) exitCode = exitCode || 130;
  } catch (error) {
    yield* closeOpenTools(mapper, input);
    if (!input.signal?.aborted) {
      const message = error instanceof Error ? error.message : String(error);
      yield { type: "log", stream: "stderr", content: `[opencode] ${message}` };
      yield { type: "error", content: message };
    }
    exitCode = 1;
  } finally {
    turn.done = true;
    input.signal?.removeEventListener("abort", onAbort);
    events.abort();
    server?.close();
  }
  yield { type: "complete", exitCode };
}

/** Stops iterating on abort without touching the SDK's own abort path. */
export async function* untilAborted<T>(
  stream: AsyncGenerator<T>,
  signal: AbortSignal
): AsyncGenerator<T> {
  const aborted = new Promise<"aborted">((resolve) => {
    if (signal.aborted) resolve("aborted");
    signal.addEventListener("abort", () => resolve("aborted"), { once: true });
  });
  try {
    for (;;) {
      const next = stream.next();
      next.catch(() => {});
      const result = await Promise.race([next, aborted]);
      if (result === "aborted" || result.done) return;
      yield result.value;
    }
  } finally {
    stream.return(undefined).catch(() => {});
  }
}

/** A turn that stops early leaves tools mid-call; close them so none stays "running". */
function* closeOpenTools(
  mapper: ServeEventMapper | undefined,
  input: ServeTurnInput
): Generator<AgentEvent> {
  for (const mapped of mapper?.interruptedTools() ?? []) {
    if (mapped.kind === "line") yield* input.parse(mapped.line);
  }
}

interface TurnControl {
  /** Set when a request could not be answered; the turn then ends with this error. */
  abandoned: string | undefined;
  /** The turn already ended: a late delivery failure has nothing left to stop. */
  done: boolean;
  stop: () => void;
  /** The model's context window, looked up once per model; undefined when unknown. */
  contextLimit: (model: { providerID: string; modelID: string } | undefined) => number | undefined;
  seenPermissions: Set<string>;
  settledPermissions: Set<string>;
  seenQuestions: Set<string>;
  settledQuestions: Set<string>;
}

/** A reply OpenCode never got leaves it waiting forever, so the turn is ended instead. */
function abandonUndelivered(turn: TurnControl, input: ServeTurnInput, what: string) {
  return (delivered: boolean): void => {
    if (delivered || turn.abandoned || turn.done || input.signal?.aborted) return;
    turn.abandoned = `OpenCode is waiting on ${what} vibe-code could not deliver.`;
    turn.stop();
  };
}

function dispatchPermission(
  request: PermissionAsk,
  input: ServeTurnInput,
  client: OpencodeClient,
  decide: (request: PermissionAsk) => Promise<PermissionReply>,
  turn: TurnControl
): void {
  if (turn.seenPermissions.has(request.id) || turn.settledPermissions.has(request.id)) return;
  turn.seenPermissions.add(request.id);
  // Answer off the stream loop so other events keep flowing while a person decides.
  void decide(request)
    .then((reply) => {
      if (turn.settledPermissions.has(request.id)) return true;
      return deliverReply(() =>
        client.permission.reply({
          requestID: request.id,
          reply,
          ...(reply === "reject" ? { message: declinedNote(request) } : {}),
        })
      );
    })
    .catch(() => false)
    .then(abandonUndelivered(turn, input, "an approval"));
}

function dispatchQuestion(
  request: QuestionAsk,
  input: ServeTurnInput,
  client: OpencodeClient,
  turn: TurnControl
): string | undefined {
  if (turn.seenQuestions.has(request.id) || turn.settledQuestions.has(request.id)) return undefined;
  turn.seenQuestions.add(request.id);
  const log = `[opencode] question${input.ask && request.questions.length ? "" : " skipped"}: ${request.text}`;
  // Non-interactive turns cannot wait for a person, so the agent is told to carry on.
  // An ask that could not be parsed has nothing to show: answering it would misalign.
  const answered =
    input.ask && request.questions.length > 0
      ? input.ask(request).catch(() => null)
      : Promise.resolve<QuestionAnswers | null>(null);
  void answered
    .then((answers) => {
      if (turn.settledQuestions.has(request.id)) return true;
      return deliverReply(() =>
        answers
          ? client.question.reply({ requestID: request.id, answers })
          : client.question.reject({ requestID: request.id })
      );
    })
    .catch(() => false)
    .then(abandonUndelivered(turn, input, "an answer"));
  return log;
}

async function* handle(
  mapped: MappedEvent,
  input: ServeTurnInput,
  client: OpencodeClient,
  decide: (request: PermissionAsk) => Promise<PermissionReply>,
  turn: TurnControl
): AsyncGenerator<AgentEvent, "idle" | "error" | "aborted" | undefined> {
  switch (mapped.kind) {
    case "line":
      yield* input.parse(mapped.line);
      return;
    case "tool_start":
      yield {
        type: "tool_use",
        toolUse: {
          toolId: mapped.toolId,
          toolName: mapped.toolName,
          ...(mapped.parameters ? { parameters: mapped.parameters } : {}),
        },
      };
      return;
    case "status":
      yield { type: "status", content: mapped.content };
      return;
    case "usage": {
      const { model, ...usage } = mapped.usage;
      const limit = turn.contextLimit(model ?? promptModel(input.model).model);
      yield {
        type: "usage",
        usage: {
          contextUsed: usage.contextUsed,
          ...(limit ? { contextLimit: limit } : {}),
          step: {
            input: usage.input,
            output: usage.output,
            reasoning: usage.reasoning,
            cacheRead: usage.cacheRead,
            cacheWrite: usage.cacheWrite,
          },
          ...(usage.costUsd ? { stepCostUsd: usage.costUsd } : {}),
        },
      };
      return;
    }
    case "stream":
      yield {
        type: "live_text",
        live: {
          partId: mapped.partId,
          partType: mapped.partType,
          text: mapped.text,
          done: mapped.done,
        },
      };
      return;
    case "log":
      yield { type: "log", stream: mapped.stream, content: mapped.content };
      return;
    case "permission":
      dispatchPermission(mapped.request, input, client, decide, turn);
      return;
    case "permission_settled":
      turn.settledPermissions.add(mapped.requestId);
      return;
    case "question": {
      const log = dispatchQuestion(mapped.request, input, client, turn);
      if (log) yield { type: "log", stream: "system", content: log };
      return;
    }
    case "question_settled":
      turn.settledQuestions.add(mapped.requestId);
      return;
    case "error":
      yield { type: "log", stream: "stderr", content: `[opencode] ${mapped.message}` };
      yield { type: "error", content: mapped.message };
      return "error";
    case "aborted":
      yield { type: "log", stream: "system", content: "[opencode] stopped" };
      return "aborted";
    case "idle":
      return "idle";
  }
}
