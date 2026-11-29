/**
 * Turns `opencode serve` bus events into the JSON lines `opencode run --format json`
 * prints, so both transports share one parser and the conversation reads the same.
 */

import type { AgentQuestion } from "@vibe-code/shared";

export interface ServeEvent {
  type: string;
  properties?: Record<string, unknown>;
}

export interface PermissionAsk {
  id: string;
  sessionID: string;
  permission: string;
  patterns: string[];
  metadata: Record<string, unknown>;
}

export interface QuestionAsk {
  id: string;
  sessionID: string;
  text: string;
  questions: AgentQuestion[];
}

export interface StepUsage {
  contextUsed: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd?: number;
  /** The model that ran the step, when the bus told us. */
  model?: { providerID: string; modelID: string };
}

export type MappedEvent =
  | { kind: "line"; line: Record<string, unknown> }
  | { kind: "log"; stream: "stderr" | "system"; content: string }
  | { kind: "permission"; request: PermissionAsk }
  | { kind: "question"; request: QuestionAsk }
  | { kind: "error"; message: string }
  /** A model step finished: what it used, for the context meter. */
  | { kind: "usage"; usage: StepUsage }
  /** Live text or reasoning: the whole part so far (a snapshot, so a lost message self-heals). */
  | { kind: "stream"; partId: string; partType: "text" | "reasoning"; text: string; done: boolean }
  /** The run was stopped (MessageAbortedError): an interruption, not a failure. */
  | { kind: "aborted" }
  | { kind: "idle" };

/** A live part stops growing here; the finished part still lands in the log once. */
const STREAM_TEXT_LIMIT = 64_000;

const PART_LINE_TYPE: Record<string, string> = {
  "step-start": "step_start",
  "step-finish": "step_finish",
  tool: "tool_use",
  text: "text",
};

function errorName(error: unknown): string | undefined {
  return error && typeof error === "object" ? (error as { name?: string }).name : undefined;
}

const OUT_OF_CREDIT =
  /credit balance|insufficient[_ ]quota|insufficient (?:funds|credits?)|billing/i;
const RATE_LIMITED = /rate.?limit|too many requests|overloaded|quota/i;

/**
 * Says what kind of provider failure this is, so the operator knows whether to wait (rate
 * limit) or to act (out of credit). The status decides when there is one: 402 is billing, 429
 * is a wait, anything else is not ours to name. Without a status (retry notices) the text
 * decides, and "rate limit" wins over credit words, as providers mention both in one 429.
 */
export function providerFailureHint(status: unknown, message: string): string | undefined {
  const credit = "Sem crédito ou plano esgotado no provedor";
  const limited = "Limite do provedor atingido; tente de novo em instantes";
  if (typeof status === "number")
    return status === 402 ? credit : status === 429 ? limited : undefined;
  if (/rate.?limit|too many requests|overloaded/i.test(message)) return limited;
  if (OUT_OF_CREDIT.test(message)) return credit;
  return RATE_LIMITED.test(message) ? limited : undefined;
}

function retryMessage(message: string): string {
  const hint = providerFailureHint(undefined, message);
  return hint ? `${hint} (${message})` : message;
}

function errorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return String(error ?? "Unknown error");
  const value = error as {
    name?: string;
    message?: string;
    data?: { message?: string; statusCode?: number };
  };
  const message = value.data?.message ?? value.message ?? value.name ?? "Unknown error";
  const hint = providerFailureHint(value.data?.statusCode, message);
  return hint ? `${hint}: ${message}` : message;
}

const QUESTION_LIMITS = { questions: 10, options: 20, text: 2_000, header: 60, label: 200 };

/**
 * The agent's own words, bounded: they go to the browser and into a card. Answers are matched to
 * the original questions by position and label, so a question that would have to be altered
 * (too many, empty, or a label that does not fit) makes the whole ask unusable: `[]`.
 */
export function parseQuestions(raw: unknown): AgentQuestion[] {
  if (!Array.isArray(raw) || raw.length > QUESTION_LIMITS.questions) return [];
  const parsed: AgentQuestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return [];
    const value = item as Record<string, unknown>;
    const question = typeof value.question === "string" ? value.question.trim() : "";
    if (!question) return [];
    const options: AgentQuestion["options"] = [];
    for (const option of Array.isArray(value.options) ? value.options : []) {
      const entry = (option ?? {}) as Record<string, unknown>;
      const label = typeof entry.label === "string" ? entry.label : "";
      if (!label.trim() || label.length > QUESTION_LIMITS.label) return [];
      const description = typeof entry.description === "string" ? entry.description : "";
      options.push({ label, description: description.slice(0, 500) });
    }
    parsed.push({
      question: question.slice(0, QUESTION_LIMITS.text),
      header: (typeof value.header === "string" ? value.header : "").slice(
        0,
        QUESTION_LIMITS.header
      ),
      options: options.slice(0, QUESTION_LIMITS.options),
      ...(value.multiple === true ? { multiple: true } : {}),
      ...(value.custom === false ? { custom: false } : {}),
    });
  }
  return parsed;
}

/** Stateful because the bus repeats a part on every update; each finished part is emitted once. */
export class ServeEventMapper {
  private emitted = new Set<string>();
  private retries = new Set<string>();
  /** Tool parts seen running and not finished yet, so a turn that ends early can close them. */
  private running = new Map<string, Record<string, unknown>>();
  /** OpenCode keeps working and compacts after an overflow; it only fails if it idles uncompacted. */
  private overflow: string | undefined;
  /** Text and reasoning grow by deltas; the snapshot is rebuilt here, never trusted from a delta alone. */
  private streams = new Map<string, string>();
  /** The model the assistant answered with; the context limit is looked up by it. */
  private model: StepUsage["model"];

  /** This turn's session and the subagent sessions it spawned; a shared server carries other turns' too. */
  private family: Set<string>;

  constructor(private readonly sessionID: string) {
    this.family = new Set([sessionID]);
  }

  map(event: ServeEvent): MappedEvent[] {
    const props = event.properties ?? {};
    const own = props.sessionID === this.sessionID;
    const asker = typeof props.sessionID === "string" ? props.sessionID : "";
    // Asks from another turn's session are that turn's to answer; empty ids stay ours (older servers).
    const ours = !asker || this.family.has(asker);
    switch (event.type) {
      case "session.created": {
        const info = props.info as { id?: unknown; parentID?: unknown } | undefined;
        if (typeof info?.id === "string" && typeof info.parentID === "string")
          if (this.family.has(info.parentID)) this.family.add(info.id);
        return [];
      }
      case "message.updated":
        if (own) this.learnModel(props.info as Record<string, unknown> | undefined);
        return [];
      case "message.part.updated":
        return own
          ? this.part(
              props.part as Record<string, unknown> | undefined,
              typeof props.delta === "string" ? props.delta : undefined
            )
          : [];
      case "permission.asked":
        // Subagent sessions ask too; the run must answer them or it stalls.
        return ours ? [{ kind: "permission", request: props as unknown as PermissionAsk }] : [];
      case "question.asked":
        return ours ? [{ kind: "question", request: this.question(props) }] : [];
      case "session.status":
        return own ? this.status(props.status as Record<string, unknown> | undefined) : [];
      case "session.idle":
        return own ? this.idle() : [];
      case "session.compacted":
        if (!own) return [];
        this.overflow = undefined;
        return [{ kind: "log", stream: "system", content: "[opencode] context compacted" }];
      case "session.error":
        return own || !props.sessionID ? this.error(props.error) : [];
      default:
        return [];
    }
  }

  /**
   * Tools still running when the turn ends early, closed as interrupted so none stays
   * open in the work log. Call once, after the stream stops.
   */
  interruptedTools(): MappedEvent[] {
    const open = [...this.running.values()];
    this.running.clear();
    return open.map((part) => {
      const state = (part.state ?? {}) as Record<string, unknown>;
      return {
        kind: "line",
        line: {
          type: "tool_use",
          part: { ...part, state: { ...state, status: "error", error: "Tool interrupted" } },
        },
      };
    });
  }

  private idle(): MappedEvent[] {
    if (this.overflow === undefined) return [{ kind: "idle" }];
    const message = `Context window exceeded and OpenCode did not compact: ${this.overflow}`;
    this.overflow = undefined;
    return [{ kind: "error", message }];
  }

  private error(error: unknown): MappedEvent[] {
    const name = errorName(error);
    if (name === "MessageAbortedError") return [{ kind: "aborted" }];
    if (name === "ContextOverflowError") {
      this.overflow = errorMessage(error);
      return [
        {
          kind: "log",
          stream: "system",
          content: "[opencode] context window full; OpenCode is compacting",
        },
      ];
    }
    return [{ kind: "error", message: errorMessage(error) }];
  }

  private stream(part: Record<string, unknown>, delta: string | undefined): MappedEvent[] {
    if (part.synthetic) return [];
    const id = String(part.id ?? "");
    if (!id) return [];
    const time = part.time as { end?: number } | undefined;
    // The prompt echo has no timing; it is the user's text, not the agent's.
    if (!time) return [];
    const done = !!time.end;
    const full = typeof part.text === "string" ? part.text : undefined;
    const known = this.streams.get(id) ?? "";
    // The part carries the full text when it has it; otherwise grow the snapshot by the delta.
    const text = full ?? known + (delta ?? "");
    if (!done && !delta && full === undefined) return [];
    if (done) this.streams.delete(id);
    else this.streams.set(id, text.slice(0, STREAM_TEXT_LIMIT));
    return [
      {
        kind: "stream",
        partId: id,
        partType: part.type === "reasoning" ? "reasoning" : "text",
        text: text.slice(0, STREAM_TEXT_LIMIT),
        done,
      },
    ];
  }

  private part(part: Record<string, unknown> | undefined, delta?: string): MappedEvent[] {
    if (!part) return [];
    if (part.type === "reasoning") return this.stream(part, delta);
    if (part.type === "text") {
      const live = this.stream(part, delta);
      return [...live, ...this.finishedPart(part)];
    }
    return this.finishedPart(part);
  }

  private learnModel(info: Record<string, unknown> | undefined): void {
    if (info?.role !== "assistant") return;
    if (typeof info.providerID === "string" && typeof info.modelID === "string")
      this.model = { providerID: info.providerID, modelID: info.modelID };
  }

  private usage(part: Record<string, unknown>): MappedEvent[] {
    const tokens = (part.tokens ?? {}) as Record<string, unknown>;
    const cache = (tokens.cache ?? {}) as Record<string, unknown>;
    const count = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    const input = count(tokens.input);
    const output = count(tokens.output);
    const cacheRead = count(cache.read);
    const cacheWrite = count(cache.write);
    // OpenCode reports reasoning apart from output; both sit in the context the next step reads.
    const reasoning = count(tokens.reasoning);
    const contextUsed = input + output + reasoning + cacheRead + cacheWrite;
    // A step that reports nothing would reset the meter to zero.
    if (!contextUsed) return [];
    const cost = typeof part.cost === "number" && part.cost > 0 ? part.cost : undefined;
    return [
      {
        kind: "usage",
        usage: {
          contextUsed,
          input,
          output,
          reasoning,
          cacheRead,
          cacheWrite,
          ...(cost ? { costUsd: cost } : {}),
          ...(this.model ? { model: this.model } : {}),
        },
      },
    ];
  }

  private finishedPart(part: Record<string, unknown>): MappedEvent[] {
    const lineType = PART_LINE_TYPE[String(part.type)];
    if (!lineType) return [];
    const id = String(part.id ?? "");
    if (!this.finished(part)) {
      if (part.type === "tool" && !this.emitted.has(id)) this.running.set(id, part);
      return [];
    }
    this.running.delete(id);
    if (this.emitted.has(id)) return [];
    this.emitted.add(id);
    const line: MappedEvent = { kind: "line", line: { type: lineType, part } };
    return part.type === "step-finish" ? [line, ...this.usage(part)] : [line];
  }

  /** Text streams until `time.end`; tools until completed/error. The prompt echo has no time. */
  private finished(part: Record<string, unknown>): boolean {
    if (part.type === "text") {
      const time = part.time as { end?: number } | undefined;
      return !part.synthetic && !!time?.end;
    }
    if (part.type === "tool") {
      const status = (part.state as { status?: string } | undefined)?.status;
      return status === "completed" || status === "error";
    }
    return true;
  }

  private status(status: Record<string, unknown> | undefined): MappedEvent[] {
    if (!status) return [];
    if (status.type === "idle") return this.idle();
    if (status.type !== "retry") return [];
    // An action (e.g. free tier exhausted) needs the operator; retrying forever would hang the turn.
    const action = status.action as { title?: string; message?: string } | undefined;
    if (action)
      return [
        { kind: "error", message: [action.title, action.message].filter(Boolean).join(": ") },
      ];
    const key = `${status.attempt}:${status.message}`;
    if (this.retries.has(key)) return [];
    this.retries.add(key);
    return [
      {
        kind: "log",
        stream: "stderr",
        content: `[opencode] retry ${status.attempt}: ${retryMessage(String(status.message ?? "provider error"))}`,
      },
    ];
  }

  private question(props: Record<string, unknown>): QuestionAsk {
    const questions = parseQuestions(props.questions);
    return {
      id: String(props.id ?? ""),
      sessionID: String(props.sessionID ?? ""),
      text: questions.map((q) => q.question).join(" / ") || "Pergunta",
      questions,
    };
  }
}

/** `provider/model#variant` → the prompt body's model + variant. Model ids may hold slashes. */
export function promptModel(model: string | undefined): {
  model?: { providerID: string; modelID: string };
  variant?: string;
} {
  if (!model || model === "auto-free") return {};
  const [base, variant] = model.split("#");
  const slash = base.indexOf("/");
  if (slash <= 0 || slash === base.length - 1) return variant ? { variant } : {};
  return {
    model: { providerID: base.slice(0, slash), modelID: base.slice(slash + 1) },
    ...(variant ? { variant } : {}),
  };
}
