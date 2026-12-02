// Inspired by T3 Code ComposerStashMenu & ComposerStashBadge
import { useEffect, useRef, useState } from "react";
import { absoluteTime, relativeTime } from "../chatView";
import { Icon } from "../Icon";
import { type StashedPrompt, stashSnippet } from "./promptStashStore";

export interface PromptStashControlsProps {
  count: number;
  open: boolean;
  canStash: boolean;
  onStash: () => void;
  onToggle: () => void;
}

/** Compact composer-toolbar buttons: stash the current draft or toggle the stash drawer. */
export function PromptStashControls({
  count,
  open,
  canStash,
  onStash,
  onToggle,
}: PromptStashControlsProps) {
  return (
    <span className="rw-stash-controls">
      <button
        type="button"
        className="rw-icon-button rw-stash-save"
        disabled={!canStash}
        title="Guardar rascunho no stash (Alt+S)"
        aria-label="Guardar rascunho no stash"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onStash}
      >
        <Icon name="archive" size={14} />
      </button>
      {(count > 0 || open) && (
        <button
          type="button"
          className={`rw-stash-badge${open ? " is-open" : ""}`}
          data-prompt-stash-badge="true"
          aria-expanded={open}
          aria-label={`Abrir stash de prompts (${count})`}
          title="Rascunhos guardados no stash"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggle}
        >
          <span>Stash</span>
          <span className="rw-stash-count">{count}</span>
        </button>
      )}
    </span>
  );
}

export interface PromptStashDrawerProps {
  entries: readonly StashedPrompt[];
  onRestore: (entry: StashedPrompt) => void;
  onDelete: (entry: StashedPrompt) => void;
  onClose: () => void;
}

/** Collapsible drawer above the composer for restoring or deleting stashed drafts. */
export function PromptStashDrawer({
  entries,
  onRestore,
  onDelete,
  onClose,
}: PromptStashDrawerProps) {
  const [highlightedId, setHighlightedId] = useState<string | null>(entries[0]?.id ?? null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const highlighted = entries.find((entry) => entry.id === highlightedId) ?? entries[0] ?? null;

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (drawerRef.current?.contains(target)) return;
      if (target.closest('[data-prompt-stash-badge="true"]')) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (entries.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = entries.findIndex((entry) => entry.id === highlighted?.id);
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIndex = (index + delta + entries.length) % entries.length;
      const next = entries[nextIndex];
      if (next) {
        setHighlightedId(next.id);
        drawerRef.current
          ?.querySelector<HTMLButtonElement>(`[data-stash-restore="${CSS.escape(next.id)}"]`)
          ?.focus();
      }
      return;
    }
    if (event.key === "Enter" && highlighted) {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-stash-delete]")) return;
      event.preventDefault();
      onRestore(highlighted);
    }
  };

  return (
    <section
      ref={drawerRef}
      className="rw-stash-drawer"
      aria-label="Stash de prompts"
      data-prompt-stash-drawer="true"
      onKeyDown={onKeyDown}
    >
      <header className="rw-stash-header">
        <span className="rw-stash-title">
          <Icon name="archive" size={13} />
          <span>Stash</span>
          <span className="rw-stash-count">{entries.length}</span>
        </span>
        <button
          type="button"
          className="rw-icon-button"
          aria-label="Fechar stash"
          onClick={onClose}
        >
          <Icon name="close" size={13} />
        </button>
      </header>
      {entries.length === 0 ? (
        <p className="rw-stash-empty">
          Nenhum rascunho guardado ainda. Pressione Alt+S para guardar o rascunho atual.
        </p>
      ) : (
        <ul className="rw-stash-list">
          {entries.map((entry) => {
            const snippet = stashSnippet(entry.text);
            const active = highlighted?.id === entry.id;
            return (
              <li
                key={entry.id}
                className={`rw-stash-row${active ? " is-active" : ""}`}
                onMouseEnter={() => setHighlightedId(entry.id)}
              >
                <button
                  type="button"
                  className="rw-stash-restore"
                  data-stash-restore={entry.id}
                  aria-label={`Restaurar rascunho: ${snippet}`}
                  onFocus={() => setHighlightedId(entry.id)}
                  onClick={() => onRestore(entry)}
                >
                  <span className="rw-stash-snippet">{snippet}</span>
                  <time
                    className="rw-stash-time"
                    dateTime={entry.createdAt}
                    title={absoluteTime(entry.createdAt)}
                  >
                    {relativeTime(entry.createdAt)}
                  </time>
                </button>
                <button
                  type="button"
                  className="rw-stash-delete"
                  data-stash-delete={entry.id}
                  aria-label={`Apagar do stash: ${snippet}`}
                  onClick={() => onDelete(entry)}
                >
                  <Icon name="close" size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
