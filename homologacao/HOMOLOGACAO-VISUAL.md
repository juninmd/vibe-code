# Homologação visual e funcional do frontend

Execução em 2026-12-03, contra servidor real + Vite, com dados reais (um turno
concluído do OpenCode, uma sessão vazia e uma sessão com falha).

## Método

`homologacao/visual-audit.mjs` (Playwright + axe-core) abre cada tela nos dois
tamanhos, percorre do topo ao fim da rolagem e, em cada posição:

- mede `scrollWidth - clientWidth` (rolagem horizontal);
- procura elementos visíveis cujo `right` passa da viewport sem um ancestral
  com `overflow-x` (conteúdo cortado);
- lista controles `position: fixed` fora da viewport;
- roda axe com as tags `wcag2a` e `wcag2aa` (o terminal xterm é excluído: ele
  pinta com a paleta ANSI).

Estados cobertos: **com dados**, **vazio**, **erro** (chave inválida e API
derrubada), **falha de turno**, **carregando** (as telas que consultam o
servidor foram capturadas durante o fetch; o esqueleto é o estado observado).

Comando:

```bash
VIBE_AUDIT_API_KEY=... VIBE_AUDIT_SESSIONS='{"data":"<id>","empty":"<id>","failed":"<id>"}' \
  node homologacao/visual-audit.mjs
```

Saída: `report.json` (detalhe por tela), `report.md` (matriz) e capturas
`<viewport>-<tela>-topo.png` / `-fim.png`.

## Matriz tela × estado × viewport

Legenda: **ok** = sem rolagem horizontal, sem conteúdo cortado, controles fixos
dentro da viewport e axe limpo. Os estados marcados entre parênteses são os que a
tela exercita na captura.

| # | Tela | Estado | Desktop 1440×900 | Celular 390×844 |
|---|---|---|---|---|
| 01 | Login | vazio (sem chave) | ok | ok |
| 02 | Login | erro (chave inválida) | ok | ok |
| 03 | Workspace | vazio (nenhuma sessão aberta) | ok | ok |
| 04 | Conversa | com dados (turno completo) | ok | ok |
| 05 | Conversa | vazio (nenhuma mensagem) | ok | ok |
| 06 | Conversa | falha de turno + retry | ok | ok |
| 07 | Alterações | com diff | ok | ok |
| 08 | Alterações | vazio (sem diff) | ok | ok |
| 09 | Terminal | com dados (PTY) | ok | ok |
| 10 | Contexto | com dados | ok | ok |
| 11 | Quadro | com dados (3 sessões) | ok | ok |
| 12 | Sessões e terminais | com dados | ok | ok |
| 13 | Escritório 3D | com dados (12 sessões abertas) | ok | ok |
| 14 | Paleta de comandos | com dados | ok | **não alcançável** (botão oculto ≤767px) |
| 15 | Personalização: Skills | com dados | ok | ok |
| 16 | Plugins remotos | vazio (nenhum plugin) | ok | ok |
| 17 | Agentes | com dados | ok | ok |
| 18 | Configurações: Começar | vazio/onboarding | ok | ok |
| 19 | Configurações: Modelos | com dados (doctor + chaves) | ok | ok |
| 20 | Configurações: Notificações | vazio (0 dispositivos) | ok | ok |
| 21 | Configurações: MCPs | com dados | ok | ok |
| 22 | Configurações: Marketplace | com dados (catálogo) | ok | ok |
| 23 | Configurações: Projetos | com dados | ok | ok |
| 24 | Configurações: Interface | com dados | ok | ok |
| 25 | Sessões | erro (API derrubada) | ok | ok |

Resultado: **49 de 50 verificações ok**, 1 não alcançável (paleta no celular).

## Defeitos reproduzidos e corrigidos

| Defeito | Onde foi visto | Correção |
|---|---|---|
| Texto secundário com contraste 3,28:1 (mínimo 4,5:1) — repositório e idade da sessão, rótulos de seção | axe em 20 telas | `--rw-faint` #6b6860 → #93908a (5,74 no fundo, 4,99 na linha elevada) e `--rw-muted` → #a09b92; tema claro `--rw-faint` #8e877b → #6b665e |
| Região rolável sem foco de teclado (`.rw-live-stream-output`) | axe no Terminal | `tabIndex={0}` com o comentário de exceção já usado no diff |
| Quadro no celular abria na coluna "Em execução" vazia; os cards ficavam fora da tela | captura 11 | coluna de `min(86vw, 320px)` (a próxima aparece) e rolagem inicial para a primeira coluna com cards |
| Escritório 3D no retrato: câmera colada, sala cortada; dica vazia ilegível sobre o piso | captura 13 | câmera recua conforme o aspecto (`1/aspect`, teto 2×) e recalculada no resize; dica vazia virou chip com fundo translúcido, padding e largura limitada |
| Sessão vazia: dica colada sob o cabeçalho e vazio morto abaixo | captura 05 | `.rw-transcript:has(.rw-thread-empty)` vira coluna flex e a dica centraliza entre o cabeçalho e o composer |

## O que ficou sem validação

- **Paleta de comandos no celular:** o gatilho (`.rw-top-search`) é oculto abaixo
  de 768px; não há caminho para abrir a paleta no telefone. Registrado como
  lacuna de produto, sem correção nesta rodada.
- **Carregando:** capturado apenas como o instante do fetch nas telas que
  consultam o servidor; não forcei latência artificial, então esqueletos muito
  rápidos podem não ter sido vistos em todos os casos.
- **Tema claro:** a matriz rodou no tema escuro. O contraste do tema claro foi
  ajustado por cálculo (4,51:1 sobre a linha elevada) e verificado só por axe no
  escuro.
- **Login OAuth (GitHub/Google):** o ambiente de auditoria usa chave de acesso;
  os botões OAuth foram vistos, mas o retorno do provedor não foi exercitado.
- **Estados de erro por tela:** só dois erros foram simulados (chave inválida e
  lista de sessões indisponível). Erros de diff, terminal e marketplace não foram
  provocados.
- **xterm:** excluído do axe (paleta ANSI própria); contraste do terminal não foi
  medido.

## Evidência complementar

```text
bun run lint                 -> 0 errors
bun run typecheck            -> 7/7
bun run build                -> exit 0
bun run test                 -> ver CI
node homologacao/visual-audit.mjs -> 49/50 ok, axe limpo nas telas verificadas
```
