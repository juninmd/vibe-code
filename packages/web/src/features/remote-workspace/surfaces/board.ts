import { type PrStatus, REMOTE_SESSION_TAG, type TaskWithRun } from "@vibe-code/shared";

export type BoardColumn = "working" | "needs_you" | "review" | "ready";

/** Columns in the order work flows; done and archived sessions leave the board. */
export const BOARD_COLUMNS: { id: BoardColumn; label: string }[] = [
  { id: "working", label: "Em execução" },
  { id: "needs_you", label: "Precisa de você" },
  { id: "review", label: "Em revisão" },
  { id: "ready", label: "Pronto para merge" },
];

/** Tone of a card's activity line: running, attention, CI running, waiting on people, good to go. */
export type ActivityTone = "live" | "alert" | "pending" | "wait" | "ok" | "muted";

export interface BoardCard {
  task: TaskWithRun;
  column: BoardColumn;
  activity: { text: string; tone: ActivityTone };
  pr: PrStatus | null;
}

const PHASES: Record<string, string> = {
  setup: "Preparando ambiente",
  worktree_ready: "Preparando ambiente",
  agent_running: "Trabalhando",
  generating: "Escrevendo código",
  validating: "Validando",
  evaluating: "Avaliando",
  reviewing: "Revisando",
  fixing: "Corrigindo",
  pr_creating: "Abrindo PR",
  stalled: "Parado sem saída",
  timed_out: "Tempo esgotado",
};

function ciActivity(pr: PrStatus): BoardCard["activity"] | null {
  const checks = pr.checks;
  if (!checks) return null;
  if (checks.failed > 0) return { text: "CI falhando", tone: "alert" };
  if (checks.pending > 0)
    return { text: `${checks.passed}/${checks.total} passaram`, tone: "pending" };
  return null;
}

/**
 * Where a session sits and what its card says. Columns follow real state: the run for
 * "Em execução", the operator for "Precisa de você", the PR (CI and reviews) for the rest.
 */
export function boardCard(task: TaskWithRun, pr: PrStatus | null = null): BoardCard | null {
  const card = (column: BoardColumn, text: string, tone: ActivityTone): BoardCard => ({
    task,
    column,
    activity: { text, tone },
    pr,
  });
  if (task.status === "archived" || task.status === "done" || pr?.state === "merged") return null;
  if (task.status === "in_progress") {
    const phase = task.latestRun?.currentStatus;
    return card("working", (phase && PHASES[phase]) || "Trabalhando", "live");
  }
  if (task.status === "scheduled") return card("working", "Agendada", "muted");
  if (task.pendingApproval) return card("needs_you", "Aprovação pendente", "alert");
  if (task.status === "failed") return card("needs_you", "Falhou", "alert");
  if (task.status === "blocked") return card("needs_you", "Bloqueada", "alert");
  if (task.status === "backlog")
    return task.latestRun
      ? card("needs_you", "Entrada necessária", "alert")
      : card("needs_you", "Pronta para iniciar", "muted");
  // review: the PR decides, when there is one.
  if (!pr || pr.state === "closed") {
    return task.tags.includes(REMOTE_SESSION_TAG) && !task.prUrl
      ? card("needs_you", "Aguardando sua mensagem", "alert")
      : card("review", "Aguardando revisão", "wait");
  }
  if (pr.reviewDecision === "changes_requested")
    return card("needs_you", "Mudanças pedidas", "alert");
  const ci = ciActivity(pr);
  if (ci?.tone === "alert") return card("needs_you", ci.text, ci.tone);
  if (ci) return card("review", ci.text, ci.tone);
  if (pr.draft) return card("review", "Rascunho", "muted");
  if (pr.mergeable === false) return card("needs_you", "Conflito de merge", "alert");
  const passed = pr.checks ? `${pr.checks.passed}/${pr.checks.total} passaram` : "Sem CI";
  return card("ready", pr.reviewDecision === "approved" ? "Aprovado" : passed, "ok");
}

/** Cards per column, most recently touched first. */
export function groupBoard(
  tasks: TaskWithRun[],
  prs: Record<string, PrStatus | null> = {}
): Record<BoardColumn, BoardCard[]> {
  const columns: Record<BoardColumn, BoardCard[]> = {
    working: [],
    needs_you: [],
    review: [],
    ready: [],
  };
  for (const task of tasks) {
    const card = boardCard(task, prs[task.id] ?? null);
    if (card) columns[card.column].push(card);
  }
  for (const cards of Object.values(columns))
    cards.sort((a, b) => Date.parse(b.task.updatedAt) - Date.parse(a.task.updatedAt));
  return columns;
}

/** "14 min", "2 h", "3 d": the card's elapsed time since its last change. */
export function elapsed(iso: string, now = Date.now()): string {
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** PR number from its URL (GitHub or GitLab), for tasks the PR API does not cover. */
export function prNumber(url: string | null): number | null {
  const match = url?.match(/\/(?:pull|merge_requests)\/(\d+)/);
  return match ? Number(match[1]) : null;
}
