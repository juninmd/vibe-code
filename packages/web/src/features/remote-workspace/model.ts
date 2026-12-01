import {
  type AgentLog,
  REMOTE_SESSION_TAG,
  RENAMED_TAG,
  type Repository,
  type RunToolItem,
  SUPERVISED_TAG,
  type TaskWithRun,
} from "@vibe-code/shared";
import { buildChatItems } from "../../components/code-mode/chat";
import { applyToolItems, splitWork, type WorkEntry } from "./workEntries";

export type SessionStatus = "working" | "waiting" | "review" | "failed";
export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  activity?: string[];
  /** Tool calls the agent made between prose replies. */
  work?: WorkEntry[];
  /** Engine that wrote this reply, when the session changed engine mid-conversation. */
  engine?: string;
  /** Turn a user message started (server sessions), so the conversation can rewind to it. */
  runId?: string;
  /** Marks the point where another engine took over the conversation. */
  handoff?: { from: string; to: string };
  /** When the log line was written, for the relative time next to the turn. */
  at?: string;
  /** Live thinking: shown muted while it streams, never stored. */
  reasoning?: boolean;
  /** The harness failed this turn; rendered as an error notice, not as prose. */
  error?: boolean;
}
export interface Project {
  id: string;
  name: string;
  owner: string;
  branch: string;
  /** Engine/model new sessions in this project start with. */
  defaultEngine?: string | null;
  defaultModel?: string | null;
}
export interface Session {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: SessionStatus;
  engine: string;
  model: string;
  effort?: string;
  conversational?: boolean;
  /** Edits, commands and web fetches wait for the operator's approval. */
  supervised?: boolean;
  tags?: string[];
  branch: string;
  updatedAt: string;
  reviewAvailable?: boolean;
  /** Pull request opened from this session, when there is one. */
  prUrl?: string | null;
  /** The task is blocked (access or input only the operator can give). */
  blocked?: boolean;
}
export const STATUS: Record<SessionStatus, string> = {
  working: "Em execução",
  waiting: "Aguardando mensagem",
  review: "Em revisão",
  failed: "Precisa de atenção",
};
export function projectFromRepo(repo: Repository): Project {
  return {
    id: repo.id,
    name: repo.name,
    owner: "servidor",
    branch: repo.defaultBranch,
    defaultEngine: repo.defaultEngine ?? null,
    defaultModel: repo.defaultModel ?? null,
  };
}
/**
 * What the session list shows: the first line of the request, like Claude Code,
 * instead of the generated `<host>-<slug>` name (which stays the branch/name).
 */
export function sessionTitle(
  task: Pick<TaskWithRun, "title" | "description"> & { tags?: string[] }
): string {
  if (task.tags?.includes(RENAMED_TAG)) return task.title;
  const line = (task.description ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
    .find(Boolean);
  if (!line) return task.title;
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line;
}
export function sessionFromTask(task: TaskWithRun): Session {
  return {
    id: task.id,
    projectId: task.repoId,
    title: sessionTitle(task),
    description: task.description,
    status:
      task.status === "in_progress"
        ? "working"
        : task.status === "review"
          ? "review"
          : task.status === "failed" || task.status === "blocked"
            ? "failed"
            : "waiting",
    engine: task.latestRun?.engine ?? task.engine ?? "Automático",
    model: task.model?.split("#")[0] ?? "Modelo padrão",
    effort: task.model?.split("#")[1],
    conversational: task.tags.includes(REMOTE_SESSION_TAG),
    supervised: task.tags.includes(SUPERVISED_TAG),
    tags: task.tags,
    branch: task.branchName ?? task.baseBranch ?? task.repo?.defaultBranch ?? "—",
    updatedAt: task.updatedAt,
    reviewAvailable: !!task.branchName,
    prUrl: task.prUrl,
    blocked: task.status === "blocked",
  };
}
const HANDOFF = /\[handoff\] (\S+) → (\S+):/;

export function messagesFromLogs(
  session: Session,
  logs: AgentLog[],
  toolItems: RunToolItem[] = []
): Message[] {
  const items = buildChatItems(
    {
      id: session.id,
      description: session.description,
      title: session.title,
      goal: null,
      createdAt: session.updatedAt,
    },
    logs
  );
  // Replies before the first handoff belong to the engine it handed off from.
  const first = items
    .map((item) => item.kind === "system" && HANDOFF.exec(item.text))
    .find(Boolean);
  let engine = first ? first[1] : session.engine;
  // Typed tool calls, when stored for a run, fix what the log text cannot say (failed, kind).
  const typed = toolItems.length
    ? applyToolItems(
        items.flatMap((item) =>
          item.kind === "assistant"
            ? [{ id: item.id, runId: item.runId, segments: splitWork(item.text) }]
            : []
        ),
        toolItems
      )
    : new Map<string, ReturnType<typeof splitWork>>();
  const segmentsOf = (item: { id: string; text: string }) =>
    typed.get(item.id) ?? splitWork(item.text);
  return items.flatMap((item): Message[] => {
    if (item.kind === "system") {
      const handoff = HANDOFF.exec(item.text);
      if (!handoff) return [];
      engine = handoff[2];
      return [
        {
          id: item.id,
          role: "assistant",
          text: "",
          at: item.timestamp,
          handoff: { from: handoff[1], to: engine },
        },
      ];
    }
    if (item.kind === "prompt")
      return [
        {
          id: item.id,
          role: "user",
          text: item.text,
          at: item.timestamp,
          ...(item.runId ? { runId: item.runId } : {}),
        },
      ];
    if (item.kind === "error")
      return [
        {
          id: item.id,
          role: "assistant",
          engine,
          text: item.text,
          at: item.timestamp,
          error: true,
        },
      ];
    return segmentsOf(item).map((segment, index) => ({
      id: `${item.id}-${index}`,
      role: "assistant",
      engine,
      at: item.timestamp,
      ...(segment.type === "text" ? { text: segment.text } : { text: "", work: segment.entries }),
    }));
  });
}
