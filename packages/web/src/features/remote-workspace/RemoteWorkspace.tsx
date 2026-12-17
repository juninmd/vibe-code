import type { AuthUser } from "@vibe-code/shared";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useTheme } from "../../theme/ThemeProvider";
import { Button } from "../../ui/Button";
import { Skeleton } from "../../ui/Skeleton";
import { AddProjectPanel } from "./AddProjectDialog";
import { CommandPalette, ShortcutList } from "./CommandPalette";
import { PullRequestActions } from "./changes/PullRequestActions";
import {
  type Command,
  isModalOpen,
  isTerminalTarget,
  isTypingTarget,
  matchShortcut,
  SHORTCUTS,
} from "./commands";
import { Composer } from "./composer/Composer";
import { draftStore, promptHistory, recordPrompt } from "./composerHistory";
import { Icon } from "./Icon";
import type { ManagementPage } from "./ManagementViews";
import { MCP_LABELS, takeConnectResult, useMcpConnections } from "./McpConnections";
import { STATUS } from "./model";
import { NavGroup } from "./NavGroup";
import { appendQuote } from "./quoteSelection";
import { SessionList, type UndoArchiveNotice } from "./SessionList";
import { SIDEBAR_DEFAULT, SidebarResizer, useSidebarWidth } from "./SidebarResizer";
import { isSurface, SURFACES, type SurfacePage, SurfaceViews } from "./surfaces/SurfaceViews";
import { useAttention } from "./useAttention";
import { useKeyboardInset } from "./useKeyboardInset";
import { useRemoteWorkspace } from "./useRemoteWorkspace";
import { useViewHeading } from "./useViewHeading";
import { VsCodeButton } from "./VsCodeButton";
import { Conversation, SessionOverview } from "./WorkspaceViews";
import "./workspace.css";
import "./workspace-console.css";
import "./workspace-mobile.css";

// Heavy screens load on first use, so the conversation paints sooner.
const ChangesView = lazy(() =>
  import("./changes/ChangesView").then((m) => ({ default: m.ChangesView }))
);
const ManagementViews = lazy(() =>
  import("./ManagementViews").then((m) => ({ default: m.ManagementViews }))
);
// xterm (~80 KB gzip) loads after the conversation paints instead of with it.
const HarnessTerminal = lazy(() =>
  import("./HarnessTerminal").then((m) => ({ default: m.HarnessTerminal }))
);

type Tab = "conversation" | "terminal" | "changes";
type Dialog = "projects" | "add-project" | "commands" | "shortcuts" | null;

function Modal({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="rw-dialog"
      aria-labelledby="rw-dialog-title"
      aria-describedby="rw-dialog-description"
      onCancel={onClose}
    >
      <div className="rw-dialog-heading">
        <div>
          <h2 id="rw-dialog-title">{title}</h2>
          <p id="rw-dialog-description">{description}</p>
        </div>
        <button
          type="button"
          className="rw-icon-button"
          onClick={onClose}
          aria-label="Fechar janela"
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export default function RemoteWorkspace({
  user,
  onLogout,
}: {
  user?: AuthUser | null;
  onLogout?: () => void;
}) {
  const workspace = useRemoteWorkspace();
  const userLabel = user?.displayName || user?.username || "Operador";
  const userInitial = userLabel.trim().charAt(0).toUpperCase() || "O";
  const refetchWorkspace = workspace.data.refetch;
  const mcp = useMcpConnections();
  const mcpReady = (mcp.data ?? []).filter(
    (item) => item.enabled && (item.connected || item.authless)
  );
  // Returning from an OAuth connect lands on Settings → MCP with the outcome.
  const [connectResult] = useState(takeConnectResult);
  const [settingsSection, setSettingsSection] = useState<string | undefined>(
    connectResult ? "mcp" : undefined
  );
  const [view, setView] = useState<"session" | "overview" | ManagementPage | SurfacePage>(
    connectResult ? "settings" : "session"
  );
  const [tab, setTab] = useState<Tab>("conversation");
  // The changes screen mounts on first visit and then stays, keeping its review state.
  const [changesSeen, setChangesSeen] = useState(false);
  useEffect(() => {
    if (tab === "changes") setChangesSeen(true);
  }, [tab]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [search, setSearch] = useState("");
  const [pickerSearch, setPickerSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>(draftStore.load);
  useEffect(() => draftStore.save(drafts), [drafts]);
  const [history, setHistory] = useState(promptHistory.load);
  useEffect(() => promptHistory.save(history), [history]);
  const [mobileNav, setMobileNav] = useState(false);
  const [inspector, setInspector] = useState(true);
  const [mobileContext, setMobileContext] = useState(false);
  const [compact, setCompact] = useState(false);
  const narrow = useMediaQuery("(max-width: 1199px)");
  const activeEngine = workspace.selected?.engine ?? workspace.engine;
  const { draftId, legacyDraftId } = workspace;
  const draft = drafts[draftId] ?? (legacyDraftId ? drafts[legacyDraftId] : undefined) ?? "";
  // Re-inserting the key keeps the most recently edited drafts when storage is pruned.
  const setDraft = (text: string) =>
    setDrafts(({ [draftId]: _previous, ...rest }) => {
      if (legacyDraftId) delete rest[legacyDraftId];
      return { ...rest, [draftId]: text };
    });
  const focusComposer = () =>
    document.querySelector<HTMLTextAreaElement>(".rw-composer textarea")?.focus();
  const active = workspace.sessions.filter((s) => s.status === "working");
  const selected = workspace.selected;
  // Memoized so the sidebar list (and its memoized rows) only re-derive when the data changes.
  const filtered = useMemo(() => {
    const needle = search.toLowerCase();
    return workspace.sessions.filter((s) =>
      `${s.title} ${workspace.projects.find((p) => p.id === s.projectId)?.name}`
        .toLowerCase()
        .includes(needle)
    );
  }, [workspace.sessions, workspace.projects, search]);
  const projectNameOf = useCallback(
    (id: string) => workspace.projects.find((p) => p.id === id)?.name ?? "",
    [workspace.projects]
  );
  const sessionSignals = useMemo(
    () => ({
      approvals: workspace.approvals.awaiting,
      questions: workspace.questions.awaiting,
      creating: workspace.creating,
      launchErrors: workspace.launchErrors,
    }),
    [
      workspace.approvals.awaiting,
      workspace.questions.awaiting,
      workspace.creating,
      workspace.launchErrors,
    ]
  );
  const openSession = (id: string) => {
    workspace.selectSession(id);
    setView("session");
    setTab("conversation");
    setMobileNav(false);
    setDialog(null);
  };
  const newSession = (projectId?: string) => {
    workspace.newSession(projectId);
    setView("session");
    setTab("conversation");
    setMobileNav(false);
    setDialog(null);
  };
  // A freshly cloned project opens a session once the workspace data includes it.
  const [pendingProject, setPendingProject] = useState<string | null>(null);
  const pendingLoaded = workspace.projects.some((p) => p.id === pendingProject);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, when the new project arrives.
  useEffect(() => {
    if (!pendingProject || !pendingLoaded) return;
    setPendingProject(null);
    newSession(pendingProject);
  }, [pendingProject, pendingLoaded]);
  const addProject = () => {
    setMobileNav(false);
    setDialog("add-project");
  };
  const projectReady = useCallback(
    (id: string) => {
      setPendingProject(id);
      void refetchWorkspace();
    },
    [refetchWorkspace]
  );
  const openContext = () => {
    setInspector(true);
    setMobileContext(true);
  };
  const selectTab = (next: Tab) => {
    setView("session");
    setTab(next);
    setMobileContext(false);
  };
  const management = ["skills", "plugins", "agents", "settings"].includes(view);
  const surface = isSurface(view);
  // Management pages and surfaces use the full width: no session context beside them.
  const fullWidth = management || surface;
  const openSurface = (page: SurfacePage) => {
    setView(page);
    setMobileNav(false);
    setMobileContext(false);
    setDialog(null);
  };
  const openOverview = () => {
    setView("overview");
    setMobileNav(false);
  };
  const openManagement = (page: ManagementPage, section?: string) => {
    setSettingsSection(section);
    setView(page);
    setMobileNav(false);
    setMobileContext(false);
    setDialog(null);
  };
  const attention = useAttention(
    workspace.sessions,
    view === "session" ? (selected?.id ?? null) : null,
    openSession,
    workspace.approvals.awaiting
  );
  const { themeName, setTheme } = useTheme();
  const light = themeName === "light";
  const toggleTheme = () => setTheme(light ? "dark" : "light");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [lastArchived, setLastArchived] = useState<{ id: string; title: string } | null>(null);
  const sidebarSearchRef = useRef<HTMLInputElement>(null);
  const archiveWithUndo = (id: string) => {
    const target = workspace.sessions.find((session) => session.id === id);
    void workspace.archiveSession(id);
    if (target) setLastArchived({ id: target.id, title: target.title });
  };
  const undoArchive: UndoArchiveNotice | null = lastArchived
    ? {
        id: lastArchived.id,
        title: lastArchived.title,
        onUndo: () => {
          const { id } = lastArchived;
          setLastArchived(null);
          void workspace.restoreSession(id);
        },
        onDismiss: () => setLastArchived(null),
      }
    : null;
  const stepSession = (delta: 1 | -1) => {
    if (!filtered.length) return;
    const idx = selected ? filtered.findIndex((session) => session.id === selected.id) : -1;
    const next = filtered[(idx + delta + filtered.length) % filtered.length];
    if (next) openSession(next.id);
  };
  const commands: Command[] = [
    {
      id: "new",
      section: "Ações",
      title: "Nova sessão",
      shortcut: SHORTCUTS.newSession,
      run: () => (!workspace.projects.length ? addProject() : newSession()),
    },
    {
      id: "add-project",
      section: "Ações" as const,
      title: "Adicionar projeto",
      keywords: "repositório github clonar",
      run: addProject,
    },
    ...workspace.projects.map((project) => ({
      id: `new-${project.id}`,
      section: "Ações" as const,
      title: `Nova sessão em ${project.name}`,
      keywords: project.owner,
      run: () => newSession(project.id),
    })),
    ...(selected
      ? (
          [
            ["conversation", "Ir para a conversa", SHORTCUTS.conversation],
            ["terminal", "Abrir o terminal", SHORTCUTS.terminal],
            ["changes", "Revisar alterações", SHORTCUTS.changes],
          ] as const
        ).map(([target, title, shortcut]) => ({
          id: `tab-${target}`,
          section: "Navegação" as const,
          title,
          shortcut,
          run: () => {
            selectTab(target);
            setDialog(null);
          },
        }))
      : []),
    {
      id: "prev-session",
      section: "Navegação",
      title: "Sessão anterior",
      shortcut: SHORTCUTS.prevSession,
      run: () => {
        stepSession(-1);
        setDialog(null);
      },
    },
    {
      id: "next-session",
      section: "Navegação",
      title: "Próxima sessão",
      shortcut: SHORTCUTS.nextSession,
      run: () => {
        stepSession(1);
        setDialog(null);
      },
    },
    {
      id: "focus-search",
      section: "Navegação",
      title: "Buscar sessões na barra lateral",
      keywords: "filtrar pesquisa sidebar",
      shortcut: SHORTCUTS.focusSearch,
      run: () => {
        setSidebarOpen(true);
        setMobileNav(true);
        setDialog(null);
        requestAnimationFrame(() => {
          sidebarSearchRef.current?.focus();
          sidebarSearchRef.current?.select();
        });
      },
    },
    {
      id: "toggle-sidebar",
      section: "Navegação",
      title: sidebarOpen ? "Ocultar barra lateral" : "Mostrar barra lateral",
      keywords: "sidebar menu navegação painel",
      shortcut: SHORTCUTS.toggleSidebar,
      run: () => {
        setSidebarOpen((open) => !open);
        setDialog(null);
      },
    },
    ...(selected
      ? [
          {
            id: "turn-prev",
            section: "Navegação" as const,
            title: "Turno anterior",
            keywords: "conversa prompt mensagem minimap",
            run: () => {
              setDialog(null);
              window.dispatchEvent(new CustomEvent("rw:turn-prev"));
            },
          },
          {
            id: "turn-next",
            section: "Navegação" as const,
            title: "Próximo turno",
            keywords: "conversa prompt mensagem minimap",
            run: () => {
              setDialog(null);
              window.dispatchEvent(new CustomEvent("rw:turn-next"));
            },
          },
        ]
      : []),
    {
      id: "stash-draft",
      section: "Ações",
      title: "Guardar rascunho no stash",
      keywords: "stash rascunho salvar draft composer",
      shortcut: "alt+s",
      run: () => {
        setDialog(null);
        window.dispatchEvent(new CustomEvent("rw:composer-stash"));
      },
    },
    {
      id: "toggle-stash",
      section: "Ações",
      title: "Abrir stash de prompts",
      keywords: "stash rascunhos restaurar composer",
      run: () => {
        setDialog(null);
        window.dispatchEvent(new CustomEvent("rw:composer-stash-toggle"));
      },
    },
    ...(selected?.conversational && selected.status !== "working"
      ? [
          {
            id: "compact-context",
            section: "Ações" as const,
            title: "Compactar contexto (/compact)",
            keywords: "opencode resumir contexto tokens summarize",
            run: () => {
              setDialog(null);
              void workspace.send("/compact");
            },
          },
        ]
      : []),
    ...(selected?.conversational
      ? [
          {
            id: "publish-pr",
            section: "Ações" as const,
            title: selected.prUrl ? "Atualizar PR" : "Criar PR",
            keywords: "pull request git push publicar",
            run: () => {
              setDialog(null);
              void workspace.createPullRequest();
            },
          },
          ...(selected.prUrl
            ? [
                {
                  id: "open-pr",
                  section: "Navegação" as const,
                  title: "Abrir PR no navegador",
                  keywords: "pull request github",
                  run: () => {
                    setDialog(null);
                    window.open(selected.prUrl ?? "", "_blank", "noopener,noreferrer");
                  },
                },
              ]
            : []),
        ]
      : []),
    ...(lastArchived
      ? [
          {
            id: "restore-last-archived",
            section: "Ações" as const,
            title: `Restaurar sessão arquivada (${lastArchived.title})`,
            keywords: "desfazer undo restaurar arquivo",
            run: () => {
              undoArchive?.onUndo();
              setDialog(null);
            },
          },
        ]
      : []),
    {
      id: "theme",
      section: "Ações",
      title: light ? "Usar tema escuro" : "Usar tema claro",
      keywords: "tema aparência claro escuro light dark",
      run: () => {
        toggleTheme();
        setDialog(null);
      },
    },
    ...(!fullWidth
      ? [
          {
            id: "context",
            section: "Navegação" as const,
            title: "Alternar painel de contexto",
            shortcut: SHORTCUTS.context,
            run: () => {
              setInspector((open) => !open);
              setDialog(null);
            },
          },
        ]
      : []),
    {
      id: "overview",
      section: "Navegação",
      title: "Todas as sessões",
      run: () => {
        setView("overview");
        setDialog(null);
      },
    },
    ...SURFACES.map(({ page, label }) => ({
      id: `surface-${page}`,
      section: "Navegação" as const,
      title: label,
      run: () => openSurface(page),
    })),
    ...(
      [
        ["skills", "Skills"],
        ["plugins", "Plugins remotos"],
        ["agents", "Agentes"],
        ["settings", "Configurações"],
      ] as const
    ).map(([page, title]) => ({
      id: `page-${page}`,
      section: "Navegação" as const,
      title,
      run: () => openManagement(page),
    })),
    ...(attention.permission === "default"
      ? [
          {
            id: "notifications",
            section: "Ações" as const,
            title: "Avisar quando uma sessão terminar",
            keywords: "notificações",
            run: () => {
              void attention.enableSystem();
              setDialog(null);
            },
          },
        ]
      : []),
    {
      id: "shortcuts",
      section: "Navegação",
      title: "Atalhos de teclado",
      shortcut: SHORTCUTS.help,
      run: () => setDialog("shortcuts"),
    },
    ...(selected
      ? [
          {
            id: "archive-current-session",
            section: "Ações" as const,
            title: "Arquivar sessão atual",
            keywords: "arquivar ocultar fechar",
            run: () => {
              archiveWithUndo(selected.id);
              setDialog(null);
            },
          },
        ]
      : []),
    ...(onLogout
      ? [{ id: "logout", section: "Ações" as const, title: "Sair", run: onLogout }]
      : []),
    ...workspace.sessions.map((session) => ({
      id: `session-${session.id}`,
      section: "Sessões" as const,
      title: session.title,
      keywords: `${workspace.projects.find((p) => p.id === session.projectId)?.name ?? ""} ${STATUS[session.status]}`,
      secondary: session.id === selected?.id,
      run: () => openSession(session.id),
    })),
  ];
  const mainRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useKeyboardInset(rootRef);
  const sidebar = useSidebarWidth();
  const focusMain = () => {
    mainRef.current?.focus();
  };
  useViewHeading(mainRef, view);
  const keymap = useRef(commands);
  keymap.current = commands;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (matchShortcut(event, SHORTCUTS.palette)) {
        event.preventDefault();
        setDialog((open) => (open === "commands" ? null : "commands"));
        return;
      }
      if (event.key === "Escape") {
        setMobileNav(false);
        setMobileContext(false);
        return;
      }
      if (isModalOpen() || isTerminalTarget(event.target)) return;
      const typing = isTypingTarget(event.target);
      const hit = keymap.current.find(
        (command) =>
          command.shortcut &&
          !(typing && !command.shortcut.includes("mod")) &&
          matchShortcut(event, command.shortcut)
      );
      if (hit) {
        event.preventDefault();
        hit.run();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  return (
    <div ref={rootRef} className={`rw-root ${compact ? "rw-compact" : ""}`}>
      <button type="button" className="rw-skip-link" onClick={focusMain}>
        Pular para a conversa
      </button>
      {mobileNav && (
        <button
          type="button"
          className="rw-backdrop"
          onClick={() => setMobileNav(false)}
          aria-label="Fechar navegação"
        />
      )}
      <aside
        className={`rw-sidebar ${mobileNav ? "is-open" : ""} ${!sidebarOpen ? "is-collapsed" : ""} ${sidebar.width ? "is-resized" : ""}`}
        style={
          sidebar.width
            ? ({ "--rw-sidebar-w": `${sidebar.width}px` } as React.CSSProperties)
            : undefined
        }
        aria-label="Navegação do espaço de trabalho"
      >
        <div className="rw-brand">
          <span className="rw-logo" aria-hidden="true" />
          <strong>
            Vibe<span> Code</span>
          </strong>
          <button
            type="button"
            className="rw-icon-button rw-mobile-only"
            aria-label="Recolher navegação"
            onClick={() => setMobileNav(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <button
          type="button"
          className="rw-new-session"
          disabled={workspace.data.isError}
          onClick={() =>
            !workspace.data.isLoading && !workspace.projects.length ? addProject() : newSession()
          }
        >
          <Icon name="plus" size={16} />
          Nova sessão
        </button>
        {SURFACES.filter(({ page }) => page === "board").map(({ page, label, icon }) => (
          <button
            type="button"
            key={page}
            className={`rw-nav-item ${view === page ? "selected" : ""}`}
            onClick={() => openSurface(page)}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
        <NavGroup
          label="Sessões e terminais"
          icon="grid"
          current={view}
          items={[
            {
              id: "overview" as const,
              label: "Todas as sessões",
              icon: "grid" as const,
              count: workspace.sessions.length,
            },
            ...SURFACES.filter(({ page }) => page !== "board").map(({ page, label, icon }) => ({
              id: page,
              label,
              icon,
            })),
          ]}
          onSelect={(id) => (id === "overview" ? openOverview() : openSurface(id))}
        />
        <button
          type="button"
          className={`rw-nav-item ${["skills", "plugins", "agents"].includes(view) ? "selected" : ""}`}
          onClick={() => openManagement("skills")}
        >
          <Icon name="file" />
          Personalização
        </button>
        <label className="rw-search rw-sidebar-search">
          <Icon name="search" size={14} />
          <input
            ref={sidebarSearchRef}
            aria-label="Buscar sessões"
            placeholder="Buscar sessões…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            type="button"
            className="rw-search-shortcut"
            aria-label="Abrir busca rápida"
            onClick={() => {
              setPickerSearch("");
              setDialog("commands");
            }}
          >
            ⌘ K
          </button>
        </label>
        <div className="rw-project-heading">
          <span>Sessões</span>
          <button
            type="button"
            className="rw-icon-button"
            aria-label="Escolher projeto"
            title="Nova sessão em um projeto"
            onClick={() => {
              setPickerSearch("");
              setDialog("projects");
            }}
          >
            <Icon name="folder" size={13} />
          </button>
          <button
            type="button"
            className="rw-icon-button"
            aria-label="Adicionar projeto"
            title="Adicionar projeto"
            onClick={addProject}
          >
            <Icon name="plus" size={13} />
          </button>
        </div>
        <nav className="rw-project-tree" aria-label="Projetos e sessões">
          {workspace.data.isLoading && <Skeleton label="Carregando projetos." rows={2} />}
          {workspace.projects.length > 0 && (
            <SessionList
              sessions={filtered}
              projectName={projectNameOf}
              selectedId={view === "session" ? (selected?.id ?? null) : null}
              unseen={attention.unseen}
              archivingId={workspace.archivingId}
              emptyLabel={search ? "Nenhuma correspondência" : "Nenhuma sessão ainda"}
              onOpen={openSession}
              onArchive={archiveWithUndo}
              undoArchive={undoArchive}
              signals={sessionSignals}
              onRetry={(id) => void workspace.retryLaunch(id)}
              onRename={(id, title) => void workspace.renameSession(id, title)}
              onArchiveMany={(ids) => void workspace.archiveSessions(ids)}
              onDeleteMany={(ids) => void workspace.deleteSessions(ids)}
            />
          )}
          {!workspace.data.isLoading && workspace.projects.length === 0 && (
            <div className="rw-project-empty-state">
              <p className="rw-inline-state">Nenhum projeto ainda.</p>
              <button type="button" className="rw-button" onClick={addProject}>
                Adicionar projeto
              </button>
            </div>
          )}
        </nav>
        <div className="rw-sidebar-footer">
          <div className="rw-source-status">
            <span className={`rw-status-dot ${workspace.data.isError ? "failed" : "waiting"}`} />
            {workspace.data.isLoading ? "Consultando servidor…" : "Consulta ao servidor"}
            <span className="rw-version">v3</span>
          </div>
          <div className="rw-sidebar-tools">
            <button type="button" className="rw-nav-item" onClick={toggleTheme}>
              <Icon name={light ? "moon" : "sun"} />
              {light ? "Usar tema escuro" : "Usar tema claro"}
            </button>
            {onLogout && (
              <button type="button" className="rw-nav-item" onClick={onLogout}>
                <Icon name="external" />
                Sair
              </button>
            )}
          </div>
        </div>
        <SidebarResizer width={sidebar.width ?? SIDEBAR_DEFAULT} onChange={sidebar.setWidth} />
      </aside>

      <div className="rw-main-shell">
        <header className="rw-topbar">
          <button
            type="button"
            className="rw-icon-button rw-mobile-only"
            aria-label="Abrir navegação"
            onClick={() => setMobileNav(true)}
          >
            <Icon name="menu" />
          </button>
          <div className="rw-breadcrumb">
            <span className="rw-breadcrumb-project">
              <Icon name="folder" size={14} />
              {workspace.project?.name ?? "Workspace"}
            </span>
            <span className="rw-breadcrumb-slash">/</span>
            <span>
              {management
                ? {
                    skills: "Skills",
                    plugins: "Plugins remotos",
                    agents: "Agentes",
                    settings: "Configurações",
                  }[view as ManagementPage]
                : surface
                  ? SURFACES.find((s) => s.page === view)?.label
                  : view === "overview"
                    ? "Todas as sessões"
                    : (selected?.title ?? "Nova sessão")}
            </span>
          </div>
          <button
            type="button"
            className="rw-source-badge"
            onClick={() => openManagement("settings")}
          >
            <span className="rw-status-dot waiting" />
            <span className="rw-source-label">
              {management ? "Recursos do servidor" : "Servidor conectado"}
            </span>
          </button>
          <div className="rw-topbar-user" title={user?.username ?? userLabel}>
            {user?.avatarUrl ? (
              <img className="rw-topbar-avatar" src={user.avatarUrl} alt="" />
            ) : (
              <span className="rw-topbar-avatar" aria-hidden="true">
                {userInitial}
              </span>
            )}
            <span className="rw-topbar-username">{userLabel}</span>
          </div>
          <button
            type="button"
            className="rw-icon-button rw-topbar-extra"
            aria-label={light ? "Usar tema escuro" : "Usar tema claro"}
            title={light ? "Tema escuro" : "Tema claro"}
            onClick={toggleTheme}
          >
            <Icon name={light ? "moon" : "sun"} />
          </button>
          <button
            type="button"
            className={`rw-icon-button ${management ? "is-active" : ""}`}
            aria-label="Configurações"
            title="Configurações"
            onClick={() => openManagement("settings")}
          >
            <Icon name="settings" />
          </button>
          {onLogout && (
            <button
              type="button"
              className="rw-icon-button rw-topbar-extra"
              aria-label="Sair"
              title="Sair"
              onClick={onLogout}
            >
              <Icon name="external" />
            </button>
          )}
          <button
            type="button"
            className="rw-icon-button rw-top-search"
            aria-label="Busca rápida"
            onClick={() => {
              setPickerSearch("");
              setDialog("commands");
            }}
          >
            <Icon name="search" />
          </button>
          {!fullWidth && (
            <button
              type="button"
              className={`rw-icon-button ${inspector ? "is-active" : ""}`}
              aria-label="Alternar painel de contexto"
              aria-expanded={narrow ? mobileContext && inspector : inspector}
              onClick={() => {
                if (narrow) {
                  setInspector(true);
                  setMobileContext(!mobileContext);
                } else {
                  setInspector(!inspector);
                  setMobileContext(false);
                }
              }}
            >
              <Icon name="panel" />
            </button>
          )}
        </header>
        <div className="rw-work-area">
          <main
            ref={mainRef}
            id="rw-main"
            tabIndex={-1}
            className="rw-main"
            aria-label="Área de desenvolvimento"
          >
            {workspace.data.isError && (
              <div className="rw-alert" role="alert">
                Não foi possível consultar o servidor. Verifique a conexão e a autenticação.{" "}
                <button type="button" onClick={() => void workspace.data.refetch()}>
                  Tentar novamente
                </button>
              </div>
            )}
            {management ? (
              <Suspense fallback={<Skeleton label="Carregando." rows={3} />}>
                <ManagementViews
                  page={view as ManagementPage}
                  workspace={workspace}
                  compact={compact}
                  setCompact={setCompact}
                  inspector={inspector}
                  setInspector={setInspector}
                  onPage={(page) => openManagement(page)}
                  settingsSection={settingsSection}
                  connectResult={connectResult}
                />
              </Suspense>
            ) : surface ? (
              <SurfaceViews
                page={view}
                workspace={workspace}
                onOpen={openSession}
                onOpenTerminal={(id) => {
                  openSession(id);
                  setTab("terminal");
                }}
              />
            ) : view === "session" ? (
              <>
                <div className="rw-session-toolbar">
                  <div
                    className="rw-tabs"
                    role="tablist"
                    aria-label="Visualizações da sessão"
                    onKeyDown={(event) => {
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                      event.preventDefault();
                      const buttons = Array.from(
                        event.currentTarget.querySelectorAll<HTMLButtonElement>(
                          "button:not(:disabled)"
                        )
                      );
                      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
                      const next =
                        event.key === "Home"
                          ? 0
                          : event.key === "End"
                            ? buttons.length - 1
                            : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) %
                              buttons.length;
                      buttons[next]?.focus();
                      buttons[next]?.click();
                    }}
                  >
                    {(
                      [
                        { value: "conversation", label: "Conversa", icon: "chat" },
                        {
                          value: "terminal",
                          label: "Terminal",
                          icon: "terminal",
                        },
                        { value: "changes", label: "Alterações", icon: "code" },
                      ] as const
                    ).map((item) => (
                      <button
                        type="button"
                        key={item.value}
                        id={`rw-tab-${item.value}`}
                        role="tab"
                        tabIndex={tab === item.value ? 0 : -1}
                        aria-selected={tab === item.value}
                        aria-controls={`rw-panel-${item.value}`}
                        disabled={!selected && item.value !== "conversation"}
                        onClick={() => selectTab(item.value)}
                      >
                        <Icon name={item.icon} size={15} />
                        {item.label}
                      </button>
                    ))}
                  </div>
                  {selected && (
                    <span className="rw-session-meta">
                      <span className="rw-session-state">
                        <span className={`rw-status-dot ${selected.status}`} />
                        {STATUS[selected.status]}
                      </span>
                      {selected.conversational && <VsCodeButton taskId={selected.id} />}
                      <PullRequestActions workspace={workspace} />
                      <button
                        type="button"
                        className="rw-icon-button"
                        aria-label="Arquivar sessão"
                        title="Arquivar sessão"
                        disabled={workspace.archivingId === selected.id}
                        onClick={() => void workspace.archiveSession(selected.id)}
                      >
                        <Icon name="archive" size={14} />
                      </button>
                    </span>
                  )}
                </div>
                <div
                  className="rw-tab-panel"
                  id="rw-panel-conversation"
                  role="tabpanel"
                  aria-labelledby="rw-tab-conversation"
                  hidden={tab !== "conversation"}
                >
                  <Conversation
                    workspace={workspace}
                    onOpenSettings={(section) => openManagement("settings", section)}
                    onSuggest={(text) => {
                      setDraft(text);
                      focusComposer();
                    }}
                    onQuote={(quote) => {
                      setDraft(appendQuote(draft, quote));
                      focusComposer();
                    }}
                    onCompose={focusComposer}
                    onRetry={(text) => void workspace.send(text)}
                  />
                  <Composer
                    key={draftId}
                    workspace={workspace}
                    draft={draft}
                    history={history}
                    onPromptSent={(prompt) =>
                      setHistory((previous) => recordPrompt(previous, prompt))
                    }
                    setDraft={setDraft}
                    onRepository={() => {
                      setPickerSearch("");
                      setDialog("projects");
                    }}
                    onContext={openContext}
                    onTerminal={() => selectTab("terminal")}
                    onChanges={() => selectTab("changes")}
                  />
                </div>
                {selected && (
                  <>
                    <div
                      className="rw-tab-panel"
                      id="rw-panel-terminal"
                      role="tabpanel"
                      aria-labelledby="rw-tab-terminal"
                      hidden={tab !== "terminal"}
                    >
                      <Suspense fallback={<Skeleton label="Carregando terminal." rows={3} />}>
                        <HarnessTerminal key={selected.id} workspace={workspace} />
                      </Suspense>
                    </div>
                    <div
                      className="rw-tab-panel"
                      id="rw-panel-changes"
                      role="tabpanel"
                      aria-labelledby="rw-tab-changes"
                      hidden={tab !== "changes"}
                    >
                      {changesSeen && (
                        <Suspense fallback={<Skeleton label="Carregando alterações." rows={3} />}>
                          <ChangesView
                            key={selected.id}
                            workspace={workspace}
                            onNotesSent={() => setTab("conversation")}
                          />
                        </Suspense>
                      )}
                    </div>
                  </>
                )}
              </>
            ) : (
              <SessionOverview workspace={workspace} query={search} onOpen={openSession} />
            )}
          </main>
          {!fullWidth && mobileContext && inspector && (
            <button
              type="button"
              className="rw-context-backdrop"
              aria-label="Fechar contexto"
              onClick={() => setMobileContext(false)}
            />
          )}
          {!fullWidth && inspector && (
            <aside
              className={`rw-inspector ${mobileContext ? "is-open" : ""}`}
              aria-label="Contexto da sessão"
            >
              <div className="rw-inspector-heading">
                <h2>Contexto</h2>
                <button
                  type="button"
                  className="rw-icon-button"
                  aria-label="Recolher contexto"
                  onClick={() => {
                    setInspector(false);
                    setMobileContext(false);
                  }}
                >
                  <Icon name="panel" size={15} />
                </button>
              </div>
              <section>
                <h3>
                  <Icon name="cloud" size={14} />
                  Ambiente
                </h3>
                <div className="rw-environment">
                  <span className="rw-environment-icon">
                    <Icon name="terminal" size={19} />
                  </span>
                  <div>
                    <strong>Servidor atual</strong>
                    <span>Consulta autenticada</span>
                  </div>
                  <span className="rw-status-dot waiting" />
                </div>
                <dl>
                  <div>
                    <dt>Projeto</dt>
                    <dd>
                      {workspace.project?.owner}/{workspace.project?.name}
                    </dd>
                  </div>
                  <div>
                    <dt>Branch</dt>
                    <dd title={selected?.branch ?? workspace.branch}>
                      <Icon name="branch" size={12} />
                      <span className="rw-dd-text">{selected?.branch ?? workspace.branch}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Workspace</dt>
                    <dd>Do servidor</dd>
                  </div>
                </dl>
              </section>
              <section>
                <h3>
                  <Icon name="activity" size={14} />
                  Sessão
                </h3>
                <dl>
                  <div>
                    <dt>Agente</dt>
                    <dd>
                      {activeEngine === "opencode"
                        ? "OpenCode"
                        : activeEngine === "claude-code"
                          ? "Claude Code"
                          : activeEngine}
                    </dd>
                  </div>
                  <div>
                    <dt>Modelo</dt>
                    <dd>{selected?.model ?? (workspace.model || "Modelo padrão")}</dd>
                  </div>
                  <div>
                    <dt>Estado</dt>
                    <dd>
                      <span className={`rw-status-dot ${selected?.status ?? "waiting"}`} />
                      {selected ? STATUS[selected.status] : "Pronta para começar"}
                    </dd>
                  </div>
                </dl>
              </section>
              <section>
                <h3>
                  <Icon name="grid" size={14} />
                  Conectores
                  <span>{mcp.data ? `${mcpReady.length} conectados` : "Carregando"}</span>
                </h3>
                <button
                  type="button"
                  className="rw-text-button"
                  onClick={() => openManagement("settings", "mcp")}
                >
                  {mcpReady.map((item) => MCP_LABELS[item.id]).join(", ") || "Configurar MCP"}
                  <Icon name="chevron" size={12} />
                </button>
              </section>
              <section>
                <h3>
                  <Icon name="code" size={14} />
                  Alterações
                </h3>
                <p className="rw-section-note">Consulte a aba Alterações para carregar o diff.</p>
                <button
                  type="button"
                  className="rw-text-button"
                  onClick={() => selectTab("changes")}
                >
                  Revisar alterações
                  <Icon name="chevron" size={12} />
                </button>
              </section>
              <section>
                <h3>
                  <Icon name="terminal" size={14} />
                  Tarefas em segundo plano<span>{active.length}</span>
                </h3>
                {active.length ? (
                  active.map((session) => (
                    <button
                      key={session.id}
                      type="button"
                      className="rw-background-session"
                      onClick={() => openSession(session.id)}
                    >
                      <span className="rw-status-dot working" />
                      {session.title}
                    </button>
                  ))
                ) : (
                  <p className="rw-section-note">Nenhuma sessão em execução.</p>
                )}
              </section>
            </aside>
          )}
        </div>
      </div>

      {dialog === "add-project" && (
        <Modal
          title="Adicionar projeto"
          description="Ative um repositório; a sessão abre quando o clone terminar."
          onClose={() => setDialog(null)}
        >
          <AddProjectPanel
            existingUrls={(workspace.data.data?.repos ?? []).map((repo) => repo.url)}
            onReady={projectReady}
            onConnectGitHub={() => {
              setDialog(null);
              openManagement("settings", "github");
            }}
          />
        </Modal>
      )}
      {dialog === "projects" && (
        <Modal
          title="Escolher projeto"
          description="O repositório define o contexto da nova sessão."
          onClose={() => setDialog(null)}
        >
          <label className="rw-search rw-dialog-search">
            <Icon name="search" />
            <input
              aria-label="Buscar repositórios"
              placeholder="Buscar por nome ou organização…"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
            />
          </label>
          <div className="rw-picker-list">
            {workspace.projects
              .filter((project) =>
                `${project.owner}/${project.name}`
                  .toLowerCase()
                  .includes(pickerSearch.toLowerCase())
              )
              .map((project) => (
                <button type="button" key={project.id} onClick={() => newSession(project.id)}>
                  <span className="rw-project-icon">
                    <Icon name="folder" size={18} />
                  </span>
                  <span>
                    <strong>
                      {project.owner}/{project.name}
                    </strong>
                    <small>
                      <Icon name="branch" size={11} />
                      {project.branch}
                    </small>
                  </span>
                  {workspace.project?.id === project.id && <Icon name="check" size={16} />}
                </button>
              ))}
            {!workspace.projects.some((project) =>
              `${project.owner}/${project.name}`.toLowerCase().includes(pickerSearch.toLowerCase())
            ) && <p className="rw-inline-state">Nenhum repositório encontrado.</p>}
          </div>
          <Button
            variant="subtle"
            onClick={() => {
              setDialog(null);
              openManagement("settings", "projects");
            }}
          >
            Gerenciar e excluir projetos
          </Button>
        </Modal>
      )}
      <section className="rw-notices" aria-live="polite" aria-label="Avisos de sessões">
        {attention.notices.map((notice) => (
          <div key={notice.sessionId} className="rw-notice">
            <div>
              <strong>{notice.title}</strong>
              <span>{notice.text}</span>
            </div>
            <Button onClick={() => openSession(notice.sessionId)}>Abrir</Button>
            <button
              type="button"
              className="rw-icon-button"
              aria-label="Dispensar aviso"
              onClick={() => attention.dismiss(notice.sessionId)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </section>
      {dialog === "commands" && (
        <CommandPalette commands={commands} onClose={() => setDialog(null)} />
      )}
      {dialog === "shortcuts" && (
        <Modal
          title="Atalhos de teclado"
          description="Funcionam em qualquer tela do workspace."
          onClose={() => setDialog(null)}
        >
          <ShortcutList
            items={[
              ["Paleta de comandos", SHORTCUTS.palette],
              ["Nova sessão", SHORTCUTS.newSession],
              ["Sessão anterior", SHORTCUTS.prevSession],
              ["Próxima sessão", SHORTCUTS.nextSession],
              ["Buscar sessões", SHORTCUTS.focusSearch],
              ["Alternar barra lateral", SHORTCUTS.toggleSidebar],
              ["Conversa", SHORTCUTS.conversation],
              ["Terminal", SHORTCUTS.terminal],
              ["Alterações", SHORTCUTS.changes],
              ["Painel de contexto", SHORTCUTS.context],
              ["Guardar rascunho no stash", "alt+s"],
              ["Editar a última mensagem da fila", "alt+arrowup"],
              ["Parar e enviar a fila agora", "mod+shift+enter"],
              ["Percorrer a lista de sessões", "arrowdown"],
              ["Alterações: próximo / anterior arquivo", "j"],
              ["Alterações: marcar visto e avançar", "v"],
              ["Alterações: próximo não visto", "u"],
              ["Esta lista", SHORTCUTS.help],
            ]}
          />
        </Modal>
      )}
    </div>
  );
}
