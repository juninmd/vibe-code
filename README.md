<div align="center">

# 🚀 Harness Remote

**Remote control for autonomous coding agents.**<br/>
Ask for a task from your phone, watch the harness work, and reply, installable as a PWA.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-1.3+-orange?style=flat-square&logo=bun)](https://bun.sh/)
[![React](https://img.shields.io/badge/React-19-blue?style=flat-square&logo=react)](https://react.dev/)
[![Hono](https://img.shields.io/badge/Hono-4.12-red?style=flat-square)](https://hono.dev/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](#-license)
[![Status](https://img.shields.io/badge/Status-Certified_Production_Ready-success?style=flat-square&logo=kubernetes)](https://vibe.antonio-code.duckdns.org/health)

**[Quick Start](#-quick-start)** · **[Configuração](#-configuração-avançada)** · **[Troubleshooting](#-troubleshooting)** · **[License](#-license)**

<br/>

<img src="docs/screenshots/telas/desktop-04-conversa.png" alt="Workspace remoto: navegação por projetos e sessões, conversa central e painel de contexto" width="860" />

</div>

> Remote control for autonomous coding agents. Ask for a task from your phone,
> watch the harness work, and reply — installable as a PWA. Under the hood it is
> the same **Autonomous Code Production Control Plane**: a kanban board, runs,
> validation, reviews and PRs, with a **unified remote workspace** as the default surface.

## Operator Note

The default interface at **`/`** is the unified remote workspace: projects,
sessions, conversational turns, harness terminal and changes share one shell.
Skills, GitHub plugins (including bulk skill imports), agents and settings open
inline. Models and effort come from the installed harness. Authentication remains
required on protected deployments. `/prototype` is an alias. The old control panel (`/legacy`) was removed; its
Board, Terminals and 3D Office live in the workspace sidebar.
See [the remote workspace guide](docs/unified-remote-prototype.md).

* Task detail terminal panel lives in [WORKFLOW.md](WORKFLOW.md) and is used for task management
* The workspace sidebar has **Quadro** (board), **Terminais** (live harnesses and CLI sessions found on disk) and **Escritório 3D**.
* Code mode doc: [docs/remote-control.md](docs/remote-control.md)
* **Remote coding workspace**: session history on the left, conversation in the center and environment/activity on the right, with searchable repositories and dynamic branch/engine/model controls. OpenCode is the default engine; follow-up messages resume the same conversation and preserve the worktree. See [remote setup and behavior](docs/remote-control.md#running-remotely).
- Cluster-safe defaults: VIBE_CODE_MAX_AGENTS=1, VIBE_CODE_INACTIVITY_MS=1200000, 3Gi memory.
- Terminal session workflow lives in WORKFLOW.md.


> **Autonomous Code Production Control Plane** — Orquestra agentes de código IA (Claude Code, Aider, OpenCode) para transformar objetivos em mudanças validadas, evidências operacionais e handoffs previsíveis entre múltiplos repositórios Git.

---

## ✨ O que é Vibe-Code?

**Vibe-Code** está evoluindo de um task manager assistido para um control plane de produção autônoma de código. O board e os painéis operacionais continuam existindo, mas deixam de ser a identidade principal do produto: o foco passa a ser objetivo, execução, validação, review, artefatos e memória.

Hoje o runtime já consegue orquestrar execuções, reviews e PRs. A direção do repositório a partir desta fase é endurecer contratos, quality gates e contexto para que o sistema consiga assumir mais trabalho útil sem babysitting constante.

Use agentes como Claude Code, Aider ou OpenCode para:

- 🗂️ **Sessões viram cards** — Sessões locais do OpenCode, Claude Code e Antigravity CLI aparecem como cards de kanban, sem precisar lançar nada pelo vibe-code
- 🎯 **Objetivos Executáveis** — Transforme objetivos em tarefas, milestones, reviews e artifacts auditáveis
- 🤖 **Automatização Inteligente** — Execute code generation, refactoring, bug fixing e docs com loops de review
- 🔄 **Multi-Repo** — Trabalhe em vários repositórios simultaneamente
- 📊 **Control Plane Operacional** — Acompanhe runtime, filas, inbox, approvals e logs em tempo real
- 🔐 **Isolamento Git** — Cada tarefa roda em seu próprio git worktree (sem contaminar branches)
- ✅ **Pipeline de Qualidade** — Review automático, commit, push, PR e evidências de validação
- 🎛️ **Engines Plugáveis** — Adicione novos agentes IA facilmente

---

## 🧭 Contratos do Repositório

O repositório agora tem uma camada explícita de contratos para humanos e agentes. A intenção é que comportamento operacional e critérios de qualidade fiquem versionados dentro do próprio repo, em vez de espalhados em prompts ad hoc.

| Artefato | Papel |
|---|---|
| `AGENTS.md` | Índice curto para navegação e regras obrigatórias |
| `WORKFLOW.md` | Contrato de workflow em modo compatível com a stack atual |
| `docs/index.md` | Mapa da documentação operacional |
| `docs/repo-contract.md` | Contrato do repositório: quality gates, boundaries e rollout |
| `docs/glossary.md` | Vocabulário comum para objetivos, runs, artifacts e memória |

Nesta release, `WORKFLOW.md` ainda convive com prompts e templates existentes. Ele serve como contrato-alvo para a migração do runtime, sem quebrar o pipeline atual.

---

## 🔁 Recursos extraídos do Multica

Esta versão incorporou recursos do projeto `multica` de forma adaptada ao stack do Vibe-Code. A extração não copia a arquitetura Next.js/Go do Multica; ela traz os conceitos que encaixam no runtime Bun/Hono/React atual.

| Recurso do Multica | Como entrou no Vibe-Code | Onde usar |
|---|---|---|
| **Runtimes gerenciados** | Novo endpoint `/api/runtimes` com visão do compute local, capacidade, engines disponíveis, workload e saúde operacional | Botão **Runtimes** na sidebar ou `Ctrl/Cmd+K` → `Runtimes` |
| **Unified runtimes** | Os engines locais agora aparecem como parte de um runtime único, com slots ativos e limite configurado por `VIBE_CODE_MAX_AGENTS` | Painel **Runtimes** |
| **Agentes como teammates** | O Vibe-Code já mantinha tarefas, execuções e engines; a extração organiza isso como capacidade operacional do runtime | Painéis **Engines**, **Runtimes** e board |
| **Sinais de saúde** | Status `healthy`, `degraded` ou `saturated` calculado por disponibilidade de engines, falhas e uso de capacidade | `/api/runtimes` e painel **Runtimes** |
| **Inbox operacional** | Novo endpoint `/api/inbox` com alertas derivados de falhas, reviews, execuções ativas, engines ausentes e runtime saturado | Botão **Inbox** na sidebar ou `Ctrl/Cmd+K` → `Inbox` |

### Painel Runtimes

O painel **Runtimes** mostra:

- host local, plataforma, CPUs, uptime e diretório de dados;
- capacidade atual: agentes ativos vs. `VIBE_CODE_MAX_AGENTS`;
- quantidade de engines disponíveis vs. cadastrados;
- workload acumulado: tarefas, execuções, falhas e última execução;
- lista de engines online/ausentes e execuções ativas por engine.

API:

```bash
GET /api/runtimes
```

Exemplo de resposta:

```json
{
  "data": [
    {
      "id": "host-win32",
      "name": "host",
      "kind": "local",
      "status": "healthy",
      "capacity": {
        "activeAgents": 1,
        "maxAgents": 4,
        "availableEngines": 3,
        "totalEngines": 5
      }
    }
  ]
}
```

### Inbox operacional

O **Inbox** é uma caixa de entrada operacional derivada do estado real do Vibe-Code. Ele não cria uma nova tabela: os itens são calculados a partir de `tasks`, `agent_runs`, engines disponíveis e capacidade do runtime.

Ele mostra:

- tarefas com falha que precisam de retry ou investigação;
- tarefas em review com PR pronto;
- tarefas em execução;
- engines configurados mas indisponíveis no runtime local;
- saturação quando todos os slots de agentes estão ocupados.

API:

```bash
GET /api/inbox
```

### Sessões de CLI como cards

As sessões que você já criou direto no terminal (OpenCode, Claude Code,
Antigravity CLI) entram no vibe-code sem import: o servidor lê o store local de
cada CLI e devolve um card por sessão. Detalhes de coluna, campos e overrides
estão em [Session Board](#session-board-sessões-de-cli-viram-cards).

API:

```bash
GET /api/sessions                       # todas as sessões, mais recentes primeiro
GET /api/sessions?source=claude-code    # filtra por CLI
GET /api/sessions?limit=50              # limita o número de cards
GET /api/sessions?refresh=true          # ignora o cache e re-escaneia o disco
```

Resposta: `{ data: { cards, sources, scannedAt } }`, onde `sources` informa,
por CLI, se o store foi encontrado e quantos cards vieram dele.

---

## 🎯 Casos de Uso

| Use Case | Descrição |
|----------|-----------|
| **Geração de Código** | Criar features novas automaticamente em múltiplos repos |
| **Refactoring em Massa** | Atualizar padrões de código simultaneamente |
| **Bug Fixes** | Resolver issues usando agentes de IA |
| **Documentação** | Gerar ou atualizar docs, READMEs automaticamente |
| **CI/CD Customizado** | Orquestrar workflows complexos com controle fino |
| **Code Review Automático** | Pipeline de review com múltiplas personas (frontend, backend, security, quality, docs) |
| **Operação Noturna** | Deixar objetivos, validações e handoffs rodando com supervisão mínima |

---

## 📦 Stack Técnico

```
vibe-code (Bun Monorepo)
├── packages/shared/        (TypeScript types kompartilhados)
├── packages/core/          (queries, realtime e providers compartilhados)
├── packages/db-adapter/    (contrato e migrações do banco)
├── packages/db-sqlite/     (adaptador SQLite)
├── packages/db-postgres/   (adaptador PostgreSQL)
├── packages/server/        (Hono + Bun + SQLite)
└── packages/web/           (React 19 + Vite + Tailwind CSS 4)
```

**Backend:**
- 🦀 **Bun** — Runtime JavaScript/TypeScript ultrarrápido
- 🌐 **Hono** — Web framework minimalista e rápido
- 📚 **SQLite** — Persistência local (WAL mode)
- 🔌 **WebSocket** — Streaming em tempo real de logs
- 🛠️ **Zod** — Validação de tipos em runtime

**Frontend:**
- ⚛️ **React 19** — UI moderna com componentes e hooks
- 🎨 **Tailwind CSS 4** — Estilização rápida e responsiva
- ⚡ **Vite** — Dev server ultrarrápido com HMR
- 🎭 **dnd-kit** — Drag-and-drop sem dependências pesadas
- 🎪 **Radix UI** — Componentes acessíveis sem estilos

---

## 🏗️ Arquitetura

### Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                         Frontend (Web)                           │
│  ┌──────────────────┐  ┌──────────────────┐                     │
│  │   Kanban Board   │  │   Task Detail    │                     │
│  │  (drag-and-drop) │  │  (live logs)     │                     │
│  └────────┬─────────┘  └────────┬─────────┘                     │
│           │                     │                                │
│           └──────────┬──────────┘                                │
│                      │                                           │
│              ┌───────▼─────────┐                                │
│              │   WebSocket     │                                │
│              │   Client        │                                │
│              └────────┬────────┘                                │
└───────────────────────┼───────────────────────────────────────┘
                        │
          ┌─────────────┼─────────────┐
          │             │             │
    ┌─────▼──────┐ ┌───▼────────┐ ┌──▼──────────────┐
    │ REST API   │ │ WebSocket  │ │ Event Stream   │
    │   (Hono)   │ │   Hub      │ │   (AsyncGen)   │
    └────┬───────┘ └───┬────────┘ └──┬──────────────┘
         │             │             │
         └─────────────┼─────────────┘
                       │
┌──────────────────────▼─────────────────────────────────────────┐
│                    Backend (Server)                             │
│                                                                 │
│  ┌────────────────────────────────────────────────────────┐   │
│  │          Orchestrator (Task Lifecycle)                 │   │
│  │  • Concurrent run management (max 4)                   │   │
│  │  • Git worktree creation/cleanup                       │   │
│  │  • Engine spawning & process management               │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐         │
│  │  Claude Code │  │    Aider     │  │   OpenCode   │         │
│  │    Engine    │  │    Engine    │  │    Engine    │         │
│  │ (CLI spawn)  │  │ (CLI spawn)  │  │ (CLI spawn)  │         │
│  └──────────────┘  └──────────────┘  └──────────────┘         │
│                                                                 │
│  ┌────────────────────────────────────────────────────────┐   │
│  │   Git Service + Worktree Manager                       │   │
│  │   • Bare clone @ ~/.vibe-code/repos/                   │   │
│  │   • Worktree @ ~/.vibe-code/workspaces/               │   │
│  └────────────────────────────────────────────────────────┘   │
│                                                                 │
│  ┌────────────────────────────────────────────────────────┐   │
│  │   SQLite Database                                       │   │
│  │   • tasks, agent_runs, agent_logs                      │   │
│  │   • repositories, schedules                            │   │
│  │   • WAL mode + Foreign Keys enabled                    │   │
│  └────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┐
```

### Fluxo de Execução (Task Launch)

```
User clicks "Launch Task"
         │
         ▼
┌──────────────────────────────┐
│ POST /api/tasks/{id}/launch  │
│ (with engine/model override) │
└──────────┬───────────────────┘
           │
           ▼
┌──────────────────────────────┐
│ Orchestrator.launch()        │
│ • Validate engine available  │
│ • Create run record (DB)     │
│ • Create git worktree        │
│ • Spawn agent process        │
│ • Set up activity monitoring │
└──────────┬───────────────────┘
           │
           ▼
     ┌─────────────────────┐
     │  AsyncGenerator     │
     │  events streaming   │
     │  • logs (stdout)    │
     │  • errors (stderr)  │
     │  • status updates   │
     └──────┬──────────────┘
            │
            ├──▶ DB persist (logs table)
            │
            ├──▶ WebSocket broadcast
            │
            └──▶ Activity timestamp update
                (for stall detection)
```

### Fluxo de Orquestração (Mermaid)

```mermaid
flowchart TD
  A[POST /api/tasks/:id/launch] --> B[Orchestrator setup<br/>worktree + run status]
  B --> C[Agent pass 1<br/>implementa requisitos]
  C --> D{Agent exit code == 0?}
  D -- nao --> Z[Run failed]
  D -- sim --> E[Final Validator pass<br/>descobre CLI nativo do repo]
  E --> F[Executa lint + test + build]
  F --> G{Passou?}
  G -- nao --> H{Tentativas restantes?}
  H -- sim --> E
  H -- nao --> Z
  G -- sim --> I[Commit changes]
  I --> J{Review pipeline habilitado?}
  J -- sim --> K[Review + autofix + docs step]
  J -- nao --> L[Push branch]
  K --> L
  L --> M[Create PR/MR]
  M --> N[Task status: review/completed]
```

---

## 🚀 Quick Start

### Pré-requisitos

- **Bun** 1.3+ ([instalar](https://bun.sh/))
- **Git** 2.20+
- **Node.js** 18+ (se você não usa Bun nativamente)
- **Git Bash ou WSL no Windows** para `bun run dev`, porque o script raiz usa `bash ./scripts/dev-safe.sh`
- **Um ou mais engines IA instalados:**
  - [Claude Code](https://www.anthropic.com/claude-code) — `claude` CLI
  - [Aider](https://aider.chat/) — `aider` CLI
  - [OpenCode](https://opencode.ai) — `opencode` CLI

### 1️⃣ Instalação

```bash
# Clone o repositório
git clone https://github.com/juninmd/vibe-code.git
cd vibe-code

# Instale dependências (Bun)
bun install

# Build para garantir que tudo compila
bun run build

# Type check
bun run typecheck
```

> [!NOTE]
> `bun install --frozen-lockfile` falha neste momento: o `bun.lock` está fora de sincronia com os `package.json`. Use `bun install` simples.

### 2️⃣ Inicie o Servidor

```bash
# Ambos server e web (recomendado; no Windows rode em Git Bash ou WSL)
bun run dev

# Apenas o servidor/API (sem frontend dev)
bun run dev:server

# Apenas o Vite frontend dev server
bun run dev:web
```

**Saída real** (trecho dos scripts `dev` de `packages/server` e `packages/web`, Windows 11, Bun 1.3.13):
```
vibe-code server running on http://localhost:3000
➜  Local:   http://localhost:5173/
```

### 3️⃣ Acesse a Interface Web

Abra seu navegador em **http://localhost:3000**

No desenvolvimento local, `3000` é a entrada única do sistema:
- `/` renderiza o frontend via Vite, usando `VITE_DEV_URL` (defina `VITE_DEV_URL=http://localhost:5173`, como em `.env.example`; sem ela, `/` responde `404 Not Found`).
- `/api/*` é a API do backend.
- `/ws` é o WebSocket da aplicação.

O endereço `http://localhost:5173` é apenas o servidor interno do Vite. Use-o só para depurar o frontend isoladamente.

Para GitHub OAuth local, use a mesma origem canônica:
- `VIBE_CODE_PUBLIC_URL=http://localhost:3000`
- GitHub OAuth callback: `http://localhost:3000/api/auth/github/callback`

Em produção, a mesma regra vale com o domínio público: abra o sistema pelo domínio definido em `VIBE_CODE_PUBLIC_URL`, e cadastre o callback `<VIBE_CODE_PUBLIC_URL>/api/auth/github/callback`.

Você verá:
- 📋 **Board View** — Uma visão operacional do pipeline (não a única superfície do produto)
- 🔧 **Sidebar** — Seletor de repositórios
- ⚙️ **Engine Status** (canto superior direito) — Mostra engines disponíveis
- 📡 **Painéis Operacionais** — Runtimes, inbox, schedules, engines e evidências por tarefa

### 4️⃣ Configure seu Primeiro Repositório

1. Clique **"+ Add Repository"** (ou botão similar)
2. **URL do Git**: Paste uma URL de repositório GitHub/GitLab
3. **Default Branch**: Geralmente `main` ou `master`
4. Clique **"Add"**

O repositório será clonado como **bare clone** em `~/.vibe-code/repos/`

### 5️⃣ Crie uma Task

1. Selecione o repositório no sidebar
2. Clique **"+ New Task"**
3. **Title**: Descrição breve (ex: "Fix login bug")
4. **Description**: Detalhes (ex: "User cannot login with special chars in password")
5. Selecione **Engine** (Claude Code, Aider, OpenCode)
6. Clique **"Create"** — task vai para "Backlog"

### 6️⃣ Lance a Task

1. Clique no card da task
2. No painel de detalhes, clique **"Launch"** (ou arraste para "In Progress")
3. Acompanhe os **logs em tempo real** na aba "Output"
4. Agent vai:
  - ✅ Criar uma branch `vibe-code/{id}/{title}`
  - 🧪 Rodar validador final no CLI do agente (lint, test, build), com retentativas automáticas
  - 🔧 Fazer commits com suas mudanças
  - 📊 Passar pelo pipeline de review (se habilitado)
  - 📝 Executar etapa final de docs (gera `docs/tasks/<task-id>.md` e atualiza README/AGENTS quando necessário)
  - 📤 Push para origin e criar PR
5. Task mostra status: **In Progress** → **Review** → **Done**

### 🐳 Rodando em Container

A imagem oficial inclui Bun, git, Claude Code CLI e OpenCode CLI prontos para uso. Skills (em `~/.agents`) **não** são embutidas na imagem — monte um volume nesse caminho e popule-o externamente conforme sua necessidade.

```bash
# Build local (não verificado nesta revisão: Docker não foi executado)
docker build -t vibe-code:local .

# Run (a chave é lida do ambiente do host, não escrita no comando)
docker run --rm \
  -p 3000:3000 \
  -e ANTHROPIC_API_KEY \
  -v vibe-code-data:/data \
  -v vibe-code-skills:/home/vibe/.agents \
  vibe-code:local
```

**Contrato do container:**

| Item | Valor |
| --- | --- |
| Porta HTTP/WS | `3000` (`/api/*`, `/ws`) |
| Healthcheck | `GET /api/health` |
| User | `vibe` (uid 10001) |
| Volume — dados | `/data` (SQLite, repos bare, worktrees) |
| Volume — skills | `/home/vibe/.agents` |
| Env obrigatória | `ANTHROPIC_API_KEY` (ou outras keys conforme engine) |
| Env opcionais | `PORT`, `VIBE_CODE_MAX_AGENTS`, `LITELLM_BASE_URL`, `LITELLM_MASTER_KEY`, `VIBE_CODE_PUBLIC_URL` |

---

## 🔧 Configuração Avançada

### Variáveis de Ambiente

Crie um `.env` na raiz (modelo em `.env.example`). Nunca versione o `.env`. Chaves e tokens aparecem só pelo nome.

| Variável | Para que serve | Padrão | Exemplo |
|---|---|---|---|
| `PORT` | Porta HTTP/WS do servidor | `3000` | `3000` |
| `VITE_DEV_URL` | Frontend Vite servido em `/` no desenvolvimento | sem padrão (obrigatória no dev) | `http://localhost:5173` |
| `VIBE_CODE_DATA_DIR` | Dados: SQLite, repos bare e worktrees | `~/.vibe-code` | `~/.vibe-code` |
| `VIBE_CODE_MAX_AGENTS` | Máximo de runs concorrentes | `4` | `1` em ambientes com pouca memória |
| `VIBE_CODE_AGENT_TIMEOUT_MS` | Timeout total de um run | `7200000` (2 h) | `10800000` |
| `VIBE_CODE_INACTIVITY_MS` | Aborta run sem nenhuma atividade | `600000` (10 min) | `1200000` |
| `VIBE_CODE_FINAL_VALIDATOR_MAX_ATTEMPTS` | Tentativas do validador final (lint/test/build) | `3` | `3` |
| `VIBE_CODE_REVIEW_ENABLED` | Liga o pipeline de review (`false` desliga) | `true` | `true` |
| `VIBE_CODE_REVIEW_STRICT` | Bloqueia o PR quando o review falha (`true` ativa) | `false` | `false` |
| `VIBE_CODE_REVIEW_AUTO_APPLY` | Aplica sugestões de frontend/backend/security/quality (`false` desliga) | `true` | `true` |
| `VIBE_CODE_DOCS_AUTO_APPLY` | Etapa final de docs antes do PR (`false` desliga) | `true` | `true` |
| `VIBE_CODE_PUBLIC_URL` | Base pública dos links em notificações e do callback OAuth | sem padrão | `https://vibe.example.com` |
| `VIBE_CODE_SESSION_NAME_PREFIX` | Prefixo dos nomes de sessão derivados do prompt | hostname da máquina | `harness` |
| `VIBE_SESSION_ACTIVE_WINDOW_MS` | Até este tempo sem atividade, a sessão é `active` | `900000` (15 min) | `900000` |
| `VIBE_SESSION_IDLE_WINDOW_MS` | Após este tempo, a sessão vira `done` | `86400000` (24 h) | `86400000` |
| `VIBE_OPENCODE_SESSIONS_DIR` | Diretório de sessões do OpenCode (lista separada por vírgula) | padrão da CLI | `~/.local/share/opencode` |
| `VIBE_CLAUDE_SESSIONS_DIR` | Diretório de sessões do Claude Code (lista separada por vírgula) | padrão da CLI | `~/.claude/projects` |
| `VIBE_ANTIGRAVITY_SESSIONS_DIR` | Diretório de sessões do Antigravity CLI (lista separada por vírgula) | padrão da CLI | `~/.antigravity/sessions` |
| `GITHUB_TOKEN` | **Secreto.** Token para criar PRs; obrigatório para PRs | sem padrão | — |
| `ANTHROPIC_API_KEY` | **Secreto.** Chave dos engines Claude (ou outras keys, conforme o engine) | sem padrão | — |
| `LITELLM_BASE_URL` | Gateway LiteLLM | `http://localhost:4000` | `http://localhost:4000` |
| `LITELLM_MASTER_KEY` | **Secreto.** Chave mestra do LiteLLM | sem padrão | — |
| `TELEGRAM_BOT_TOKEN` | **Secreto.** Token do bot de notificações (também configurável em Settings) | sem padrão | — |
| `TELEGRAM_CHAT_ID` | Chat que recebe as notificações (também configurável em Settings) | sem padrão | `-1001234567890` |

### Estrutura de Configuração Local

```
~/.vibe-code/
├── db.sqlite                                  # Database SQLite
├── repos/                                     # Bare clones
│   ├── my-repo.git/
│   ├── another-repo.git/
│   └── ...
├── workspaces/                                # Git worktrees por task
│   ├── {task-id}/
│   │   ├── .git (worktree)
│   │   └── (código do repositório)
│   └── ...
└── (logs)
```

### Engines Disponíveis

Os três engines abaixo são os principais. Os demais adaptadores ficam em `packages/server/src/agents/engines/`.

#### Claude Code
```bash
# Instale Claude Code
# Download: https://www.anthropic.com/claude-code

# Ou via Homebrew (macOS)
# brew install claude-code

# Verificar
claude --version
```

**Features:**
- ✅ Suporte completo a tools (file read/write, bash, git, etc)
- ✅ stdin aberto para interatividade
- ✅ Excelente para tasks complexas

#### Aider
```bash
# Instale via pip
pip install aider-chat

# Ou via conda
conda install -c conda-forge aider

# Verificar
aider --version
```

**Features:**
- ✅ Especial para pair programming
- ✅ Suporta múltiplos LLMs (anthropic, openai, etc)
- ✅ Diff-based editing
- ✅ Leve e rápido

#### OpenCode
```bash
# Instale via npm
npm install -g opencode-ai

# Verificar
opencode --version
```

**Features:**
- ✅ JSON structured output com `opencode run --format json`
- ✅ Suporte a MCP servers (GitHub, filesystem, etc.)
- ✅ Compatível com LiteLLM (roteamento multi-modelo)
- ✅ Configuração via `opencode.json` por workspace

**Comportamento no Vibe-Code:**
- PRs são criados automaticamente pela plataforma após o commit — `github_create_pull_request` é bloqueado no `opencode.json` gerado
- `todowrite` também é bloqueado (bug de schema com modelos que serializam arrays como string)
- Configuração injetada em `opencode.json` temporário por run, incluindo MCP GitHub com o token configurado

### 🔔 Notificações Telegram

O Vibe-Code envia notificações Telegram ao completar tasks. Configure via **Settings** na UI:

| Campo | Descrição |
|-------|-----------|
| **Bot Token** | Token do bot Telegram (`@BotFather`) |
| **Chat ID** | ID do canal ou grupo (ex: `-1001234567890`) |
| **Enabled** | Ativar/desativar notificações |

Mensagens enviadas:
- `✅ Task completed with PR` — task concluiu e abriu PR (inclui link)
- `🏁 Task completed` — task concluiu sem PR
- `✅ Merge conflicts resolved!` — task de conflict-resolution concluiu

**`VIBE_CODE_PUBLIC_URL`** controla a base URL usada nos links das notificações. Configure para a URL externa acessível (ex: `https://vibe.meudominio.com`) — internamente a API ainda usa o endereço interno do cluster.

---

## 📱 Harness Remote — code mode + PWA

Harness Remote is the mobile-first surface of the same system. It ships as an
installable PWA (Add to Home Screen) and works on desktop too.

- **Code mode (default)** — a session list and a live chat transcript. Type a
  task; the harness creates, names and launches the session, streams the agent
  output as a conversation, and lets you reply while it runs.
- **Board mode** — the full kanban board with every existing panel, filter and
  dialog.
- **No task title required** — the server derives the session name from the
  prompt (`<prefix>-<slug>`, e.g. `harness-fix-the-login-bug`). Set
  `VIBE_CODE_SESSION_NAME_PREFIX` to change the prefix.
- **Skills come by default** — code mode has no skill picker; skills are
  matched from the task text and loaded as session plugins.
- **Offline shell** — a service worker caches the app shell; `/api`, `/ws` and
  `/health` are never cached.

Icons are generated with `bun run scripts/generate-pwa-icons.ts`. Details live
in [docs/remote-control.md](docs/remote-control.md).

---

## 🎮 Interface Web — Guia Completo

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
| **Quadro**<br/>Kanban de tarefas por etapa | <img src="docs/screenshots/telas/desktop-11-quadro.png" alt="Quadro no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-11-quadro.png" alt="Quadro no celular" width="180" /> |
| **Terminais**<br/>Harnesses ativos e sessões de CLI | <img src="docs/screenshots/telas/desktop-12-terminais.png" alt="Terminais no desktop" width="480" /> | <img src="docs/screenshots/telas/celular-12-terminais.png" alt="Terminais no celular" width="180" /> |
| **Navegação**<br/>Projetos e sessões na gaveta lateral | — | <img src="docs/screenshots/telas/celular-03-navegacao.png" alt="Navegação no celular" width="180" /> |
| **VS Code**<br/>code-server no worktree da sessão | <img src="docs/screenshots/telas/desktop-13-vscode.png" alt="VS Code no navegador" width="480" /> | — |

No celular, as abas da sessão cabem sem rolar, o título fica no topo e todo controle tem alvo de toque de 44 px.

### Session Board (sessões de CLI viram cards)

Atalho `S`, ou **Sessions** na sidebar.

```
┌──────────────────────────────────────────────────────────────┐
│  ⚡ Active      │  ⏸ Idle        │  ✅ Done      │  ✖ Failed   │
├──────────────────────────────────────────────────────────────┤
│ ┌────────────┐  ┌────────────┐   ┌────────────┐              │
│ │ ◆ opencode │  │ ◆ claude   │   │ ◆ antigrav │              │
│ │ Ship board │  │ Fix login  │   │ Old run    │              │
│ │ vibe-code  │  │ api  main  │   │ web        │              │
│ │ 12 msg 2m  │  │ 4 msg  3h  │   │ 30 msg 2d  │              │
│ └────────────┘  └────────────┘   └────────────┘              │
└──────────────────────────────────────────────────────────────┘
```

O board é uma **projeção read-only**: o servidor apenas lê o diretório de
sessões de cada CLI (nada é executado nem gravado) e monta um card por sessão.

- **Coluna** — usa o estado terminal que a própria CLI registrou; se não houver,
  deriva da última atividade: ≤ 15 min → `active`, ≤ 24 h → `idle`, além disso →
  `done`. Ajustável com `VIBE_SESSION_ACTIVE_WINDOW_MS` / `VIBE_SESSION_IDLE_WINDOW_MS`.
- **Card** — só carrega o que ele mostra: título, CLI de origem, projeto, branch,
  nº de mensagens e quando foi tocado pela última vez. Transcrições, tool calls,
  custo e metadados de provider ficam no leitor e não passam pela API.
- **Clique no card** — copia o comando que retoma a sessão na CLI de origem
  (`opencode --session …`, `claude --resume …`, `antigravity --resume …`).
- **Filtros** — por CLI e por texto (título ou projeto).

Se um CLI guarda sessões fora do caminho padrão, aponte
`VIBE_OPENCODE_SESSIONS_DIR`, `VIBE_CLAUDE_SESSIONS_DIR` ou
`VIBE_ANTIGRAVITY_SESSIONS_DIR` para o diretório certo (aceita lista separada
por vírgula). O rodapé do board indica quais stores não foram encontrados.

### Kanban Board

```
┌─────────────────────────────────────────────────────────┐
│  📋 Backlog    │  ⚙️  In Progress  │  👀 Review  │  ✅ Done  │
├─────────────────────────────────────────────────────────┤
│ ┌──────────────┐ ┌──────────────┐  ┌────────────┐      │
│ │ Add new task │ │ Running task │  │ Waiting    │      │
│ │              │ │ (live logs)  │  │ for review │      │
│ └──────────────┘ └──────────────┘  └────────────┘      │
│                                                          │
│ ┌──────────────┐                                        │
│ │ Draft task   │                                        │
│ │ (ready)      │                                        │
│ └──────────────┘                                        │
└─────────────────────────────────────────────────────────┘

• Drag-and-drop entre colunas
• Clique no card para abrir painel de detalhes
• Status muda automaticamente ao lançar/completar
```

### Task Detail Panel

```
┌────────────────────────────────────────────┐
│ ✕ [Fix login validation error]             │
├────────────────────────────────────────────┤
│                                             │
│ Status: ⚙️ In Progress (2m 30s)             │
│ Engine: 🤖 Claude Code                      │
│ Branch: vibe-code/abc1def/fix-login        │
│                                             │
│ ┌──────────────────────────────────────┐  │
│ │ Description:                         │  │
│ │                                      │  │
│ │ Validate email/password on login     │  │
│ │ Add proper error messages            │  │
│ │ Support special characters           │  │
│ └──────────────────────────────────────┘  │
│                                             │
│ ┌──────────────────────────────────────┐  │
│ │ 📊 Output (Live Logs)               │  │
│ │                                      │  │
│ │ [14:45:52] Setting up workspace...  │  │
│ │ [14:46:00] Reading main.ts (284 L) │  │
│ │ [14:46:15] Thinking...               │  │
│ │ [14:46:30] ✏️ Editing src/auth.ts   │  │
│ │ [14:46:45] Running tests...          │  │
│ │ [14:47:00] ✅ Tests passed           │  │
│ │ [14:47:15] Pushing branch...         │  │
│ │ [14:47:30] 📤 PR created: #1234     │  │
│ │                                      │  │
│ │ 🔍 Search | 📋 Copy | ⊞ Fullscreen │  │
│ │                                      │  │
│ └──────────────────────────────────────┘  │
│                                             │
│ ┌──────────────────────────────────────┐  │
│ │ $ Send input to agent...             │  │
│ └──────────────────────────────────────┘  │
│                                             │
│ [Launch] [Cancel] [Retry] [Delete]        │
└────────────────────────────────────────────┘
```

Novidades operacionais do painel:

- Aba `Execution`: timeline de execução com eventos de fase, progresso e logs do agente.
- Aba `Terminal`: canal de sessão terminal para input interativo (quando habilitado por feature flag).
- Fallback legado: quando o terminal real está desabilitado, o fluxo de execução continua funcionando com o canal de logs existente.

### Atalhos de Teclado

| Atalho | Ação |
|--------|------|
| `S` | Abrir session board (OpenCode / Claude Code / Antigravity) |
| `E` | Abrir painel de engines |
| `N` | Nova task |
| `Ctrl+F` / `Cmd+F` | Buscar nos logs (quando painel aberto) |
| `Escape` | Fechar painel/modal |
| `Enter` | Enviar input para agente |

---

## 🛠️ Desenvolvimento

### Build e Test

```bash
# Type check (sem warnings)
bun run typecheck

# Lint + formatter (Biome)
bun run lint
bun run lint:fix

# Test (Vitest para web, integration tests para server)
bun run test

# Build productions
bun run build
```

### Estrutura de Diretórios

```
vibe-code/
├── packages/
│   ├── shared/src/        # types.ts, lanes.ts: tipos compartilhados
│   ├── core/src/          # queries/, realtime/, providers/, autopilots/
│   ├── db-adapter/src/    # migrations.ts, errors.ts: contrato do banco
│   ├── db-sqlite/src/     # adaptador SQLite
│   ├── db-postgres/src/   # adaptador PostgreSQL
│   │
│   ├── server/
│   │   ├── src/
│   │   │   ├── agents/
│   │   │   │   ├── engine.ts         # interface AgentEngine
│   │   │   │   ├── registry.ts       # descoberta de engines
│   │   │   │   ├── orchestrator/     # ciclo de vida da task
│   │   │   │   ├── schedule-runner.ts
│   │   │   │   └── engines/          # adaptadores (claude-code.ts, aider.ts, opencode.ts, ...)
│   │   │   ├── db/
│   │   │   │   ├── index.ts
│   │   │   │   └── schema.ts
│   │   │   ├── git/
│   │   │   │   └── git-service.ts    # gerenciamento de worktrees
│   │   │   ├── ws/
│   │   │   │   └── broadcast.ts      # hub WebSocket
│   │   │   ├── api/                  # repos.ts, tasks.ts, runs.ts, engines.ts, inbox.ts, runtimes.ts, sessions.ts
│   │   │   └── index.ts              # entry point
│   │   └── package.json
│   │
│   └── web/
│       ├── src/
│       │   ├── components/
│       │   │   ├── Board.tsx         # kanban
│       │   │   ├── TaskCard.tsx
│       │   │   ├── TaskDetail.tsx    # painel de detalhes
│       │   │   ├── AgentOutput.tsx   # visualizador de logs
│       │   │   ├── Sidebar.tsx
│       │   │   ├── EnginesPanel.tsx
│       │   │   └── ...
│       │   ├── hooks/
│       │   │   ├── useTasks.ts
│       │   │   ├── useRepos.ts
│       │   │   ├── useWebSocket.ts   # reconexão do WS
│       │   │   └── useEngines.ts
│       │   ├── api/
│       │   │   └── client.ts         # wrapper de fetch tipado
│       │   ├── App.tsx
│       │   └── main.tsx
│       └── package.json
│
├── CLAUDE.md          # Dev guide para Claude Code
├── README.md          # Este arquivo
└── package.json       # Workspace root
```

### Adicionar um Novo Engine

Use o comando `/new-engine` do Claude Code (definido em `.claude/commands/new-engine.md`):

```text
/new-engine my-ai-tool
```

Isso scaffolda:
- `packages/server/src/agents/engines/my-ai-tool.ts`
- Implementa `AgentEngine` interface
- Integra com o registry automaticamente

**Exemplo:**
```typescript
export class MyAIToolEngine implements AgentEngine {
  name = "my-ai-tool";
  displayName = "My AI Tool";

  async isAvailable(): Promise<boolean> {
    // Check if CLI installed
  }

  async getVersion(): Promise<string | null> {
    // Return version string
  }

  async *execute(
    prompt: string,
    workdir: string,
    options?: EngineOptions
  ): AsyncGenerator<AgentEvent> {
    // Spawn process, stream events
    yield { type: "log", stream: "stdout", content: "..." };
  }

  abort(runId: string): void {
    // Kill the process
  }

  sendInput(runId: string, input: string): boolean {
    // Send stdin to process
    return true;
  }
}
```

---

## 📊 Performance & Timeouts

### Timeouts e Limites

| Configuração | Padrão | Ambiente |
|---|---|---|
| Agent timeout | 2 horas | `VIBE_CODE_AGENT_TIMEOUT_MS` |
| Stall detection | 10 minutos de silêncio | `VIBE_CODE_INACTIVITY_MS` |
| Max concurrent agents | 4 | `VIBE_CODE_MAX_AGENTS` |
| Task log buffer | 500 linhas na UI | (otimização frontend) |

### Monitoramento de Atividade

Se um agente fica sem atividade (nenhum log) por **10 minutos**, vibe-code assume que ele emperrou e aborta:

```
Activity timeline:
[14:45] API called → activity reset
[14:46] Log event → activity update
[14:47] Error event → activity update
[14:57] [STALL DETECTED] 10min de silêncio → ABORT
```

Isso evita tarefas penduradas indefinidamente. Você pode customizar:

```bash
VIBE_CODE_AGENT_TIMEOUT_MS=10800000  # 3 horas
VIBE_CODE_INACTIVITY_MS=1200000      # 20 minutos sem atividade
```

---

## 🔐 Segurança

### GitHub/GitLab: rotas acessadas

As integrações com providers são somente para listar/criar repositórios e abrir/consultar PR/MR.
Não existe endpoint de deleção remota no Vibe-Code.

| Escopo | Provedor | Método | Rota/Endpoint | Finalidade |
|---|---|---|---|---|
| API interna | GitHub | GET | `/api/repos/github/list` | Listar repositórios remotos acessíveis |
| API interna | GitHub | POST | `/api/repos/github/create` | Criar repositório remoto |
| API interna | GitLab | GET | `/api/repos/gitlab/list` | Listar projetos remotos acessíveis |
| API interna | GitLab | POST | `/api/repos/gitlab/create` | Criar projeto remoto |
| API interna | GitHub | POST | `/api/settings/test/github` | Testar conexão/token do GitHub |
| API interna | GitLab | POST | `/api/settings/test/gitlab` | Testar conexão/token do GitLab |
| API externa | GitHub | GET | `https://api.github.com/user` | Obter usuário autenticado |
| API externa | GitHub | GET | `https://api.github.com/user/repos` | Listar repositórios do usuário |
| API externa | GitHub | POST | `https://api.github.com/user/repos` | Criar repositório |
| API externa | GitHub | POST | `https://api.github.com/repos/{owner}/{repo}/pulls` | Criar pull request |
| API externa | GitHub | GET | `https://api.github.com/repos/{owner}/{repo}/pulls/{number}` | Verificar status de merge do PR |
| API externa | GitLab | GET | `{gitlab_base_url}/api/v4/user` | Obter usuário autenticado |
| API externa | GitLab | GET | `{gitlab_base_url}/api/v4/projects` | Listar projetos acessíveis |
| API externa | GitLab | POST | `{gitlab_base_url}/api/v4/projects` | Criar projeto |
| API externa | GitLab | POST | `{gitlab_base_url}/api/v4/projects/{project}/merge_requests` | Criar merge request |
| API externa | GitLab | GET | `{gitlab_base_url}/api/v4/projects/{project}/merge_requests/{iid}` | Verificar status de merge do MR |

### Isolamento de Tarefas

Cada tarefa:
- ✅ Roda em seu próprio **git worktree** isolado
- ✅ Tem seu próprio **diretório de work**
- ✅ Não compartilha stdin/stdout com outras tasks
- ✅ É **terminada** após execução (cleanup automático)

### Validação de Entrada

- 🔍 **Zod schemas** em todos endpoints
- 🚫 **No SQL injection** — prepared statements sempre
- 🔐 **GitHub token** seguro (environment var, nunca in-code)

### Review Pipeline

Classes de review automático:
- 🎨 **Frontend** — accessibility, styling, performance
- 🔧 **Backend** — API design, error handling, performance
- 🔒 **Security** — injection, auth, sensitive data
- ✅ **Quality** — coverage, logging, complexity

---

## ⚠️ Limitações conhecidas

- O session board é somente leitura: lê o store de cada CLI, não executa nem grava nada e não mostra transcrição no card.
- O servidor não instala CLIs de engines. Cada engine precisa estar instalado na máquina que roda o servidor.
- A imagem de container não inclui skills. Monte `~/.agents` como volume (ver [Rodando em Container](#-rodando-em-container)).

> [!WARNING]
> Sem `GITHUB_TOKEN`, o vibe-code não cria PRs automaticamente.

## 🐛 Troubleshooting

### "Engine not available"

```bash
# Verifique que o engine está instalado
claude --version
aider --version
opencode --version

# Se não estiver instalado:
# Claude Code: https://www.anthropic.com/claude-code
# Aider: pip install aider-chat
# OpenCode: npm install -g opencode-ai
```

### "Agent timed out after X minutes"

Aumentar timeout:
```bash
VIBE_CODE_AGENT_TIMEOUT_MS=7200000 bun run dev:server  # 2 horas
```

### "PR creation failed: 401 Unauthorized"

```bash
# Verifique GitHub token
echo $GITHUB_TOKEN

# Regenere em: https://github.com/settings/tokens
# Permissões necessárias: repo (full), workflow
```

### "Worktree path already exists"

```bash
# Limpar worktrees residuais
rm -rf ~/.vibe-code/workspaces/*

# Ou limpar tudo (cuidado!)
rm -rf ~/.vibe-code
```

### "Agent keeps saying 'Still running...' for hours"

Agent pode estar travado. Verifique:

1. **Logs** — Há alguma mensagem recente?
2. **Kill process manualmente:**
   ```bash
   ps aux | grep -i opencode
   kill -9 <PID>
   ```

3. Clique **"Cancel"** no painel de task
4. A tarefa vai para **"Backlog"** ou **"Failed"**

---

## 🤝 Contribuindo

### Setup para Desenvolvimento

```bash
# Clone e instale
git clone https://github.com/juninmd/vibe-code.git
cd vibe-code
bun install

# Crie uma branch
git checkout -b feat/sua-feature

# Faça suas mudanças
# Execute tests/lint
bun run test
bun run lint:fix

# Commit com conventional commits
git commit -m "feat: adicionar suporte a novo engine"

# Push e abra PR
git push origin feat/sua-feature
```

### Convenções

- ✅ **Commits**: `feat:`, `fix:`, `chore:`, `docs:`
- ✅ **Branches**: `feat/name`, `fix/bug-name`
- ✅ **Tests**: Adicione testes para novas features
- ✅ **Types**: Sempre use TypeScript (sem `any`)
- ✅ **Validação mínima**: `bun run lint`, `bun run typecheck`, `bun run test`, `bun run build`
- ✅ **Contrato do repo**: consulte `WORKFLOW.md` e `docs/repo-contract.md` antes de alterar o pipeline

---

## 📚 Recursos & Documentação

| Recurso | Link |
|---------|------|
| **[AGENTS.md](AGENTS.md)** | Índice curto de navegação para humanos e agentes |
| **[WORKFLOW.md](WORKFLOW.md)** | Contrato-alvo de workflow em compatibilidade |
| **[docs/index.md](docs/index.md)** | Mapa da documentação operacional |
| **[docs/repo-contract.md](docs/repo-contract.md)** | Quality gates, boundaries e rollout |
| **[docs/glossary.md](docs/glossary.md)** | Vocabulário comum do control plane |
| **[docs/remote-control.md](docs/remote-control.md)** | Code mode, PWA e execução remota |
| **[docs/terminal.md](docs/terminal.md)** | Terminal de tasks |
| **[docs/lanes.md](docs/lanes.md)** | Lanes do board e labels de issues |
| **[docs/android.md](docs/android.md)** | App Android |
| **[DEPLOYMENT.md](DEPLOYMENT.md)** | Deploy do Harness Remote |
| **[SECURITY.md](SECURITY.md)** | Política de segurança e reporte de vulnerabilidades |
| **[CHANGELOG.md](CHANGELOG.md)** | Histórico de versões |
| **[ROADMAP.md](ROADMAP.md)** | Roadmap de integrações |
| **[CLAUDE.md](CLAUDE.md)** | Dev guide para contribuidores |
| **Community** | Discussões via GitHub Issues |
| **Bugs** | Report via GitHub Issues |

---

## 📝 License

MIT © 2026 Vibe-Code Contributors

---

## 🙌 Agradecimentos

- 🦀 [Bun](https://bun.sh/) — Runtime ultrarrápido
- 🌐 [Hono](https://hono.dev/) — Web framework minimalista
- ⚛️ [React](https://react.dev/) — UI library
- 🤖 [Anthropic](https://anthropic.com/) — Claude models
- 🛠️ [OpenAI](https://openai.com/) — GPT models
- 🧠 [Aider](https://aider.chat/) — Pair programming AI

---

**Feito com ❤️ por devs que amam automação e IA**

*Last updated: 2026-10-23*
