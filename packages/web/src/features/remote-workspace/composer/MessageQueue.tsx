// Inspired by T3 Code QueuedRunsControl
import { useState } from "react";
import { Icon } from "../Icon";
import { move, type QueuedMessage, removeAt, toFront } from "./messageQueueState";

const VISIBLE_LIMIT = 3;

export interface MessageQueueProps {
  queue: QueuedMessage[];
  working: boolean;
  onChange: (change: (current: QueuedMessage[]) => QueuedMessage[]) => void;
  onEdit: (message: QueuedMessage) => void;
  onSendNow: (id: string) => void;
  /** Id of the queued card currently being edited in the composer (non-destructive). */
  editingId?: string | null;
  /** Cancels editing the queued card and restores the previous draft. */
  onCancelEdit?: () => void;
}

const keepFocus = (event: React.PointerEvent<HTMLButtonElement>) => {
  event.preventDefault();
};

/** Cards above the composer: edit non-destructively, reorder, collapse >3, delete, or stop and send now. */
export function MessageQueue({
  queue,
  working,
  onChange,
  onEdit,
  onSendNow,
  editingId = null,
  onCancelEdit,
}: MessageQueueProps) {
  const [showAll, setShowAll] = useState(false);

  if (!queue.length) return null;

  const collapsible = queue.length > VISIBLE_LIMIT;
  const visible = collapsible && !showAll ? queue.slice(0, VISIBLE_LIMIT) : queue;

  return (
    <section className="rw-queue" aria-label="Mensagens na fila">
      <h3 className="rw-queue-title">Na fila ({queue.length})</h3>
      <ol>
        {visible.map((message, index) => {
          const isEditing = editingId !== null && editingId === message.id;
          return (
            <li
              key={message.id}
              aria-current={isEditing ? "true" : undefined}
              className={`rw-queue-card${isEditing ? " is-editing" : ""}`}
            >
              <span className="rw-queue-text" title={message.text}>
                {message.text}
              </span>
              {isEditing ? (
                <>
                  <span className="rw-queue-editing-badge">Editando no composer</span>
                  {onCancelEdit && (
                    <button type="button" onPointerDown={keepFocus} onClick={onCancelEdit}>
                      Cancelar
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    aria-label="Subir na fila"
                    disabled={index === 0}
                    onPointerDown={keepFocus}
                    onClick={() => onChange((q) => move(q, message.id, -1))}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label="Descer na fila"
                    disabled={index === queue.length - 1}
                    onPointerDown={keepFocus}
                    onClick={() => onChange((q) => move(q, message.id, 1))}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onPointerDown={keepFocus}
                    onClick={() => {
                      if (collapsible) setShowAll(true);
                      onEdit(message);
                    }}
                  >
                    Editar
                  </button>
                  {working && (
                    <button
                      type="button"
                      title="Para o turno atual e envia esta mensagem agora"
                      onPointerDown={keepFocus}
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
                    onPointerDown={keepFocus}
                    onClick={() => onChange((q) => removeAt(q, message.id))}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {collapsible && (
        <button
          type="button"
          className="rw-queue-toggle"
          aria-expanded={showAll}
          onPointerDown={keepFocus}
          onClick={() => setShowAll((current) => !current)}
        >
          {showAll ? "Mostrar menos" : `Mostrar todas (${queue.length})`}
        </button>
      )}
    </section>
  );
}
