import type { Icon } from "../Icon";

type IconName = Parameters<typeof Icon>[0]["name"];

export type SettingsSectionId =
  | "setup"
  | "accounts"
  | "models"
  | "mcp"
  | "marketplace"
  | "agents"
  | "projects"
  | "interface"
  | "notifications";

/** One entry per thing the person wants to do, in the order they usually do it. */
export const SETTINGS_SECTIONS: {
  id: SettingsSectionId;
  label: string;
  hint: string;
  icon: IconName;
}[] = [
  { id: "setup", label: "Começar", hint: "O que falta para a primeira sessão", icon: "check" },
  { id: "accounts", label: "Contas", hint: "Conectar o GitHub", icon: "branch" },
  { id: "models", label: "Modelos", hint: "Chaves e provedores de LLM", icon: "cloud" },
  {
    id: "marketplace",
    label: "Marketplace MCP",
    hint: "Instalar servidores MCP",
    icon: "download",
  },
  { id: "mcp", label: "MCPs conectados", hint: "Autenticar e ligar MCPs", icon: "grid" },
  { id: "agents", label: "Agentes", hint: "Harness e modelo padrão", icon: "terminal" },
  { id: "projects", label: "Projetos", hint: "Repositórios das sessões", icon: "folder" },
  { id: "interface", label: "Interface", hint: "Layout", icon: "settings" },
  {
    id: "notifications",
    label: "Notificações",
    hint: "Avisos de perguntas e turnos",
    icon: "activity",
  },
];

/** Older deep links (`github`, `providers`, `harness`, `runner`, `general`) keep working. */
const ALIASES: Record<string, SettingsSectionId> = {
  github: "accounts",
  providers: "models",
  harness: "agents",
  runner: "agents",
  general: "interface",
};

export function normalizeSection(id: string | undefined): SettingsSectionId {
  if (id && SETTINGS_SECTIONS.some((section) => section.id === id)) return id as SettingsSectionId;
  if (id && ALIASES[id]) return ALIASES[id];
  return "setup";
}
