// Inspired by T3 Code ComposerCommandMenu
import { useEffect, useId, useRef } from "react";
import { Spinner } from "../../../ui/Spinner";
import { Icon } from "../Icon";
import type { ComposerTriggerKind, TriggerOption } from "./composerTrigger";

export interface ComposerTriggerMenuProps {
  kind: ComposerTriggerKind;
  query: string;
  items: readonly TriggerOption[];
  activeIndex: number;
  loading?: boolean;
  onHighlight: (index: number) => void;
  onSelect: (item: TriggerOption) => void;
  onDismiss: () => void;
}

function optionIcon(kind: TriggerOption["kind"]): "code" | "file" | "chat" {
  if (kind === "file") return "file";
  if (kind === "prompt") return "chat";
  return "code";
}

function optionBadge(kind: TriggerOption["kind"]): string {
  if (kind === "file") return "arquivo";
  if (kind === "prompt") return "template";
  return "skill";
}

/** Unified keyboard-navigable drawer above the composer for `/` skills and `@` mentions. */
export function ComposerTriggerMenu({
  kind,
  query,
  items,
  activeIndex,
  loading = false,
  onHighlight,
  onSelect,
  onDismiss,
}: ComposerTriggerMenuProps) {
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const clampedIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

  useEffect(() => {
    if (clampedIndex < 0 || !listRef.current) return;
    const option = listRef.current.querySelector<HTMLElement>(
      `[data-trigger-index="${clampedIndex}"]`
    );
    option?.scrollIntoView?.({ block: "nearest" });
  }, [clampedIndex]);

  const heading = kind === "slash" ? "Skills" : "Arquivos e contexto";
  const emptyText =
    kind === "slash"
      ? query
        ? `Nenhuma skill encontrada para “/${query}”.`
        : "Nenhuma skill disponível neste projeto."
      : query
        ? `Nenhum arquivo ou template encontrado para “@${query}”.`
        : "Nenhum arquivo alterado ou template disponível ainda.";

  return (
    <div className="rw-trigger-menu" data-composer-trigger-menu={kind}>
      <div className="rw-trigger-menu-head">
        <span>{heading}</span>
        <button
          type="button"
          className="rw-trigger-menu-close"
          aria-label="Fechar sugestões"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onDismiss}
        >
          <Icon name="close" size={12} />
        </button>
      </div>
      {loading && items.length === 0 ? (
        <div className="rw-trigger-menu-state" role="status">
          <Spinner size={12} />
          <span>{kind === "slash" ? "Carregando skills…" : "Buscando contexto…"}</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rw-trigger-menu-state">{emptyText}</div>
      ) : (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={heading}
          className="rw-trigger-menu-list"
        >
          {items.map((item, index) => {
            const active = index === clampedIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                data-trigger-index={index}
                className={`rw-trigger-option${active ? " is-active" : ""}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onHighlight(index)}
                onClick={() => onSelect(item)}
              >
                <span className="rw-trigger-option-icon" aria-hidden="true">
                  <Icon name={optionIcon(item.kind)} size={13} />
                </span>
                <span className="rw-trigger-option-body">
                  <span className="rw-trigger-option-label">{item.label}</span>
                  {item.description && (
                    <span className="rw-trigger-option-desc">{item.description}</span>
                  )}
                </span>
                <span className="rw-trigger-option-meta">
                  {item.meta ?? optionBadge(item.kind)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
