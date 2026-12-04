import type { TerminalLiveSession } from "@vibe-code/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";

export interface UseTerminals {
  /** Every live terminal the server currently holds. */
  sessions: TerminalLiveSession[];
  /** The same sessions keyed by task, for quick lookups while rendering cards. */
  byTask: Map<string, TerminalLiveSession>;
  error: string | null;
  refresh: () => void;
}

/**
 * Polls the server for the live terminals of the running worktrees, each with a text
 * preview of its screen. `enabled` keeps the polling off while the Terminals view is
 * not on screen, so a closed tab does not hammer the API.
 */
export function useTerminals(enabled = true, intervalMs = 3_000): UseTerminals {
  const [sessions, setSessions] = useState<TerminalLiveSession[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Polls can resolve out of order; a response older than the last applied one is dropped.
  const issued = useRef(0);
  const applied = useRef(0);
  const load = useCallback(() => {
    const seq = ++issued.current;
    const claim = () => {
      if (seq < applied.current) return false;
      applied.current = seq;
      return true;
    };
    api.terminal
      .list()
      .then((next) => {
        if (!claim()) return;
        setSessions(next);
        setError(null);
      })
      .catch((err) => {
        if (!claim()) return;
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    load();
    const id = setInterval(load, intervalMs);
    return () => clearInterval(id);
  }, [enabled, load, intervalMs]);

  const byTask = useMemo(() => {
    const map = new Map<string, TerminalLiveSession>();
    for (const session of sessions) map.set(session.taskId, session);
    return map;
  }, [sessions]);

  return { sessions, byTask, error, refresh: load };
}
