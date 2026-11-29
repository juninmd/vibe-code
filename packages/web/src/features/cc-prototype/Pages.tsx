import { useState } from "react";
import { Icon } from "../remote-workspace/Icon";
import { boardColumns, mcps, projects, providers, sessionGroups, skills, terminals } from "./data";

function Page({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pc-page">
      <header className="pc-page-head">
        <h1>{title}</h1>
        <p className="pc-muted">{subtitle}</p>
      </header>
      {children}
    </div>
  );
}

function StatusList({
  items,
}: {
  items: readonly { name: string; detail: string; ok: boolean }[];
}) {
  return (
    <ul className="pc-list">
      {items.map((p) => (
        <li key={p.name}>
          <span className={`pc-dot ${p.ok ? "pc-dot-pr" : "pc-dot-warn"}`} aria-hidden="true" />
          <span>
            <strong>{p.name}</strong>
            <small className="pc-muted">{p.detail}</small>
          </span>
          <button type="button" className="pc-btn pc-btn-sm">
            {p.ok ? "Gerenciar" : "Conectar"}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SkillsScreen() {
  const [state, setState] = useState(() => Object.fromEntries(skills.map((s) => [s.name, s.on])));
  return (
    <Page title="Skills" subtitle="Instruções que o agente carrega por tarefa.">
      <ul className="pc-grid">
        {skills.map((s) => (
          <li key={s.name} className="pc-tile">
            <header>
              <strong>{s.name}</strong>
              <span className="pc-tag">{s.scope}</span>
            </header>
            <p className="pc-muted">{s.desc}</p>
            <label className="pc-switch">
              <input
                type="checkbox"
                checked={state[s.name]}
                onChange={(e) => setState((v) => ({ ...v, [s.name]: e.target.checked }))}
              />
              {state[s.name] ? "Ativa" : "Desativada"}
            </label>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function ProvidersScreen() {
  return (
    <Page
      title="Provedores"
      subtitle="Chaves e gateways de modelos. Segredos nunca voltam para o navegador."
    >
      <StatusList items={providers} />
    </Page>
  );
}

export function McpScreen() {
  return (
    <Page title="MCP" subtitle="Servidores adicionados a cada sessão.">
      <StatusList items={mcps} />
    </Page>
  );
}

export function SettingsScreen() {
  const rows = [
    ["Harness padrão", "OpenCode"],
    ["Execução", "Local · máx. 4 agentes"],
    ["Aprovação", "Pedir antes de comandos"],
    ["Tema", "Escuro"],
    ["Acesso GitHub", "Conectado"],
  ];
  return (
    <Page title="Configurações" subtitle="Preferências do workspace.">
      <dl className="pc-settings">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              {v} <Icon name="chevron" size={12} />
            </dd>
          </div>
        ))}
      </dl>
    </Page>
  );
}

export function ProjectsScreen() {
  return (
    <Page title="Projetos" subtitle="Repositórios conectados ao workspace.">
      <ul className="pc-grid">
        {projects.map((p) => (
          <li key={p.name} className="pc-tile">
            <header>
              <Icon name="folder" size={15} /> <strong>{p.name}</strong>
            </header>
            <p className="pc-muted">{p.repo}</p>
            <small className="pc-muted">{p.sessions} sessões</small>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function SessionsScreen({ onOpen }: { onOpen: () => void }) {
  return (
    <Page title="Todas as sessões" subtitle="Agrupadas por dia.">
      {sessionGroups.map((g) => (
        <section key={g.label} className="pc-sessions-group">
          <h2 className="pc-group-label">{g.label}</h2>
          <ul className="pc-list">
            {g.items.map((s) => (
              <li key={s.id}>
                <span className={`pc-dot pc-dot-${s.state}`} aria-hidden="true" />
                <button type="button" className="pc-link" onClick={onOpen}>
                  {s.title}
                </button>
                {s.prs ? <span className="pc-tag">{s.prs} PR</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Page>
  );
}

export function BoardScreen() {
  return (
    <Page title="Quadro" subtitle="Sessões por etapa.">
      <div className="pc-board">
        {boardColumns.map((c) => (
          <section key={c.name} className="pc-column" aria-label={c.name}>
            <h2>
              {c.name} <span className="pc-muted">{c.cards.length}</span>
            </h2>
            {c.cards.map((card) => (
              <article key={card} className="pc-board-card">
                {card}
              </article>
            ))}
          </section>
        ))}
      </div>
    </Page>
  );
}

export function TerminalsScreen() {
  return (
    <Page title="Terminais" subtitle="Harnesses abertos agora.">
      <ul className="pc-grid">
        {terminals.map((t) => (
          <li key={t.name} className="pc-tile pc-term-tile">
            <header>
              <span
                className={`pc-dot ${t.state === "ativo" ? "pc-dot-running" : "pc-dot-idle"}`}
                aria-hidden="true"
              />
              <strong>{t.name}</strong>
            </header>
            <code>{t.last}</code>
            <small className="pc-muted">
              {t.engine} · {t.state}
            </small>
          </li>
        ))}
      </ul>
    </Page>
  );
}
