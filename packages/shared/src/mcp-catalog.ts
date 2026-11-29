/** One input the user fills before installing a marketplace MCP server. */
export interface McpCatalogField {
  key: string;
  label: string;
  /** `env` goes to the server's environment; `args` is a comma-separated list appended to the command. */
  target: "env" | "args";
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  hint?: string;
}

export type McpCatalogCategory = "dados" | "dev" | "produtividade" | "web" | "raciocinio";

/** A popular MCP server that the Marketplace installs into the user's `mcp_servers` map. */
export interface McpCatalogEntry {
  id: string;
  name: string;
  description: string;
  category: McpCatalogCategory;
  /** Pinned npm package (`name@version`). */
  package: string;
  homepage: string;
  fields: McpCatalogField[];
  /** Present in the user's `mcp_servers` map under `id`. */
  installed: boolean;
}

export interface McpCatalogInstallRequest {
  values: Record<string, string>;
}
