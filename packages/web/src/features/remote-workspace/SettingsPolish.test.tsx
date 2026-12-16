import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { McpConnection } from "@vibe-code/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../theme/ThemeProvider";

const { api } = vi.hoisted(() => ({
  api: {
    skills: { index: vi.fn().mockResolvedValue([]) },
    terminal: { state: vi.fn().mockResolvedValue({ live: false, applied: [] }) },
    vscode: { status: vi.fn().mockResolvedValue({ enabled: false }) },
    settings: {
      get: vi.fn(),
      update: vi.fn(),
      testConnection: vi.fn(),
      litellmHealth: vi.fn(),
    },
    customProviders: {
      list: vi.fn(),
      save: vi.fn(),
      remove: vi.fn(),
      test: vi.fn(),
    },
    integrations: {
      onboarding: { get: vi.fn().mockResolvedValue(undefined) },
      mcp: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      setEnabled: vi.fn(),
      saveGitLabToken: vi.fn(),
      saveGitLabApp: vi.fn(),
    },
    repos: {
      list: vi.fn(),
      branches: vi.fn(),
    },
    projects: {
      list: vi.fn(),
    },
    tasks: {
      list: vi.fn(),
      create: vi.fn(),
      message: vi.fn(),
      launch: vi.fn(),
      runs: vi.fn(),
      pullRequest: vi.fn(),
      approvals: vi.fn(),
      diff: vi.fn(),
      artifacts: vi.fn(),
    },
    runs: {
      logs: vi.fn(),
    },
    engines: {
      list: vi.fn(),
      harnessModels: vi.fn(),
    },
  },
}));
vi.mock("../../api/client", () => ({ api, getApiKey: () => null }));

import { ManagementViews } from "./ManagementViews";
import { McpConnections } from "./McpConnections";
import RemoteWorkspace from "./RemoteWorkspace";
import { useRemoteWorkspace } from "./useRemoteWorkspace";

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

const baseMcp: McpConnection[] = [
  {
    id: "github",
    enabled: true,
    connected: false,
    method: null,
    authless: false,
    oauthAvailable: true,
    overridden: false,
  },
  {
    id: "gitlab",
    enabled: true,
    connected: false,
    method: null,
    authless: false,
    oauthAvailable: false,
    overridden: false,
  },
  {
    id: "playwright",
    enabled: true,
    connected: true,
    method: null,
    authless: true,
    oauthAvailable: false,
    overridden: false,
  },
  {
    id: "context7",
    enabled: true,
    connected: true,
    method: null,
    authless: true,
    oauthAvailable: false,
    overridden: false,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  api.customProviders.list.mockResolvedValue([]);
  api.repos.list.mockResolvedValue([]);
  api.projects.list.mockResolvedValue([]);
  api.tasks.list.mockResolvedValue([]);
  api.tasks.runs.mockResolvedValue([]);
  api.tasks.approvals.mockResolvedValue([]);
  api.tasks.diff.mockResolvedValue({ files: [], totalAdditions: 0, totalDeletions: 0 });
  api.tasks.artifacts.mockResolvedValue([]);
  api.runs.logs.mockResolvedValue([]);
  api.engines.list.mockResolvedValue([]);
  api.engines.harnessModels.mockResolvedValue([]);
  api.repos.branches.mockResolvedValue(["main"]);
});

function openUnifiedSession() {
  window.history.replaceState(null, "", "/?session=unified");
  api.repos.list.mockResolvedValue([{ id: "repo-1", name: "vibe-code", defaultBranch: "main" }]);
  api.tasks.list.mockResolvedValue([
    {
      id: "unified",
      repoId: "repo-1",
      title: "Unified",
      description: "",
      status: "review",
      tags: ["remote-session"],
    },
  ]);
}

describe("Settings & header UX polish", () => {
  it("shows Configurada badges only for saved LLM credentials", async () => {
    api.settings.get.mockResolvedValue({
      github: { tokenSet: true, username: "octocat" },
      apiKeys: {
        anthropic: { tokenSet: true },
        openai: { tokenSet: false },
        gemini: { tokenSet: true },
      },
      opencodeGo: { tokenSet: true },
      litellm: { baseUrl: "http://localhost:4000", enabled: true, apiKeySet: true, models: [] },
      maxAgents: 2,
      mcpServers: {},
    });

    const client = makeClient();
    render(
      <QueryClientProvider client={client}>
        <ManagementViews
          page="settings"
          settingsSection="providers"
          workspace={{} as ReturnType<typeof useRemoteWorkspace>}
          compact={false}
          setCompact={vi.fn()}
          inspector={true}
          setInspector={vi.fn()}
          onPage={vi.fn()}
        />
      </QueryClientProvider>
    );

    const badges = await screen.findAllByText("Configurada");
    // anthropic, gemini, opencodeGo, litellm = 4 configured; openai = not configured
    expect(badges).toHaveLength(4);
    const openaiLabel = screen.getByLabelText("Chave openai").closest("label");
    expect(openaiLabel).not.toBeNull();
    expect(within(openaiLabel as HTMLElement).queryByText("Configurada")).toBeNull();
  });

  it("shows GitHub MCP note only when GitHub is disconnected and nests GitLab form under GitLab MCP", async () => {
    api.integrations.mcp.mockResolvedValue(baseMcp);
    const client = makeClient();
    const { container, unmount } = render(
      <QueryClientProvider client={client}>
        <McpConnections onOpenGitHub={vi.fn()} />
      </QueryClientProvider>
    );

    expect(await screen.findByText(/O GitHub MCP usa o token da aba/i)).toBeInTheDocument();

    const gitlabSection = container.querySelector('[data-mcp="gitlab"]');
    const context7Section = container.querySelector('[data-mcp="context7"]');
    expect(gitlabSection).not.toBeNull();
    expect(context7Section).not.toBeNull();
    expect(
      within(gitlabSection as HTMLElement).getByRole("form", { name: "Token do GitLab" })
    ).toBeInTheDocument();
    expect(
      (gitlabSection as HTMLElement).compareDocumentPosition(context7Section as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    unmount();

    api.integrations.mcp.mockResolvedValue(
      baseMcp.map((item) => (item.id === "github" ? { ...item, connected: true } : item))
    );
    const client2 = makeClient();
    render(
      <QueryClientProvider client={client2}>
        <McpConnections onOpenGitHub={vi.fn()} />
      </QueryClientProvider>
    );
    await screen.findByText("GitHub MCP");
    expect(screen.queryByText(/O GitHub MCP usa o token da aba/i)).toBeNull();
  });

  it("ignores consumed, composing and repeated palette shortcuts", () => {
    openUnifiedSession();
    render(
      <QueryClientProvider client={makeClient()}>
        <ThemeProvider>
          <RemoteWorkspace />
        </ThemeProvider>
      </QueryClientProvider>
    );
    const apple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const shortcut = { key: "k", ctrlKey: !apple, metaKey: apple, cancelable: true };
    const palette = "Buscar comandos e sessões.";
    const consumed = new KeyboardEvent("keydown", shortcut);
    consumed.preventDefault();
    act(() => window.dispatchEvent(consumed));
    expect(screen.queryByPlaceholderText(palette)).toBeNull();

    act(() =>
      window.dispatchEvent(new KeyboardEvent("keydown", { ...shortcut, isComposing: true }))
    );
    expect(screen.queryByPlaceholderText(palette)).toBeNull();

    act(() => window.dispatchEvent(new KeyboardEvent("keydown", shortcut)));
    expect(screen.getByPlaceholderText(palette)).toBeInTheDocument();
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { ...shortcut, repeat: true })));
    expect(screen.getByPlaceholderText(palette)).toBeInTheDocument();
  });

  it("keeps the saved draft while browsing previous prompts", async () => {
    openUnifiedSession();
    localStorage.setItem("rw-drafts", '{"unified":"unsent draft"}');
    localStorage.setItem("rw-prompt-history", '["previous prompt"]');
    try {
      render(
        <QueryClientProvider client={makeClient()}>
          <ThemeProvider>
            <RemoteWorkspace />
          </ThemeProvider>
        </QueryClientProvider>
      );
      await screen.findByRole("heading", { name: "Unified" });
      const composer = screen.getByRole("textbox", { name: "Mensagem para o agente" });
      expect(composer).toHaveValue("unsent draft");
      fireEvent.keyDown(composer, { key: "ArrowUp", isComposing: true });
      expect(composer).toHaveValue("unsent draft");
      fireEvent.keyDown(composer, { key: "ArrowUp" });
      expect(composer).toHaveValue("previous prompt");
      expect(JSON.parse(localStorage.getItem("rw-drafts") ?? "{}")).toEqual({
        unified: "unsent draft",
      });
      fireEvent.keyDown(composer, { key: "ArrowDown" });
      expect(composer).toHaveValue("unsent draft");
      fireEvent.keyDown(composer, { key: "ArrowUp" });
      fireEvent.click(screen.getByRole("button", { name: "Nova sessão" }));
      const newComposer = screen.getByRole("textbox", { name: "Mensagem para o agente" });
      fireEvent.keyDown(newComposer, { key: "ArrowDown" });
      expect(newComposer).toHaveValue("");
    } finally {
      localStorage.removeItem("rw-drafts");
      localStorage.removeItem("rw-prompt-history");
    }
  });

  it("hides the context panel toggle button on Settings and management views", async () => {
    openUnifiedSession();
    api.settings.get.mockResolvedValue({
      github: { tokenSet: false },
      apiKeys: {
        anthropic: { tokenSet: false },
        openai: { tokenSet: false },
        gemini: { tokenSet: false },
      },
      opencodeGo: { tokenSet: false },
      litellm: { baseUrl: "", enabled: false, apiKeySet: false, models: [] },
      maxAgents: 1,
      mcpServers: {},
    });

    const client = makeClient();
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <RemoteWorkspace />
        </ThemeProvider>
      </QueryClientProvider>
    );

    expect(screen.getByRole("button", { name: "Alternar painel de contexto" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Configurações" }));

    expect(screen.queryByRole("button", { name: "Alternar painel de contexto" })).toBeNull();
  });

  it.each([true, false])(
    "keeps the selected session when background creation succeeds=%s",
    async (succeeds) => {
      api.repos.list.mockResolvedValue([
        { id: "repo-1", name: "vibe-code", defaultBranch: "main", status: "ready" },
      ]);
      api.tasks.list.mockResolvedValue([
        { id: "existing", repoId: "repo-1", title: "Existing", status: "review", tags: [] },
      ]);
      api.engines.list.mockResolvedValue([{ name: "opencode", supportsResume: true }]);
      let resolveCreation: (task: { id: string }) => void = () => {};
      api.tasks.create.mockReturnValue(
        new Promise((resolve, reject) => {
          resolveCreation = (task) => {
            if (succeeds) resolve(task);
            else reject(new Error("Creation failed"));
          };
        })
      );
      api.tasks.launch.mockResolvedValue({});
      const client = makeClient();
      const { result } = renderHook(() => useRemoteWorkspace(), {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      });
      await waitFor(() => expect(result.current.engines.data).toBeDefined());
      await waitFor(() => expect(result.current.project?.id).toBe("repo-1"));
      act(() => result.current.newSession("repo-1"));
      let pending: Promise<boolean> | undefined;
      act(() => {
        pending = result.current.send("Create another session");
      });
      expect(api.tasks.create).toHaveBeenCalledOnce();
      act(() => result.current.selectSession("existing"));
      await act(async () => {
        resolveCreation({ id: "created" });
        expect(await pending).toBe(succeeds);
      });
      expect(result.current.selected?.id).toBe("existing");
      expect(result.current.sendError).toBeNull();
      expect(new URL(window.location.href).searchParams.get("session")).toBe("existing");
    }
  );

  it("keeps a different project's draft active when creation completes", async () => {
    api.repos.list.mockResolvedValue([
      { id: "repo-1", name: "vibe-code", defaultBranch: "main", status: "ready" },
    ]);
    api.projects.list.mockResolvedValue(
      ["default", "other"].map((id) => ({ id, name: id, repoIds: ["repo-1"] }))
    );
    api.engines.list.mockResolvedValue([{ name: "opencode", supportsResume: true }]);
    api.tasks.launch.mockResolvedValue({});
    let complete = (_value: { id: string }) => {};
    api.tasks.create.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve;
      })
    );
    const client = makeClient();
    const { result } = renderHook(() => useRemoteWorkspace(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.activeProject?.id).toBe("default"));
    await waitFor(() => expect(result.current.engines.data).toBeDefined());
    act(() => result.current.newSession("repo-1"));
    const originalKey = result.current.draftId;
    expect(result.current.legacyDraftId).toBe("new-repo-1");
    let pending: Promise<boolean> | undefined;
    act(() => {
      pending = result.current.send("Create in default");
    });
    expect(api.tasks.create).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "default" })
    );
    act(() => result.current.setActiveProjectId("other"));
    expect(result.current.sending).toBe(false);
    expect(result.current.draftId).not.toBe(originalKey);
    expect(result.current.legacyDraftId).toBeUndefined();
    await act(async () => {
      complete({ id: "created" });
      expect(await pending).toBe(true);
    });
    expect(result.current.activeProject?.id).toBe("other");
    expect(new URL(window.location.href).searchParams.has("session")).toBe(false);
  });

  it("preserves the next model and engine chosen in another session while a send completes", async () => {
    api.repos.list.mockResolvedValue([
      { id: "repo-1", name: "vibe-code", defaultBranch: "main", status: "ready" },
    ]);
    api.tasks.list.mockResolvedValue(
      ["task-a", "task-b"].map((id) => ({
        id,
        repoId: "repo-1",
        title: id,
        engine: "opencode",
        status: "review",
        tags: ["remote-session"],
      }))
    );
    let completeMessage = () => {};
    api.tasks.message.mockReturnValue(
      new Promise<void>((resolve) => {
        completeMessage = resolve;
      })
    );
    window.history.replaceState(null, "", "/?session=task-a");
    const client = makeClient();
    const { result } = renderHook(() => useRemoteWorkspace(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.selected?.id).toBe("task-a"));
    let pending: Promise<boolean> | undefined;
    act(() => {
      pending = result.current.send("Continue session A");
    });
    expect(api.tasks.message).toHaveBeenCalledOnce();
    expect(result.current.sending).toBe(true);
    await expect(result.current.send("Duplicate send")).resolves.toBe(false);
    act(() => result.current.selectSession("task-b"));
    expect(result.current.sending).toBe(false);
    act(() => {
      result.current.setNextModel("model-b");
      result.current.setNextEngine("claude-code");
    });
    let completeSecondMessage = () => {};
    api.tasks.message.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        completeSecondMessage = resolve;
      })
    );
    let secondPending: Promise<boolean> | undefined;
    act(() => {
      secondPending = result.current.send("Continue session B");
    });
    expect(api.tasks.message).toHaveBeenCalledTimes(2);
    expect(result.current.sending).toBe(true);
    await act(async () => {
      completeMessage();
      expect(await pending).toBe(true);
    });
    expect(result.current.nextModel).toBe("model-b");
    expect(result.current.nextEngine).toBe("claude-code");
    expect(result.current.sending).toBe(true);
    await act(async () => {
      completeSecondMessage();
      expect(await secondPending).toBe(true);
    });
    expect(result.current.sending).toBe(false);
  });

  it("persists prompts independently when two conversations send in parallel", async () => {
    api.integrations.mcp.mockResolvedValue([]);
    api.repos.list.mockResolvedValue([
      { id: "repo-1", name: "vibe-code", defaultBranch: "main", status: "ready" },
    ]);
    api.tasks.list.mockResolvedValue(
      ["task-a", "task-b"].map((id) => ({
        id,
        repoId: "repo-1",
        title: id,
        engine: "opencode",
        status: "review",
        tags: ["remote-session"],
        updatedAt: new Date().toISOString(),
      }))
    );
    const complete = new Map<string, () => void>();
    api.tasks.message.mockImplementation(
      (id: string) => new Promise<void>((resolve) => complete.set(id, resolve))
    );
    window.history.replaceState(null, "", "/?session=task-a");
    localStorage.removeItem("rw-prompt-history");
    try {
      render(
        <QueryClientProvider client={makeClient()}>
          <ThemeProvider>
            <RemoteWorkspace />
          </ThemeProvider>
        </QueryClientProvider>
      );
      const messageField = () => screen.getByRole("textbox", { name: "Mensagem para o agente" });
      await screen.findByText("task-b");
      fireEvent.change(messageField(), { target: { value: "Prompt A" } });
      fireEvent.keyDown(messageField(), { key: "Enter" });
      expect(complete.has("task-a")).toBe(true);
      fireEvent.click(screen.getByText("task-b"));
      fireEvent.change(messageField(), { target: { value: "Prompt B" } });
      fireEvent.keyDown(messageField(), { key: "Enter" });
      expect(complete.has("task-b")).toBe(true);
      await act(async () => complete.get("task-b")?.());
      await act(async () => complete.get("task-a")?.());
      expect(JSON.parse(localStorage.getItem("rw-prompt-history") ?? "[]")).toEqual([
        "Prompt A",
        "Prompt B",
      ]);
    } finally {
      localStorage.removeItem("rw-prompt-history");
      localStorage.removeItem("rw-drafts");
    }
  });

  it("scopes PR publishing state to the originating session so switching sessions does not leak it", async () => {
    let resolvePr: ((value: unknown) => void) | undefined;
    api.tasks.pullRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePr = resolve;
        })
    );
    api.repos.list.mockResolvedValue([
      {
        id: "repo-1",
        name: "vibe-code",
        owner: "juninmd",
        url: "https://github.com/juninmd/vibe-code",
        defaultBranch: "main",
        provider: "github",
        status: "ready",
      },
    ]);
    api.tasks.list.mockResolvedValue([
      {
        id: "task-a",
        repoId: "repo-1",
        title: "Sessão A",
        description: "A",
        status: "review",
        engine: "opencode",
        branchName: "vibe/a",
        tags: ["remote-session"],
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
      {
        id: "task-b",
        repoId: "repo-1",
        title: "Sessão B",
        description: "B",
        status: "review",
        engine: "opencode",
        branchName: "vibe/b",
        tags: ["remote-session"],
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    ]);

    window.history.replaceState(null, "", "/?session=task-a");
    const client = makeClient();
    const { result } = renderHook(() => useRemoteWorkspace(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.selected?.id).toBe("task-a"));

    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = result.current.createPullRequest();
    });
    expect(result.current.publishing).toBe(true);

    // Switching to session B must not leak publishing state.
    act(() => {
      result.current.selectSession("task-b");
    });
    expect(result.current.selected?.id).toBe("task-b");
    expect(result.current.publishing).toBe(false);

    // Creating a new session must not leak publishing state either.
    act(() => {
      result.current.newSession("repo-1");
    });
    expect(result.current.selected).toBeNull();
    expect(result.current.publishing).toBe(false);

    // Switching back to session A still reflects its in-flight publish until resolved.
    act(() => {
      result.current.selectSession("task-a");
    });
    expect(result.current.publishing).toBe(true);

    await act(async () => {
      resolvePr?.({ prUrl: "https://github.com/juninmd/vibe-code/pull/1" });
      await pending;
    });
    expect(result.current.publishing).toBe(false);
  });
});
