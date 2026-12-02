# Port de T3 Code e Paseo

O que o vibe-code adotou de [T3 Code](https://github.com/pingdotgg/t3code) (MIT) e
[Paseo](https://github.com/getpaseo/paseo) (Apache-2.0). Portamos ideias e regras,
reescritas para Bun + Hono + React; nenhum código, nome ou marca foi copiado.
Arquivos que seguem um desenho específico citam a origem num comentário de uma linha.

## Adotado

| Item | Origem | Onde |
| --- | --- | --- |
| Regras de agente: riscos, toda superfície, testes, docs | T3 Code `AGENTS.md`, Paseo `AGENTS.md` | `AGENTS.md` §6 |
| Regras de design: tokens, um CTA de destaque, estados | Paseo `docs/design.md` | `AGENTS.md` §6.3 |
| Work log: chamadas de ferramenta agrupadas fora do texto, "ir para o fim" | T3 Code `WorkLog`, `useTimelineFollow` | `features/remote-workspace/workEntries.ts`, `chatView.ts` |
| Timeline da conversa: turnos por prompt, hora relativa, código com copiar, composer ancorado que cresce | T3 Code `ChatView`, `Composer` | `features/remote-workspace/WorkspaceViews.tsx`, `ChatMarkdown.tsx`, `CopyButton.tsx` |
| Paleta de comandos com registro, ↑↓/Enter e atalhos globais (`?` lista) | T3 Code `keybindings.ts`, Paseo Command Center | `features/remote-workspace/commands.ts` |
| Prompts anteriores com ↑/↓ e rascunho por sessão que sobrevive ao reload | Paseo `composer/recall.ts`, `composer/draft/` | `features/remote-workspace/composerHistory.ts` |
| Aviso ciente de presença quando a sessão termina, ponto de não visto e contador no título | Paseo `agent-attention-policy.ts` | `features/remote-workspace/attention.ts` |
| Botão de publicar derivado do estado (turno, diff, PR existente) | T3 Code `GitActionsControl.logic.ts` | `features/remote-workspace/gitActions.ts` |
| Login GitHub-primeiro + chave de API na mesma linguagem visual; início com projeto e atalhos; tokens no lugar de hex | T3 Code `DraftHeroHeadline`, Paseo `docs/design.md` | `features/auth/LoginScreen.tsx` |
| OpenCode: ledger em disco anti-órfãos, probe v1/v2 (`/api/info`, `/global/health`), leitor SSE `O(n)`, retry `SQLITE_BUSY` e shutdown gracioso do pool | T3 Code `OpenCodeServerLedger`, `versionProbe`, `@opencode-ai/sdk` SSE patch | `packages/server/src/agents/engines/opencode-serve/{ledger,probe,sse,process}.ts`, `registry.ts`, `index.ts` |
| OpenCode: protocolo 1.15.x (`running`, `step-start`/`step-finish`, `reasoning`), normalização XML `read`/`apply_patch`, erros legíveis (`<none>`/HTML) e atividade no watchdog | T3 Code `toolItems`, `providerErrorMessage`, `adapter` | `packages/server/src/agents/engines/{opencode-errors,opencode-tool-normalizer,opencode}.ts`, `orchestrator/event-handler.ts`, `agents/tool-items.ts` |
| OpenCode serve: `message.part.delta`, `/compact`, slash commands nativos, abort recursivo de subagentes, cache de `#variant`, timeout silencioso e reconciliação de permissões/perguntas no reconnect | T3 Code `OpenCodeRuntime`, `adapter`, `OpenCode2Client` | `packages/server/src/agents/engines/opencode-serve/{catalog,abort,commands,events,resume,run}.ts` |
| Timeline: inspetor rico no `WorkLog` (entrada/saída/duração/exit), `ReasoningBlock` colapsável, prompts longos recolhíveis, `TurnMinimap`, memoização de blocos Markdown + diff tint + cópia multi-formato de tabelas e proteção de scroll-follow | T3 Code `V2ItemInspector`, `ReasoningTraceContent`, `CollapsibleUserMessageBody`, `TimelineMinimap`, `markdownStreamBlocks`, `useTimelineFollow` | `features/remote-workspace/{WorkLog,ReasoningBlock,CollapsibleUserMessage,TurnMinimap,ChatMarkdown,markdownBlocks,WorkspaceViews}.tsx` |
| Composer & Contexto: `ModelPicker` com favoritos + esforço acoplado (`EffortGlyph`), `ContextMeter` com popover de breakdown/cache/custo + `/compact`, `PromptStash`, triggers `@`/`/` no cursor e fila com colapso/edição não-destrutiva | T3 Code `EffortGlyph`, `ProviderModelPicker`, `ThreadDetailsUsage`, `ComposerStashMenu`, `ComposerCommandMenu`, `QueuedRunsControl` | `features/remote-workspace/{ModelPicker,ContextMeter}.tsx`, `composer/{EffortGlyph,modelFavorites,promptStash,PromptStash,composerTrigger,ComposerTriggerMenu,MessageQueue,Composer}.*` |
| Diff, Sidebar & Paleta: árvore compacta de diretórios no diff, modo Split lado a lado, ocultar testes/gerados, busca no diff, Undo de arquivamento sem shift, shift-guard anti-clique, `useInlineConfirm`, dicas `1–9` com `Alt`, prefixo `>` e guarda de modais/terminal na paleta | T3 Code `turnDiffTree`, `DiffPanel`, `SidebarThreadUndoNotice`, `Sidebar.shiftGuard`, `useInlineActionConfirm`, `shortcutModifierState`, `CommandPalette.logic`, `shortcuts/dispatcher` | `features/remote-workspace/changes/{diffTree,diffSplit,ChangesView,DiffFile}.*`, `features/remote-workspace/{SessionList,SessionRow,SessionListToolbar,useInlineConfirm,sidebarShiftGuard,useModifierState,commands,CommandPalette,RemoteWorkspace}.*` |

## Fora do escopo por ora

- ~~Modos de permissão e cards de aprovação~~: feito sobre `opencode serve` (modo "Pedir aprovação")
- ~~Troca de provider no meio da conversa com handoff de contexto~~: feito (seletor de engine numa sessão aberta; a nova engine recebe a conversa até aqui).
- ~~Checkpoints por turno e rewind~~: feito ("Voltar até aqui" nas mensagens).
- ~~Tema claro~~: feito (segue o sistema; alternância na barra superior e no ⌘K).
- Agentes como servidor MCP (Paseo); voz; apps nativos.
- Login por pareamento (T3 Code): o vibe-code mantém GitHub OAuth ou chave de API.
