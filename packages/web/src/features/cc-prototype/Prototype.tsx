import { useEffect, useState } from "react";
import { Icon } from "../remote-workspace/Icon";
import { ConversationScreen } from "./Conversation";
import { type ScreenId, sessionGroups } from "./data";
import {
  BoardScreen,
  McpScreen,
  ProjectsScreen,
  ProvidersScreen,
  SessionsScreen,
  SettingsScreen,
  SkillsScreen,
  TerminalsScreen,
} from "./Pages";
import { ChangesScreen, LoginScreen, NewSessionScreen, TerminalScreen } from "./Screens";
import { Sidebar } from "./Sidebar";
import "./prototype.css";
import "./prototype-screens.css";
import "./prototype-chat.css";
import "./prototype-pages.css";
import "./prototype-mobile.css";

const screenIds: ScreenId[] = [
  "login",
  "new",
  "chat",
  "changes",
  "terminal",
  "sessions",
  "projects",
  "board",
  "terminals",
  "skills",
  "providers",
  "mcp",
  "settings",
];

const titles: Record<ScreenId, string> = {
  login: "Entrar",
  new: "Nova sessão",
  chat: "",
  changes: "",
  terminal: "",
  sessions: "Todas as sessões",
  projects: "Projetos",
  board: "Quadro",
  terminals: "Terminais",
  skills: "Skills",
  providers: "Provedores",
  mcp: "MCP",
  settings: "Configurações",
};

/** Reads the screen from the hash so each screen has a shareable link (`/prototipo#board`). */
export function screenFromHash(hash: string): ScreenId {
  const id = hash.replace(/^#/, "").split("&")[0] as ScreenId;
  return screenIds.includes(id) ? id : "login";
}

const allSessions = sessionGroups.flatMap((g) => g.items);

export default function Prototype() {
  const [screen, setScreen] = useState<ScreenId>(() => screenFromHash(window.location.hash));
  const [session, setSession] = useState(allSessions[0].id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState(() => window.innerWidth > 1100);
  const [split, setSplit] = useState(() => window.location.hash.includes("split"));

  useEffect(() => {
    const onHash = () => setScreen(screenFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = (next: ScreenId) => {
    setScreen(next);
    setMenuOpen(false);
    if (window.location.hash !== `#${next}`) window.history.replaceState(null, "", `#${next}`);
  };

  if (screen === "login") return <LoginScreen onLogin={() => go("new")} />;

  const inSession = screen === "chat" || screen === "changes" || screen === "terminal";
  const title = inSession
    ? (allSessions.find((s) => s.id === session)?.title ?? "")
    : titles[screen];

  return (
    <div className="pc-root">
      <Sidebar
        screen={screen}
        activeSession={session}
        open={menuOpen}
        onNavigate={go}
        onOpenSession={(id) => {
          setSession(id);
          go("chat");
        }}
        onClose={() => setMenuOpen(false)}
      />
      <main className="pc-main">
        <header className="pc-topbar">
          <button
            type="button"
            className="pc-icon-btn pc-only-mobile"
            aria-label="Abrir menu"
            onClick={() => setMenuOpen(true)}
          >
            <Icon name="menu" size={17} />
          </button>
          <h1 className="pc-title pc-ellipsis">
            {title}
            {inSession ? <Icon name="chevron" size={12} /> : null}
          </h1>
          {inSession ? (
            <nav className="pc-tabs" aria-label="Visões da sessão">
              {(
                [
                  ["chat", "Conversa"],
                  ["changes", "Alterações"],
                  ["terminal", "Terminal"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-current={screen === id ? "page" : undefined}
                  onClick={() => go(id)}
                >
                  {label}
                </button>
              ))}
            </nav>
          ) : (
            <span className="pc-spacer" />
          )}
          {screen === "chat" ? (
            <>
              <button
                type="button"
                className="pc-icon-btn pc-hide-xs"
                aria-label="Dividir com thread"
                aria-pressed={split}
                onClick={() => setSplit((v) => !v)}
              >
                <Icon name="grid" size={16} />
              </button>
              <button
                type="button"
                className="pc-icon-btn"
                aria-label="Painel de detalhes"
                aria-pressed={panel}
                onClick={() => setPanel((v) => !v)}
              >
                <Icon name="panel" size={16} />
              </button>
            </>
          ) : null}
        </header>
        <div className="pc-body">
          {screen === "new" ? <NewSessionScreen onStart={() => go("chat")} /> : null}
          {screen === "chat" ? (
            <ConversationScreen split={split} panel={panel} onClosePanel={() => setPanel(false)} />
          ) : null}
          {screen === "changes" ? <ChangesScreen /> : null}
          {screen === "terminal" ? <TerminalScreen /> : null}
          {screen === "sessions" ? <SessionsScreen onOpen={() => go("chat")} /> : null}
          {screen === "projects" ? <ProjectsScreen /> : null}
          {screen === "board" ? <BoardScreen /> : null}
          {screen === "terminals" ? <TerminalsScreen /> : null}
          {screen === "skills" ? <SkillsScreen /> : null}
          {screen === "providers" ? <ProvidersScreen /> : null}
          {screen === "mcp" ? <McpScreen /> : null}
          {screen === "settings" ? <SettingsScreen /> : null}
        </div>
      </main>
    </div>
  );
}
