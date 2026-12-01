import { Icon } from "../Icon";
import { move, type QueuedMessage, removeAt, toFront } from "./messageQueue";

/** Cards above the composer: edit, reorder, delete, or stop the turn and send one now. */
export function MessageQueue({
  queue,
  working,
  onChange,
  onEdit,
  onSendNow,
}: {
  queue: QueuedMessage[];
  working: boolean;
  onChange: (change: (current: QueuedMessage[]) => QueuedMessage[]) => void;
  onEdit: (message: QueuedMessage) => void;
  onSendNow: (id: string) => void;
}) {
  if (!queue.length) return null;
  return (
    <section className="rw-queue" aria-label="Mensagens na fila">
      <h3 className="rw-queue-title">Na fila ({queue.length})</h3>
      <ol>
        {queue.map((message, index) => (
          <li key={message.id} className="rw-queue-card">
            <span className="rw-queue-text" title={message.text}>
              {message.text}
            </span>
            <button
              type="button"
              aria-label="Subir na fila"
              disabled={index === 0}
              onClick={() => onChange((q) => move(q, message.id, -1))}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="Descer na fila"
              disabled={index === queue.length - 1}
              onClick={() => onChange((q) => move(q, message.id, 1))}
            >
              ↓
            </button>
            <button type="button" onClick={() => onEdit(message)}>
              Editar
            </button>
            {working && (
              <button
                type="button"
                title="Para o turno atual e envia esta mensagem agora"
                onClick={() => {
                  onChange((q) => toFront(q, message.id));
                  onSendNow(message.id);
                }}
              >
                Parar e enviar
              </button>
            )}
            <button
              type="button"
              aria-label={`Apagar da fila: ${message.text.slice(0, 30)}`}
              onClick={() => onChange((q) => removeAt(q, message.id))}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
