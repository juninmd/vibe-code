// Fictional sample data: the prototype never calls the API.
export type ScreenId =
  | "login"
  | "new"
  | "chat"
  | "changes"
  | "terminal"
  | "sessions"
  | "projects"
  | "board"
  | "terminals"
  | "skills"
  | "providers"
  | "mcp"
  | "settings";

export interface SessionItem {
  id: string;
  title: string;
  state: "running" | "idle" | "pr" | "unread";
  prs?: number;
}

export const sessionGroups: { label: string; items: SessionItem[] }[] = [
  {
    label: "Hoje",
    items: [
      { id: "s1", title: "Viewer 3D de skins e sprites", state: "running", prs: 1 },
      { id: "s2", title: "Bugs, melhorias e onboarding", state: "unread" },
      { id: "s3", title: "Ajustes de layout da janela", state: "pr", prs: 1 },
      { id: "s4", title: "Remodelação da TUI", state: "pr", prs: 2 },
      { id: "s5", title: "Terminais em background", state: "idle" },
    ],
  },
  {
    label: "Ontem",
    items: [
      { id: "s6", title: "Benchmark e melhorias de UX", state: "pr", prs: 1 },
      { id: "s7", title: "Concorrentes no GitHub", state: "idle" },
      { id: "s8", title: "Bugs ou atualizações", state: "pr", prs: 1 },
    ],
  },
  {
    label: "18 de nov.",
    items: [
      { id: "s9", title: "Ingestão de notícias", state: "pr", prs: 1 },
      { id: "s10", title: "Tela de clima redesign", state: "idle" },
    ],
  },
];

export const repos = [
  "juninmd/vibe-code",
  "juninmd/app-charts",
  "juninmd/bsp-museum",
  "juninmd/budget-cli",
  "juninmd/release-radar",
];
export const branches = ["main", "develop", "feat/viewer-3d", "fix/login-redirect"];
export const environments = ["Padrão", "Cluster k8s", "Máquina local"];
export const models = ["opencode/sonnet", "litellm/gpt-5", "gemini/2.5-pro"];

export type ChatEntry =
  | { kind: "user"; text: string }
  | { kind: "agent"; text: string; bullets?: string[] }
  | { kind: "work"; text: string }
  | { kind: "pr"; number: number; branch: string; base: string };

export const conversation: ChatEntry[] = [
  { kind: "user", text: "adiciona visualização 3D de skins, sprites e sons, e atualiza o README" },
  { kind: "work", text: "Executou 3 comandos, leu 8 arquivos" },
  {
    kind: "agent",
    text: "Vou implementar as três visualizações em paralelo e depois atualizo o README. Além disso, dá para melhorar:",
    bullets: [
      "Validar com arquivos reais de mapa e modelo, não só sintéticos.",
      "Abrir sprites e texturas de dentro de pacotes compactados.",
      "Timeout e cancelamento nas ferramentas que varrem pastas grandes.",
    ],
  },
  { kind: "work", text: "12 comandos em segundo plano concluídos, 1 falhou" },
  { kind: "pr", number: 4, branch: "vibe/viewer-3d", base: "main" },
  {
    kind: "agent",
    text: "Push feito (sprites 3D, typecheck limpo). Aguardando os agentes de skins e sons.",
  },
];

export const threadReplies: ChatEntry[] = [
  { kind: "agent", text: "Rodada diária: nenhum PR aberto, não achei melhoria de baixo risco." },
  { kind: "user", text: "melhore a aba game da pausa" },
  { kind: "work", text: "Implementou cartão de placar, build e smoke passaram" },
  { kind: "pr", number: 9, branch: "vibe/pause-scoreboard", base: "main" },
];

export const backgroundTasks = [
  { name: "Sons espaciais 3D", time: "17 min", state: "running" },
  { name: "Skins em 3D no viewer", time: "17 min", state: "running" },
  { name: "playwright test --project=mobile", time: "1 min 39 s", state: "done" },
  { name: "bun run typecheck", time: "38 s", state: "done" },
] as const;

export const changedFiles = [
  { path: "src/viewer/SkinViewer.tsx", add: 182, del: 0, status: "A" },
  { path: "src/viewer/SpriteViewer.tsx", add: 96, del: 4, status: "M" },
  { path: "src/audio/spatial.ts", add: 64, del: 12, status: "M" },
  { path: "README.md", add: 18, del: 2, status: "M" },
] as const;

export const diffLines = [
  { t: "hunk", s: "@@ -12,6 +12,14 @@ export function SpriteViewer({ file }: Props) {" },
  { t: "ctx", s: "  const texture = useTexture(file);" },
  { t: "del", s: "  return <img src={texture.url} alt={file.name} />;" },
  { t: "add", s: "  const mesh = useBillboard(texture, { pixelated: true });" },
  { t: "add", s: "  return (" },
  { t: "add", s: "    <Canvas camera={{ position: [0, 0, 3] }}>" },
  { t: "add", s: "      <primitive object={mesh} />" },
  { t: "add", s: "    </Canvas>" },
  { t: "add", s: "  );" },
  { t: "ctx", s: "}" },
] as const;

export const terminalLines = [
  "$ bun run typecheck",
  "packages/web typecheck: Exited with code 0",
  "$ bun test src/viewer",
  " 14 pass",
  " 0 fail",
  "Ran 14 tests across 3 files. [412.00ms]",
  "$ git push -u origin vibe/viewer-3d",
  "gitleaks: no leaks found",
  "To github.com:juninmd/bsp-museum.git",
  " * [new branch]      vibe/viewer-3d -> vibe/viewer-3d",
];

export const boardColumns = [
  { name: "Backlog", cards: ["Exportar para glTF", "Atalhos lado a lado"] },
  { name: "Em execução", cards: ["Viewer 3D de skins", "Sons espaciais"] },
  { name: "Revisão", cards: ["Ajustes de layout da janela"] },
  { name: "Concluído", cards: ["Remodelação da TUI", "Ingestão de notícias"] },
];

export const terminals = [
  {
    name: "opencode · viewer-3d",
    engine: "OpenCode",
    state: "ativo",
    last: "Lendo src/viewer/SkinViewer.tsx",
  },
  {
    name: "claude · onboarding",
    engine: "Claude Code",
    state: "ocioso",
    last: "Aguardando sua resposta",
  },
  { name: "shell · bsp-museum", engine: "Shell", state: "ativo", last: "bun test --watch" },
];

export const skills = [
  {
    name: "frontend-engineering",
    scope: "Global",
    desc: "Layouts responsivos, acessibilidade e design system.",
    on: true,
  },
  {
    name: "test-engineering",
    scope: "Global",
    desc: "Testes primeiro, Playwright e cobertura.",
    on: true,
  },
  {
    name: "release-notes",
    scope: "Projeto",
    desc: "Gera changelog a partir dos commits convencionais.",
    on: false,
  },
  { name: "db-admin", scope: "Projeto", desc: "Migrações SQLite reversíveis.", on: true },
];

export const providers = [
  { name: "Anthropic", detail: "Chave configurada", ok: true },
  { name: "OpenAI", detail: "Chave configurada", ok: true },
  { name: "Gemini", detail: "Sem chave", ok: false },
  { name: "LiteLLM (custom)", detail: "https://llm.exemplo.dev · OAuth2", ok: true },
];

export const mcps = [
  { name: "GitHub", detail: "OAuth · 42 ferramentas", ok: true },
  { name: "GitLab", detail: "Token expirado", ok: false },
  { name: "Playwright", detail: "Local · 21 ferramentas", ok: true },
  { name: "Context7", detail: "Docs de bibliotecas", ok: true },
];

export const projects = [
  { name: "vibe-code", repo: "juninmd/vibe-code", sessions: 12 },
  { name: "app-charts", repo: "juninmd/app-charts", sessions: 4 },
  { name: "bsp-museum", repo: "juninmd/bsp-museum", sessions: 7 },
];
