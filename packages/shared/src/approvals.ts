/** Tag on a remote session whose agent asks before editing files or running commands. */
export const SUPERVISED_TAG = "supervised";

export type PermissionMode = "full" | "supervised";
export type ApprovalReply = "once" | "always" | "reject";

/** A tool call waiting for the operator (idea from T3 Code's approval mode, MIT). */
export interface ToolApproval {
  id: string;
  taskId: string;
  runId: string;
  /** OpenCode permission key: edit, bash, webfetch, external_directory… */
  permission: string;
  /** Files, commands or URLs the call targets. */
  patterns: string[];
  /** Unified diff for edits, truncated. */
  diff?: string;
  createdAt: string;
}

export function permissionModeOf(tags: readonly string[] | undefined): PermissionMode {
  return tags?.includes(SUPERVISED_TAG) ? "supervised" : "full";
}

/** A choice the agent offers with a question. */
export interface QuestionOption {
  label: string;
  description: string;
}

/** One question of an agent's ask; OpenCode's `question` tool may group several. */
export interface AgentQuestion {
  question: string;
  /** Very short title for the card. */
  header: string;
  options: QuestionOption[];
  /** More than one option may be chosen. */
  multiple?: boolean;
  /** A free-text answer is allowed besides the options (the default). */
  custom?: boolean;
}

/** An agent's question waiting for the operator; the turn is paused until it is answered. */
export interface PendingQuestion {
  id: string;
  taskId: string;
  runId: string;
  questions: AgentQuestion[];
  createdAt: string;
}

/** One list of chosen labels (or typed text) per question, in the order asked. */
export type QuestionAnswers = string[][];
