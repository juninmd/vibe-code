import { useState } from "react";
import { Icon } from "../remote-workspace/Icon";
import { Composer } from "./Composer";
import { changedFiles, diffLines, terminalLines } from "./data";

export function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [key, setKey] = useState("");
  return (
    <main className="pc-login">
      <div className="pc-login-card">
        <span className="pc-logo pc-logo-lg" aria-hidden="true" />
        <h1>Entrar no vibe remote</h1>
        <p className="pc-muted">Sessões de código na nuvem, do celular ao desktop.</p>
        <button type="button" className="pc-btn pc-btn-primary" onClick={onLogin}>
          Continuar com GitHub
        </button>
        <button type="button" className="pc-btn" onClick={onLogin}>
          Continuar com Google
        </button>
        <div className="pc-divider">ou</div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) onLogin();
          }}
        >
          <input
            type="password"
            className="pc-input"
            placeholder="Chave de acesso"
            aria-label="Chave de acesso"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button type="submit" className="pc-btn" disabled={!key.trim()}>
            Entrar com chave
          </button>
        </form>
      </div>
    </main>
  );
}

export function NewSessionScreen({ onStart }: { onStart: () => void }) {
  return (
    <div className="pc-new">
      <div className="pc-new-hero">
        <span className="pc-logo pc-logo-lg" aria-hidden="true" />
        <h1>O que vamos construir?</h1>
        <p className="pc-muted">Escolha ambiente, repositório e branch, e descreva a tarefa.</p>
      </div>
      <Composer
        placeholder="Descreva uma tarefa ou faça uma pergunta…"
        withContext
        onSend={onStart}
      />
    </div>
  );
}

export function ChangesScreen() {
  const [selected, setSelected] = useState<string>(changedFiles[1].path);
  return (
    <div className="pc-changes">
      <ul className="pc-files" aria-label="Arquivos alterados">
        {changedFiles.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              aria-pressed={f.path === selected}
              onClick={() => setSelected(f.path)}
            >
              <span className={`pc-status pc-status-${f.status}`}>{f.status}</span>
              <span className="pc-ellipsis">{f.path}</span>
              <span className="pc-add">+{f.add}</span>
              <span className="pc-del">−{f.del}</span>
            </button>
          </li>
        ))}
      </ul>
      <section className="pc-diff" aria-label={`Diff de ${selected}`}>
        <header>{selected}</header>
        <pre>
          {diffLines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static sample diff.
            <span key={i} className={`pc-diff-${l.t}`}>
              {l.t === "add" ? "+" : l.t === "del" ? "-" : " "}
              {l.s}
              {"\n"}
            </span>
          ))}
        </pre>
      </section>
    </div>
  );
}

export function TerminalScreen() {
  return (
    <section className="pc-terminal" aria-label="Terminal da sessão">
      <header>
        <span className="pc-dot pc-dot-running" /> opencode · vibe/viewer-3d
        <span className="pc-spacer" />
        <button type="button" className="pc-btn pc-btn-sm">
          <Icon name="stop" size={12} /> Parar
        </button>
      </header>
      <pre>
        {terminalLines.join("\n")}
        {"\n"}
        <span className="pc-cursor">$ </span>
      </pre>
    </section>
  );
}
