// Inspired by T3 Code SidebarThreadUndoNotice / Sidebar.shiftGuard
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AgentSignals, agentState, byAttention, STATE_GROUPS } from "./agentStatus";
import { Icon } from "./Icon";
import type { Session } from "./model";
import { SessionListBulkBar, SessionListToolbar } from "./SessionListToolbar";
import { SessionRow } from "./SessionRow";
import { groupSessionsByDay } from "./sessionDays";
import { nextFocusIndex } from "./sessionListNav";
import { matchesFilters, type SessionFilter, useSessionListPrefs } from "./sessionListPrefs";
import { createSidebarShiftGuard } from "./sidebarShiftGuard";
import { useModifierState } from "./useModifierState";
import "./workspace-diff-sidebar.css";

export interface UndoArchiveNotice {
  id: string;
  title: string;
  onUndo: () => void;
  onDismiss: () => void;
}

interface SessionListProps {
  sessions: Session[];
  projectName: (projectId: string) => string;
  selectedId: string | null;
  unseen: ReadonlySet<string>;
  archivingId: string | null;
  emptyLabel: string;
  onOpen: (id: string) => void;
  onArchive: (id: string) => void;
  /** What the agents wait on; drives the state glyph and the attention order. */
  signals?: AgentSignals;
  onRename?: (id: string, title: string) => void;
  onArchiveMany?: (ids: string[]) => void;
  onDeleteMany?: (ids: string[]) => void;
  onRetry?: (id: string) => void;
  /** Inline non-shifting Undo notice shown in the list footer right after archiving. */
  undoArchive?: UndoArchiveNotice | null;
}

interface Section {
  id: string;
  label: string;
  items: { session: Session; state: ReturnType<typeof agentState> }[];
}

/**
 * Sidebar sessions: pinned first, then by attention (or by day), with filters and multi-select.
 * Pinning is per browser; rename, archive and delete go through the callbacks.
 */
export function SessionList(props: SessionListProps) {
  const { sessions, signals, selectedId, unseen, undoArchive } = props;
  const prefs = useSessionListPrefs();
  const [filters, setFilters] = useState<ReadonlySet<SessionFilter>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [lastClicked, setLastClicked] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const shiftGuardRef = useRef<ReturnType<typeof createSidebarShiftGuard> | null>(null);
  const modifiers = useModifierState(true);
  const showJumpHints =
    modifiers.altKey && !modifiers.ctrlKey && !modifiers.metaKey && !modifiers.shiftKey;
  // Minute resolution: the activity windows are minutes long, and a fresh timestamp on every render
  // would defeat the memo below (each re-render re-derived and re-sorted every session).
  const now = Math.floor(Date.now() / 60_000) * 60_000;

  const sections = useMemo<Section[]>(() => {
    const rows = sessions
      .map((session) => ({ session, state: agentState(session, signals, now) }))
      .filter((row) => matchesFilters(row.session, row.state, filters));
    const pinned = rows.filter((row) => prefs.pinned.has(row.session.id)).sort(byAttention);
    const rest = rows.filter((row) => !prefs.pinned.has(row.session.id));
    const out: Section[] = pinned.length ? [{ id: "pin", label: "Fixadas", items: pinned }] : [];
    if (prefs.groupBy === "day") {
      const byId = new Map(rest.map((row) => [row.session.id, row]));
      for (const group of groupSessionsByDay(rest.map((row) => row.session))) {
        out.push({
          id: `day-${group.label}`,
          label: group.label,
          items: group.sessions.flatMap((s) => byId.get(s.id) ?? []),
        });
      }
      return out;
    }
    for (const group of STATE_GROUPS) {
      const items = rest.filter((row) => group.states.includes(row.state)).sort(byAttention);
      if (items.length) out.push({ id: group.id, label: group.label, items });
    }
    return out;
  }, [sessions, signals, filters, prefs.pinned, prefs.groupBy, now]);

  const visibleIds = useMemo(
    () =>
      sections.filter((s) => !folded.has(s.id)).flatMap((s) => s.items.map((i) => i.session.id)),
    [sections, folded]
  );
  const jumpIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let index = 0; index < Math.min(visibleIds.length, 9); index += 1) {
      map.set(visibleIds[index], index + 1);
    }
    return map;
  }, [visibleIds]);

  const orderKey = useMemo(() => visibleIds.join(","), [visibleIds]);

  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const guard = createSidebarShiftGuard(node);
    shiftGuardRef.current = guard;
    return () => {
      guard.dispose();
      shiftGuardRef.current = null;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure row positions whenever visual order changes.
  useLayoutEffect(() => {
    shiftGuardRef.current?.update();
  }, [orderKey]);

  const clear = () => {
    setChecked(new Set());
    setSelectMode(false);
  };
  const activate = (id: string, event: React.MouseEvent | React.KeyboardEvent) => {
    const toggle = event.metaKey || event.ctrlKey;
    if (event.shiftKey && lastClicked) {
      const a = visibleIds.indexOf(lastClicked);
      const b = visibleIds.indexOf(id);
      if (a >= 0 && b >= 0) {
        setChecked(new Set([...checked, ...visibleIds.slice(Math.min(a, b), Math.max(a, b) + 1)]));
        return;
      }
    }
    if (toggle || selectMode || checked.size) {
      const next = new Set(checked);
      next.has(id) ? next.delete(id) : next.add(id);
      setChecked(next);
      setLastClicked(id);
      return;
    }
    setLastClicked(id);
    props.onOpen(id);
  };
  // Row handlers read the latest props and state through a ref, so they keep one identity and
  // the memoized rows skip re-rendering when only another row (or the parent) changed.
  const latest = useRef({ props, activate });
  latest.current = { props, activate };
  const onActivateRow = useCallback(
    (id: string, event: React.MouseEvent | React.KeyboardEvent) =>
      latest.current.activate(id, event),
    []
  );
  const onTogglePinRow = useCallback(
    (id: string) => prefs.setPins([id], !prefs.pinned.has(id)),
    [prefs.setPins, prefs.pinned]
  );
  const onArchiveRow = useCallback((id: string) => latest.current.props.onArchive(id), []);
  const onRetryRow = useCallback((id: string) => latest.current.props.onRetry?.(id), []);
  const onRenameRow = useCallback(
    (id: string, title: string) => latest.current.props.onRename?.(id, title),
    []
  );
  // Only what is on screen: filters and folded sections must not widen a bulk action.
  const visibleSet = new Set(visibleIds);
  const ids = [...checked].filter((id) => visibleSet.has(id));

  return (
    <div
      ref={listRef}
      className="rw-session-list"
      role="presentation"
      onKeyDown={(event) => {
        if (event.key === "Escape" && (checked.size || selectMode)) clear();
        const target = event.target as HTMLElement;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!target.matches?.(".rw-session-row-main")) return;
        const rows = [
          ...(listRef.current?.querySelectorAll<HTMLElement>(".rw-session-row-main") ?? []),
        ];
        const next = nextFocusIndex(event.key, rows.indexOf(target), rows.length);
        if (next === null) return;
        event.preventDefault();
        rows[next]?.focus();
      }}
    >
      <SessionListToolbar
        filters={filters}
        onFilters={setFilters}
        groupBy={prefs.groupBy}
        onGroupBy={prefs.setGroupBy}
        selectMode={selectMode}
        onSelectMode={(on) => (on ? setSelectMode(true) : clear())}
        total={sessions.length}
      />
      {!sections.length && (
        <p className="rw-project-empty">
          {filters.size && sessions.length ? "Nenhuma sessão com esses filtros." : props.emptyLabel}
        </p>
      )}
      {sections.map((section) => {
        const open = !folded.has(section.id);
        return (
          <section key={section.id} className="rw-day-group" aria-label={section.label}>
            <h3 className="rw-day-label">
              <button
                type="button"
                className="rw-section-toggle"
                aria-expanded={open}
                onClick={() => {
                  const next = new Set(folded);
                  open ? next.add(section.id) : next.delete(section.id);
                  setFolded(next);
                }}
              >
                <span aria-hidden="true" className="rw-section-caret" />
                {section.label} <span className="rw-section-count">{section.items.length}</span>
              </button>
            </h3>
            {open &&
              section.items.map(({ session, state }) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  state={state}
                  projectName={props.projectName(session.projectId)}
                  current={session.id === selectedId}
                  unseen={unseen.has(session.id)}
                  pinned={prefs.pinned.has(session.id)}
                  checked={checked.has(session.id)}
                  archiving={props.archivingId === session.id}
                  jumpIndex={jumpIndexById.get(session.id)}
                  showJumpHint={showJumpHints}
                  onActivate={onActivateRow}
                  onTogglePin={onTogglePinRow}
                  onArchive={onArchiveRow}
                  launchError={signals?.launchErrors?.get(session.id)}
                  onRetry={props.onRetry ? onRetryRow : undefined}
                  onRename={props.onRename ? onRenameRow : undefined}
                />
              ))}
          </section>
        );
      })}
      {ids.length > 0 && (
        <SessionListBulkBar
          count={ids.length}
          onPin={() => {
            prefs.setPins(ids, true);
            clear();
          }}
          onArchive={
            props.onArchiveMany &&
            (() => {
              props.onArchiveMany?.(ids);
              clear();
            })
          }
          onDelete={
            props.onDeleteMany &&
            (() => {
              props.onDeleteMany?.(ids);
              clear();
            })
          }
          onCancel={clear}
        />
      )}
      {undoArchive && ids.length === 0 && (
        <div className="rw-undo-bar" role="status" aria-live="polite">
          <span className="rw-undo-bar-text" title={undoArchive.title}>
            Arquivada: {undoArchive.title}
          </span>
          <button type="button" className="rw-undo-bar-btn" onClick={undoArchive.onUndo}>
            <Icon name="undo" size={12} />
            Desfazer
          </button>
          <button
            type="button"
            className="rw-icon-button"
            aria-label="Dispensar aviso de arquivo"
            onClick={undoArchive.onDismiss}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
