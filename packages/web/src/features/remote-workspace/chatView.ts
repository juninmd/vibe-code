// Turn grouping, relative times, scroll anchoring and composer sizing for the
// conversation view (timeline ideas from T3 Code's WorkLog/useTimelineFollow, MIT).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How close to the bottom still counts as "following the conversation". */
export const FOLLOW_SLACK = 80;

export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface TimelineMessage {
  id: string;
  role: "user" | "assistant";
  /** Set on the divider that marks an engine takeover. */
  handoff?: unknown;
}

export type TurnRole = "user" | "assistant" | "handoff";
export interface Turn<T extends TimelineMessage> {
  key: string;
  role: TurnRole;
  messages: T[];
}

/**
 * One user prompt plus every reply that followed it become a turn, so repeated
 * assistant segments (prose, work log, prose) read as one answer instead of
 * separate bubbles. A handoff divider always stands on its own.
 */
export function groupTurns<T extends TimelineMessage>(messages: T[]): Turn<T>[] {
  const turns: Turn<T>[] = [];
  for (const message of messages) {
    const role: TurnRole = message.handoff ? "handoff" : message.role;
    const last = turns[turns.length - 1];
    if (role === "assistant" && last?.role === "assistant") last.messages.push(message);
    else turns.push({ key: message.id, role, messages: [message] });
  }
  return turns;
}

/**
 * The prompt that started the turn at `index`: the closest user turn before it.
 * Used to offer "Tentar de novo" on a failed turn without asking the person to
 * retype what they already wrote.
 */
export function promptBefore<T extends TimelineMessage & { text?: string }>(
  turns: Turn<T>[],
  index: number
): string {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const turn = turns[cursor];
    if (turn?.role !== "user") continue;
    const text = turn.messages[0]?.text?.trim();
    if (text) return text;
  }
  return "";
}

/** "agora", "há 4 min", "há 2 h", "há 3 d", then the calendar date. */
export function relativeTime(iso: string | undefined, now = Date.now()): string {
  if (!iso) return "";
  const value = Date.parse(iso);
  if (Number.isNaN(value)) return "";
  const diff = now - value;
  if (diff < MINUTE) return "agora";
  if (diff < HOUR) return `há ${Math.floor(diff / MINUTE)} min`;
  if (diff < DAY) return `há ${Math.floor(diff / HOUR)} h`;
  if (diff < 7 * DAY) return `há ${Math.floor(diff / DAY)} d`;
  return new Date(value).toLocaleDateString("pt-BR");
}

/** Full timestamp for the tooltip behind a relative time. */
export function absoluteTime(iso: string | undefined): string {
  if (!iso) return "";
  const value = Date.parse(iso);
  if (Number.isNaN(value)) return "";
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function isAtBottom(
  { scrollTop, scrollHeight, clientHeight }: ScrollMetrics,
  slack = FOLLOW_SLACK
): boolean {
  return scrollHeight - scrollTop - clientHeight <= slack;
}

/** Delay before revealing the scroll-to-bottom pill so layout settling never flashes it. */
export const FOLLOW_PILL_DELAY_MS = 150;

/** New messages arrived while the reader was scrolled up. */
export function hasNewContent(behind: boolean, previousCount: number, count: number): boolean {
  return behind && count > previousCount;
}

export interface FollowState {
  following: boolean;
  behind: boolean;
}

export type FollowEvent =
  | { type: "session-change" }
  | { type: "jump" }
  | { type: "user-send" }
  | { type: "user-scroll-up" }
  | { type: "scroll"; atBottom: boolean; userInitiated: boolean };

/**
 * Transitions timeline follow mode while distinguishing user scroll-up gestures
 * from programmatic or layout-shift scroll events (e.g. expanding an older work log).
 */
export function nextFollowState(state: FollowState, event: FollowEvent): FollowState {
  if (event.type === "session-change" || event.type === "jump" || event.type === "user-send") {
    return { following: true, behind: false };
  }
  if (event.type === "user-scroll-up") {
    return { following: false, behind: true };
  }
  if (event.atBottom) {
    return { following: true, behind: false };
  }
  if (state.following && !event.userInitiated) {
    return state;
  }
  return { following: false, behind: true };
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface TurnMinimapEntry {
  key: string;
  index: number;
  promptPreview: string;
  replyPreview: string;
}

function summarizeSnippet(text: string, maxLength: number): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[#>*\-+]+\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1).trimEnd()}…` : cleaned;
}

/** Extracts user turn anchors and concise previews for the timeline minimap. */
export function extractTurnMinimapEntries<T extends TimelineMessage & { text: string }>(
  turns: readonly Turn<T>[]
): TurnMinimapEntry[] {
  const entries: TurnMinimapEntry[] = [];
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.role !== "user") continue;
    const promptText = turn.messages[0]?.text ?? "";
    const next = turns[i + 1];
    const replyText =
      next?.role === "assistant"
        ? next.messages
            .map((message) => message.text)
            .filter(Boolean)
            .join(" ")
        : "";
    entries.push({
      key: turn.key,
      index: entries.length,
      promptPreview: summarizeSnippet(promptText, 90) || "Mensagem do usuário",
      replyPreview: summarizeSnippet(replyText, 140),
    });
  }
  return entries;
}

/** Keeps the textarea between its resting height and the viewport cap. */
export function fitComposerHeight(measured: number, max: number, min = 46): number {
  const ceiling = Math.max(min, max);
  return Math.min(Math.max(measured, min), ceiling);
}
