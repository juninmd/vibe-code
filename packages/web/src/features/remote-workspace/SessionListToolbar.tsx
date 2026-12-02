import { useState } from "react";
import { type GroupBy, SESSION_FILTERS, type SessionFilter } from "./sessionListPrefs";
import { useInlineConfirm } from "./useInlineConfirm";

interface ToolbarProps {
  filters: ReadonlySet<SessionFilter>;
  onFilters: (next: ReadonlySet<SessionFilter>) => void;
  groupBy: GroupBy;
  onGroupBy: (value: GroupBy) => void;
  selectMode: boolean;
  onSelectMode: (on: boolean) => void;
  total: number;
}

/** Filters (with count and clear), grouping and the multi-select switch above the list. */
export function SessionListToolbar(props: ToolbarProps) {
  const { filters } = props;
  const [open, setOpen] = useState(false);
  if (!props.total) return null;
  return (
    <div className="rw-list-tools">
      <div className="rw-list-tools-row">
        <button
          type="button"
          className="rw-list-tool"
          aria-expanded={open}
          aria-pressed={filters.size > 0}
          onClick={() => setOpen((value) => !value)}
        >
          Filtros{filters.size > 0 && <span className="rw-list-badge">{filters.size}</span>}
        </button>
        {filters.size > 0 && (
          <button type="button" className="rw-list-link" onClick={() => props.onFilters(new Set())}>
            Limpar
          </button>
        )}
        <span className="rw-list-spacer" />
        <button
          type="button"
          className="rw-list-tool"
          aria-pressed={props.selectMode}
          onClick={() => props.onSelectMode(!props.selectMode)}
          title="Selecionar várias (ou Ctrl/Cmd e Shift + clique)"
        >
          Selecionar
        </button>
      </div>
      {open && (
        <fieldset className="rw-list-menu">
          <legend className="rw-sr-only">Filtros e agrupamento</legend>
          {SESSION_FILTERS.map((filter) => (
            <label key={filter.id}>
              <input
                type="checkbox"
                checked={filters.has(filter.id)}
                onChange={(event) => {
                  const next = new Set(filters);
                  event.target.checked ? next.add(filter.id) : next.delete(filter.id);
                  props.onFilters(next);
                }}
              />
              {filter.label}
            </label>
          ))}
          <span className="rw-list-menu-title">Agrupar por</span>
          {(["attention", "day"] as const).map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name="rw-group-by"
                checked={props.groupBy === mode}
                onChange={() => props.onGroupBy(mode)}
              />
              {mode === "attention" ? "Atenção" : "Dia"}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

export function SessionListBulkBar({
  count,
  onPin,
  onArchive,
  onDelete,
  onCancel,
}: {
  count: number;
  onPin: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const { isArmed, confirmProps } = useInlineConfirm(`bulk-delete-${count}`);
  const deleteArmed = isArmed("delete");
  return (
    <div className="rw-bulk-bar" role="toolbar" aria-label="Ações em lote">
      <span>
        {count} selecionada{count > 1 ? "s" : ""}
      </span>
      <button type="button" onClick={onPin}>
        Fixar
      </button>
      {onArchive && (
        <button type="button" onClick={onArchive}>
          Arquivar
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          className={`is-danger${deleteArmed ? " is-armed" : ""}`}
          {...confirmProps("delete", onDelete)}
        >
          {deleteArmed ? `Apagar ${count}? Confirmar` : "Apagar"}
        </button>
      )}
      <button type="button" className="is-ghost" onClick={onCancel}>
        Cancelar
      </button>
    </div>
  );
}
