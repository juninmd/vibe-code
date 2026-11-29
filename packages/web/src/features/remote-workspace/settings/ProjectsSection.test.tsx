import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { useRemoteWorkspace } from "../useRemoteWorkspace";

const { api } = vi.hoisted(() => ({
  api: {
    repos: { list: vi.fn(), remove: vi.fn(), create: vi.fn(), updateDefaults: vi.fn() },
    projects: { list: vi.fn(), remove: vi.fn(), create: vi.fn() },
  },
}));
vi.mock("../../../api/client", () => ({ api, getApiKey: () => null }));

import { ProjectsSection } from "./ProjectsSection";

function renderSection() {
  const workspace = {
    data: { refetch: vi.fn() },
    sessions: [{ projectId: "repo-1" }],
    archivedSessions: [{ projectId: "repo-1" }],
  } as unknown as ReturnType<typeof useRemoteWorkspace>;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectsSection workspace={workspace} />
    </QueryClientProvider>
  );
}

describe("deleting projects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.repos.list.mockResolvedValue([
      { id: "repo-1", name: "api", defaultBranch: "main", status: "ready" },
    ]);
    api.projects.list.mockResolvedValue([{ id: "p1", name: "Backend", repoIds: ["repo-1"] }]);
  });

  it("states what is lost and deletes a repository only after confirmation", async () => {
    api.repos.remove.mockResolvedValue({ ok: true });
    renderSection();
    await userEvent.click(await screen.findByRole("button", { name: "Excluir api" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("2 sessão(ões)");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Nada é apagado no GitHub");
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(api.repos.remove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Excluir api" }));
    await userEvent.click(screen.getByRole("button", { name: "Excluir projeto" }));
    expect(api.repos.remove).toHaveBeenCalledWith("repo-1");
    expect(await screen.findByText("Projeto api excluído.")).toBeInTheDocument();
  });

  it("deletes a project group without touching its repositories, and shows failures", async () => {
    api.projects.remove.mockRejectedValue(new Error("Project access denied"));
    renderSection();
    await userEvent.click(await screen.findByRole("button", { name: "Excluir Backend" }));
    await userEvent.click(screen.getByRole("button", { name: "Excluir projeto" }));
    expect(api.projects.remove).toHaveBeenCalledWith("p1");
    expect(api.repos.remove).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("Project access denied");
  });
});
