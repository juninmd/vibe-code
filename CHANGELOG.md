# Changelog

## Unreleased

- **Segurança:** labels de repositório respeitam o workspace (listar, criar, editar e remover) e tasks só aceitam labels do próprio repositório.
- Docs: README alinhado ao código atual (badges TypeScript 7/Hono 5, entrypoint Vite em 5173 vs `VITE_DEV_URL`, imagem sem Claude Code, healthchecks `/health` + `/api/health`, pacotes de banco/core e comando dos testes web); seletor de permissões do agente em Configurações deixa de usar `<label>` envolvendo um componente customizado (aviso de acessibilidade do Biome).
- Desempenho do web: só o CSS dos oito componentes do sonido em uso entra no bundle (CSS do primeiro carregamento 87,7 KB -> 28,9 KB gzip); terminal (xterm), Terminais e Gestão carregam sob demanda (JS para abrir o workspace 302,7 KB -> 201,3 KB gzip); a lista de sessões deixa de re-renderizar todas as linhas a cada mudança (seleção numa lista de 300: 32 ms -> 3 ms no jsdom).
- Visual: lista, fila, diff e quadro no piso de 13px, sem rótulos em caixa alta espaçada e sem `!important`; botões finos com 44px em tela de toque; erro de servidor no login em uma frase com Tentar de novo ao lado; cor da barra do navegador igual ao fundo do workspace.

- Dependências: atualiza todas as bibliotecas do workspace para as versões estáveis mais recentes (TypeScript 7, Hono 5, AI SDK 7, OpenRouter provider 3, nanoid 6, croner 11, dotenv 18, Vitest 5, jsdom 31, jest-dom 8, lint-staged 17, Biome 2.6, Vite 8.4, React 19.3) e o `Cargo.lock` do desktop. Capacitor fica no 7.x até a migração do projeto Android.
- Imagem Docker: o runtime copia só as dependências de produção (novo estágio `prod-deps`), sem vite, vitest, biome e typescript. O `node_modules` cai de 491MB para 127MB.
- Unifica as paletas clara e escura do login e do workspace, com foco visual na sessão, na aba ativa e no arquivo em revisão.
- Preserva o texto do OpenCode quando o evento final chega sem uma cópia da resposta, evita reabrir partes concluídas e filtra mensagens do usuário pelo papel informado no protocolo.

## Unreleased (UX: 13 melhorias comparadas com t3code e Orca)

- **Fila:** ⌥↑ edita a última mensagem enfileirada; ⌘/Ctrl+⇧+Enter para o turno
  e envia a fila agora. Uma mensagem que o servidor recusa (409) deixa de ser
  reenviada em laço: fica na fila até outro turno ou mudança da fila.
- **Colar sem foco** leva o texto ao compositor.
- **Sem internet** aparece na hora e se distingue de queda do servidor.
- **Celular:** o app encolhe pelo `visualViewport` e o compositor fica acima do
  teclado virtual.
- **Teclado e leitor de tela:** link "Pular para a conversa"; ↑/↓/Home/End na
  lista de sessões; diálogo ⇧? com os atalhos da fila, da lista e do diff.
- **Revisão:** `v` marca o arquivo como visto e avança; `u` vai ao próximo não
  visto. Contraste do +N do arquivo selecionado corrigido no tema claro.
- **Barra lateral** redimensionável (200–420px; arrasto, setas, Home/duplo
  clique restauram), salva no navegador.
- **Performance:** turnos fora da tela usam `content-visibility: auto`
  (layout de 671 mensagens: 45,7 ms → 4 ms); Alterações e Gestão carregam sob
  demanda (chunk `RemoteWorkspace` −7,7% gzip).

## Unreleased (composer chip shows the session model)

- **Celular:** o chip do compositor mostrava "Modelo padrão" numa sessão que já
  tinha modelo definido — o rótulo ignorava `selected.model`. Agora a ordem é
  override do próximo turno → modelo da sessão → rascunho, com o id curto
  (`deepseek-v4.1-flash`). Regra extraída para `composer/modelLabel.ts` com teste.

## Unreleased (session UI: phone toolbar, tables, new-file diffs)

- **Diff de arquivo novo não fica mais em branco:** o patch de arquivo não
  rastreado vinha sem cabeçalho `@@`, e o renderizador só desenhava linhas
  dentro de um hunk — a aba Alterações mostrava o arquivo e um painel vazio.
  O servidor agora emite `@@ -0,0 +1,N @@` e o parser aceita patch sem hunk.
- **Nome do arquivo no diff:** as três partes da linha (status, nome, +/−)
  dividiam o espaço em três colunas iguais e `NOTES.md` virava `NOTE...`; só o
  nome cresce.
- **Tabelas Markdown no celular:** o rótulo não quebra mais no meio
  ("Alterad/o") e a tabela rola na horizontal.
- **Toolbar da sessão no celular:** as três abas (Conversa, Terminal,
  Alterações) ficam numa linha própria e as ações (VS Code, Criar PR,
  arquivar) na de baixo; o texto de estado sai da barra (já está no Contexto).
- **Diff no celular:** quebra de linha vem ligada por padrão; a escolha manual
  continua valendo.
- `scripts/ui-shots.ts` captura as superfícies da sessão para revisão de UI.

## Unreleased (fix: push keys are server state)

- **Incidente em produção:** com login OAuth configurado (`isPerUserMode`), o
  serviço de push gerava o par VAPID no boot e tentava gravá-lo em `settings`
  sem conta atuando; `scopedSettings` recusava e o processo entrava em
  `CrashLoopBackOff` (`"push_vapid_public" needs a signed-in account`). As
  chaves VAPID agora são estado do servidor (`SERVER_STATE`), e uma falha ao
  persistir não derruba mais o processo — o par fica em memória e um aviso é
  registrado. Testes cobrem os dois caminhos.

## Unreleased (performance: first load and transfer)

- **Primeira carga 66% menor (gzip):** o entry preload caiu de ~1 653 kB crus /
  418 kB gzip para ~570 kB crus / **142 kB gzip**. `three` (578 kB), `@xterm`
  (340 kB) e a pilha de Markdown (147 kB) saíram do chunk compartilhado e agora
  carregam só na superfície que os usa.
- **gzip no servidor:** assets de texto acima de 1 kB são comprimidos sob
  `Accept-Encoding: gzip`, com cache limitado por caminho+mtime+tamanho e
  `Vary: Accept-Encoding`. Antes o servidor entregava tudo cru
  (`vendor-react.js`: 178 708 → 56 652 bytes).

## Unreleased (desktop app)

- **App desktop (Tauri 2)** em `desktop/`: janela nativa que carrega o mesmo
  workspace do PWA, sem segundo backend. Endereço por `VIBE_DESKTOP_URL`,
  `desktop.json` no diretório de configuração do app, ou o padrão embutido; sem
  endereço válido abre uma página de ajuda em vez de tela em branco. Bundle de
  poucos MB (WebView do sistema), permissões só `core:default`. Scripts
  `desktop:dev`, `desktop:build` e `desktop:icons` na raiz. Ver
  `docs/desktop.md`.
- **Ícone do app** gerado dos PNGs do PWA (`scripts/generate-desktop-icon.ts`).

## Unreleased (push notifications, install and update UX)

- **Notificações push:** o PWA avisa quando o agente faz uma pergunta, pede
  aprovação, termina ou falha o turno — com o app fechado. O servidor gera o par
  VAPID no primeiro boot, guarda uma assinatura por dispositivo e conta
  (`push_subscriptions`), cifra o payload com aes128gcm (RFC 8291) e assina com
  VAPID (RFC 8292). Assinatura expirada (404/410) é removida; eventos repetidos
  da mesma sessão são colapsados por 15 s. UI em **Configurações → Notificações**
  com ativar, testar e desativar por dispositivo. Ver `docs/notifications.md`.
- **Atualização do app na tela:** quando um build novo é instalado, uma barra
  oferece **Atualizar** em vez de esperar a próxima visita.
- **Instalação:** o convite de instalação do PWA aparece uma vez e pode ser
  dispensado; o manifest ganhou capturas (desktop e celular) e
  `launch_handler: navigate-existing` para reusar a aba aberta.
- O service worker trata `push` e `notificationclick` (foca a aba existente e
  abre `/?session=<id>`) e aceita `SKIP_WAITING` da página.

## Unreleased (OpenCode doctor)

- **Diagnóstico do OpenCode em Settings → Modelos:** um cartão novo mostra o que o
  servidor vai usar no próximo turno e por que ele falharia: binário e geração
  (1.x/2.x), transporte (`serve` ou `cli`), fontes de credencial (chave Go,
  `auth login`, LiteLLM, provedores customizados) e o catálogo real (total,
  modelos da assinatura Go e do gateway). `GET /api/engines/opencode/doctor`
  devolve o relatório em JSON, sem nunca incluir chaves. O catálogo autenticado
  conta como credencial: o OpenCode 2 guarda o login no próprio banco, não em
  `auth.json`.

## Unreleased (repo hygiene, Windows build)

- The web app compiles on case-insensitive filesystems (Windows/macOS): the
  composer and context-meter helpers no longer collide with their components
  (`messageQueueState.ts`, `promptStashStore.ts`, `contextMeterMath.ts`).
  `bun run typecheck` was red on Windows before this change.
- Removed dead root files: the stale code analysis, milestone summary, roadmap,
  references/inspirations notes (local paths), the pnpm lockfile/workspace file
  next to `bun.lock`, and three shell scripts that duplicated package scripts and
  wrote output files into the repo. The still-relevant upstream references and
  open candidates live in `docs/upstream.md`.

## Unreleased (name, icons, OpenCode hardening)

- One app name, **Vibe Code**, in the UI, page title, PWA manifest, service worker, Capacitor/Android labels, login, block page and docs. Android package ids are unchanged.
- One icon: the Android launcher and the in-app logo now use the same tile as the PWA icon and favicon (`scripts/generate-pwa-icons.ts`).
- A permission request nobody answers is refused after 30 minutes (like questions), freeing the run slot.
- k8s runner pods also get `OPENCODE_PASSWORD` (OpenCode 2.x) and a 5 s termination grace.

## [Unreleased]

### Integração OpenCode e melhorias de UI/UX absorvidas do T3 Code

- **OpenCode lifecycle e protocolo:** ledger atômico em disco (`opencode-serve/ledger.ts`) para colher `opencode serve` órfãos no startup sem risco de reuso de PID; probe v1/v2 (`/api/info` e `/global/health`) com `OPENCODE_PASSWORD` para v2; leitor SSE `O(n)` sem vazamento no abort (`opencode-serve/sse.ts`); retry automático de `SQLITE_BUSY` no boot e `closePools()` no `SIGINT`/`SIGTERM`.
- **OpenCode 1.15.x, normalização e watchdog:** normalização do envelope XML de `read` e arquivos de `apply_patch`, humanização de erros `<none>`/HTML de provedores, suporte a tools `running`, `reasoning` e `step-start`/`step-finish` com deduplicação por `part.id`, truncamento seguro de pares substitutos UTF-16 e correção do *known issue #1* (sinais de atividade em `live_text`, `usage`, `cost` e `tool_result` no watchdog).
- **OpenCode serve interativo e streaming:** suporte a `message.part.delta`, emissão imediata de `tool_use` ao iniciar `running`, `/compact` nativo (`session.summarize`), despacho de slash commands (`command.list` → `session.command`), abort recursivo de subagentes (`session.children`), validação de `#variant` via catálogo, timeout de stream silencioso (45 s), leitor SSE `O(n)` por padrão e reconciliação de permissões/perguntas no reconnect SSE.
- **Timeline, WorkLog e Markdown:** inspetor rico no `WorkLog` (entrada JSON, saída rolável com truncamento e cópia, duração e `exitCode`), `ReasoningBlock` colapsável com Markdown, `CollapsibleUserMessage` para prompts longos, `TurnMinimap` com navegação entre turnos, memoização de blocos Markdown no streaming, tint de blocos `diff`, cópia de tabelas em TSV/Markdown/CSV, proteção de intenção no scroll-follow e spinners antes do texto em aprovações e rewind.
- **Composer, modelos e contexto:** `ModelPicker` com favoritos persistidos e coluna de esforço acoplada com `EffortGlyph`, `ContextMeter` com popover de breakdown/cache/custo + marcadores de 80%/90% + ação `/compact`, `PromptStash` (`Alt+S`), menu de triggers `@`/`/` sensível ao cursor e fila de mensagens com colapso > 3 e edição não-destrutiva.
- **Diff review, sidebar e paleta de comandos:** árvore compacta de diretórios no diff, modo Split lado a lado com comentários inline, quebra de linha, ocultar testes/gerados, busca no diff e resumo por tipo; aviso inline "Desfazer arquivamento" na sidebar sem deslocamento de layout, shift-guard anti-clique acidental, confirmação auto-desarmável em 3 s para exclusão em massa, dicas `1–9` ao segurar `Alt`, prefixo `>` para ações e rebaixamento da sessão ativa na paleta de comandos, e guarda de modais/terminal nos atalhos globais.

### Segurança: isolamento de workspace no terminal e no VS Code

- O socket `/ws` resolve o workspace pela sessão (não pelo `workspaceId` da query) e aplica `enforceTaskAccess` antes de assinar uma task ou anexar um terminal; um id de task de outro workspace é recusado.
- `POST/DELETE /api/vscode/tasks/:id` passam pela mesma checagem de ownership das rotas de task.

### Timing e causa de falha por run

- `run_phases` registra cada transição de fase com duração; `GET /api/runs/:id/phases` expõe a linha do tempo.
- `agent_runs.failure_code` classifica timeout, stall, cancelamento, falha de validação, install, image pull e scheduling — a UI pode dizer o que corrigir em vez de repetir "Failed".

### Ambiente de dependências rastreável

- Nova tabela `environments`: identidade, status, proveniência (imagem base, lockfile, gerenciador e versão), caminho no PVC, último uso e vínculo com a run (`agent_runs.environment_id`).
- A chave do ambiente agora é uma tupla (repositório, imagem base, conteúdo do lockfile, versão do gerenciador), gravada em `environment.json`; diretórios antigos keyed só por lockfile são adotados uma vez.
- Cada run registra o ambiente de onde partiu e `GET /api/runs/:id/environment` expõe isso; instalação que falha não promove um ambiente incompleto.
- Reaper de ambientes no boot e a cada 6 h: `stale` após 14 dias, `pruned` após 30, mantendo 3 versões por família de lockfile e protegendo runs ativas e sessões abertas; só apaga caminhos dentro de `vibe-deps/` no data dir. `VIBE_ENV_GC_DRY_RUN=true` simula.

### Segurança: bootstrap de repositórios

- **Segurança:** os comandos de validação do repositório (`package.json`/`WORKFLOW.md`) rodam sem os segredos do servidor (`GITHUB_OAUTH_CLIENT_SECRET`, `VIBE_CODE_API_KEY`, `VIBE_CODE_CREDENTIAL_KEY`), como o baseline já fazia.
- A instalação automática só roda com lockfile, em modo travado e sem lifecycle scripts: `bun install --frozen-lockfile`, `pnpm install --frozen-lockfile --ignore-scripts` e `npm ci --ignore-scripts`. Sem lockfile, o agente instala explicitamente quando decidir.
- Removidos os setup/teardown scripts automáticos de `.superset/config.json` e `.vibe-code/config.json`: um repositório clonado não executa mais shell antes do agente.
- `.vibe-code/` e `node_modules/` são temporários e ficam fora do Git (`info/exclude`; `commitAll` também tira `.vibe-code` do índice).
- O primeiro run de um repositório instala as dependências e guarda o `node_modules` preparado no PVC, sob o repositório bare (`repos/<repo>.git/vibe-deps/<lockfile>-<hash>`), junto com o cache de downloads. Worktrees seguintes com o mesmo lockfile reutilizam esse ambiente; monorepos usam só o cache, porque os links de workspace apontariam para outro checkout.

### Servidor OpenCode compartilhado por worktree

- Os turnos de uma mesma worktree reaproveitam um único `opencode serve` (chave: worktree, binário
  e ambiente); o último turno arma um TTL ocioso (`VIBE_OPENCODE_SERVE_IDLE_MS`, padrão 120 s) e
  um servidor que morreu é recriado no turno seguinte.
- Perguntas e permissões de sessões de outros turnos no mesmo servidor são ignoradas; só valem as
  da sessão do turno e de seus subagentes.
- Rollback: `VIBE_OPENCODE_SERVE_POOL=off` volta a um servidor por turno.

### Excluir projetos e fim da demonstração

- Configurações → Projetos exclui agrupamentos (repositórios e sessões ficam) e repositórios
  (sessões e histórico daqui são apagados; nada muda no provedor Git), sempre com confirmação.
- **Segurança:** `DELETE /api/repos/:id` agora exige acesso ao workspace do repositório.
- Removida a demonstração interativa (`?demo=1`, seleção de origem das sessões, terminal e
  escritório 3D simulados).

### Added
- **Medidor de contexto e erros do provedor (OpenCode)**: a conversa mostra quanto da janela do modelo está em uso depois de cada passo ("Contexto 42,3 mil / 200 mil · 21%", em alerta a partir de 80%). O servidor soma prompt, cache e resposta do último passo e busca a janela do modelo no OpenCode; sem ela, mostra só os tokens. O valor não é gravado: um cliente que abre a sessão durante o turno recebe o último. Falhas e novas tentativas do provedor agora dizem se é falta de crédito (402) ou limite de uso (429, cota), em vez do texto cru.
- **Perguntas do agente e plano (OpenCode)**: quando o agente faz uma pergunta no meio do turno, a conversa mostra um cartão com as opções (uma ou várias, com resposta livre quando permitida) e o turno continua com a sua resposta; antes a pergunta era recusada sozinha. "Pular" recusa a pergunta como antes. Só conversas respondem: execuções autônomas seguem recusando para o agente prosseguir. `GET /api/tasks/:id/questions` e `POST /api/tasks/:id/questions/:questionId` (`{answers}` ou `{skip:true}`, validados contra as opções). A lista de todos do agente aparece como "Plano do agente", lida das chamadas `todowrite` já gravadas.
- **Texto e raciocínio ao vivo (OpenCode)**: a resposta e o raciocínio do agente aparecem enquanto são escritos, em vez de só quando o trecho termina. O servidor manda o trecho inteiro até ali (`agent_live_text`), agrupado a cada 50 ms por trecho; uma mensagem perdida se corrige na seguinte. Nada disso é gravado: o texto final continua indo para o log uma vez, e a conversa só mostra o trecho ao vivo até o log trazer o mesmo texto. O polling de 1 s continua como rede de segurança.
- **Chamadas de ferramenta tipadas e persistidas**: cada chamada de uma run vira uma linha em `run_tool_items` (tipo, status, entrada, saída limitada a 8 000 caracteres com segredos mascarados, exit code), atualizada do início ao resultado e fechada como interrompida se a run termina antes. `GET /api/runs/:id/tool-items?after=&limit=` lista por cursor. O work log da conversa usa o status real (comando com exit≠0, chamada interrompida) em vez de depender do texto do log; runs antigas seguem o parser de texto.
### Added
- **Seletor de modelos com busca**: o dropdown de modelo do composer, do terminal e das configurações abre um campo de pesquisa, filtra por provedor, nome ou id (aceita mais de um termo, como `go glm`), agrupa por provedor e navega por teclado (↑/↓/Enter/Esc), com ação para atualizar o catálogo do harness. Modelos do OpenCode Go aparecem no topo, com o custo de cada opção visível: `opencode-go` é assinatura, `opencode` sem `-free` gasta créditos Zen e `litellm` é o gateway.
- **PR pedido na conversa**: escrever "abra um PR" em uma sessão conversacional autoriza e publica o PR automaticamente ao fim do turno (commit, push e abertura/atualização), sem exigir um segundo clique. O botão Criar PR continua disponível e as duas chamadas são serializadas para não empurrar a mesma branch duas vezes.

### Fixed
- **Token GitHub expirado**: `/api/auth/me` valida o token da sessão contra o GitHub (cache de 5 min); em 401 a sessão é encerrada e a tela volta ao login. Operações git de leitura (fetch/ls-remote) tentam de novo sem o header inválido, então repositórios públicos continuam funcionando; repositórios privados mostram "GitHub rejected the stored token (expired or revoked). Sign in again."
- **Agente isolado em pod próprio**: `VIBE_AGENT_RUNNER=k8s` com um pod por tarefa, que monta só o worktree, o repositório bare e a sessão OpenCode — nunca o banco do servidor. Role/RoleBinding restritos a pods e secrets do namespace e NetworkPolicies (só o servidor alcança `:4096`; egress limitado a DNS, internet e LiteLLM, sem cluster/LAN/metadata).
- **Pod do servidor endurecido**: `runAsNonRoot`, `runAsUser/Group 10001`, `seccompProfile: RuntimeDefault`, `allowPrivilegeEscalation: false` e `capabilities.drop: ALL`.
- **Tokens OAuth cifrados em repouso**: `auth_sessions.access_token` passa a ser selado com AES-256-GCM (`VIBE_CODE_CREDENTIAL_KEY`); a cópia em `account_identities` deixa de ser gravada e linhas antigas são migradas no boot.
- **Chave OpenCode Go por conta**: a chave em texto puro de `settings` é migrada para a credencial cifrada do dono do workspace e o catálogo de modelos usa a chave da conta que fez a requisição; o token GitHub legado em `settings` é removido no boot quando OAuth está configurado.
- **CSP e rate limit**: `Content-Security-Policy`/`Permissions-Policy` em produção e limite de 60 tentativas/5 min por IP nas rotas de login GitHub/Google.
- **Imagem**: `apt-get upgrade` no estágio de runtime para puxar correções de segurança do Debian no build.
- **ArgoCD**: `exec.enabled=false` (sem exec em pods pela UI); o admin segue exigindo login.
- **CORS fechado por padrão**: o servidor não reflete mais qualquer `Origin`. Só a `VIBE_CODE_PUBLIC_URL`, origens explícitas em `VIBE_CODE_CORS_ORIGINS` e as portas locais de dev recebem `Access-Control-Allow-Origin`; um site desconhecido não lê resposta autenticada.
- **Chave de credenciais fora do agente**: `VIBE_CODE_CREDENTIAL_KEY`/`_KEYS` não são mais herdadas pelo processo do agente, que poderia decifrar as credenciais por conta gravadas no banco.
- **Transportes do git**: `GIT_ALLOW_PROTOCOL` fixa https/http/ssh/git/file nos comandos do servidor; URLs de repositório fornecidas pelo usuário não alcançam `ext::` (execução de comando).
- **Deploy controlado pelo ArgoCD**: a produção do namespace `vibe-code` agora é uma Application do root-app (`juninmd/app-charts`, path `vibe-code`), com `prune` e `selfHeal`; um `ImageUpdater` acompanha o digest de `:latest` e o merge no `main` vira rollout sem `kubectl rollout restart`. O `infrastructure/k8s/vibe-code.yaml` do repo passa a ser cópia de referência.
- **Modelos que não podem rodar**: o catálogo deixa de oferecer `litellm/*` quando o gateway não tem chave. Antes a opção aparecia e o turno morria com "LiteLLM model selected but the gateway has no API key"; com a chave configurada, a lista continua igual.
- **Runner do deploy**: o manifesto roda o OpenCode no próprio pod (`VIBE_AGENT_RUNNER=local`). O cluster não tem namespace de runner, PVC de runner nem RBAC, e o padrão in-cluster fazia todo turno falhar com "Runner Kubernetes indisponível" antes de chegar ao agente.
- **Catálogo de modelos do OpenCode**: `/api/model` pode responder vazio enquanto o servidor do OpenCode carrega os provedores, o que deixava o seletor sem modelos (inclusive `opencode-go/…`). O catálogo agora tenta novamente e cai para `opencode models`, aceita `modelID` do payload V2 e remove duplicatas.
- **OpenCode (serve)**: recusar uma aprovação envia ao agente uma nota para não repetir o pedido, em vez de parar a run inteira; uma resposta que não chega ao OpenCode encerra o turno com erro em vez de deixá-lo esperando para sempre; estouro de contexto deixa o OpenCode compactar e seguir; parar uma run conta como parada (130), não como falha; comando com exit diferente de zero aparece como falha; ferramentas em andamento são fechadas como interrompidas quando o turno termina antes; o `opencode serve` é encerrado com todo o grupo de processos.

### Security
- **OpenCode não lê `.env`**: runs sem supervisão negam `*.env` e `*.env.*` (com supervisão, pedem aprovação); `*.env.example` continua liberado.

### Changed (breaking com login configurado)
- **Configurações e credenciais por usuário**: cada chave e preferência pertence à conta e é gravada cifrada (exige `VIBE_CODE_CREDENTIAL_KEY`). Não há valor global: o que já estava salvo é ignorado e precisa ser cadastrado de novo. Chaves de provedores em variáveis de ambiente são removidas no boot. Limites de agentes, runner, caminho de skills, auto sweep e flags de segurança vêm só do deploy. A chave de operador não lê nem grava configurações. Sem OAuth (uso local), nada muda.

### Security
- **Token do GitHub por usuário**: com login GitHub configurado, não há token compartilhado nem fallback para `GITHUB_TOKEN`. Cada requisição usa a sessão da própria conta; runs e verificadores em segundo plano usam a sessão ativa do dono do workspace. Após logout ou expiração ficam sem GitHub. PAT em Settings e o fluxo "conectar GitHub" deixam de valer nesse modo; o token antigo é apagado no boot. Repositórios sem workspace com dono não recebem token. Sem OAuth (uso local), nada muda.
- **Login por chave de operador desligável**: `VIBE_CODE_API_KEY_ENABLED=false` recusa a chave na API e no WebSocket e esconde o campo na tela de acesso. A autenticação continua ligada, mesmo sem OAuth configurado. O manifesto k8s passa a desligar a chave.

### Changed
- **Configurações por ação**: a tela virou uma lista lateral (Começar, Contas, Modelos, Marketplace MCP, MCPs conectados, Agentes, Projetos, Interface), uma seção por vez; o JSON de MCP ficou em "Avançado". Links antigos (`github`, `providers`, `harness`, `general`) continuam abrindo a seção certa.
- **Onde os agentes rodam não é mais configurável**: no cluster é sempre pod por usuário; fora dele, no servidor. A aba Execução e o `PUT /api/settings/runner` saíram; os limites dos pods vêm só de `VIBE_K8S_*`. Rollback: `VIBE_AGENT_RUNNER=local`.

### Added
- **Marketplace MCP**: Filesystem, PostgreSQL, Slack, Sentry, Notion, Chrome DevTools, Brave Search, Firecrawl, Exa, Memory e Sequential Thinking com versão fixada, instalados em um clique no `mcp_servers` do usuário (GitHub, GitLab, Playwright e Context7 seguem como padrão).

### Changed
- **Layout do workspace**: a barra lateral agrupa as sessões por dia (Hoje, Ontem, datas), com ícone de PR e estado em cada linha. O painel de contexto virou uma pilha de cartões (Ambiente, Sessão, Conectores, Alterações e Tarefas em segundo plano), e o cartão Conectores lê os MCPs conectados no servidor. O tema escuro ficou em cinza neutro com destaque menta, e a marca ganhou um ícone próprio. Skills e plugins abrem em "Personalização" na navegação.

### Tests
- **Histórico de prompts**: teste de integração verifica que dois envios em conversas diferentes persistem no navegador quando as respostas chegam fora da ordem de envio.

### Fixed
- **Projetos do mesmo repositório**: trocar de projeto mantém o rascunho e o envio de cada destino separados, sem abrir automaticamente uma sessão criada no destino anterior. O projeto padrão continua usando o rascunho salvo por repositório.
- **Envios em conversas diferentes**: um envio ou cancelamento em andamento bloqueia apenas o composer da sessão correspondente. O histórico mantém os prompts enviados mesmo quando duas conversas concluem envios em paralelo.
- **Modelo e engine do próximo turno**: um envio concluído em outra sessão deixa intactas as escolhas feitas na conversa atual.
- **Navegação durante a criação de sessões**: abrir outra conversa enquanto uma sessão é criada mantém a seleção e evita que um erro da criação apareça na conversa escolhida.
- **Composição de texto na conversa**: as setas do teclado ficam disponíveis para escolher candidatos do método de entrada (IME) enquanto há composição em andamento.
- **Histórico de prompts**: navegar por mensagens anteriores preserva o rascunho da sessão. Trocar de sessão encerra a navegação e mostra o rascunho da sessão selecionada.
- **Combinações de teclado do workspace**: atalhos com Ctrl ou ⌘ exigem apenas o modificador da plataforma. Pressionar os dois juntos deixa a combinação disponível para o sistema.
- **Atalhos do workspace**: a paleta e os demais atalhos globais ignoram teclas já tratadas por outro controle, eventos durante a composição de texto e repetições ao manter uma tecla pressionada.
- **Ações no terminal durante quedas**: teclas e ações do terminal pendentes de envio são descartadas quando o WebSocket está desconectado, evitando que atinjam uma sessão depois da reconexão.
- **Linhas repetidas na execução ao vivo**: o terminal preserva ocorrências repetidas no mesmo instante e elimina apenas a sobreposição entre o histórico e o fluxo ao vivo.
- **Rascunhos da conversa**: o workspace recupera rascunhos válidos mesmo quando o armazenamento local contém entradas em formato inválido. Histórico de prompts em formato inválido começa vazio.
- **Reconexão do terminal**: o WebSocket reinscreve apenas as sessões ainda ativas, uma vez por conexão. Trocar de sessão enquanto a conexão cai evita reabrir a inscrição anterior.
- **Importação remota de skills/plugins públicos (`juninmd/skills`)**: `GitHubPluginCatalog` baixa arquivos de repositórios públicos diretamente de `raw.githubusercontent.com/<repo>/<commit>/<path>` sem consumir a cota de 60 req/h da API REST `/contents` (evitando erro 403 ao importar catálogos com centenas de arquivos), faz fallback anônimo em 401 para repositórios públicos quando o token salvo está expirado e aceita URLs `http(s)://(www.)github.com/...`.
- **Polimento de UX em Configurações, MCP, cabeçalho e botão de PR**: badge "Configurada" exibido ao lado de cada credencial de LLM salva (`anthropic`, `openai`, `gemini`, `opencodeGo`, `litellm`); aviso de token do GitHub MCP exibido apenas quando o GitHub ainda não está conectado; bloco de token/OAuth2 do GitLab posicionado dentro da seção `GitLab MCP`; botão `Alternar painel de contexto` ocultado nas telas de gestão/Configurações sem painel de contexto; estado `publishing` do botão de PR isolado por sessão para não vazar ao trocar ou criar sessão.
- **Publicação de PR, erros por sessão e catálogo LiteLLM**: timeout de `POST /api/tasks/:id/pull-request` e `retry-pr` ampliado para 300s (evitando aborto aos 30s durante `pre-push`), erros de envio/publicação limpos ao trocar de sessão e modelos não-chat (`embed`, `tts`, `whisper`, `rerank`) filtrados da lista do LiteLLM.
- **Sessão conversacional instantânea e UX inspirada no T3 Code**: `runBaselineCheck` não bloqueia mais sessões remotas interativas (`remote-session`) por 3+ min antes do primeiro turno; conversa ganhou cronômetro ao vivo no card de execução, faixa compacta de resumo de diff clicável acima do composer (`N arquivos alterados +X -Y`), chips de modelo/branch/PR no cabeçalho da sessão e trilha vertical com cores por tipo no WorkLog.
- **Workspace UI/UX e fluxo de PR (homologação live)**: rótulos explícitos (`Base` e `PR →`) e quebra responsiva no rodapé do composer (desktop e mobile); badge `⌘ K` sem corte na busca da sidebar; truncamento de branch longa no painel de contexto sem deslocar os demais campos; cartões do Quadro usando `sessionTitle`; aviso de MCP filtrando provedores em uso e dispensável; gradiente do Command Palette alinhado aos tokens `--rw-*`.
- **Worktree sem `.git` e sweep k8s**: `/api/tasks/:id/diff`, `/api/tasks/:id/diff/file` e `POST /api/tasks/:id/pull-request` validam `.git` antes de rodar comandos git (evitando 500/502 em diretórios órfãos); `AgentRunner`/`PodPool` só executam varredura de pods órfãos quando o runner `k8s` está ativo ou há pods rastreados, eliminando spam de 403 nos logs em modo local.

### Changed
- **Visualização de evidências em modal no workspace**: clicar em uma miniatura ou arquivo na faixa "Evidências" agora abre um modal no próprio app (`rw-dialog`) em vez de uma nova aba, com cabeçalho (nome, tamanho em KB, botão "Baixar" e fechar), visualização completa de imagens, prévia em `<pre>` rolável para arquivos de texto (`.md`, `.json`, `.log`, `.txt`, `text/*`) com estados de carregamento/erro e ação de download para binários, fechando por `Escape`, botão ou clique no fundo.
- **Conversa do workspace (inspirada no T3 Code)**: cada prompt e as respostas seguintes viram um turno, com autor, hora relativa (`title` com a hora completa) e cópia da mensagem ou da resposta; blocos de código ganham barra com a linguagem e "Copiar", e o markdown cobre listas, tabelas, citações e links externos. O work log mostra cada ferramenta como linha expansível com estado (executando, concluído, falhou) e o comando completo sob demanda. O composer fica ancorado no rodapé, cresce com o texto, mostra `Enter`/`Shift+Enter`, envio pendente e Parar; a conversa segue o fim enquanto você está nele, mantém a âncora ao redimensionar e troca para "Novo conteúdo" quando você rolou para cima. Estados vazio, erro do harness e erro de carregamento também foram refeitos.
- **Adding a repository**: "Adicionar projeto" in the sidebar, the project area and ⌘K opens a dialog that lists your GitHub repositories (search, one click to activate) or takes any Git URL, follows the clone and opens a session in the new project. "Nova sessão" opens it when there is no project yet instead of being disabled.
- **Settings**: tabs grouped (primeiros passos, contas e acesso, projetos, agentes, preferências), a "Começar" checklist (GitHub, LLM key, project) shown first when connected to the server, "Provedores" renamed to "Chaves de LLM" with readable provider names, and hints where a field or MCP depends on another screen.
- **Terminais and Escritório 3D** list the app's own sessions that are running or waiting for you (remote conversations have no PTY or CLI session file, so they were missing).
- **E2E**: server/web ports and screenshots are configurable (`VIBE_E2E_SERVER_PORT`, `VIBE_E2E_WEB_PORT`, `VIBE_E2E_SCREENSHOT`).
- **Web on the Sonido design system**: `packages/web` now installs `@juninmd/sonido@^2.2.1` and imports its stylesheet at the entry. Buttons, the settings tabs, count/category pills, empty states, loading skeletons, the busy spinner, keycaps and the ⌘K palette come from the design system; the app keeps its props, ARIA and `filterCommands`. `data-theme` is shared with Sonido (the GitHub palette maps to Sonido's dark tokens) and the only extra CSS is a documented layout bridge. Before/after screenshots and the mapping live in `docs/sonido-migration/`.
- **Mobile workspace**: phone top bar shows the session title with a status dot, session tabs fit on one row, settings tabs scroll in one row and every touch control is 44 px. README tour now has fresh desktop and phone screenshots of every screen (`docs/screenshots/telas/`).

### Removed
- **Legacy panel (`/legacy`)**: the old control plane and everything only it used (96 web modules, their unit tests, the board/code-mode/first-run e2e specs, `@dnd-kit/*`, `@tanstack/react-virtual`, `ansi-to-html`, `diff2html` and the web-level `zustand`). `/legacy` now opens the workspace. The terminal and lanes e2e specs drive the workspace instead.

### Added
- **Arquivar e restaurar sessões + topbar enxuta**: ações de arquivar sessão na sidebar, toolbar da conversa, tabela *Todas as sessões* (com filtro `Ativas` / `Arquivadas` e botão `Restaurar`) e Command Palette; botões redundantes (*Skills*, *Plugins remotos*, *Agentes*) removidos do rodapé lateral e *Configurações*, *Sair* + avatar/nome do usuário movidos para a topbar ao lado do seletor de tema, liberando mais espaço para a lista de projetos.
- **Execução ao vivo na aba Terminal da sessão**: a aba `Terminal` agora exibe um streaming em tempo real (`Execução ao vivo`) dos logs e comandos da sessão conversacional via WebSocket (`agent_log`, `agent_logs_batch`, `agent_tool_use`, `agent_tool_result`) com carga inicial de `/api/runs/:id/logs` e fallback por polling quando desconectado, badge de estado (`Ao vivo` / `Concluído`), controle `Seguir saída` (auto-scroll) e botão de cópia. Um alternador segmentado (`Execução ao vivo` | `Terminal interativo`) mantém o PTY interativo acessível e alterna automaticamente quando já há um PTY ativo.
- **Projetos e branches no composer (issue #262)**: ao abrir uma sessão, o composer lista os projetos do workspace que contêm o repositório escolhido (o mesmo repo pode estar em vários) e duas branches independentes — a inicial (worktree) e a alvo do PR. A sessão envia `projectId`, `startBranch` e `prTargetBranch`; `api.projects`/`api.credentials` no cliente web.
- **Rotinas com "Abrir PR ao final" (issue #262)**: `task_schedules.open_pr` e o campo `openPr` em `PUT /api/tasks/:id/schedule` (editar o cron sem enviar preserva o valor). Com o toggle ligado, a ocorrência registra um grant `routine_toggle` antes do push e o consome ao publicar; desligado, o executor não faz push nem abre PR, mesmo que o agente tenha sugerido. Ver `docs/automation.md`.
- **Migração de ownership com dry run (issue #262)**: `scripts/migrate-ownership.ts` recebe um mapa explícito `workspace -> conta`, reporta `unmapped_workspace`, `unknown_account`, `workspace_conflict`, `orphan_repository`, `orphan_task` e só aplica quando não há pendência. O apply grava o dono, cria/liga o projeto inicial (`proj-<repoId>`) e aponta as tarefas para ele; é idempotente (segunda execução aplica zero). `--json` para automação e código de saída `2` quando bloqueado. Ver `docs/ownership-migration.md`.
- **Artefatos por sessão com retenção e cota (issue #262)**: arquivos do workspace (prints, relatórios) são copiados para uma raiz dedicada (`VIBE_CODE_ARTIFACTS_DIR`, padrão `<data>/artifacts`) e registrados com tamanho, MIME, sha256 e validade. Serving autenticado por tarefa em `GET /api/tasks/:id/artifacts/:artifactId/file`: PNG/JPEG/GIF/WebP inline, o resto como anexo, `realpath` bloqueia `..` e symlinks, arquivo expirado responde 410. Limites padrão: 25 MiB por arquivo, 30 dias de retenção, 1 GiB por conta (todos configuráveis), com varredura de expirados no boot e a cada hora. `POST /api/tasks/:id/artifacts` registra um caminho do worktree e `POST /api/tasks/:id/artifacts/upload` aceita bytes; a captura de frontend do agente entra automaticamente na biblioteca. A conversa mostra a faixa "Evidências" com miniaturas e download.
- **Grant de publicação de PR (issue #262)**: `pr_grants` registra conta, origem (`explicit_command`, `api_request`, `routine_toggle`), turno, repositório, branch da sessão e branch alvo antes do push. Só um pedido explícito cria o grant: "abra um PR"/"create a pull request" passam, perguntas ("posso abrir um PR?"), possibilidade ("talvez"), negação e descrição ("o agente deve abrir um PR") não. Cancelar a sessão revoga os grants pendentes; o publish sem grant responde 403 `no_grant`. Antes de criar, reconcilia PR existente por repo/head/base e reusa a URL (retry não duplica); o grant é consumido na publicação.
- **Projetos com vários repositórios e par de branches por sessão (issue #262)**: `projects` + `project_repositories` (o mesmo repositório pode estar em vários projetos), API `/api/projects` com CRUD e vínculo de repositórios, e repositórios legados migrados para um projeto inicial no boot. A sessão grava `projectId`, `startBranch` e `prTargetBranch`; a worktree parte de `startBranch` e o PR usa `prTargetBranch` como base, independentes entre si.
- **Credencial OpenCode Go por conta (issue #262)**: `account_credentials` cifrada com AES-256-GCM, nonce único por gravação, tag de autenticação e `account + tipo + versão` como dados autenticados. Chaves vêm de `VIBE_CODE_CREDENTIAL_KEY`/`_KEYS` (rotação lê versões antigas e regrava na atual). `GET/PUT/DELETE /api/credentials` devolve apenas estado de conexão; a execução usa a chave da conta dona do workspace e falha com erro redigido quando a credencial não abre.
- Sessions: Playwright and Context7 MCPs by default; pre-push guard (gitleaks + repo tests) for agent and server pushes; PRs carry the agent's EVIDENCE.md and screenshots; image ships glab, hadolint, Chromium and pinned gitleaks.
- **Sign in with Google**: "Entrar com Google" on the login screen (OpenID Connect with PKCE). Off until `GOOGLE_OAUTH_CLIENT_ID/SECRET` and an allowlist (`GOOGLE_ALLOWED_EMAILS` and/or `GOOGLE_ALLOWED_DOMAINS`) are set; only verified emails pass. A Google session never overwrites the GitHub token the agents use.
- **Contas e login por e-mail (issue #262)**: cada pessoa tem uma conta interna; GitHub e Google entram como identidades com `provider + subject` estável e a sessão carrega o `accountId`. O login OAuth só passa com e-mail verificado na lista `VIBE_CODE_ALLOWED_EMAILS` (trim + lowercase; lista vazia bloqueia todo login). O GitHub usa `/user/emails` e recusa e-mail não verificado. Vinculação de um segundo provedor é explícita (`GET /api/auth/link/:provider/start`, com state de uso único ligado à conta e recusa de identidade já pertencente a outra conta) - e-mails iguais nunca fundem contas. Workspaces pertencem à conta (`workspaces.owner_account_id`): listar/abrir um workspace de outra conta retorna 403/404, e a revogação da allowlist invalida as sessões no próximo request e no boot. Sessões antigas sem conta são descartadas.
- **Custom model providers for OpenCode** (Settings → Provedores → Provedores customizados): any OpenAI-compatible gateway (a LiteLLM behind its own auth, vLLM, Ollama, an internal proxy) with bearer key, custom header (`x-litellm-api-key`, `Authorization: Basic …`), OAuth2 client credentials or no auth, plus extra headers. Models show as `<id>/<model>`; secrets stay on the server and reach OpenCode as `{env:…}` references. `GET/PUT/DELETE /api/providers/custom/:id`, `POST …/:id/test`.
- **VS Code in the browser per session**: a "VS Code" button opens the session's worktree in code-server (new tab). Each session gets a loopback instance behind the authenticated proxy `/vscode/<taskId>/` (one-time ticket, then an httpOnly cookie scoped to that path); idle instances stop after 30 min, at most 3 run. The image ships code-server 4.145.2.
- **Default MCPs with sign-in**: every run gets the GitHub MCP and the GitLab MCP (`@zereight/mcp-gitlab`, pinned) once authenticated. Settings → MCP shows their state, "Autenticar com GitHub" (OAuth, without changing who is logged in), GitLab by personal access token on any instance URL (on-prem) or by OAuth2 + PKCE when an application is configured (tokens refresh before each run). New sessions show a prompt while a default MCP still lacks credentials. `/api/integrations/*`.
- **Bounded, per-user runner pods**: each runner pod gets an ephemeral-storage limit ("Limite de disco temporário", 10Gi) and is labelled with a hash of its owner's workspace; "Pods por usuário ao mesmo tempo" (2) caps each user, freeing their oldest idle pod first and refusing a new task only when all of theirs are mid-turn. Pods reuse the server's cached image (`IfNotPresent`), reach the server's node through the scheduler (node affinity instead of `nodeName`, so a full node leaves them Pending and the start error says why), and their OpenCode session store is deleted with the task's worktree. The k3s manifest enforces Pod Security `restricted` on the namespace (server pod hardened to match), adds a ResourceQuota and LimitRange, and an egress NetworkPolicy that limits runners to DNS and the public internet. A manual kind workflow exercises the pool against a real API server. See `docs/k8s-runner.md`.
- **Full toolbox in the default image** (server and runner pods): git, curl, wget, jq, make, ripgrep, gh, Node 22 with npm/pnpm/yarn, bun, python3/pip, uv, Docker CLI with buildx/compose (client only), gcloud/bq/gsutil, Go, Rust/cargo, Java (headless JDK), Ruby, and the reviewer's scanners (gitleaks, trivy, semgrep, trufflehog). Go, uv and semgrep are pinned via build args; trufflehog comes from its pinned image (3.100.0) and gitleaks from its latest release. The tool layers add about 5 GB to the image.
- **Agents open PRs from their runner pod**: the image now ships the GitHub CLI, and with "Agente abre PRs de dentro do pod" (Settings → Execução, on by default) the pod gets the signed-in user's GitHub token (`GH_TOKEN` + git auth header, in the pod's Secret), so the agent can `git push` and `gh pr create` as that user. Off keeps every GitHub credential on the server.
- **Board, terminals and 3D office in the workspace**: the sidebar gains Quadro (lanes by status; drag a card or use "Mover para", and moving to Em execução launches the agent), Terminais (live harnesses with a screen preview, plus CLI sessions found on disk that open as a resuming terminal) and Escritório 3D (lazy-loaded). "Todas as sessões" groups by project, status or engine.
- **One Kubernetes pod per task**, chosen in Settings → Execução (no restart): OpenCode turns run in a short-lived `opencode serve` pod that mounts only the task's worktree, reuses it across turns and is deleted after the configured minutes (15 by default) without a turn; the next turn resumes the same session in a fresh pod. Diff, checkpoints and "Criar PR" stay on the server; the GitHub token reaches the pod only while "Agente abre PRs de dentro do pod" is on (the default). "Dentro do servidor" (default) keeps agents inside the server pod. Image, PVCs, pull secret, idle time, lifetime and CPU/memory are edited there too (`GET/PUT /api/settings/runner`); `VIBE_K8S_*` env vars only seed the defaults. The k3s manifest adds the ServiceAccount, a namespace-scoped Role and a NetworkPolicy. See `docs/k8s-runner.md`.
- **Light theme for the workspace and login**: a warm light palette (every text color at 4.5:1 or better), switched from the sun/moon button in the top bar or "Usar tema claro/escuro" in ⌘K. Without a saved choice the app now follows the system's light/dark setting, including the advanced panel. The workspace stylesheet no longer hard-codes colors outside its token block; the dark palette shifted a few near-identical shades onto shared tokens.
- **Rewind a conversation to a turn**: "Voltar até aqui" under any follow-up undoes that turn and the ones after it. The workspace files go back to how they were before it (edits, new files and staged changes; uncommitted work from earlier turns stays), the turns leave the conversation, and the message returns to the composer to edit and resend; the next turn starts a fresh agent session with the remaining transcript. Every conversational turn records a checkpoint commit through a scratch index (`refs/vibe/checkpoints/*`, the branch and the user's index untouched). Refused when commits were made after that point. `POST /api/tasks/:id/rewind`; new nullable `agent_runs.checkpoint` and `rewound_at` columns.
- **Switch engine mid-conversation**: in an open session, pick another resumable engine next to the model and the next turn hands the conversation over. The new engine starts its own session in the same workspace with the opening request and the prose of the last 20 turns, a divider marks the takeover, and each reply names the engine that wrote it. `POST /api/tasks/:id/messages` accepts `engine`; switching clears the previous engine's model. The model picker no longer queries a catalog for engines that have none.
- **Approval mode for OpenCode sessions**: pick "Pedir aprovação" next to the model (new session or the next turn of an open one) and edits, commands, web fetches and paths outside the workspace pause on a card with the target and the proposed diff: Permitir, Sempre nesta sessão or Recusar. A refusal shows in the work log as yours, not as an error. Sessions you are not looking at notify you like a finished turn, and waiting for you never trips the inactivity watchdog. Built on `opencode serve` permission requests (`GET/POST /api/tasks/:id/approvals`), stored as the `supervised` task tag.

### Security
- Bumped `zod` to 4.6.7 (fixed in 4.6.6), `vite` in `packages/web` to 8.1.7 (fixed in 8.1.6) and `vitest`/`@vitest/coverage-v8` to ^4.1.12, and refreshed transitive deps within their ranges (hono, undici, js-yaml, fast-uri, source-map-js), so the Dependabot security job no longer fails. `pnpm-lock.yaml` was regenerated: it had a duplicated key and pnpm could not parse it.

### Fixed
- The web app failed to load on case-insensitive file systems (Windows, macOS): `WorkLog.tsx` and `workLog.ts` collided. The helper is now `workEntries.ts`.
- Signing in with GitHub now lets the agent push and open PRs as you: the OAuth token reaches server-side `git clone/fetch/push` (private repos included) and the agent's terminal/engine as `GH_TOKEN`/`GITHUB_TOKEN` plus a git `extraheader` for github.com, kept out of remote URLs and argv. Before, only the API PR call used it and `git push` had no credentials.
- Session lists no longer show "60m ago" or "24h ago" near the hour/day boundary; they roll over to "1h ago" and "1d ago".
- Stopping an OpenCode turn over `opencode serve` no longer crashes the server (an SDK abort left an unhandled `AbortError`).

### Changed
- GitLab API calls authenticate with `Authorization: Bearer` (works for personal access and OAuth tokens) instead of `PRIVATE-TOKEN`.
- **OpenCode over `opencode serve`**: turns now drive a per-turn `opencode serve` (loopback, random password) through `@opencode-ai/sdk` instead of parsing `opencode run`. Same logs, work log, costs and session resume; Stop aborts the OpenCode session; a retry that needs the operator (exhausted free tier) fails the turn with its message instead of hanging. Tool labels now show OpenCode's `filePath`. Roll back with `VIBE_OPENCODE_TRANSPORT=cli`. This is the base for approvals, rewind and mid-thread switches.
- **Refreshed screens**: the login now matches the workspace (GitHub first, API key as the alternative, inline error with the field marked invalid) and lives in `features/auth/`. A new session names its project and branch and offers three starting prompts on the server too. On phones the hero is shorter and the engine/model/effort row scrolls from the start instead of clipping. Prose, emphasis and review colors are tokens shared by login and workspace.
- **Publish button follows the session state**: "Criar PR" is disabled with a reason when the branch has no changes or the agent is mid-turn, shows how many files will go out, and becomes a secondary "Atualizar PR" once the PR exists. The Changes tab and the button share one diff query.

### Added
- **Know when a session finishes**: when a session stops working you get nothing if you are looking at it, an in-app notice with "Abrir" if the app is in front, or a browser notification if it is in the background (opt in from the palette). Unseen sessions get a dot in the sidebar and a count in the tab title. Reopening the app never notifies about old runs.
- **Composer recall and drafts**: ↑/↓ on the first/last line walks through your last 50 sent prompts and back to the unsent draft; each session's draft survives a reload (30 most recent kept in this browser only). The field grows with its content up to 40% of the screen.
- **Command palette and shortcuts**: ⌘K/Ctrl+K opens one registry of actions, pages and sessions with accent-insensitive search and ↑ ↓ Enter. Global shortcuts: new session (⌘⇧O), tabs (⌥1–3), context panel (⌘.), and `?` lists them. Plain-key shortcuts never fire while typing.
- **Work log in the conversation**: tool calls the OpenCode engine reports (read, edit, search, command) no longer run into the agent's prose. Each run of calls becomes a collapsible card with a per-kind summary, results and failed commands in red; it stays open while the agent works. A "jump to latest" button appears when you scroll up.
- **Rules from T3 Code and Paseo**: `AGENTS.md` §6 adds hazards for agents working on their own host, the every-surface checklist, a design rulebook and test/doc discipline; `docs/t3-paseo-port.md` tracks what was ported, from where and under which license.
- **Remote workspace completion**: recover the Claude Code Remote inspired layout, discover resumable session engines from the server, preserve the Android setup and 3D Office integration, and expose the previous panel through the navigation. Legacy GitHub skill installation rejects unsafe metadata names before writing files.
- **Unified remote workspace**: promote the unified UI to the authenticated app entrypoint, with conversational OpenCode turns, real branch/model/effort selection, inline project/GitHub/provider/MCP/harness settings, skills and agent templates. The terminal reuses the chat's exact OpenCode session; changes include committed, dirty and untracked files in preserved idle workspaces. The advanced panel remains available at `/legacy`.
- **Remote instruction plugins**: discover GitHub catalogs and import complete skill folders pinned to a commit, stage/review/activate/remove them, or import all unique skills with progress, per-item results, preservation of existing imports and interruption between items. Registry mutations are serialized; pinned metadata is cached per credential, and quota errors explain how to retry.
- **Conversational remote workspace**: Code mode now has searchable session history, a focused transcript, searchable repository selection, dynamic branch/engine/model controls (OpenCode by default), and an environment/background activity panel, responsive to phones. The existing grid remains under Session overview.
- **Remote session turns**: `POST /api/tasks/:id/messages` resumes the same CLI session and preserves its worktree and uncommitted files. Conversational tasks stay outside automatic retry/backlog loops and startup cleanup. User replies persist and stream; failed sends retain the draft. Completion of a turn does not imply deterministic validation or automatically publish changes.
- **Terminals: external CLI sessions are detected and incorporated**: the Terminals view now merges the app's own agent terminals with the sessions operators start **outside** vibe-code. Two stale readers were the reason nothing showed up: the OpenCode reader only understood the legacy per-file JSON store (OpenCode v2 writes SQLite, so it found **0** sessions), and Antigravity was never pointed at the `agy` CLI store. Both now work — OpenCode reads `opencode.db` (`session_v2`, read-only so the CLI keeps writing), and Antigravity reads `~/.gemini/antigravity-cli/history.jsonl`, grouped one card per conversation (`conversationId` wins over any per-line message id). A new strip in the Terminals view lists them; opening one starts a **fresh** terminal in the session's own directory that resumes it (`opencode --session`, `claude --resume`, `agy --conversation`) via `POST /api/sessions/:source/:sessionId/terminal`, capped at 12 concurrent terminals. The app never takes over a PTY it did not spawn.
- **Live terminals listing (`GET /api/terminal`)**: one request now returns every running agent terminal — task, run, engine, worktree (`cwd`), skill names, size and a **plain-text preview of the last rendered screen lines** (`TerminalSessionService.preview()`). The route filters sessions to the requester's workspace, so an operator never sees another's worktrees. Groundwork for the unified **Terminals** view (new `TerminalLiveSession` shared type, `api.terminal.list`); `useTerminals` polls it with screen previews.
- **Live now session grid (code mode)**: the session list is now a card grid mirroring the reference dashboard — a title with the live count and connection state, **Status / Project / Executor** filter chips with per-option counts, a **Group by** control (project, status or executor), a "N of M" counter and a search box. Each card shows the repo/branch, the session title, a context preview and a footer with the agent state, engine and timing, plus a dismiss action (which also stops a running session). Responsive: one column on phones, up to three on desktop. Replaces the old `SessionList` rows.
- **Agents panel**: a new sidebar surface that consumes the previously-unused `GET /api/agent-templates` (the built-in JSON templates under `packages/server/src/agents/templates`). It lists the specialised agents as searchable, category-filtered cards and opens a detail view with the rendered instructions and the bundled skills (name, description, source). New shared `AgentTemplate` / `AgentTemplateSkillRef` types and `api.agentTemplates`.
- **Harness Remote — code mode + PWA**: a mobile-first remote-control surface. The header switches between **Code** (default) and **Board**; the choice is persisted. Code mode shows a session list and a live chat transcript: type a task, the harness creates and launches the session, streams the agent output as a conversation (stdout grouped, stderr as errors, system lines as chips, ANSI stripped, Markdown rendered) and lets you reply while it runs (`agent_input`). The app is installable: `manifest.webmanifest`, a service worker (network-first shell, cache-first hashed assets, never caches `/api`/`/ws`), generated icons and an install banner. See `docs/remote-control.md`.
- **Auto-generated session names**: `POST /api/tasks` accepts a task without a title and derives one from the prompt (`<prefix>-<slug>`, codename fallback), configurable via `VIBE_CODE_SESSION_NAME_PREFIX`. New `packages/server/src/utils/session-name.ts`.
- `scripts/generate-pwa-icons.ts` generates the icon set with a dependency-free PNG/ICO encoder.
- **Task terminal**: every card runs Claude Code, OpenCode or a plain shell in a real terminal inside the task panel (Bun PTY on the server, xterm.js in the browser) in an isolated worktree. Sessions survive closing the panel or reloading the page (the server keeps a headless screen model and sends a rendered-screen snapshot on reattach). See `docs/terminal.md`.
- **Skills as automatic agent plugins**: skills are picked from the task text (with the reason shown as chips on the idle card) and loaded as a session-only Claude Code plugin (`--plugin-dir`, nothing written to `.claude/`); OpenCode gets project skills under `.opencode/skill`. The plan is `auto` until the operator edits it (`manual`, with "Reset to auto") and is stored in `.vibe-code/plan.json`. The built-in `vibe-code-orchestrator` skill lets the agent create sub-tasks on the board and rides along with every task. See `docs/terminal.md`.
- **Lanes driven by issue labels**: each column is a label on the linked GitHub/GitLab issue (`status:review`, GitLab scoped `status::review`, renamable in Settings → Lanes). Dragging a card relabels its issue, relabelling the issue moves the card (the issue wins conflicts), open issues carrying a lane label become cards, deleting a card takes its issue off the lanes. Opt-in; moving cards never starts an agent. Header pill, label under each column, `#12` link on cards. See `docs/lanes.md`.
- `POST /api/terminal/:taskId/{start,stop,finish}`, `GET .../state`, `POST .../skills/preview`, `PUT .../skills`; `GET/PUT /api/lanes`, `POST /api/lanes/sync`; provider adapters can update issue labels and create labels; new `MANUAL_TASK_TAG` and `terminal` run phase.

### Changed
- POSIX terminal integration tests wait for the fake CLI's readiness marker before checking multiline arguments, so partial PTY output cannot race the prompt assertions.
- **Specialized agent picker**: the New Task "Advanced" agent `<select>` is now a searchable visual list (`AgentPicker`) showing each agent/workflow name, description and a type badge — the stored value semantics (`name` or `workflow:<name>`) are unchanged.
- **Engines panel**: added summary tiles (available/total, active runs) and richer engine cards — version, provider, active-run pill, a copy-to-clipboard install command and a documentation link.
- **UX review** (details in `docs/ux-review.md`): first-run onboarding instead of an empty board; "New task" without a repository leads to adding one; header with a roomy search and a `⋯` menu (shortcuts, what's new, explicit sign out — the avatar no longer signs you out); board scrolls instead of clipping the Done column and hides empty side lanes; GitHub tab in Settings now has a token field and no more `@undefined`; Add repository only calls the provider when open and explains a missing connection (`409 provider_not_configured`); Stats count only finished runs; Inbox collapses missing-CLI warnings into one row; plain dialog titles and one language for sidebar/filters; text tokens meet WCAG AA in every theme.
- **Task redesign**: the card shows only title, engine, repo and live state (priority is an edge colour; badges appear only for exceptional states). The task view is terminal-first (Terminal / Changes / Details); execution timeline, reviews, telemetry and schedules stay under "Advanced view". "Create & open" replaces headless auto-launch for Claude Code / OpenCode tasks.
- The autopilot (backlog sweep, restart recovery) and the startup workspace cleanup now leave hand-driven terminal tasks and their worktrees alone.
- **Simplified task UI**: the task detail Info tab went from ~30 fields in 5 sections to a single row (branch, pull request, issue when linked, priority), the description, and a collapsed "Technical details". Removed readiness tiles, Agent/Workflow/Approval, artifact/dependency/subtask counters, duplicated usage/cost (still in Telemetry) and the repo field already linked in the header. The New Task dialog is now one column (repository, base branch, title, description, engine, model, priority) with scheduling, retry loop, structured brief and specialized agent under "Advanced".

### Removed
- **Dead task metadata fields**: dropped `Task.taskType` / `Task.taskComplexity` and their `TaskType`, `TaskComplexity`, `TASK_TYPES`, `TASK_TYPE_META`, `TASK_COMPLEXITY_LEVELS` and `TASK_COMPLEXITY_META` definitions. Nothing ever wrote them — no DB column, no create/update payload, no server code path — so they only added badges that could never render. `SessionCard` follows the same rule: it carries only the fields a card actually shows.

### Fixed
- **OpenCode v2 remote execution**: use process `cwd` instead of unsupported `run --dir`, and capture `sessionID`/`sessionId` on text events without losing output. Load persisted conversation history when opening a session even with WebSocket connected.
- **Remote turns only on engines that can resume**: engines declare `supportsResume` (honor the resume option and report a session id), `/api/tasks` requires an explicit resumable engine for `remote-session` tasks, and `POST /api/tasks/:id/messages` returns `session_unavailable` instead of silently starting a fresh context (Claude Code's ACP invocation, Codex, Copilot and Gemini are excluded today). Focused history now loads the newest log page, and each turn persists its cost stats and completion activity.
- **Windows test reliability**: isolate Bun server test files to prevent module-mock leakage, normalize mocked paths, make timeout fixtures respond to cancellation instead of sleeping through test deadlines, and enforce LF for Biome inputs in Git. SQLite migration fixtures now use a unique temp directory per test, close the legacy seed in `finally`, and `createDb().close()` finalizes the cached prepared statements so Windows releases the `.sqlite`/`-wal`/`-shm` files instead of leaving the directory locked (`EBUSY`).
- **`GET /api/sessions` died mid-scan**: the board's disk scan can take several seconds (the Claude Code store alone holds 160 transcripts), and Bun's default 10s idle timeout killed the connection — the Terminals strip and the Sessions board sometimes came back empty or errored. `Bun.serve` now allows 60s, and the scan cache went from 5s to 60s so repeated polls answer in milliseconds instead of rescanning every store.
- **OpenCode terminal crashed with `Unrecognized flag: --model`**: the interactive TUI (`opencode`) only accepts `--standalone/--server/--auto/--continue/--session/--prompt` — `--model` exists on `opencode run` alone. `buildHarnessLaunch` no longer passes it; the operator's model choice is now written into the workspace's `opencode.json` (`model: "provider/model"`, merged with any existing settings, kept out of git) by the new `writeOpencodeModel()`. A repository that **tracks** its own `opencode.json` is left untouched, and the `auto`/`default`/`auto-free` placeholders are never pinned.
- **A leaked `node:fs` mock was poisoning unrelated server tests**: `frontend-shot.test.ts` replaced `node:fs` process-wide without restoring it, so any later file that used the filesystem (`existsSync` in the new OpenCode reader, for one) silently talked to the fakes. It now restores the real modules in `afterAll`, the same way `gemini.test.ts` and `baseline-check.test.ts` already do.
- **GitLab over https**: the project path of `https://gitlab.com/group/project.git` came out as `gitlab.com/group/project`, so issue, MR and branch calls for GitLab repositories added by https URL hit the wrong project. GitLab's `opened` issue state is now read (and requested) as open.
- CI is green again: `lint`, `typecheck` and `test` were failing on `main`. `gemini.test.ts` leaked a process-wide `mock.module("node:fs/promises")` that broke 16 OpenCode tests, `reviewer.test.ts` referenced an undefined `originalSpawn`, the `fetch` mocks in `conflict-resolver.test.ts` were mistyped, and a few imports/variables were unused (`reviewer.ts` carried a dead `spawn` option).
- "Reconectado!" toast on the very first connection; the board's Done column being clipped without scroll; Stats "Successful" counting queued and cancelled runs.
- WebSocket: a stale socket's `onclose` (React StrictMode) cleared the live socket, so no message was ever sent in dev.
- `terminal_*` WebSocket messages now require an authenticated socket.
- Fixed task launch failing with `git fetch exit 128` when the bare repo was deleted from disk but the DB still said `ready` — the orchestrator now self-heals by re-cloning.
- Fixed post-validation `git commit` failing with "nothing to commit" when only `.vibe-code/` harness files changed — commit now checks the staged index, and retries with `--no-verify` when target-repo hooks (husky/commitlint) reject orchestrator commits.
- Fixed OpenCode error events being logged as `[object Object]`, masking the real failure cause.
- Fixed `VIBE_CODE_DATA_DIR` being silently overridden to `~/.vibe-code` on Windows when the data dir lives on a different drive than the repo (`path.relative` returns an absolute path across drives).
- Fixed git command errors omitting hook output — stdout is now included when stderr is empty.
- Fixed the New Task modal never sending `workflowId` (selecting a workflow stored its name in `agentId`).
- Fixed 7 pre-existing test failures on Windows: `bun --eval` multiline scripts lose newlines in argv (test helper now runs a temp file) and locale-dependent `toLocaleString()` output (pinned to `en-US`).

- Fixed task launch capacity responses so saturated runtimes return a friendly 429 while leaving tasks queued.
- Fixed task status updates to accept `blocked` through the API.
- Fixed auto-retry accounting so failed agent runs stop after the configured retry budget and move the task to `blocked`.
- Added Telegram env fallback so notifications and the test endpoint work when DB settings are empty in cluster deployments.
- Improved the task detail terminal panel with clearer session state, a stronger output frame, and a more readable idle state.
- Fixed prod pod crash risk by capping max agents to the deployment env and raising the runtime memory limit to 3Gi.
- Fixed Git fetch/sync for bare repo mirrors by fetching explicit remote-tracking branches before worktree setup and rebase.
- Fixed fallback models list by completely removing hardcoded registry models and increasing `opencode models` query timeout to 10s to ensure list is dynamically loaded.
- Fixed OpenCode model selection by returning a stable fallback model list when LiteLLM or the local OpenCode CLI cannot list models quickly.
- Fixed GitHub Actions validation by replacing the external reusable workflow dependency with local Bun lint, typecheck, test, and build gates.
- Fixed web Vitest execution on Windows by using forked workers, restoring the root `bun run test` homologation gate.
- Improved execution timeline semantics by using a real `nav` landmark and removed a non-null assertion from task stage scanning.

### Added
- **Session Board (CLI sessions → kanban cards)**: new `GET /api/sessions` plus a `SessionBoard` surface (sidebar entry and `S` shortcut) that reads the local session stores of OpenCode, Claude Code and Antigravity and renders each session as a card in an `active` / `idle` / `done` / `failed` column. Status comes from the CLI's own terminal state when it records one, otherwise from how recently the session was touched (`VIBE_SESSION_ACTIVE_WINDOW_MS`, `VIBE_SESSION_IDLE_WINDOW_MS`). Store locations are overridable via `VIBE_OPENCODE_SESSIONS_DIR`, `VIBE_CLAUDE_SESSIONS_DIR` and `VIBE_ANTIGRAVITY_SESSIONS_DIR`. The scan is read-only — nothing is spawned or written — and clicking a card copies the CLI command that resumes that session.
- **Base Branch field in the New Task modal**: branches were already fetched from the API but never rendered; the modal now exposes a base-branch selector once a repository is chosen.
- **E2E + API smoke suite (Playwright)**: `bun run test:e2e` boots an isolated real server (temp data dir, auth disabled) plus Vite, then runs API smoke checks (health, auth, engines, repo→task lifecycle) and browser flows (board load, New Task modal fields, task creation, task detail).
- **Model hardcoding lock test**: Added a verification test that automatically scans all agent engines to ensure no models are statically hardcoded, enforcing dynamic resolution via CLI, LiteLLM or environment variables.
- **Bulk Card Deletion**: Added board-level multi-select controls plus per-column delete-all actions for non-running task columns.
- **Task Detail Modal UX Audit**: Documented the modal information-density problem, console-first execution decision, implemented changes, and remaining UX cuts in `docs/task-detail-modal-ux-audit.md`.
- **Grok and ACPX Native Engines**: Ported native local Grok CLI execution engine and Agent Client Protocol (ACPX) parser adapter with full unit test coverage.
- **Cost Safety & Multi-run Budget Enforcement**: Implemented cost warnings at 80% and hard-abort/pause gating at 100% of max cost during both generation and validation repair cycles.
- **Process Tree Reaping**: Created process-tree execution safety utility for cross-platform recursive child-process termination during agent abort signals.
- **Graceful Shutdown**: Added signal handling (`SIGINT`/`SIGTERM`) to the server orchestrator to cancel active runs and release locks safely on server exit.
- **Validation Loop Detection**: Hashing signature mechanism added to the deterministic validation loop in the execution manager to identify and abort repeating/stalled retry loops.
- **Repository Contracts**: Added `WORKFLOW.md`, `docs/repo-contract.md`, and `docs/glossary.md` to define the repository workflow contract, shared vocabulary, and migration path toward an autonomous control plane.
- **Execution + Terminal Split**: Task detail now has dedicated `Execution` and `Terminal` tabs, with a new `ExecutionTimeline` surface and a `TerminalSessionPanel` for real terminal streaming.
- **Terminal Session Channel**: Added WS terminal protocol support (`terminal_open`, `terminal_input`, `terminal_resize`, `terminal_signal`, `terminal_close`) and server-side session lifecycle module.
- **Access Control Hardening**: Introduced centralized access-control enforcement for repo/task/run scope plus safe external serialization helpers for tasks/runs.
- **Coverage Additions**: Added tests for access control behavior and terminal panel session messaging.

### Changed
- Task cards and task details now use task-level usage totals across all agent runs, including recorded session IDs.
- Blocked tasks can be relaunched from the task detail modal with a new engine/model selection.
- User-facing kanban labels now use `Todo` and `Working` while keeping the existing internal status names.
- **Task Detail Execution UX**: Reduced non-execution chrome in running task modals and made full-height agent output open in a raw, readable log view with the existing step timeline available on demand.
- **OpenCode Dynamic Configuration Isolation**: Configured OpenCode to execute using temporary configuration folders via isolated `XDG_CONFIG_HOME` env variables to prevent polluting the git workspace repository.
- **Unified Telemetry & Micro-dollar Conversion**: Refactored OpenCode event parsing to progressively accumulate execution costs, reporting unified cumulative costStats telemetry, and mapped cost units in task detail modals/cards to handle micro-dollar and standard-dollar conversions correctly.
- **Workspace Isolation**: Refactored the control plane database schema and Hono API endpoints to native `workspace_id` referencing workspace records, completely separating repository contexts.
- **Conflict Resolution Flow**: Conflict-resolution tasks now reuse the existing PR branch and preserve the conflicted rebase state so the agent can resolve real merge conflicts instead of showing an inactive terminal against a clean workspace.
- **Task Execution Telemetry**: Restored visible token/cost telemetry with an execution summary header and an explicit Cost tab empty state when engines have not emitted usage data yet.
- **Task Detail Readiness Review**: Added a real-data presentation readiness section that surfaces repository context, execution configuration, delivery output, artifacts, and governance state without synthetic progress claims.
- **Task Detail Presentation Polish**: Refined modal actions, approval copy, destructive-action wording, and removed a hidden legacy info block so the task detail surface is cleaner for executive demos.
- **Task Detail Executive Summary**: Added a presentation-grade summary band for objective, status, run state, output, and evidence so the task modal reads as an operational control surface.
- **Task Detail Data Audit**: Reworked the task detail info tab to show only backend-backed task, repository, run, and usage fields, with explicit empty states instead of inferred health/progress labels.
- **Task Detail Modal Polish**: Reworked the task detail modal header, action controls, goal strip, and tab navigation for clearer hierarchy, better responsive behavior, and less visual clutter.
- **Product Positioning**: Updated `README.md`, `CLAUDE.md`, and `AGENTS.md` to describe the product as an autonomous code production control plane instead of a task-board-first manager.
- **Task Poll Compatibility**: Preserved `GET /api/tasks/poll` legacy behavior for missing focused tasks (returns empty focused payload instead of hard failure) while keeping scope checks for valid resources.
- **Task UI Reliability**: Scheduled task actions now use `task.id` for run/toggle endpoints; board now includes ghost rails for hidden status visibility.

### Added
- **Semantic Task Priority**: Priority is now represented as named levels (`none`, `low`, `medium`, `high`, `urgent`) instead of integers. Shared `TASK_PRIORITY_META` provides label, icon, and color tokens for consistent UI rendering across the app.
- **Per-Repo Issue Numbers**: Tasks are automatically assigned sequential issue numbers scoped to each repository (`#1`, `#2`, …), enabling GitHub-style task references in the kanban board and task cards.
- **Labels System**: Full CRUD for colored labels per repository (`GET/POST/PATCH/DELETE /api/labels`). Labels can be assigned to tasks via `PUT /api/labels/tasks/:taskId`. Labels display as colored pill badges on task cards and can be used to filter tasks.
- **Priority Picker in New Task Dialog**: 5-button priority selector in the task creation dialog using the shared priority metadata.
- **`LabelBadge` component**: Reusable colored pill component for labels with optional remove button.
- **Goal Alignment**: Tasks now store explicit goal and desired outcome fields and inject them into agent context.
- **Persistent Run State**: Run snapshots now preserve branch, worktree, session, and validator progress details.
- **Task Artifacts**: Tasks now expose persisted work products such as worktrees, branches, docs, and pull requests.
- **GitHub OAuth Login**: Public deployments can require GitHub social login with HttpOnly sessions instead of exposing a GitHub token in the browser.

### Fixed
- Fixed the dev frontend entrypoint so port `3000` renders the Vite frontend through the backend when `VITE_DEV_URL` is configured.
- Fixed retries for legacy repositories by resolving existing `repoName.git` bare clones when the newer collision-safe bare path is absent.
- Fixed OpenCode stderr logging so structured JSON error payloads are rendered as useful JSON instead of `[object Object]`.
- Improved OpenCode execution output by emitting stable tool labels before completed tool results, rendering legacy result summaries as categorized timeline steps, and keeping the execution log pane scrollable.
- Fixed the new task dialog so opening it explicitly refreshes repositories, Target Repository is prefilled from the selected repository or the sole available repository, and pending/cloning repositories remain selectable.
- Fixed task loading for authenticated workspaces by mapping previously unowned repositories to the current workspace instead of returning `Repository access denied`.
- Fixed manual repository import so existing local Git clone paths are accepted instead of being rejected by URL-only validation, and clarified that GitHub/GitLab search only searches remote provider repositories.
- Corrigido `OpenCodeEngine` para criar o diretório `.vibe-code/prompts` antes de gravar prompts temporários.
- Corrigidas falhas de typecheck/lint no web em toasts, dependências de skills, badges, diff viewer e componentes de repositório.
- Corrigida a validação de caminhos do `RepoSkillsLoader` e seus testes em Windows.
- Ajustados testes do orchestrator para não dependerem de LiteLLM/revisores externos no ambiente local.
- Aumentado timeout dos testes de migração de banco de dados para 15s (schema cresceu com tabelas de labels).
*** Add File: d:\Solutions\pessoal\vibe\vibe-code\WORKFLOW.md
# Workflow Contract

Status: Draft v1 (compatibility mode)

Purpose: define the repository-owned workflow contract for humans and agents while the runtime migrates from prompt-template orchestration to workflow-driven orchestration.

## Compatibility Note

This file is not yet the sole source of truth for runtime behavior.

- Current runtime behavior still relies on the existing task prompt pipeline, review settings, and server-side orchestrator logic.
- This file defines the target contract and immediate expectations for contributors.
- Future milestones should progressively make the runtime consume this contract directly.

## Primary Objective

Turn repository work into autonomous, reviewable, high-quality implementation runs with explicit validation, artifacts, and handoff points.

## Workflow Stages

1. Objective intake
2. Task decomposition or selection
3. Workspace preparation
4. Implementation run
5. Deterministic validation
6. Review and repair loop
7. Artifact publication
8. Human approval or merge handoff

## Current Quality Gate

Use the root Bun scripts as the repository validation contract.

```bash
bun run lint
bun run typecheck
bun run test
bun run build
```

If a change touches runtime startup or operator workflows on Windows, account for the current shell limitation of `bun run dev`, which depends on `bash ./scripts/dev-safe.sh`.

## Required Artifacts

Each successful implementation run should converge toward these artifacts, even when the current runtime produces only part of them:

- branch or worktree reference
- validation evidence
- review summary
- pull request or review handoff
- task summary or docs delta when behavior changes

## Human Handoff Policy

- Human attention should be spent on objective quality, exceptions, and approvals.
- Humans should not need to micromanage each coding session.
- If the system lacks the contract or tooling to proceed safely, the fix is to improve the repository contract, not to rely on permanent ad hoc prompting.

## Related Documents

- `AGENTS.md`
- `docs/index.md`
- `docs/repo-contract.md`
- `docs/glossary.md`
*** Add File: d:\Solutions\pessoal\vibe\vibe-code\docs\index.md
# Documentation Index

This directory is the repository system of record for durable operating guidance that should not live as prompt fragments.

## Core Documents

| Document | Purpose |
|---|---|
| `../WORKFLOW.md` | Repository-owned workflow contract in compatibility mode |
| `repo-contract.md` | Repository boundaries, quality gates, and rollout policy |
| `glossary.md` | Shared vocabulary for objectives, runs, artifacts, and memory |

## Usage

- Start at `AGENTS.md` for the short index.
- Use `WORKFLOW.md` for workflow intent.
- Use `repo-contract.md` for operational rules.
- Use `glossary.md` to keep naming stable across docs, code, and UI.
*** Add File: d:\Solutions\pessoal\vibe\vibe-code\docs\repo-contract.md
# Repository Contract

## Purpose

This repository is moving toward an autonomous code production control plane. The contract below exists to keep that transition predictable for both humans and agents.

## Current Product Direction

- The product is not board-first anymore.
- The board remains an important operator view, but it is one surface of the control plane.
- The primary unit of work is moving from individual task supervision toward objective execution with validation and review evidence.

## Repository Boundaries

- Prefer repository-owned contracts over ad hoc prompt instructions.
- Keep workflow behavior versioned in `WORKFLOW.md` and `docs/`.
- Keep `AGENTS.md` short and index-like.
- Treat runtime safety, validation, and review as harness responsibilities rather than tribal knowledge.

## Current Validation Contract

Before changes are considered healthy, the repository expects these root commands to pass:

```bash
bun run lint
bun run typecheck
bun run test
bun run build
```

This is the current repo-wide contract until a stricter health command is introduced.

## Windows Note

The root `bun run dev` script currently depends on `bash ./scripts/dev-safe.sh`. On Windows, prefer Git Bash or WSL until the dev entrypoint becomes shell-neutral.

## Rollout Policy

- Introduce new workflow-driven behavior behind compatibility boundaries when possible.
- Avoid claiming runtime capabilities that are not yet implemented.
- When guidance becomes durable, move it into versioned docs or contracts.
- When product behavior changes materially, update `README.md`, `CLAUDE.md`, and `CHANGELOG.md` accordingly.
*** Add File: d:\Solutions\pessoal\vibe\vibe-code\docs\glossary.md
# Glossary

## Objective

A higher-level outcome the system should achieve. An objective may expand into multiple tasks or milestones.

## Milestone

A bounded implementation phase that can be validated and completed independently inside a larger objective.

## Task

A persisted unit of work tracked by the current application model. In the evolving architecture, tasks are expected to become leaves or executable nodes of a broader objective plan.

## Run

A single execution attempt for a task or future workflow node. A run produces logs, status transitions, and validation evidence.

## Review

A quality gate after implementation. Reviews may be automated, human, or hybrid, but they must produce actionable findings or approval.

## Artifact

A durable work product created by a run, such as a worktree, branch, validation summary, documentation delta, or pull request reference.

## Memory

Durable or session-scoped context preserved to improve future runs without requiring humans to restate the same guidance.

## Quality Score

A future summary signal derived from validation, review outcomes, and regressions. It is not yet implemented as a first-class runtime concept, but the term is reserved for that role.

## [0.2.0] - 2026-05-01
### Added
- **Skills Market**: New tab in Skills Browser to install/uninstall skills from GitHub repositories.
- **Enhanced Gemini Engine**: Support for dynamic model listing and improved CLI integration.
- **Meta-Orchestrator Skill**: Virtual skill allowing agents to delegate work by creating sub-tasks.
- **Improved Task Detail**: Real-time phase tracking and enhanced log viewer.
- **Budget Control**: Ability to set `maxCost` on tasks to limit AI spending.
- **Advanced Skill Metadata**: Support for versioning, dependencies, and tags for skills.

### Fixed
- **Skills Preview**: Restored rendered Markdown preview for skill, rule, agent, and workflow files.

## [0.1.0] - 2026-05-01
### Added
- Inicial release do Vibe Code.
- Suporte a múltiplos agentes (Claude Code, Aider, OpenCode).
- Kanban board para gerenciamento de tarefas.
- Integração com repositórios Git.
- Painel de logs em tempo real.
- Suporte a agendamento de tarefas (Cron).
- Barra de busca e filtros avançados.
- Notificações no navegador.

## Unreleased (verdict tables readable on phones)

- **Tabelas de rótulo/valor no celular:** a tabela de veredito do agente (duas
  colunas) virava uma faixa de 390px com rolagem horizontal. Abaixo de 767px ela
  empilha: rótulo em negrito e valor abaixo, sem rolagem. Tabelas de três ou
  mais colunas continuam como grade com rolagem.

## Unreleased (retry a failed turn from the conversation)

- **Turno falho tem "Tentar de novo":** o cartão de erro mostrava só o texto do
  provedor. Agora ele carrega o prompt que iniciou o turno (`promptBefore`) e
  reenvia na mesma sessão, com pending e sem duplicar quando já há envio em
  curso.
- **Erro longo não estoura mais no celular:** URLs e JSON de uma linha do
  provedor quebram dentro do cartão em vez de empurrar a conversa para o lado.

## Unreleased (OpenCode 2.x runs through `opencode run`)

- **OpenCode 2.x deixa de falhar no transporte padrão:** a CLI 2.4 serve a API
  em `/api` e mudou o envelope de eventos; o transporte `serve` fala o protocolo
  1.x, então cada turno morria com `OpenCode did not create a session`. O engine
  agora detecta a geração (`opencode --version`) e, para 2.x, usa `opencode run`
  automaticamente, com uma linha no log explicando o porquê. Aprovações por
  permissão continuam exigindo 1.x (e o log avisa).
- **Diagnóstico honesto:** com CLI 2.x, o cartão do OpenCode mostra
  "Transporte CLI (OpenCode 2.x)" como aviso, em vez de dizer que `serve` está ativo.

## Unreleased (catálogo de modelos em cache)

- **Diagnóstico do OpenCode deixa de travar a tela:** cada visita ao cartão
  gastava ~10 s (spawn de `opencode models` + `opencode --version`). O catálogo
  fica em cache por 30 s e o probe do binário por 60 s, com invalidação ao
  salvar chave/gateway; no segundo acesso caiu de **3,1 s para 44 ms**.
  Catálogo vazio (falha transitória) não é cacheado.
