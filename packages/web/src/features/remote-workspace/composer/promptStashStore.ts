// Inspired by T3 Code ComposerStashMenu & useComposerStash
import { useCallback, useEffect, useRef, useState } from "react";

export const STASH_STORAGE_KEY = "rw.prompt-stash";
export const STASH_LIMIT = 20;
const SNIPPET_MAX_CHARS = 88;
const STASH_SYNC_EVENT = "rw:prompt-stash-changed";

export interface StashedPrompt {
  id: string;
  text: string;
  createdAt: string;
  sessionId?: string;
}

/** Single-line preview truncated cleanly to fit a drawer row. */
export function stashSnippet(text: string, maxChars = SNIPPET_MAX_CHARS): string {
  const compact = text.trim().replace(/\s+/g, " ");
  if (!compact) return "(vazio)";
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function parseStash(raw: string | null): StashedPrompt[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StashedPrompt =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as StashedPrompt).id === "string" &&
          typeof (item as StashedPrompt).text === "string" &&
          typeof (item as StashedPrompt).createdAt === "string"
      )
      .slice(0, STASH_LIMIT);
  } catch {
    return [];
  }
}

export function loadStash(storage?: Pick<Storage, "getItem">): StashedPrompt[] {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    return target ? parseStash(target.getItem(STASH_STORAGE_KEY)) : [];
  } catch {
    return [];
  }
}

export function saveStash(
  entries: readonly StashedPrompt[],
  storage?: Pick<Storage, "setItem">
): void {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    target?.setItem(STASH_STORAGE_KEY, JSON.stringify(entries.slice(0, STASH_LIMIT)));
  } catch {
    // Storage unavailable or full: stash stays in memory for this session.
  }
}

/** Prepends a non-blank prompt, deduplicating identical text and capping at STASH_LIMIT. */
export function addStashEntry(
  entries: readonly StashedPrompt[],
  text: string,
  id: string,
  createdAt: string,
  sessionId?: string
): StashedPrompt[] {
  const trimmed = text.trim();
  if (!trimmed) return [...entries];
  const filtered = entries.filter((entry) => entry.text.trim() !== trimmed);
  const next: StashedPrompt = {
    id,
    text,
    createdAt,
    ...(sessionId ? { sessionId } : {}),
  };
  return [next, ...filtered].slice(0, STASH_LIMIT);
}

export function removeStashEntry(entries: readonly StashedPrompt[], id: string): StashedPrompt[] {
  return entries.filter((entry) => entry.id !== id);
}

/**
 * Restores a stashed entry into the composer. If the current draft is non-empty
 * and different, swaps it into the stash so no work is ever lost.
 */
export function restoreStashEntry(
  entries: readonly StashedPrompt[],
  id: string,
  currentDraft: string,
  swapId: string,
  nowIso: string,
  sessionId?: string
): { entries: StashedPrompt[]; restoredText: string | null } {
  const target = entries.find((entry) => entry.id === id);
  if (!target) return { entries: [...entries], restoredText: null };
  let next = removeStashEntry(entries, id);
  if (currentDraft.trim() && currentDraft.trim() !== target.text.trim()) {
    next = addStashEntry(next, currentDraft, swapId, nowIso, sessionId);
  }
  return { entries: next, restoredText: target.text };
}

/** Reactive localStorage-backed prompt stash hook. */
export function usePromptStash() {
  const [entries, setEntries] = useState<StashedPrompt[]>(() => loadStash());
  // Mirrors the latest list so commits compute from it outside the state updater.
  const latest = useRef(entries);

  const apply = useCallback((next: StashedPrompt[]) => {
    latest.current = next;
    setEntries(next);
  }, []);

  useEffect(() => {
    const sync = () => apply(loadStash());
    const onStorage = (event: StorageEvent) => {
      if (event.key === STASH_STORAGE_KEY) sync();
    };
    window.addEventListener(STASH_SYNC_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(STASH_SYNC_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [apply]);

  const commit = useCallback(
    (updater: (current: StashedPrompt[]) => StashedPrompt[]) => {
      const next = updater(latest.current);
      apply(next);
      saveStash(next);
      window.dispatchEvent(new CustomEvent(STASH_SYNC_EVENT));
    },
    [apply]
  );

  const stash = useCallback(
    (text: string, sessionId?: string): boolean => {
      if (!text.trim()) return false;
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `stash-${Date.now()}`;
      commit((current) => addStashEntry(current, text, id, new Date().toISOString(), sessionId));
      return true;
    },
    [commit]
  );

  const remove = useCallback(
    (id: string) => {
      commit((current) => removeStashEntry(current, id));
    },
    [commit]
  );

  const restore = useCallback(
    (id: string, currentDraft: string, sessionId?: string): string | null => {
      const target = entries.find((entry) => entry.id === id);
      if (!target) return null;
      const swapId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `stash-${Date.now()}`;
      commit(
        (current) =>
          restoreStashEntry(current, id, currentDraft, swapId, new Date().toISOString(), sessionId)
            .entries
      );
      return target.text;
    },
    [commit, entries]
  );

  return { entries, stash, remove, restore };
}
