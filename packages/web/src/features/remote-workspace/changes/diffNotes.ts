import { useCallback, useEffect, useState } from "react";

export interface ReviewNote {
  id: string;
  path: string;
  side: "new" | "old";
  line: number;
  /** The code line the note is about, so the agent sees it without opening the file. */
  snippet: string;
  text: string;
  resolved: boolean;
}

export const noteKey = (path: string, side: "new" | "old", line: number) =>
  `${path}:${side}:${line}`;

/** The message sent to the agent: open notes only, one block each. */
export function formatNotes(notes: ReviewNote[]): string {
  const open = notes.filter((n) => !n.resolved);
  const blocks = open.map(
    (n) =>
      `- \`${n.path}:${n.line}\`${n.side === "old" ? " (linha removida)" : ""}: ${n.text}\n  > ${n.snippet.trim()}`
  );
  return `Notas de revisão do diff (${open.length}):\n\n${blocks.join("\n")}\n\nAplique cada nota e me diga o que mudou.`;
}

export function parseNotes(raw: string | null): ReviewNote[] {
  try {
    const value = JSON.parse(raw ?? "[]");
    return Array.isArray(value)
      ? value.filter(
          (n) =>
            typeof n?.id === "string" && typeof n?.path === "string" && typeof n?.text === "string"
        )
      : [];
  } catch {
    return [];
  }
}

const KEY = (sessionId: string) => `rw.diffNotes.${sessionId}`;
const VIEWED = (sessionId: string) => `rw.diffViewed.${sessionId}`;

function usePersisted<T>(key: string | undefined, parse: (raw: string | null) => T, empty: T) {
  const [value, setValue] = useState<T>(empty);
  useEffect(() => {
    try {
      setValue(key ? parse(localStorage.getItem(key)) : empty);
    } catch {
      setValue(empty);
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: parse and empty are stable per call site.
  }, [key, parse, empty]);
  const update = useCallback(
    (change: (current: T) => T) =>
      setValue((current) => {
        const next = change(current);
        try {
          if (key) localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // Notes then only last until the page closes.
        }
        return next;
      }),
    [key]
  );
  return [value, update] as const;
}

const EMPTY_NOTES: ReviewNote[] = [];
const EMPTY_VIEWED: string[] = [];
const parseViewed = (raw: string | null): string[] => {
  try {
    const value = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((p) => typeof p === "string") : [];
  } catch {
    return [];
  }
};

/** Review notes and "viewed" marks for one session, kept in this browser. */
export function useDiffReview(sessionId: string | undefined) {
  const [notes, updateNotes] = usePersisted(sessionId && KEY(sessionId), parseNotes, EMPTY_NOTES);
  const [viewed, updateViewed] = usePersisted(
    sessionId && VIEWED(sessionId),
    parseViewed,
    EMPTY_VIEWED
  );
  return { notes, updateNotes, viewed, updateViewed };
}
