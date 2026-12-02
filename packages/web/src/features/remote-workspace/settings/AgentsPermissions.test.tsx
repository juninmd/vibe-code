import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../api/client", () => ({
  api: {
    settings: { get: vi.fn().mockResolvedValue({}), runner: { get: vi.fn() } },
    engines: { list: vi.fn().mockResolvedValue([]), harnessModels: vi.fn().mockResolvedValue([]) },
  },
}));

import type { useRemoteWorkspace } from "../useRemoteWorkspace";
import { AgentsSection } from "./AgentsSection";

describe("global agent permissions", () => {
  it("edits the default for new sessions from Settings", async () => {
    const setSupervised = vi.fn();
    const workspace = {
      engine: "opencode",
      model: "",
      effort: "",
      supervised: false,
      setSupervised,
    } as unknown as ReturnType<typeof useRemoteWorkspace>;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentsSection workspace={workspace} />
      </QueryClientProvider>
    );
    const select = screen.getByRole("combobox", { name: "Permissões do agente" });
    expect(select).toHaveValue("full");
    await userEvent.selectOptions(select, "supervised");
    expect(setSupervised).toHaveBeenCalledWith(true);
  });
});
