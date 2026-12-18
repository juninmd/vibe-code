<div align="center">

# 🚀 Vibe Code

**Controle remoto para agentes de código autônomos.**<br/>
Peça uma tarefa do celular, acompanhe o agente trabalhar e responda. Instalável como PWA.

[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-1.3+-orange?style=flat-square&logo=bun)](https://bun.sh/)
[![React](https://img.shields.io/badge/React-19-blue?style=flat-square&logo=react)](https://react.dev/)
[![Hono](https://img.shields.io/badge/Hono-5.0-red?style=flat-square)](https://hono.dev/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](#-license)

**[A experiência](#-a-experiência)** · **[Quick Start](#-quick-start)** · **[Configuração](#-configuração)** · **[Desenvolvimento](#-desenvolvimento)** · **[Troubleshooting](#-troubleshooting)**

<br/>

<img src="docs/screenshots/telas/desktop-04-conversa.png" alt="Workspace remoto: navegação por projetos e sessões, conversa central e painel de contexto" width="860" />

</div>

---

## ✨ O que é

O Vibe-Code é um **control plane de produção autônoma de código**. Ele roda agentes de
código (OpenCode por padrão, Claude Code e outros) em **git worktrees isolados**, valida o
resultado de forma determinística e entrega a mudança como branch e PR, com evidências.

A porta de entrada é o **workspace remoto** em `/`: projetos e sessões à esquerda, a conversa
com o agente no centro, e ambiente, alterações e terminal à mão. Funciona no desktop e no
celular, instala como PWA (Adicionar à tela inicial) e avisa por notificação quando o agente
faz uma pergunta ou termina o turno. Há também um **app desktop** (Tauri) e um **APK Android**
(Capacitor) que abrem o mesmo servidor.

## 🧭 A experiência

**1. Entre.** Chave de acesso, Google ou GitHub.<br/>
**2. Escolha o projeto.** Em **Adicionar projeto** aparecem todos os seus repositórios do
GitHub, com busca; o clone é preparado pelo servidor.<br/>
**3. Abra uma sessão.** Escolha projeto, branch, engine, modelo e permissões, e escreva a tarefa.
Não existe campo de título: o servidor nomeia a sessão a partir do prompt
(`<prefixo>-<slug>`, ex. `harness-fix-the-login-bug`).<br/>
**4. Acompanhe e responda.** O agente trabalha num worktree próprio; o worklog e a resposta
chegam em tempo real e você responde enquanto ele roda. Cada mensagem retoma a mesma sessão
da CLI, e **Parar** interrompe o turno.<br/>
**5. Revise.** A aba **Alterações** mostra commits e diff por arquivo; **Contexto** mostra
ambiente, sessão e arquivos em revisão; **Terminal** abre o harness nativo no mesmo worktree.
**6. Entregue.** Crie o PR a partir da sessão. O corpo do PR leva evidências
(`EVIDENCE.md` e prints do Playwright) e o push passa pelo gitleaks.

As *skills* são escolhidas pelo texto da tarefa e carregadas como plugin da sessão, com o motivo
de cada escolha visível. Não há catálogo para navegar antes de pedir uma tarefa.

### Tour

Prints reais de cada tela, no desktop (1440×900) e no celular (390×844).

| Tela | Desktop | Celular |
|---|---|---|
| **Login**<br/>Chave de acesso, Google ou GitHub | <img src="docs/screenshots/telas/desktop-01-login.png" alt="Login no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-01-login.png" alt="Login no celular" width="180" /> |
| **Nova sessão**<br/>Projeto, branch, engine, modelo e permissões | <img src="docs/screenshots/telas/desktop-02-nova-sessao.png" alt="Nova sessão no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-02-nova-sessao.png" alt="Nova sessão no celular" width="180" /> |
| **Conversa**<br/>Turnos do agente com worklog e resposta | <img src="docs/screenshots/telas/desktop-04-conversa.png" alt="Conversa no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-04-conversa.png" alt="Conversa no celular" width="180" /> |
| **Alterações**<br/>Diff por arquivo, pronto para revisar e abrir PR | <img src="docs/screenshots/telas/desktop-05-alteracoes.png" alt="Alterações no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-05-alteracoes.png" alt="Alterações no celular" width="180" /> |
| **Terminal**<br/>Terminal da sessão no worktree isolado | <img src="docs/screenshots/telas/desktop-06-terminal.png" alt="Terminal no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-06-terminal.png" alt="Terminal no celular" width="180" /> |
| **Contexto**<br/>Ambiente, sessão e arquivos em revisão | <img src="docs/screenshots/telas/desktop-07-contexto.png" alt="Contexto no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-07-contexto.png" alt="Contexto no celular" width="180" /> |
| **Skills**<br/>Biblioteca de skills, plugins e agentes | <img src="docs/screenshots/telas/desktop-08-skills.png" alt="Skills no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-08-skills.png" alt="Skills no celular" width="180" /> |
| **Provedores**<br/>Chaves e provedores customizados (LiteLLM) | <img src="docs/screenshots/telas/desktop-09-provedores.png" alt="Provedores no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-09-provedores.png" alt="Provedores no celular" width="180" /> |
| **MCP**<br/>GitHub, GitLab, Playwright e Context7 | <img src="docs/screenshots/telas/desktop-10-mcp.png" alt="MCP no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-10-mcp.png" alt="MCP no celular" width="180" /> |
| **Marketplace MCP**<br/>Servidores MCP populares instalados com um clique | <img src="docs/screenshots/telas/desktop-14-marketplace-mcp.png" alt="Marketplace MCP no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-14-marketplace-mcp.png" alt="Marketplace MCP no celular" width="180" /> |
| **Adicionar projeto**<br/>Todos os repositórios do GitHub, com busca | <img src="docs/screenshots/telas/desktop-15-adicionar-projeto.png" alt="Adicionar projeto no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-15-adicionar-projeto.png" alt="Adicionar projeto no celular" width="180" /> |
| **Quadro**<br/>Kanban de sessões por etapa | <img src="docs/screenshots/telas/desktop-11-quadro.png" alt="Quadro no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-11-quadro.png" alt="Quadro no celular" width="180" /> |
| **Terminais**<br/>Harnesses ativos e sessões de CLI | <img src="docs/screenshots/telas/desktop-12-terminais.png" alt="Terminais no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-12-terminais.png" alt="Terminais no celular" width="180" /> |
| **Navegação**<br/>Projetos e sessões na gaveta lateral | — | <img src="docs/screenshots/telas/celular-03-navegacao.png" alt="Navegação no celular" width="180" /> |
| **VS Code**<br/>code-server no worktree da sessão | <img src="docs/screenshots/telas/desktop-13-vscode.png" alt="VS Code no navegador" width="480" /> | — |

### O que tem no workspace

- **Conversa retomável:** o histórico persiste entre turnos e reinícios do servidor; um envio que falha
  preserva o rascunho. A sessão selecionada fica na URL e sobrevive ao reload.
- **Terminal de verdade:** xterm ligado ao harness (Claude Code ou OpenCode) ou a um shell, num PTY no
  worktree da sessão. Reabrir a aba reconecta, sem iniciar outro processo.
- **Modelo e effort:** os catálogos vêm da CLI instalada. Não há lista estática.
- **Quadro, Terminais e Escritório 3D:** o Quadro é um kanban com colunas derivadas do estado das
  sessões; Terminais lista os harnesses ativos e as sessões de CLI achadas em disco (OpenCode, Claude
  Code, Antigravity), somente leitura; o Escritório 3D mostra as sessões abertas numa cena three.js.
- **Skills e plugins:** importe de `owner/repo` do GitHub (fixa um commit, nada é executado na
  importação, e o recurso fica pendente até você ativar).
- **MCPs padrão em toda sessão:** GitHub e GitLab (depois de autenticar), Playwright e Context7. O
  Marketplace instala outros servidores populares.
- **Provedores customizados:** qualquer API compatível com OpenAI (bearer, header próprio ou OAuth2
  client credentials), além de LiteLLM.
- **VS Code no navegador:** um `code-server` por sessão, atrás do proxy autenticado `/vscode/<taskId>/`.
- **Lanes por label:** o quadro pode acompanhar labels de issues do GitHub/GitLab (opt-in, ver [docs/lanes.md](docs/lanes.md)).

### Atalhos

| Atalho | Ação |
|---|---|
| `⌘/Ctrl + K` | Paleta de comandos e busca de sessões |
| `⌘/Ctrl + Shift + O` | Nova sessão |
| `Alt + 1` / `2` / `3` | Conversa / Terminal / Alterações |
| `⌘/Ctrl + .` | Painel de contexto |
| `Shift + ?` | Ajuda de atalhos |

---

## 🚀 Quick Start

### Pré-requisitos

- **Bun** 1.3+ e **Git** 2.20+
- **Git Bash ou WSL no Windows** (`bun run dev` usa `bash ./scripts/dev-safe.sh`)
- Ao menos uma CLI de agente instalada na máquina do servidor: [OpenCode](https://opencode.ai)
  (padrão, `npm install -g opencode-ai`) ou [Claude Code](https://www.anthropic.com/claude-code).
  O servidor não instala CLIs.

### Instalar e rodar

```bash
git clone https://github.com/juninmd/vibe-code.git
cd vibe-code
bun install
bun run dev          # servidor (3000) + web (Vite em 5173)
```

> [!NOTE]
> `bun install --frozen-lockfile` pode falhar se o `bun.lock` estiver fora de sincronia com os
> `package.json`; use `bun install`.

Abra **http://localhost:5173** (Vite) ou **http://localhost:3000** com
`VITE_DEV_URL=http://localhost:5173` definido no `.env` (como em `.env.example`). Sem
`VITE_DEV_URL`, `/` na porta `3000` responde `404`:

- Com `VITE_DEV_URL`, `/` serve o frontend via proxy do Vite na porta `3000`.
- `/api/*` é a API e `/ws` o WebSocket em qualquer uma das portas.

Para GitHub OAuth, use a mesma origem: `VIBE_CODE_PUBLIC_URL=http://localhost:3000` e callback
`<VIBE_CODE_PUBLIC_URL>/api/auth/github/callback`. Em produção vale o domínio público.

Comandos úteis: `bun run dev:server`, `bun run dev:web`, `bun run build`, `bun run typecheck`.

### Primeira sessão

1. Entre (chave de acesso, Google ou GitHub).
2. **Configurações → Projetos → Adicionar projeto** e escolha um repositório.
3. **Nova sessão**, escolha branch, engine e modelo, descreva a tarefa e envie.
4. Acompanhe a conversa, veja as **Alterações** e crie o PR.

### 🐳 Container

A imagem inclui Bun, git, OpenCode, code-server e ferramentas de build/apoio (Node/pnpm, gh,
glab, Rust, Go, uv, gitleaks, semgrep); o Claude Code não é instalado no container (instale a CLI
no volume/ambiente se quiser usá-lo). Skills (`~/.agents`) não vêm na imagem: monte um volume.

```bash
docker build -t vibe-code:local .
docker run --rm -p 3000:3000 -e ANTHROPIC_API_KEY \
  -v vibe-code-data:/data -v vibe-code-skills:/home/vibe/.agents vibe-code:local
```

Healthchecks: `GET /health` (Docker) e `GET /api/health` (API com versão) · usuário `vibe` (uid 10001) · dados em `/data`.
Em cluster, o runner `k8s` cria um pod por usuário (ver [docs/k8s-runner.md](docs/k8s-runner.md)).

---

## 🔧 Configuração

Os dados ficam em `~/.vibe-code/` (`VIBE_CODE_DATA_DIR`): SQLite, repositórios bare (`repos/`),
worktrees das tarefas (`workspaces/`) e as dependências preparadas por repositório (`vibe-deps/`).

| Variável | Padrão |
| --- | --- |
| `PORT` | `3000` |
| `VIBE_CODE_DATA_DIR` | `~/.vibe-code` |
| `VIBE_CODE_MAX_AGENTS` | `4` |
| `VIBE_CODE_PUBLIC_URL` | origem pública usada em OAuth e links |
| `VIBE_CODE_API_KEY_ENABLED` | on; `false` recusa a chave do operador (a autenticação continua ligada) |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | login Google; exige também `GOOGLE_ALLOWED_EMAILS` ou `GOOGLE_ALLOWED_DOMAINS` |
| `GITHUB_OAUTH_CLIENT_ID` / `_SECRET` | login e conexão do GitHub (`GITHUB_ALLOWED_USERS` restringe quem entra) |
| `GITLAB_OAUTH_CLIENT_ID` / `_SECRET` | OAuth2 do GitLab MCP (ou em Configurações → MCP) |
| `VIBE_OPENCODE_TRANSPORT` | `serve` (`cli` = `opencode run`, o rollback) |
| `VIBE_OPENCODE_SERVE_POOL` / `_IDLE_MS` | on / `120000`: um `opencode serve` por worktree |
| `VIBE_AGENT_RUNNER` | `k8s` em cluster, senão `local` |
| `VIBE_SESSION_ACTIVE_WINDOW_MS` / `_IDLE_WINDOW_MS` | 15 min / 24 h: janelas de `active` e `done` dos cards de CLI |
| `VIBE_OPENCODE_SESSIONS_DIR`, `VIBE_CLAUDE_SESSIONS_DIR`, `VIBE_ANTIGRAVITY_SESSIONS_DIR` | só se a CLI guarda sessões fora do padrão (lista separada por vírgula) |
| `VIBE_VSCODE_BIN` / `VIBE_VSCODE_MAX` / `VIBE_VSCODE_IDLE_MS` | `code-server` no PATH / `3` / `1800000` |
| `VIBE_GIT_HOOK_GUARD` | on; `off` desliga o pre-push (gitleaks + testes do repo) |
| `VIBE_REQUIRE_GITLEAKS` | `1` (imagem) bloqueia o push se o gitleaks faltar |
| `VIBE_PREPUSH_TESTS` / `VIBE_PREPUSH_TEST_TIMEOUT` | on / `900` s |
| `CONTEXT7_API_KEY` | opcional, para o MCP Context7 |
| `VIBE_CODE_SESSION_NAME_PREFIX` | prefixo do nome das sessões (padrão: hostname) |

Chaves de provedores (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) e LiteLLM
(`LITELLM_BASE_URL`, `LITELLM_MASTER_KEY`) ficam em `.env.example` e em **Configurações → Modelos**.
Segredos mascarados nunca preenchem campos e novas credenciais não ficam no navegador.

### Engines

Um arquivo por engine em `packages/server/src/agents/engines/`:
OpenCode (padrão), Claude Code, Aider, Codex, Gemini, Copilot, Cursor Agent, Amp, Grok, Kimi,
Kiro, Hermes, OpenClaw, Pi e ACP. Para a conversa retomável o engine precisa honrar a retomada e
informar o id da sessão; os que não podem (como o adaptador headless do Claude Code) criam sessões
manuais que usam o terminal nativo.

### Notificações Telegram

Em **Configurações**, informe o token do bot e o `Chat ID`. As mensagens levam o link do PR, montado
a partir de `VIBE_CODE_PUBLIC_URL`.

---

## 🏗️ Arquitetura

```text
POST /api/tasks/:id/messages (ou /launch)
  → Orchestrator: worktree isolado → engine CLI (OpenCode via `opencode serve`)
  → AsyncGenerator<AgentEvent>
  → BroadcastHub (WebSocket) → conversa, worklog e alterações ao vivo
```

| Pacote | Papel |
|---|---|
| `packages/shared` | Tipos compartilhados (`Task`, `AgentRun`, protocolo WS) |
| `packages/core` | Store/hooks de workspace, queries e tipos de domínio do cliente |
| `packages/db-adapter` | Interface de adapter de banco (SQLite dev, PostgreSQL prod) |
| `packages/db-sqlite` / `packages/db-postgres` | Implementações dos adapters de banco |
| `packages/server` | Hono + Bun + SQLite: API com Zod, orquestrador, engines, terminais PTY, OAuth, MCPs, VS Code |
| `packages/web` | React 19 + Vite + Tailwind 4: `features/remote-workspace/` é a interface padrão |

Contratos do repositório: [AGENTS.md](AGENTS.md), [WORKFLOW.md](WORKFLOW.md),
[docs/repo-contract.md](docs/repo-contract.md) e [docs/glossary.md](docs/glossary.md).

## 🔐 Segurança

- **Isolamento:** cada tarefa roda no próprio git worktree; repositórios pertencem a workspaces.
- **Entrada:** todo endpoint novo valida com Zod; SQL sempre parametrizado.
- **Segredos:** os comandos de validação do repositório rodam sem os segredos do servidor, e o
  push passa pelo gitleaks (`scripts/git-hooks`).
- **Dependências:** a instalação automática só roda com lockfile, travada e sem lifecycle scripts.
- **Provedores Git:** as integrações só listam/criam repositórios e abrem ou consultam PR/MR; não há
  endpoint de deleção remota.
- **Review pipeline:** consultivo por padrão; só bloqueia com `VIBE_CODE_REVIEW_STRICT=true`.

## 🛠️ Desenvolvimento

```bash
bun run typecheck    # todos os pacotes
bun run test         # por pacote
bun run test:e2e     # Playwright (servidor isolado em :3123, Vite em :5199)
bun run lint         # biome check packages/
```

- Commits em Conventional Commits (commitlint no hook `commit-msg`); lint e formato com Biome.
- Testes de `packages/web/src/**/*.test.ts(x)` rodam com Vitest (jsdom) e os de `packages/server` com `bun test`; ambos via `bun run test`.
- Novo engine: siga `/new-engine <nome>` e implemente `AgentEngine` (`getVersion()` e stdin aberto).
- Nova migração: `/add-migration <desc>` (SQLite, com rollback documentado).
- Toda mudança para release entra no [CHANGELOG.md](CHANGELOG.md).

## 🐛 Troubleshooting

| Sintoma | O que fazer |
|---|---|
| `/` responde `404` em dev | Defina `VITE_DEV_URL=http://localhost:5173` |
| "Engine not available" | Instale a CLI na máquina do servidor e confira com `opencode --version` / `claude --version` |
| Banner "Executable not found opencode" | `npm install -g opencode-ai` |
| "Agent timed out" | Aumente `VIBE_CODE_AGENT_TIMEOUT_MS` (ex. `7200000` para 2 h) |
| "PR creation failed: 401" | Reconecte o GitHub em Configurações → Contas (escopos `repo` e `workflow`) |
| Push bloqueado pelo gitleaks | Remova o segredo do commit; com `VIBE_REQUIRE_GITLEAKS=1` o scanner precisa estar instalado |
| "Worktree path already exists" | Remova o worktree residual em `~/.vibe-code/workspaces/` |
| Agente parado há horas | Veja os logs, use **Parar** na sessão e, se preciso, `kill` no processo da CLI |

## 📚 Documentação

| Guia | Assunto |
|---|---|
| [docs/unified-remote-prototype.md](docs/unified-remote-prototype.md) | Workspace remoto: fluxos, plugins e importação de skills |
| [docs/remote-control.md](docs/remote-control.md) | Sessões remotas, nomes e PWA |
| [docs/terminal.md](docs/terminal.md) | Terminais PTY, harnesses e plugins de skills |
| [docs/k8s-runner.md](docs/k8s-runner.md) | Runner em Kubernetes |
| [docs/oauth-setup.md](docs/oauth-setup.md) | Login Google, GitHub e GitLab |
| [docs/lanes.md](docs/lanes.md) | Lanes do quadro por labels |
| [docs/homologacao-e2e.md](docs/homologacao-e2e.md) | Homologação ponta a ponta (local e cluster) |
| [docs/notifications.md](docs/notifications.md) | Notificações push no celular e no desktop |
| [docs/desktop.md](docs/desktop.md) | App desktop (Tauri 2) e instaladores |
| [docs/android.md](docs/android.md) | App Android (APK via Capacitor) |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Deploy |

## 📝 License

MIT © 2026 Vibe-Code Contributors
