import { useCallback, useState } from "react";
import { type AgentState, isRunning, needsYou } from "./agentStatus";
import type { Session } from "./model";

export type GroupBy = "attention" | "day";
export type SessionFilter = "needs" | "work" | "pr";
export const SESSION_FILTERS: { id: SessionFilter; label: string }[] = [
  { id: "needs", label: "Precisa de você" },
  { id: "work", label: "Trabalhando" },
  { id: "pr", label: "Com PR" },
];

/** Every active filter must match (AND), so "Trabalhando" + "Com PR" narrows. */
export function matchesFilters(
  session: Session,
  state: AgentState,
  filters: ReadonlySet<SessionFilter>
): boolean {
  return [...filters].every((filter) =>
    filter === "needs" ? needsYou(state) : filter === "work" ? isRunning(state) : !!session.prUrl
  );
}

const PIN_KEY = "rw.pinnedSessions";
const GROUP_KEY = "rw.sessionGrouping";
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the preference only lasts for this visit.
  }
};

export function parsePinned(raw: string | null): ReadonlySet<string> {
  try {
    const value = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Pinned sessions and the grouping mode, kept in this browser only. */
export function useSessionListPrefs() {
  const [pinned, setPinned] = useState(() => parsePinned(read(PIN_KEY)));
  const [groupBy, setGroupByState] = useState<GroupBy>(() =>
    read(GROUP_KEY) === "day" ? "day" : "attention"
  );
  const setPins = useCallback((ids: Iterable<string>, on: boolean) => {
    setPinned((current) => {
      const next = new Set(current);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      write(PIN_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);
  const setGroupBy = useCallback((value: GroupBy) => {
    write(GROUP_KEY, value);
    setGroupByState(value);
  }, []);
  return { pinned, setPins, groupBy, setGroupBy };
}
