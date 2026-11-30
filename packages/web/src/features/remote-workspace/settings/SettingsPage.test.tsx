import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { McpCatalogEntry } from "@vibe-code/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({
  api: {
    settings: { get: vi.fn(), runner: { get: vi.fn() } },
    repos: { list: vi.fn() },
    integrations: {
      mcp: vi.fn(),
      catalog: vi.fn(),
      install: vi.fn(),
      uninstall: vi.fn(),
      onboarding: { get: vi.fn().mockResolvedValue(undefined) },
    },
  },
}));
vi.mock("../../../api/client", () => ({ api }));

import type { useRemoteWorkspace } from "../useRemoteWorkspace";
import { SettingsPage } from "./SettingsPage";
import { normalizeSection } from "./sections";

const notion: McpCatalogEntry = {
  id: "notion",
  name: "Notion",
  description: "Páginas do Notion.",
  category: "produtividade",
  package: "@notionhq/notion-mcp-server@2.6.1",
  homepage: "https://example.com",
  fields: [{ key: "NOTION_TOKEN", label: "Token", target: "env", secret: true, required: true }],
  installed: false,
};
const memory: McpCatalogEntry = { ...notion, id: "memory", name: "Memory", fields: [] };

function renderPage(section: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SettingsPage
        initialSection={section}
        workspace={{} as ReturnType<typeof useRemoteWorkspace>}
        compact={false}
        setCompact={vi.fn()}
        inspector
        setInspector={vi.fn()}
      />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.integrations.mcp.mockResolvedValue([]);
  api.integrations.catalog.mockResolvedValue([notion, memory]);
});

describe("Settings by action", () => {
  it("no longer offers a runner choice and keeps old deep links working", () => {
    renderPage("setup");
    const nav = screen.getByRole("navigation", { name: "Seções de configurações" });
    expect(within(nav).queryByText(/Execução/)).toBeNull();
    expect(within(nav).getByRole("button", { name: /Marketplace MCP/ })).toBeInTheDocument();
    expect(normalizeSection("runner")).toBe("agents");
    expect(normalizeSection("github")).toBe("accounts");
    expect(normalizeSection("nope")).toBe("setup");
  });

  it("installs a server without fields in one click", async () => {
    api.integrations.install.mockResolvedValue([notion, { ...memory, installed: true }]);
    renderPage("marketplace");
    await userEvent.click(await screen.findByRole("button", { name: "Instalar Memory" }));
    expect(api.integrations.install).toHaveBeenCalledWith("memory", {});
    expect(await screen.findByText("✓ Instalado")).toBeInTheDocument();
  });

  it("asks for required fields before installing, and sends only what was typed", async () => {
    api.integrations.install.mockResolvedValue([{ ...notion, installed: true }, memory]);
    renderPage("marketplace");
    await userEvent.click(await screen.findByRole("button", { name: "Instalar Notion" }));
    const form = screen.getByRole("form", { name: "Instalar Notion" });
    const submit = within(form).getByRole("button", { name: "Instalar" });
    expect(submit).toBeDisabled();
    await userEvent.type(within(form).getByLabelText("Token"), "ntn_x");
    await userEvent.click(submit);
    await waitFor(() =>
      expect(api.integrations.install).toHaveBeenCalledWith("notion", { NOTION_TOKEN: "ntn_x" })
    );
  });

  it("filters by search", async () => {
    renderPage("marketplace");
    await screen.findByText("Notion");
    await userEvent.type(screen.getByRole("searchbox", { name: "Buscar servidor MCP" }), "memo");
    expect(screen.queryByText("Notion")).toBeNull();
    expect(screen.getByText("Memory")).toBeInTheDocument();
  });
});
