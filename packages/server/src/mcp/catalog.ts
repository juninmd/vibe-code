/**
 * Settings → Marketplace: popular MCP servers installed in one click into the
 * user's `mcp_servers` map (OpenCode format). Packages are pinned to releases
 * at least two weeks old when added; the client only sends field values, never
 * a command, so the marketplace cannot run anything outside this list.
 */
import type { McpCatalogEntry, McpCatalogField } from "@vibe-code/shared";
import { type McpServerConfig, NPX_NEUTRAL } from "./default-servers";

export type CatalogItem = Omit<McpCatalogEntry, "installed"> & { args?: string[] };

const secret = (key: string, label: string, placeholder?: string): McpCatalogField => ({
  key,
  label,
  target: "env",
  secret: true,
  required: true,
  placeholder,
});

export const MCP_CATALOG: CatalogItem[] = [
  {
    id: "filesystem",
    name: "Filesystem",
    description: "Lê e edita arquivos nas pastas que você liberar.",
    category: "dev",
    package: "@modelcontextprotocol/server-filesystem@2.3.0",
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    fields: [
      {
        key: "paths",
        label: "Pastas permitidas",
        target: "args",
        required: true,
        placeholder: "/home/vibe/docs, /data",
        hint: "Separe por vírgula.",
      },
    ],
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    description: "Consulta esquemas e dados de um banco Postgres (MCP Toolbox do Google).",
    category: "dados",
    package: "@toolbox-sdk/server@1.17.0",
    args: ["--prebuilt", "postgres", "--stdio"],
    homepage: "https://github.com/googleapis/mcp-toolbox",
    fields: [
      { key: "POSTGRES_HOST", label: "Host", target: "env", required: true, placeholder: "db" },
      { key: "POSTGRES_PORT", label: "Porta", target: "env", placeholder: "5432" },
      { key: "POSTGRES_DATABASE", label: "Banco", target: "env", required: true },
      { key: "POSTGRES_USER", label: "Usuário", target: "env", required: true },
      secret("POSTGRES_PASSWORD", "Senha"),
    ],
  },
  {
    id: "slack",
    name: "Slack",
    description: "Lê canais, threads e busca mensagens. Postar fica desligado por padrão.",
    category: "produtividade",
    package: "slack-mcp-server@1.3.0",
    args: ["--transport", "stdio"],
    homepage: "https://github.com/korotovsky/slack-mcp-server",
    fields: [secret("SLACK_MCP_XOXP_TOKEN", "User OAuth token", "xoxp-…")],
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Erros, issues e releases do Sentry para investigar falhas.",
    category: "dev",
    package: "@sentry/mcp-server@0.49.0",
    homepage: "https://github.com/getsentry/sentry-mcp",
    fields: [
      secret("SENTRY_AUTH_TOKEN", "Auth token", "sntryu_…"),
      {
        key: "SENTRY_HOST",
        label: "Host (self-hosted)",
        target: "env",
        placeholder: "sentry.empresa.com",
      },
    ],
  },
  {
    id: "notion",
    name: "Notion",
    description: "Busca, lê e atualiza páginas e bancos do Notion.",
    category: "produtividade",
    package: "@notionhq/notion-mcp-server@2.6.1",
    homepage: "https://github.com/makenotion/notion-mcp-server",
    fields: [secret("NOTION_TOKEN", "Token da integração", "ntn_…")],
  },
  {
    id: "chrome-devtools",
    name: "Chrome DevTools",
    description: "Depura páginas no Chrome: console, rede e performance.",
    category: "web",
    package: "chrome-devtools-mcp@1.13.0",
    args: ["--headless", "--isolated"],
    homepage: "https://github.com/ChromeDevTools/chrome-devtools-mcp",
    fields: [],
  },
  {
    id: "brave-search",
    name: "Brave Search",
    description: "Busca na web com a API do Brave.",
    category: "web",
    package: "@brave/brave-search-mcp-server@2.1.4",
    homepage: "https://github.com/brave/brave-search-mcp-server",
    fields: [secret("BRAVE_API_KEY", "Chave da API")],
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    description: "Raspa e converte páginas em markdown limpo.",
    category: "web",
    package: "firecrawl-mcp@3.40.0",
    homepage: "https://github.com/firecrawl/firecrawl-mcp-server",
    fields: [secret("FIRECRAWL_API_KEY", "Chave da API", "fc-…")],
  },
  {
    id: "exa",
    name: "Exa",
    description: "Busca semântica na web e em código.",
    category: "web",
    package: "exa-mcp-server@3.4.3",
    homepage: "https://github.com/exa-labs/exa-mcp-server",
    fields: [secret("EXA_API_KEY", "Chave da API")],
  },
  {
    id: "memory",
    name: "Memory",
    description: "Memória persistente em grafo de conhecimento entre sessões.",
    category: "raciocinio",
    package: "@modelcontextprotocol/server-memory@2.1.1",
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/memory",
    fields: [],
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    description: "Raciocínio passo a passo para problemas longos.",
    category: "raciocinio",
    package: "@modelcontextprotocol/server-sequential-thinking@2.1.1",
    homepage: "https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking",
    fields: [],
  },
];

export function catalogItem(id: string): CatalogItem | undefined {
  return MCP_CATALOG.find((item) => item.id === id);
}

/** Field values the request lacks or that cannot go into a command line. */
export function catalogProblems(item: CatalogItem, values: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const field of item.fields) {
    const value = values[field.key]?.trim() ?? "";
    if (field.required && !value) problems.push(`${field.label} é obrigatório`);
    if (/[\r\n\0]/.test(value)) problems.push(`${field.label} não pode ter quebra de linha`);
    // An args value starting with "-" would reach the server as a flag.
    if (field.target === "args" && value.split(",").some((part) => part.trim().startsWith("-")))
      problems.push(`${field.label} não pode começar com "-"`);
  }
  return problems;
}

/** OpenCode `mcp` entry for a catalog item; unknown value keys are ignored. */
export function catalogServerConfig(
  item: CatalogItem,
  values: Record<string, string>
): McpServerConfig {
  const environment: Record<string, string> = {};
  const extraArgs: string[] = [];
  for (const field of item.fields) {
    const value = values[field.key]?.trim();
    if (!value) continue;
    if (field.target === "env") environment[field.key] = value;
    else
      extraArgs.push(
        ...value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
      );
  }
  return {
    type: "local",
    command: ["node", NPX_NEUTRAL, item.package, ...(item.args ?? []), ...extraArgs],
    enabled: true,
    ...(Object.keys(environment).length ? { environment } : {}),
  };
}

export function catalogView(installed: Record<string, unknown>): McpCatalogEntry[] {
  return MCP_CATALOG.map(({ args: _args, ...item }) => ({
    ...item,
    installed: Boolean(installed[item.id]),
  }));
}
