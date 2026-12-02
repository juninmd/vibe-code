import type { RunToolItem } from "@vibe-code/shared";

// Splits harness tool chatter out of assistant prose (idea from T3 Code's WorkLog, MIT).
export type WorkKind = "read" | "edit" | "command" | "search" | "web" | "think" | "other";
export interface WorkEntry {
  kind: WorkKind;
  label: string;
  detail?: string;
  result?: string;
  failed?: boolean;
  /** Structured metadata populated from RunToolItem when persisted for the run. */
  toolName?: string;
  input?: Record<string, unknown>;
  output?: string;
  truncated?: boolean;
  exitCode?: number | null;
  durationMs?: number;
}
export type Segment = { type: "text"; text: string } | { type: "work"; entries: WorkEntry[] };

const VERBS: Record<string, [WorkKind, string]> = {
  Reading: ["read", "Leu"],
  Listing: ["read", "Listou"],
  Writing: ["edit", "Escreveu"],
  Editing: ["edit", "Editou"],
  Deleting: ["edit", "Removeu"],
  Moving: ["edit", "Moveu"],
  Searching: ["search", "Buscou"],
  Fetching: ["web", "Acessou"],
  Running: ["command", "Executou"],
  Git: ["command", "Git"],
};
// Labels emitted by the OpenCode engine's humanizeToolCall/humanizeToolResult.
const CALL =
  /^(Reading|Writing|Editing|Deleting|Moving|Listing|Searching|Fetching|Running:|Git:)\s*(.*)$/;
const GENERIC_CALL = /^([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+){0,3}): (\S.*)$/;
const RESULT =
  /^(File saved|Command output: |Command completed|Command exited with code|Read \d+ non-empty lines?|Found \d+ match|Fetched \d+ non-empty lines?|Recusado por você)/;
const THOUGHT = "💭 ";

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function parseCall(line: string, first: boolean): WorkEntry | null {
  const indent = indentOf(line);
  const text = line.trim();
  if (text.startsWith(THOUGHT))
    return { kind: "think", label: "Pensou", detail: text.slice(2).trim() };
  const known = CALL.exec(text);
  // Bubbles are trimmed, so only the first line may have lost its indent.
  if (known && indent < 4 && (indent === 2 || first)) {
    const verb = known[1].replace(":", "");
    const [kind, label] = VERBS[verb] ?? ["other", verb];
    const detail = known[2].trim().replace(/^"(.*)"$/, "$1");
    return { kind, label, detail: detail && detail !== "file" ? detail : undefined };
  }
  const generic = indent === 2 ? GENERIC_CALL.exec(text) : null;
  if (generic) return { kind: "other", label: generic[1], detail: generic[2] };
  return null;
}

/** Turns one assistant bubble into prose and work-log segments, keeping order. */
export function splitWork(text: string): Segment[] {
  const segments: Segment[] = [];
  const prose: string[] = [];
  let work: WorkEntry[] | null = null;
  const flushProse = () => {
    const body = prose.join("\n").trim();
    if (body) segments.push({ type: "text", text: body });
    prose.length = 0;
  };
  let first = true;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    const call = parseCall(line, first);
    if (trimmed) first = false;
    if (call) {
      flushProse();
      if (!work) {
        work = [];
        segments.push({ type: "work", entries: work });
      }
      const last = work[work.length - 1];
      // The engine repeats the call label when the tool completes.
      if (!(last && last.label === call.label && last.detail === call.detail && !last.result))
        work.push(call);
      continue;
    }
    if (work && RESULT.test(trimmed)) {
      const last = work[work.length - 1];
      if (last) {
        last.result = trimmed;
        last.failed = /exited with code [1-9]|^Recusado/.test(trimmed);
      }
      continue;
    }
    if (work && !trimmed) continue;
    work = null;
    prose.push(line);
  }
  flushProse();
  return segments;
}

/** "3 edições · 1 comando" style summary for a collapsed work log. */
export function summarizeWork(entries: WorkEntry[]): string {
  const counts = new Map<WorkKind, number>();
  for (const entry of entries) counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
  const names: Record<WorkKind, [string, string]> = {
    edit: ["edição", "edições"],
    command: ["comando", "comandos"],
    read: ["leitura", "leituras"],
    search: ["busca", "buscas"],
    web: ["acesso web", "acessos web"],
    think: ["reflexão", "reflexões"],
    other: ["ferramenta", "ferramentas"],
  };
  const order: WorkKind[] = ["edit", "command", "read", "search", "web", "other", "think"];
  return order
    .filter((kind) => counts.has(kind))
    .map((kind) => {
      const n = counts.get(kind) ?? 0;
      return `${n} ${names[kind][n === 1 ? 0 : 1]}`;
    })
    .join(" · ");
}

/** Compact elapsed time for a single tool call (`420ms`, `1.4s`, `2m 5s`). */
export function formatDurationMs(ms: number | undefined): string | null {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1_000) return `${Math.round(ms).toLocaleString("en-US")}ms`;
  const seconds = ms / 1_000;
  if (seconds < 60) {
    const formatted =
      seconds < 10 ? seconds.toFixed(1).replace(/\.0$/, "") : String(Math.round(seconds));
    return `${formatted}s`;
  }
  const totalSeconds = Math.round(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return remainingSeconds === 0
    ? `${minutes.toLocaleString("en-US")}m`
    : `${minutes.toLocaleString("en-US")}m ${remainingSeconds}s`;
}

/** Human-readable representation of structured tool input arguments. */
export function formatToolInput(input: Record<string, unknown> | undefined): string | null {
  if (!input) return null;
  const keys = Object.keys(input);
  if (keys.length === 0) return null;
  if (keys.length === 1 && (keys[0] === "command" || keys[0] === "cmd")) {
    const value = input[keys[0]];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return null;
  }
}

function durationBetween(startedAt: string, completedAt: string | null): number | undefined {
  if (!completedAt) return undefined;
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined;
  return Math.max(0, end - start);
}

const KIND_BY_ITEM: Partial<Record<RunToolItem["kind"], WorkKind>> = {
  command: "command",
  file_change: "edit",
  file_read: "read",
  file_search: "search",
  web: "web",
};

/**
 * Same count is not enough: one false and one dropped text entry cancel out and shift every
 * later pair. Each pair must also agree on kind, or the whole run keeps its text entries.
 */
function pairsAgree(entries: WorkEntry[] | undefined, items: RunToolItem[]): boolean {
  if (!entries || entries.length !== items.length) return false;
  return entries.every((entry, index) => {
    const typed = KIND_BY_ITEM[items[index].kind];
    return typed ? entry.kind === typed : entry.kind === "other";
  });
}

/**
 * Enriches the regex-parsed work entries with the typed tool calls stored for their run.
 * Both list the same calls in order, so they are paired only when a run's counts agree;
 * anything else keeps the text-derived entries untouched.
 */
export function applyToolItems(
  bubbles: Array<{ id: string; runId?: string; segments: Segment[] }>,
  toolItems: RunToolItem[]
): Map<string, Segment[]> {
  const itemsByRun = new Map<string, RunToolItem[]>();
  for (const item of toolItems) {
    const list = itemsByRun.get(item.runId) ?? [];
    list.push(item);
    itemsByRun.set(item.runId, list);
  }
  const entriesByRun = new Map<string, WorkEntry[]>();
  for (const bubble of bubbles) {
    if (!bubble.runId) continue;
    const list = entriesByRun.get(bubble.runId) ?? [];
    for (const segment of bubble.segments) {
      if (segment.type === "work") list.push(...segment.entries.filter((e) => e.kind !== "think"));
    }
    entriesByRun.set(bubble.runId, list);
  }
  const out = new Map<string, Segment[]>();
  const cursor = new Map<string, number>();
  for (const bubble of bubbles) {
    const runId = bubble.runId;
    const items = runId ? itemsByRun.get(runId) : undefined;
    if (!runId || !items || !pairsAgree(entriesByRun.get(runId), items)) continue;
    out.set(
      bubble.id,
      bubble.segments.map((segment) =>
        segment.type !== "work"
          ? segment
          : {
              type: "work",
              entries: segment.entries.map((entry) => {
                if (entry.kind === "think") return entry;
                const index = cursor.get(runId) ?? 0;
                cursor.set(runId, index + 1);
                const item = items[index];
                const failed = item.status === "failed" || item.status === "interrupted";
                const durationMs = durationBetween(item.startedAt, item.completedAt);
                const hasInput = item.input && Object.keys(item.input).length > 0;
                const output = item.output && item.output.length > 0 ? item.output : undefined;
                return {
                  ...entry,
                  kind: KIND_BY_ITEM[item.kind] ?? entry.kind,
                  failed: failed || undefined,
                  ...(item.toolName ? { toolName: item.toolName } : {}),
                  ...(hasInput ? { input: item.input } : {}),
                  ...(output !== undefined ? { output } : {}),
                  ...(item.truncated ? { truncated: true } : {}),
                  ...(item.exitCode !== null ? { exitCode: item.exitCode } : {}),
                  ...(durationMs !== undefined ? { durationMs } : {}),
                };
              }),
            }
      )
    );
  }
  return out;
}
