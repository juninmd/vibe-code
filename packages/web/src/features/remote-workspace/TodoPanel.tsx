import { Icon } from "./Icon";
import { type Todo, todoProgress } from "./todos";

const MARK: Record<Todo["status"], string> = {
  pending: "Pendente",
  in_progress: "Em andamento",
  completed: "Concluída",
  cancelled: "Cancelada",
};

/** The agent's own plan for the turn, as it keeps ticking items off. */
export function TodoPanel({ todos }: { todos: Todo[] }) {
  if (!todos.length) return null;
  const { done, total } = todoProgress(todos);
  return (
    <details className="rw-todos" open={done < total}>
      <summary>
        <Icon name="check" size={13} /> Plano do agente{" "}
        <span>
          {done}/{total}
        </span>
      </summary>
      <ul>
        {todos.map((todo, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is rewritten whole and items can repeat.
          <li key={index} data-status={todo.status}>
            <span className="rw-todo-mark" role="img" aria-label={MARK[todo.status]}>
              {todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "●" : "○"}
            </span>
            {todo.content}
          </li>
        ))}
      </ul>
    </details>
  );
}
