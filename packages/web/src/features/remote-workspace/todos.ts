import type { RunToolItem } from "@vibe-code/shared";

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";
export interface Todo {
  content: string;
  status: TodoStatus;
}

const STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "completed", "cancelled"]);
const MAX_TODOS = 50;

/** The agent's todo list as of its latest `todowrite` call (each call rewrites the whole list). */
export function latestTodos(items: readonly RunToolItem[]): Todo[] {
  let latest: RunToolItem | undefined;
  for (const item of items) {
    // `todoread` carries no list; only a write defines one.
    if (
      item.kind === "todo" &&
      Array.isArray(item.input?.todos) &&
      (!latest || item.id > latest.id)
    )
      latest = item;
  }
  const raw = latest?.input?.todos;
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_TODOS).flatMap((entry): Todo[] => {
    const value = (entry ?? {}) as Record<string, unknown>;
    const content = typeof value.content === "string" ? value.content.trim() : "";
    if (!content) return [];
    const status =
      typeof value.status === "string" && STATUSES.has(value.status) ? value.status : "pending";
    return [{ content, status: status as TodoStatus }];
  });
}

export function todoProgress(todos: readonly Todo[]): { done: number; total: number } {
  return { done: todos.filter((todo) => todo.status === "completed").length, total: todos.length };
}
