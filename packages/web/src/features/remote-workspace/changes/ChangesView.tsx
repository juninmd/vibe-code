// Inspired by T3 Code DiffPanel / ChangeBreakdownGrid / DiffFileTree
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api/client";
import { useIsMobile } from "../../../hooks/useMediaQuery";
import { EmptyState } from "../../../ui/EmptyState";
import { Skeleton } from "../../../ui/Skeleton";
import { isModalOpen, isTerminalTarget, isTypingTarget } from "../commands";
import { Icon } from "../Icon";
import { useSessionDiff } from "../useSessionDiff";
import type { Workspace } from "../workspaceTypes";
import { changeKind, totalsByKind } from "./changeStats";
import { type ComposeTarget, DiffFile, type DiffSearchMatch } from "./DiffFile";
import { formatNotes, useDiffReview } from "./diffNotes";
import { parsePatch } from "./diffParse";
import {
  areAllDirectoriesCollapsed,
  buildDiffTree,
  collectDirectoryPaths,
  type DiffTreeFile,
  type DiffTreeNode,
  flattenTreeFilePaths,
  toggleAllDirectories,
} from "./diffTree";
import { nextUnviewed } from "./reviewProgress";
import { TurnScopeSelect, useTurnScopes } from "./turnScope";
import "../workspace-diff-sidebar.css";

const LAYOUT_KEY = "rw.diffLayout";
const WRAP_KEY = "rw.diffWordWrap";
const FILE_VIEW_KEY = "rw.diffFileView";
const HIDE_TESTS_KEY = "rw.diffHideTests";
const HIDE_GENERATED_KEY = "rw.diffHideGenerated";

const STATUS_BADGE: Record<
  NonNullable<DiffTreeFile["status"]>,
  { glyph: string; label: string }
> = {
  added: { glyph: "A", label: "Adicionado" },
  modified: { glyph: "M", label: "Modificado" },
  deleted: { glyph: "D", label: "Removido" },
  renamed: { glyph: "R", label: "Renomeado" },
};

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: keep preference for this session only.
  }
}

const fmt = (n: number) => n.toLocaleString("en-US");

export function ChangesView({
  workspace,
  onNotesSent,
}: {
  workspace: Workspace;
  /** Called after the notes went to the agent, e.g. to show the conversation. */
  onNotesSent?: () => void;
}) {
  const isMobile = useIsMobile();
  const [path, setPath] = useState("");
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [compose, setCompose] = useState<ComposeTarget | null>(null);
  const [hunk, setHunk] = useState(0);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [layout, setLayoutState] = useState<"unified" | "split">(() =>
    readPref(LAYOUT_KEY) === "split" ? "split" : "unified"
  );
  const [wordWrap, setWordWrapState] = useState<boolean>(() => {
    const saved = readPref(WRAP_KEY);
    // A phone screen is narrower than most diff lines, so wrapping is the
    // readable default there; the toggle still wins once the person chooses.
    const narrow =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(max-width: 767px)").matches
        : false;
    return saved === null ? narrow : saved === "1";
  });
  const [fileView, setFileViewState] = useState<"tree" | "list">(() =>
    readPref(FILE_VIEW_KEY) === "list" ? "list" : "tree"
  );
  const [hideTests, setHideTestsState] = useState<boolean>(() => readPref(HIDE_TESTS_KEY) === "1");
  const [hideGenerated, setHideGeneratedState] = useState<boolean>(
    () => readPref(HIDE_GENERATED_KEY) === "1"
  );
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(new Set());
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [diffFindOpen, setDiffFindOpen] = useState(false);
  const [diffFindQuery, setDiffFindQuery] = useState("");
  const [diffMatchIndex, setDiffMatchIndex] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const breakdownRef = useRef<HTMLDivElement>(null);

  const setLayout = (next: "unified" | "split") => {
    setLayoutState(next);
    writePref(LAYOUT_KEY, next);
  };
  const toggleWordWrap = () => {
    setWordWrapState((current) => {
      const next = !current;
      writePref(WRAP_KEY, next ? "1" : "0");
      return next;
    });
  };
  const setFileView = (next: "tree" | "list") => {
    setFileViewState(next);
    writePref(FILE_VIEW_KEY, next);
  };
  const toggleHideTests = () => {
    setHideTestsState((current) => {
      const next = !current;
      writePref(HIDE_TESTS_KEY, next ? "1" : "0");
      return next;
    });
  };
  const toggleHideGenerated = () => {
    setHideGeneratedState((current) => {
      const next = !current;
      writePref(HIDE_GENERATED_KEY, next ? "1" : "0");
      return next;
    });
  };

  const sessionId = workspace.selected?.id;
  const [turn, setTurn] = useState("");
  const turns = useTurnScopes(sessionId, !!workspace.selected?.conversational);
  const activeTurn = turns.some((option) => option.id === turn) ? turn : "";
  const diff = useSessionDiff(workspace, activeTurn);
  const review = useDiffReview(sessionId);
  const changes = diff.data?.files ?? [];

  const testFileCount = useMemo(
    () => changes.filter((file) => changeKind(file.path) === "test").length,
    [changes]
  );
  const generatedFileCount = useMemo(
    () => changes.filter((file) => changeKind(file.path) === "generated").length,
    [changes]
  );

  const visible = useMemo(
    () =>
      changes.filter((file) => {
        const kind = changeKind(file.path);
        if (hideTests && kind === "test") return false;
        if (hideGenerated && kind === "generated") return false;
        if (filter && !file.path.toLowerCase().includes(filter.toLowerCase())) return false;
        return true;
      }),
    [changes, hideTests, hideGenerated, filter]
  );

  const effectiveFileView = isMobile ? "list" : fileView;
  const treeNodes = useMemo(
    () => (effectiveFileView === "tree" ? buildDiffTree(visible) : []),
    [effectiveFileView, visible]
  );
  const directoryPaths = useMemo(() => collectDirectoryPaths(treeNodes), [treeNodes]);
  const allDirsCollapsed = areAllDirectoriesCollapsed(directoryPaths, collapsedDirs);

  const orderedVisiblePaths = useMemo(
    () =>
      effectiveFileView === "tree"
        ? flattenTreeFilePaths(treeNodes)
        : visible.map((file) => file.path),
    [effectiveFileView, treeNodes, visible]
  );

  const current =
    visible.find((file) => file.path === path) ??
    visible.find((file) => file.path === orderedVisiblePaths[0]) ??
    visible[0];

  const patch = useQuery({
    queryKey: ["unified-prototype", "patch", sessionId, activeTurn, current?.path],
    queryFn: () =>
      activeTurn
        ? api.tasks.diffFile(sessionId ?? "", current?.path ?? "", activeTurn)
        : api.tasks.diffFile(sessionId ?? "", current?.path ?? ""),
    enabled: !!current,
    refetchInterval: 5_000,
    retry: false,
  });
  const content = patch.data?.patch ?? "";
  const parsed = useMemo(() => parsePatch(content), [content]);

  const diffMatches = useMemo<DiffSearchMatch[]>(() => {
    const needle = diffFindQuery.trim().toLowerCase();
    if (!needle) return [];
    const hits: DiffSearchMatch[] = [];
    parsed.hunks.forEach((h, hunkIndex) => {
      h.lines.forEach((line, lineIndex) => {
        if (line.text.toLowerCase().includes(needle)) {
          hits.push({ hunkIndex, lineIndex });
        }
      });
    });
    return hits;
  }, [parsed, diffFindQuery]);

  const safeMatchIndex =
    diffMatches.length === 0
      ? -1
      : ((diffMatchIndex % diffMatches.length) + diffMatches.length) % diffMatches.length;
  const activeMatch = safeMatchIndex >= 0 ? diffMatches[safeMatchIndex] : null;

  const total = useMemo(
    () =>
      changes.reduce(
        (sum, file) => ({ add: sum.add + file.additions, remove: sum.remove + file.deletions }),
        { add: 0, remove: 0 }
      ),
    [changes]
  );
  const kinds = useMemo(() => totalsByKind(changes), [changes]);
  const openNotes = review.notes.filter((note) => !note.resolved);
  const working = workspace.selected?.status === "working";
  const viewed = useMemo(() => new Set(review.viewed), [review.viewed]);

  const select = (next: string) => {
    setPath(next);
    setHunk(0);
    setCompose(null);
    setCopied(false);
    setCopiedPath(false);
    setDiffMatchIndex(0);
  };

  const toggleViewed = (file: string) =>
    review.updateViewed((list) =>
      list.includes(file) ? list.filter((p) => p !== file) : [...list, file]
    );

  const sendNotes = async () => {
    if (!openNotes.length || working || sending) return;
    setSending(true);
    setSendError(null);
    const sent = await workspace.send(formatNotes(openNotes));
    setSending(false);
    if (sent) {
      const ids = new Set(openNotes.map((note) => note.id));
      review.updateNotes((list) => list.filter((note) => !ids.has(note.id)));
      onNotesSent?.();
    } else {
      setSendError("Não foi possível enviar as notas. Elas continuam salvas.");
    }
  };

  const stepMatch = (delta: 1 | -1) => {
    if (diffMatches.length === 0) return;
    setDiffMatchIndex(
      (currentIdx) => (currentIdx + delta + diffMatches.length) % diffMatches.length
    );
  };

  // Close breakdown popover on outside click or Escape.
  useEffect(() => {
    if (!breakdownOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !breakdownRef.current?.contains(event.target)) {
        setBreakdownOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setBreakdownOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [breakdownOpen]);

  // Focus in-diff search input when opened.
  useEffect(() => {
    if (diffFindOpen) {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }
  }, [diffFindOpen]);

  const keys = useRef({ orderedVisiblePaths, current, parsed, hunk, select, toggleViewed, viewed });
  keys.current = { orderedVisiblePaths, current, parsed, hunk, select, toggleViewed, viewed };

  // Reliable j/k/n/p/c/v & Ctrl/Cmd+F review shortcuts whenever the Changes tab is visible.
  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || root.closest("[hidden]")) return;
      if (event.defaultPrevented || event.isComposing || isModalOpen()) return;
      if (isTerminalTarget(event.target)) return;

      // Ctrl/Cmd+F opens in-diff search.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setDiffFindOpen(true);
        findInputRef.current?.focus();
        findInputRef.current?.select();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;

      const {
        orderedVisiblePaths: paths,
        current: file,
        parsed: patchNow,
        hunk: at,
        select: pickFile,
        toggleViewed: flipViewed,
        viewed: viewedNow,
      } = keys.current;
      const index = file ? paths.indexOf(file.path) : -1;
      if (event.key === "j" && paths[index + 1]) {
        event.preventDefault();
        pickFile(paths[index + 1]);
      } else if (event.key === "k" && index > 0) {
        event.preventDefault();
        pickFile(paths[index - 1]);
      } else if (event.key === "n") {
        event.preventDefault();
        setHunk(Math.min(at + 1, Math.max(patchNow.hunks.length - 1, 0)));
      } else if (event.key === "p") {
        event.preventDefault();
        setHunk(Math.max(at - 1, 0));
      } else if (event.key === "v" && file) {
        event.preventDefault();
        flipViewed(file.path);
        // Marking a file reviewed moves on, so `v` alone walks the whole diff.
        const next = viewedNow.has(file.path)
          ? null
          : nextUnviewed(paths, file.path, new Set([...viewedNow, file.path]));
        if (next) pickFile(next);
      } else if (event.key === "u") {
        event.preventDefault();
        const next = nextUnviewed(paths, file?.path, viewedNow);
        if (next) pickFile(next);
      } else if (event.key === "c" && file) {
        const lines = patchNow.hunks[at]?.lines ?? [];
        const line = lines.find((l) => l.kind === "add" || l.kind === "del") ?? lines[0];
        const anchor =
          line?.kind === "del"
            ? { side: "old" as const, no: line.oldNo }
            : { side: "new" as const, no: line?.newNo };
        if (line && anchor.no !== undefined) {
          event.preventDefault();
          setCompose({ path: file.path, side: anchor.side, line: anchor.no, snippet: line.text });
        }
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, []);

  useEffect(() => {
    if (!current && path) setPath("");
  }, [current, path]);

  const renderFileButton = (file: DiffTreeFile, label: string) => {
    const badge = file.status ? STATUS_BADGE[file.status] : null;
    return (
      <button
        type="button"
        key={file.path}
        className={`rw-diff-file-btn ${file.path === current?.path ? "selected" : ""} ${viewed.has(file.path) ? "is-viewed" : ""}`}
        onClick={() => select(file.path)}
      >
        {badge ? (
          <span
            className={`rw-diff-file-status is-${file.status}`}
            title={badge.label}
            aria-hidden="true"
          >
            {badge.glyph}
          </span>
        ) : (
          <Icon name="file" size={14} />
        )}
        <span className="rw-diff-file-name" title={file.path}>
          {label}
        </span>
        {viewed.has(file.path) && <Icon name="check" size={12} />}
        <span className="rw-diff-file-stats">
          <span className="rw-diff-stat-add">+{fmt(file.additions)}</span>
          {file.deletions > 0 && <span className="rw-diff-stat-del">−{fmt(file.deletions)}</span>}
        </span>
      </button>
    );
  };

  const renderTreeNodes = (nodes: readonly DiffTreeNode[]) =>
    nodes.map((node) => {
      if (node.kind === "file") {
        return renderFileButton(node.file, node.name);
      }
      const expanded = !collapsedDirs.has(node.path);
      return (
        <div key={node.path} className="rw-diff-tree-branch">
          <button
            type="button"
            className="rw-diff-tree-dir"
            aria-expanded={expanded}
            onClick={() => {
              const next = new Set(collapsedDirs);
              expanded ? next.add(node.path) : next.delete(node.path);
              setCollapsedDirs(next);
            }}
          >
            <span aria-hidden="true" className="rw-diff-tree-caret" />
            <Icon name="folder" size={13} />
            <span className="rw-diff-tree-dir-name" title={node.path}>
              {node.name}
            </span>
            <span className="rw-diff-file-stats">
              <span className="rw-diff-stat-add">+{fmt(node.stat.additions)}</span>
              {node.stat.deletions > 0 && (
                <span className="rw-diff-stat-del">−{fmt(node.stat.deletions)}</span>
              )}
            </span>
          </button>
          {expanded && (
            <div className="rw-diff-tree-children">{renderTreeNodes(node.children)}</div>
          )}
        </div>
      );
    });

  const hasActiveFilters = Boolean(filter || hideTests || hideGenerated);
  const resetFilters = () => {
    setFilter("");
    setHideTestsState(false);
    setHideGeneratedState(false);
    writePref(HIDE_TESTS_KEY, "0");
    writePref(HIDE_GENERATED_KEY, "0");
  };

  return (
    <div
      ref={rootRef}
      className="rw-changes-view"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: keeps explicit keyboard focusability for review shortcuts.
      tabIndex={0}
      aria-keyshortcuts="j k n p c v"
    >
      <div className="rw-view-heading">
        <div>
          <h2>
            Revisar alterações <span className="rw-heading-count">{fmt(changes.length)}</span>
          </h2>
          <p>
            {viewed.size > 0
              ? `${fmt([...viewed].filter((p) => changes.some((c) => c.path === p)).length)} de ${fmt(changes.length)} vistos · `
              : ""}
            <kbd>j</kbd>/<kbd>k</kbd> arquivo · <kbd>n</kbd>/<kbd>p</kbd> trecho · <kbd>c</kbd>{" "}
            comentar · <kbd>v</kbd> visto e próximo · <kbd>u</kbd> próximo não visto
          </p>
        </div>
        <TurnScopeSelect turns={turns} value={activeTurn} onChange={setTurn} />
        <div className="rw-diff-breakdown-wrap" ref={breakdownRef}>
          <button
            type="button"
            className="rw-diff-breakdown-trigger"
            aria-expanded={breakdownOpen}
            aria-label="Resumo por tipo"
            title="Ver resumo de alterações por tipo de arquivo"
            onClick={() => setBreakdownOpen((open) => !open)}
          >
            <span className="rw-diff-stat-add">+{fmt(total.add)}</span>
            <span className="rw-diff-stat-del">−{fmt(total.remove)}</span>
          </button>
          {breakdownOpen && (
            <section className="rw-diff-breakdown-popover" aria-label="Resumo por tipo">
              <div className="rw-diff-breakdown-grid">
                <span className="rw-diff-breakdown-label">Código</span>
                <span className="rw-diff-stat-add">+{fmt(kinds.code.add)}</span>
                <span className="rw-diff-stat-del">−{fmt(kinds.code.del)}</span>
                <span className="rw-diff-breakdown-label">Testes</span>
                <span className="rw-diff-stat-add">+{fmt(kinds.test.add)}</span>
                <span className="rw-diff-stat-del">−{fmt(kinds.test.del)}</span>
                <span className="rw-diff-breakdown-label">Gerado</span>
                <span className="rw-diff-stat-add">+{fmt(kinds.generated.add)}</span>
                <span className="rw-diff-stat-del">−{fmt(kinds.generated.del)}</span>
                <span className="rw-diff-breakdown-sep" aria-hidden="true" />
                <span className="rw-diff-breakdown-total">Total</span>
                <span className="rw-diff-stat-add">+{fmt(total.add)}</span>
                <span className="rw-diff-stat-del">−{fmt(total.remove)}</span>
              </div>
            </section>
          )}
        </div>
        <button
          type="button"
          className="rw-send-notes"
          disabled={!openNotes.length || working || sending}
          title={
            working
              ? "Aguarde o turno terminar"
              : "Envia as notas abertas como uma mensagem ao agente da sessão"
          }
          onClick={() => void sendNotes()}
        >
          Enviar notas ao agente{openNotes.length ? ` (${fmt(openNotes.length)})` : ""}
        </button>
      </div>
      {changes.length > 0 && (
        <div className="rw-diff-toolbar" role="toolbar" aria-label="Opções de visualização do diff">
          {!isMobile && (
            <fieldset className="rw-diff-toolbar-group" aria-label="Organização dos arquivos">
              <button
                type="button"
                className="rw-diff-toggle"
                aria-pressed={fileView === "tree"}
                onClick={() => setFileView("tree")}
              >
                Árvore
              </button>
              <button
                type="button"
                className="rw-diff-toggle"
                aria-pressed={fileView === "list"}
                onClick={() => setFileView("list")}
              >
                Lista
              </button>
            </fieldset>
          )}
          <fieldset className="rw-diff-toolbar-group" aria-label="Layout do diff">
            <button
              type="button"
              className="rw-diff-toggle"
              aria-pressed={layout === "unified"}
              onClick={() => setLayout("unified")}
            >
              Unificado
            </button>
            <button
              type="button"
              className="rw-diff-toggle"
              aria-pressed={layout === "split"}
              onClick={() => setLayout("split")}
            >
              Lado a lado
            </button>
          </fieldset>
          <button
            type="button"
            className="rw-diff-toggle"
            aria-pressed={wordWrap}
            onClick={toggleWordWrap}
          >
            Quebrar linhas
          </button>
          {testFileCount > 0 && (
            <button
              type="button"
              className="rw-diff-toggle"
              aria-pressed={hideTests}
              onClick={toggleHideTests}
            >
              Ocultar testes <span className="rw-diff-toggle-count">({fmt(testFileCount)})</span>
            </button>
          )}
          {generatedFileCount > 0 && (
            <button
              type="button"
              className="rw-diff-toggle"
              aria-pressed={hideGenerated}
              onClick={toggleHideGenerated}
            >
              Ocultar gerados{" "}
              <span className="rw-diff-toggle-count">({fmt(generatedFileCount)})</span>
            </button>
          )}
        </div>
      )}
      {sendError && (
        <div className="rw-alert" role="alert">
          {sendError}
        </div>
      )}
      {diff.isLoading ? (
        <Skeleton label="Carregando alterações." rows={4} />
      ) : diff.isError ? (
        <div className="rw-alert" role="alert">
          Não foi possível consultar as alterações.{" "}
          <button type="button" onClick={() => void diff.refetch()}>
            Tentar novamente
          </button>
        </div>
      ) : changes.length === 0 ? (
        <EmptyState
          className="rw-empty-slot"
          icon={<Icon name="code" size={28} />}
          title="Nenhuma alteração para revisar"
          description="Os arquivos aparecerão aqui quando houver um diff disponível."
        />
      ) : (
        <div className="rw-diff-layout">
          <nav aria-label="Arquivos alterados">
            <label className="rw-search">
              <Icon name="search" size={14} />
              <input
                aria-label="Filtrar arquivos"
                placeholder="Filtrar arquivos…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            {effectiveFileView === "tree" && directoryPaths.length > 0 && (
              <div className="rw-diff-nav-head">
                <span>{fmt(visible.length)} arquivos</span>
                <div className="rw-diff-nav-actions">
                  <button
                    type="button"
                    className="rw-list-link"
                    onClick={() =>
                      setCollapsedDirs((currentDirs) =>
                        toggleAllDirectories(directoryPaths, currentDirs)
                      )
                    }
                  >
                    {allDirsCollapsed ? "Expandir pastas" : "Recolher pastas"}
                  </button>
                </div>
              </div>
            )}
            {visible.length === 0 ? (
              <div className="rw-project-empty-state">
                <p className="rw-project-empty">Nenhum arquivo com esses filtros.</p>
                {hasActiveFilters && (
                  <button type="button" className="rw-list-link" onClick={resetFilters}>
                    Mostrar todos
                  </button>
                )}
              </div>
            ) : effectiveFileView === "tree" ? (
              renderTreeNodes(treeNodes)
            ) : (
              visible.map((file) => renderFileButton(file, file.path.split("/").pop() ?? file.path))
            )}
          </nav>
          <div className="rw-diff">
            <div className="rw-diff-header">
              <span title={current?.path}>{current?.path ?? "Nenhum arquivo selecionado"}</span>
              <div className="rw-diff-header-actions">
                {current && (
                  <label className="rw-viewed">
                    <input
                      type="checkbox"
                      checked={viewed.has(current.path)}
                      onChange={() => toggleViewed(current.path)}
                    />
                    Visto
                  </label>
                )}
                {current && (
                  <button
                    type="button"
                    className="rw-icon-button"
                    aria-label={copiedPath ? "Caminho copiado" : "Copiar caminho"}
                    title={copiedPath ? "Caminho copiado" : "Copiar caminho do arquivo"}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(current.path);
                        setCopiedPath(true);
                      } catch {
                        setCopiedPath(false);
                      }
                    }}
                  >
                    <Icon name={copiedPath ? "check" : "file"} size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="rw-icon-button"
                  aria-label={copied ? "Patch copiado" : "Copiar patch"}
                  title={copied ? "Patch copiado" : "Copiar patch"}
                  disabled={!current}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(content);
                      setCopied(true);
                    } catch {
                      setCopied(false);
                    }
                  }}
                >
                  <Icon name={copied ? "check" : "copy"} size={14} />
                </button>
                <button
                  type="button"
                  className={`rw-icon-button${diffFindOpen ? " is-active" : ""}`}
                  aria-label="Buscar no diff"
                  aria-expanded={diffFindOpen}
                  title="Buscar no diff (Ctrl/Cmd+F)"
                  disabled={!current}
                  onClick={() => setDiffFindOpen((open) => !open)}
                >
                  <Icon name="search" size={14} />
                </button>
              </div>
            </div>
            {diffFindOpen && current && (
              <search className="rw-diff-find" aria-label="Buscar no diff">
                <Icon name="search" size={14} />
                <input
                  ref={findInputRef}
                  type="search"
                  aria-label="Buscar texto no diff"
                  placeholder="Buscar no diff…"
                  value={diffFindQuery}
                  onChange={(event) => {
                    setDiffFindQuery(event.target.value);
                    setDiffMatchIndex(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      stepMatch(event.shiftKey ? -1 : 1);
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setDiffFindOpen(false);
                      setDiffFindQuery("");
                    }
                  }}
                />
                <span className="rw-diff-find-count" aria-live="polite">
                  {diffFindQuery.trim()
                    ? diffMatches.length > 0
                      ? `${fmt(safeMatchIndex + 1)} de ${fmt(diffMatches.length)}`
                      : "0 resultados"
                    : ""}
                </span>
                <button
                  type="button"
                  className="rw-icon-button"
                  aria-label="Ocorrência anterior"
                  disabled={diffMatches.length === 0}
                  onClick={() => stepMatch(-1)}
                >
                  <Icon name="back" size={13} />
                </button>
                <button
                  type="button"
                  className="rw-icon-button"
                  aria-label="Próxima ocorrência"
                  disabled={diffMatches.length === 0}
                  onClick={() => stepMatch(1)}
                >
                  <Icon name="chevron" size={13} />
                </button>
                <button
                  type="button"
                  className="rw-icon-button"
                  aria-label="Fechar busca no diff"
                  onClick={() => {
                    setDiffFindOpen(false);
                    setDiffFindQuery("");
                  }}
                >
                  <Icon name="close" size={13} />
                </button>
              </search>
            )}
            {patch.isError ? (
              <p className="rw-inline-state" role="alert">
                Não foi possível carregar este arquivo.
              </p>
            ) : !current ? (
              <p className="rw-inline-state">Selecione um arquivo para revisar o diff.</p>
            ) : (
              <section aria-label="Diff do arquivo" className="rw-code-output">
                <DiffFile
                  path={current.path}
                  parsed={parsed}
                  notes={review.notes.filter((note) => note.path === current.path)}
                  compose={compose}
                  focusedHunk={hunk}
                  layout={layout}
                  wordWrap={wordWrap}
                  searchQuery={diffFindOpen ? diffFindQuery : ""}
                  activeMatch={diffFindOpen ? activeMatch : null}
                  onCompose={setCompose}
                  onSave={(target, text) => {
                    review.updateNotes((list) => [
                      ...list,
                      { id: crypto.randomUUID(), ...target, text, resolved: false },
                    ]);
                    setCompose(null);
                  }}
                  onToggleResolved={(id) =>
                    review.updateNotes((list) =>
                      list.map((n) => (n.id === id ? { ...n, resolved: !n.resolved } : n))
                    )
                  }
                  onDelete={(id) => review.updateNotes((list) => list.filter((n) => n.id !== id))}
                />
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
