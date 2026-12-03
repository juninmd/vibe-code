import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../workspaceTypes";
import { ChangesView } from "./ChangesView";

const mockDiff = vi.fn();
const mockDiffFile = vi.fn();

vi.mock("../../../api/client", () => ({
  api: {
    tasks: {
      diff: (...args: unknown[]) => mockDiff(...args),
      diffFile: (...args: unknown[]) => mockDiffFile(...args),
    },
  },
}));

const PATCH_APP = `diff --git a/src/features/app.ts b/src/features/app.ts
--- a/src/features/app.ts
+++ b/src/features/app.ts
@@ -1,4 +1,5 @@
 const alpha = 1;
-const beta = 2;
+const beta = 20;
+const alphaNext = 30;
 export { alpha, beta };
@@ -10,2 +11,3 @@
 const tail = true;
+const done = true;
`;

const PATCH_TEST = `diff --git a/src/features/zeta.test.ts b/src/features/zeta.test.ts
--- a/src/features/zeta.test.ts
+++ b/src/features/zeta.test.ts
@@ -1,2 +1,3 @@
 import { alpha } from "./app";
+expect(alpha).toBe(1);
`;

const DIFF_SUMMARY = {
  files: [
    { path: "src/features/app.ts", status: "modified", additions: 1200, deletions: 40 },
    { path: "src/features/zeta.test.ts", status: "added", additions: 15, deletions: 0 },
    { path: "bun.lock", status: "modified", additions: 300, deletions: 10 },
  ],
  totalAdditions: 1515,
  totalDeletions: 50,
};

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    selected: {
      id: "task-1",
      title: "Feature",
      projectId: "p1",
      status: "waiting",
      updatedAt: new Date().toISOString(),
      conversational: true,
      branch: "feat/demo",
      reviewAvailable: true,
      engine: "opencode",
    },
    send: vi.fn().mockResolvedValue(true),
    ...overrides,
  } as unknown as Workspace;
}

function renderChanges(workspace = makeWorkspace()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ChangesView workspace={workspace} />
    </QueryClientProvider>
  );
}

describe("ChangesView", () => {
  beforeEach(() => {
    localStorage.clear();
    mockDiff.mockResolvedValue(DIFF_SUMMARY);
    mockDiffFile.mockImplementation((_id: string, path: string) =>
      Promise.resolve({ patch: path.includes("test") ? PATCH_TEST : PATCH_APP })
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
  });

  it("renders compacted directory tree with rolled-up +/- stats and toggles to flat list", async () => {
    renderChanges();

    const nav = await screen.findByRole("navigation", { name: "Arquivos alterados" });
    const dirBtn = within(nav).getByRole("button", { name: /src\/features/ });
    expect(dirBtn).toBeInTheDocument();
    expect(within(dirBtn).getByText("+1,215")).toBeInTheDocument();
    expect(within(dirBtn).getByText("−40")).toBeInTheDocument();

    // Collapse all folders hides nested files; Expand all restores them
    fireEvent.click(within(nav).getByRole("button", { name: "Recolher pastas" }));
    expect(within(nav).queryByRole("button", { name: /app\.ts/ })).not.toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Expandir pastas" }));
    expect(within(nav).getByRole("button", { name: /app\.ts/ })).toBeInTheDocument();

    // Switch to flat list
    fireEvent.click(screen.getByRole("button", { name: "Lista" }));
    expect(within(nav).queryByRole("button", { name: "Recolher pastas" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /app\.ts/ })).toBeInTheDocument();
  });

  it("toggles unified/split view (persisted), word wrap, and supports inline commenting in split view", async () => {
    renderChanges();
    await screen.findByText(/const beta = 20;/);

    // Toggle word wrap
    fireEvent.click(screen.getByRole("button", { name: "Quebrar linhas" }));
    expect(document.querySelector(".rw-dl.is-wrap")).not.toBeNull();
    expect(localStorage.getItem("rw.diffWordWrap")).toBe("1");

    // Toggle split view
    fireEvent.click(screen.getByRole("button", { name: "Lado a lado" }));
    expect(localStorage.getItem("rw.diffLayout")).toBe("split");
    expect(document.querySelectorAll(".rw-dl-split-row").length).toBeGreaterThan(0);

    // Comment on a line in split view
    const commentButtons = screen.getAllByRole("button", { name: "Comentar a linha 2" });
    fireEvent.click(commentButtons[0]);
    const editor = screen.getByRole("textbox", { name: "Nota de revisão" });
    fireEvent.change(editor, { target: { value: "Ajustar constante" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar nota" }));
    expect(screen.getByText("Ajustar constante")).toBeInTheDocument();
  });

  it("hides test and generated files with counts and shows breakdown popover formatted with en-US", async () => {
    renderChanges();
    const nav = await screen.findByRole("navigation", { name: "Arquivos alterados" });

    // Breakdown popover
    fireEvent.click(screen.getByRole("button", { name: "Resumo por tipo" }));
    const popover = screen.getByRole("region", { name: "Resumo por tipo" });
    expect(within(popover).getByText("+1,200")).toBeInTheDocument();
    expect(within(popover).getByText("+1,515")).toBeInTheDocument();
    expect(within(popover).getByText("−50")).toBeInTheDocument();

    // Hide tests and generated
    fireEvent.click(screen.getByRole("button", { name: /Ocultar testes \(1\)/ }));
    expect(within(nav).queryByRole("button", { name: /zeta\.test\.ts/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Ocultar gerados \(1\)/ }));
    expect(within(nav).queryByRole("button", { name: /bun\.lock/ })).not.toBeInTheDocument();

    // Filtering out everything shows empty state with single recovery button
    fireEvent.change(screen.getByLabelText("Filtrar arquivos"), { target: { value: "nope" } });
    expect(screen.getByText("Nenhum arquivo com esses filtros.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar todos" }));
    expect(within(nav).getByRole("button", { name: /bun\.lock/ })).toBeInTheDocument();
  });

  it("copies file path and supports in-diff search stepping with Enter/Shift+Enter", async () => {
    renderChanges();
    await screen.findByText(/const alphaNext = 30;/);

    // Copy file path
    fireEvent.click(screen.getByRole("button", { name: "Copiar caminho" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith("src/features/app.ts")
    );

    // Open in-diff search and step through matches for "alpha"
    fireEvent.click(screen.getByRole("button", { name: "Buscar no diff" }));
    const searchInput = screen.getByRole("searchbox", { name: "Buscar texto no diff" });
    fireEvent.change(searchInput, { target: { value: "alpha" } });

    expect(screen.getByText("1 de 3")).toBeInTheDocument();
    expect(document.querySelectorAll("mark.rw-diff-match-mark").length).toBeGreaterThanOrEqual(3);

    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(screen.getByText("2 de 3")).toBeInTheDocument();

    fireEvent.keyDown(searchInput, { key: "Enter", shiftKey: true });
    expect(screen.getByText("1 de 3")).toBeInTheDocument();
  });

  it("handles j/k/v shortcuts without clicking container and ignores them when a modal is open", async () => {
    renderChanges();
    await screen.findByText(/const beta = 20;/);

    // Press j to advance from app.ts -> zeta.test.ts in tree order
    fireEvent.keyDown(window, { key: "j" });
    await waitFor(() =>
      expect(mockDiffFile).toHaveBeenCalledWith("task-1", "src/features/zeta.test.ts")
    );

    // Press v to mark viewed: the review moves on to the next unviewed file (wraps to app.ts)
    fireEvent.keyDown(window, { key: "v" });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Visto" })).not.toBeChecked());
    expect(screen.getByTitle("src/features/app.ts")).toBeInTheDocument();

    // u jumps to the next file still unviewed, skipping the one just reviewed
    fireEvent.keyDown(window, { key: "u" });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Visto" })).not.toBeChecked());

    // Open modal blocks j/k shortcuts
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);
    const calls = mockDiffFile.mock.calls.length;
    fireEvent.keyDown(window, { key: "k" });
    expect(mockDiffFile.mock.calls.length).toBe(calls);
  });
});
