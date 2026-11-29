import { Icon } from "../remote-workspace/Icon";
import { type ScreenId, type SessionItem, sessionGroups } from "./data";

type IconName = Parameters<typeof Icon>[0]["name"];

const nav: { id: ScreenId; label: string; icon: IconName }[] = [
  { id: "new", label: "Nova sessão", icon: "plus" },
  { id: "projects", label: "Projetos", icon: "folder" },
  { id: "sessions", label: "Todas as sessões", icon: "chat" },
  { id: "board", label: "Quadro", icon: "board" },
  { id: "terminals", label: "Terminais", icon: "terminal" },
  { id: "skills", label: "Skills", icon: "cube" },
  { id: "providers", label: "Provedores", icon: "cloud" },
  { id: "mcp", label: "MCP", icon: "grid" },
  { id: "settings", label: "Configurações", icon: "settings" },
];

function SessionRow({
  item,
  active,
  onOpen,
}: {
  item: SessionItem;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="pc-session"
        aria-current={active ? "page" : undefined}
        onClick={onOpen}
      >
        <span className="pc-session-title">{item.title}</span>
        {item.prs ? (
          <span className="pc-session-pr" title={`${item.prs} PR`}>
            <Icon name="branch" size={12} />
            {item.prs > 1 ? item.prs : null}
          </span>
        ) : null}
        <span className={`pc-dot pc-dot-${item.state}`} aria-hidden="true" />
        <span className="pc-sr">{stateLabel[item.state]}</span>
      </button>
    </li>
  );
}

const stateLabel: Record<SessionItem["state"], string> = {
  running: "Em execução",
  idle: "Ociosa",
  pr: "Com PR",
  unread: "Não lida",
};

export function Sidebar({
  screen,
  activeSession,
  open,
  onNavigate,
  onOpenSession,
  onClose,
}: {
  screen: ScreenId;
  activeSession: string;
  open: boolean;
  onNavigate: (s: ScreenId) => void;
  onOpenSession: (id: string) => void;
  onClose: () => void;
}) {
  const inChat = screen === "chat" || screen === "changes" || screen === "terminal";
  return (
    <>
      {open ? (
        <button type="button" className="pc-scrim" aria-label="Fechar menu" onClick={onClose} />
      ) : null}
      <aside className="pc-sidebar" data-open={open} aria-label="Navegação">
        <div className="pc-brand">
          <span className="pc-logo" aria-hidden="true" />
          <strong>vibe</strong>
          <span className="pc-brand-tag">remote</span>
          <button
            type="button"
            className="pc-icon-btn pc-only-mobile"
            aria-label="Fechar menu"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        <label className="pc-search">
          <Icon name="search" size={14} />
          <input placeholder="Procurar" aria-label="Procurar sessões" />
          <kbd>Ctrl K</kbd>
        </label>
        <nav className="pc-nav">
          {nav.map((n) => (
            <button
              key={n.id}
              type="button"
              className="pc-nav-item"
              aria-current={screen === n.id ? "page" : undefined}
              onClick={() => onNavigate(n.id)}
            >
              <Icon name={n.icon} size={15} />
              {n.label}
            </button>
          ))}
        </nav>
        <div className="pc-groups">
          {sessionGroups.map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="pc-group-label">{g.label}</h2>
              <ul>
                {g.items.map((item) => (
                  <SessionRow
                    key={item.id}
                    item={item}
                    active={inChat && item.id === activeSession}
                    onOpen={() => onOpenSession(item.id)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
        <footer className="pc-user">
          <span className="pc-avatar" aria-hidden="true">
            A
          </span>
          <span>
            Antonio <small>· Admin</small>
          </span>
          <button
            type="button"
            className="pc-icon-btn"
            aria-label="Abrir configurações da conta"
            onClick={() => onNavigate("settings")}
          >
            <Icon name="settings" size={15} />
          </button>
        </footer>
      </aside>
    </>
  );
}
