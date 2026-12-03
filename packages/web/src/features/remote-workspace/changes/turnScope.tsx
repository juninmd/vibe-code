// Scope of the diff (idea from T3 Code's DiffPanel turn selector): the whole session or one turn.
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../api/client";

export interface TurnScope {
  id: string;
  label: string;
}

type RunLike = {
  id: string;
  startedAt: string | null;
  checkpoint?: string | null;
  rewoundAt?: string | null;
};

/** Turns that can be compared: they have a checkpoint and were not undone; oldest first. */
export function turnScopes(runs: readonly RunLike[], time: (iso: string) => string): TurnScope[] {
  return runs
    .filter((run) => run.checkpoint && !run.rewoundAt)
    .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""))
    .map((run, index) => ({
      id: run.id,
      label: `Turno ${index + 1}${run.startedAt ? ` · ${time(run.startedAt)}` : ""}`,
    }));
}

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function useTurnScopes(sessionId: string | undefined, enabled: boolean): TurnScope[] {
  const runs = useQuery({
    queryKey: ["unified-prototype", "turn-scopes", sessionId],
    queryFn: () => api.tasks.runs(sessionId ?? ""),
    enabled: enabled && !!sessionId,
    refetchInterval: 10_000,
    retry: false,
  });
  return turnScopes(runs.data ?? [], clock);
}

export function TurnScopeSelect({
  turns,
  value,
  onChange,
}: {
  turns: readonly TurnScope[];
  value: string;
  onChange: (id: string) => void;
}) {
  if (turns.length < 2) return null;
  return (
    <label className="rw-diff-scope">
      <span>Escopo</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Toda a sessão</option>
        {[...turns].reverse().map((turn) => (
          <option key={turn.id} value={turn.id}>
            {turn.label}
          </option>
        ))}
      </select>
    </label>
  );
}
