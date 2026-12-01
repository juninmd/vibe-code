// One vocabulary for "what is this agent doing": list, board, tab title and notices share it.
import type { Session } from "./model";

export type AgentState =
  | "waiting"
  | "blocked"
  | "permission"
  | "failed"
  | "unconfirmed"
  | "working"
  | "creating"
  | "monitoring"
  | "interrupted"
  | "unverifiable"
  | "ready"
  | "idle";

/** Lower comes first; the first three are the ones that need the operator. */
const RANK: Record<AgentState, number> = {
  waiting: 0,
  blocked: 1,
  permission: 2,
  failed: 3,
  unconfirmed: 4,
  working: 5,
  creating: 5,
  monitoring: 6,
  interrupted: 7,
  unverifiable: 8,
  ready: 9,
  idle: 10,
};

export const AGENT_STATE_LABEL: Record<AgentState, string> = {
  waiting: "Precisa de resposta",
  blocked: "Bloqueado",
  permission: "Precisa de aprovação",
  failed: "Falhou",
  unconfirmed: "Não confirmado",
  working: "Trabalhando",
  creating: "Criando",
  monitoring: "Monitorando",
  interrupted: "Interrompido",
  unverifiable: "Não verificável",
  ready: "Pronto",
  idle: "Ociosa",
};

export const attentionRank = (state: AgentState) => RANK[state];
/** Failed and unconfirmed are results, not attention: only these three ask for the operator. */
export const needsYou = (state: AgentState) => RANK[state] <= 2;
export const isRunning = (state: AgentState) =>
  state === "working" || state === "creating" || state === "monitoring";

export type StateGroup = "needs" | "work" | "result" | "idle";
export const STATE_GROUPS: { id: StateGroup; label: string; states: AgentState[] }[] = [
  { id: "needs", label: "Precisa de você", states: ["waiting", "blocked", "permission"] },
  { id: "work", label: "Trabalhando", states: ["working", "creating", "monitoring"] },
  {
    id: "result",
    label: "Resultado",
    states: ["failed", "unconfirmed", "interrupted", "unverifiable", "ready"],
  },
  { id: "idle", label: "Ociosas", states: ["idle"] },
];
export const groupOfState = (state: AgentState): StateGroup =>
  STATE_GROUPS.find((group) => group.states.includes(state))?.id ?? "idle";

const IDLE_AFTER_MS = 24 * 60 * 60 * 1000;

export interface AgentSignals {
  /** Sessions with a tool call waiting for approval. */
  approvals?: ReadonlySet<string>;
  /** Sessions with an open question from the agent. */
  questions?: ReadonlySet<string>;
  /** Sessions whose worktree/launch is being prepared. */
  creating?: ReadonlySet<string>;
  /** Launch failures by session id (message), shown with a Retry. */
  launchErrors?: ReadonlyMap<string, string>;
}

/** The single mapping from what the server tells us about a session to its state. */
export function agentState(
  session: Session,
  signals: AgentSignals = {},
  now = Date.now()
): AgentState {
  if (signals.launchErrors?.has(session.id)) return "failed";
  if (signals.creating?.has(session.id)) return "creating";
  if (signals.questions?.has(session.id)) return "waiting";
  if (signals.approvals?.has(session.id)) return "permission";
  if (session.blocked) return "blocked";
  if (session.status === "failed") return "failed";
  if (session.status === "working") return "working";
  const age = now - Date.parse(session.updatedAt);
  if (session.status === "waiting" && age > IDLE_AFTER_MS) return "idle";
  return "ready";
}

const time = (session: Session) => Date.parse(session.updatedAt) || 0;

/** Attention first; within a state the most recent change leads. */
export function byAttention(a: { state: AgentState; session: Session }, b: typeof a): number {
  return RANK[a.state] - RANK[b.state] || time(b.session) - time(a.session);
}
