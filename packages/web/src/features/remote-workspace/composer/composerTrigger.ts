// Inspired by T3 Code composer-logic & useComposerTriggerState
import { useCallback, useRef, useState } from "react";

export type ComposerTriggerKind = "slash" | "mention";

export interface ComposerTrigger {
  kind: ComposerTriggerKind;
  query: string;
  rangeStart: number;
  rangeEnd: number;
}

export interface TriggerOption {
  id: string;
  kind: "skill" | "file" | "prompt";
  label: string;
  /** Exact string inserted into the composer (usually with trailing space). */
  insertText: string;
  description?: string;
  meta?: string;
}

function clampCursor(text: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return text.length;
  return Math.max(0, Math.min(text.length, Math.floor(cursor)));
}

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

function tokenStartBeforeCursor(text: string, cursor: number): number {
  let index = cursor - 1;
  while (index >= 0 && !isWhitespace(text[index] ?? "")) {
    index -= 1;
  }
  return index + 1;
}

/**
 * Detects an active `/` (skill) or `@` (file/context mention) trigger at the caret.
 * - `/` only activates at a word start and ignores multi-segment paths (e.g. `/usr/bin`).
 * - `@` only activates at a word start (so email addresses like `dev@host` do not trigger).
 */
export function detectComposerTrigger(text: string, cursorInput: number): ComposerTrigger | null {
  const cursor = clampCursor(text, cursorInput);
  const rangeStart = tokenStartBeforeCursor(text, cursor);
  const token = text.slice(rangeStart, cursor);
  if (!token) return null;

  if (token.startsWith("/")) {
    const query = token.slice(1);
    // Ignore file paths or URLs containing additional slashes.
    if (query.includes("/")) return null;
    if (!/^[\w:.-]*$/.test(query)) return null;
    return { kind: "slash", query, rangeStart, rangeEnd: cursor };
  }

  if (token.startsWith("@")) {
    const query = token.slice(1);
    return { kind: "mention", query, rangeStart, rangeEnd: cursor };
  }

  return null;
}

export function isSameComposerTrigger(
  a: ComposerTrigger | null,
  b: ComposerTrigger | null
): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.rangeStart === b.rangeStart;
}

/**
 * Replaces the active trigger span with `replacement`. When `replacement` ends
 * with a space and a space already follows `rangeEnd`, swallows the duplicate space.
 */
export function applyTriggerReplacement(
  text: string,
  trigger: ComposerTrigger,
  replacement: string
): { text: string; cursor: number } {
  const end =
    replacement.endsWith(" ") && text[trigger.rangeEnd] === " "
      ? trigger.rangeEnd + 1
      : trigger.rangeEnd;
  const nextText = `${text.slice(0, trigger.rangeStart)}${replacement}${text.slice(end)}`;
  return { text: nextText, cursor: trigger.rangeStart + replacement.length };
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Ranks prefix matches first, then substring matches over label, description and meta. */
export function filterTriggerOptions(
  options: readonly TriggerOption[],
  query: string,
  limit = 10
): TriggerOption[] {
  const clean = normalize(query);
  if (!clean) return options.slice(0, limit);
  const tokens = clean.split(/\s+/).filter(Boolean);
  const starts: TriggerOption[] = [];
  const contains: TriggerOption[] = [];

  for (const option of options) {
    const labelNorm = normalize(option.label);
    const haystack = normalize(`${option.label} ${option.description ?? ""} ${option.meta ?? ""}`);
    if (!tokens.every((token) => haystack.includes(token))) continue;
    if (labelNorm.startsWith(clean)) starts.push(option);
    else contains.push(option);
  }
  return [...starts, ...contains].slice(0, limit);
}

/**
 * Tracks the currently active trigger and remembers Escape-dismissed triggers
 * so dismissing stays closed until the user moves away or starts a new token.
 */
export function useComposerTriggerState() {
  const [trigger, setTriggerState] = useState<ComposerTrigger | null>(null);
  const activeRef = useRef<ComposerTrigger | null>(null);
  const dismissedRef = useRef<ComposerTrigger | null>(null);

  const activate = useCallback((next: ComposerTrigger | null) => {
    activeRef.current = next;
    setTriggerState(next);
  }, []);

  /** Call after a text edit with the detected trigger at the caret. */
  const syncAfterEdit = useCallback(
    (candidate: ComposerTrigger | null) => {
      if (isSameComposerTrigger(dismissedRef.current, candidate)) {
        activate(null);
        return;
      }
      dismissedRef.current = null;
      activate(candidate);
    },
    [activate]
  );

  /** Call after caret movement without an edit; never reopens a closed menu. */
  const followCaret = useCallback(
    (candidate: ComposerTrigger | null) => {
      if (!isSameComposerTrigger(dismissedRef.current, candidate)) {
        dismissedRef.current = null;
      }
      activate(isSameComposerTrigger(activeRef.current, candidate) ? candidate : null);
    },
    [activate]
  );

  const dismiss = useCallback(() => {
    dismissedRef.current = activeRef.current;
    activate(null);
  }, [activate]);

  const reset = useCallback(() => {
    dismissedRef.current = null;
    activate(null);
  }, [activate]);

  return { trigger, syncAfterEdit, followCaret, dismiss, reset };
}
