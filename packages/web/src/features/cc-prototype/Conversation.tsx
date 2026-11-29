import { useState } from "react";
import { Icon } from "../remote-workspace/Icon";
import { Composer } from "./Composer";
import { backgroundTasks, type ChatEntry, changedFiles, conversation, threadReplies } from "./data";

function Entry({ entry }: { entry: ChatEntry }) {
  switch (entry.kind) {
    case "user":
      return <p className="pc-msg-user">{entry.text}</p>;
    case "work":
      return (
        <button type="button" className="pc-msg-work">
          {entry.text}
          <Icon name="chevron" size={12} />
        </button>
      );
    case "pr":
      return (
        <p className="pc-msg-pr">
          PR aberto: <span className="pc-pr-badge">#{entry.number}</span>{" "}
          <code>{entry.branch}</code> → <code>{entry.base}</code>
        </p>
      );
    default:
      return (
        <div className="pc-msg-agent">
          <p>{entry.text}</p>
          {entry.bullets ? (
            <ul>
              {entry.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </div>
      );
  }
}

export function ChatLog({ entries }: { entries: ChatEntry[] }) {
  return (
    <div className="pc-log" role="log" aria-label="Conversa">
      {entries.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static, append-only sample list.
        <Entry key={i} entry={e} />
      ))}
    </div>
  );
}

function PanelCard({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="pc-card" aria-label={title}>
      <header>
        <h3>
          {title} <Icon name="chevron" size={11} />
        </h3>
        {aside ? <span className="pc-muted">{aside}</span> : null}
      </header>
      {children}
    </section>
  );
}

export function RightPanel({ onClose }: { onClose: () => void }) {
  return (
    <aside className="pc-right" aria-label="Detalhes da sessão">
      <button
        type="button"
        className="pc-icon-btn pc-only-mobile pc-right-close"
        aria-label="Fechar detalhes"
        onClick={onClose}
      >
        <Icon name="close" size={16} />
      </button>
      <PanelCard title="Ambiente">
        <ul className="pc-kv">
          <li>
            <Icon name="cloud" size={13} /> Padrão
          </li>
          <li>
            <Icon name="folder" size={13} /> bsp-museum
          </li>
          <li>
            <Icon name="branch" size={13} /> vibe/viewer-3d
          </li>
        </ul>
      </PanelCard>
      <PanelCard title="Contexto" aside="23%">
        <meter className="pc-meter" value={23} min={0} max={100} aria-label="Contexto usado" />
      </PanelCard>
      <PanelCard title="Conectores" aside="4 conectados" />
      <PanelCard title="Alterações" aside={`${changedFiles.length} arquivos`}>
        <p className="pc-kv-line">
          <Icon name="branch" size={13} /> feat: viewer 3D de skins{" "}
          <span className="pc-muted">#4</span>
        </p>
      </PanelCard>
      <PanelCard title="Tarefas em segundo plano">
        <ul className="pc-tasks">
          {backgroundTasks.map((t) => (
            <li key={t.name} data-state={t.state}>
              <Icon name={t.state === "running" ? "refresh" : "check"} size={12} />
              <span className="pc-ellipsis">{t.name}</span>
              <span className="pc-muted">{t.time}</span>
            </li>
          ))}
        </ul>
      </PanelCard>
    </aside>
  );
}

export function ConversationScreen({
  split,
  panel,
  onClosePanel,
}: {
  split: boolean;
  panel: boolean;
  onClosePanel: () => void;
}) {
  const [entries, setEntries] = useState<ChatEntry[]>(conversation);
  return (
    <div className="pc-conversation" data-split={split} data-panel={panel}>
      <div className="pc-chat">
        <ChatLog entries={entries} />
        <Composer
          placeholder="Responda ou peça outra tarefa…"
          onSend={(text) =>
            setEntries((list) => [
              ...list,
              { kind: "user", text },
              { kind: "agent", text: "Protótipo: aqui entraria a resposta do agente." },
            ])
          }
        />
      </div>
      {split ? (
        <section className="pc-thread" aria-label="Thread">
          <header className="pc-thread-head">
            <span className="pc-muted">Threads ›</span> Job diário de melhorias
          </header>
          <ChatLog entries={threadReplies} />
          <p className="pc-resolved">
            <Icon name="check" size={13} /> Este tópico está resolvido. Envie uma mensagem para
            reabrir.
          </p>
          <Composer placeholder="Direcionar esta conversa…" />
        </section>
      ) : null}
      {panel && !split ? <RightPanel onClose={onClosePanel} /> : null}
    </div>
  );
}
