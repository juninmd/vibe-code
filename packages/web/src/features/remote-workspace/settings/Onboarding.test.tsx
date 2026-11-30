import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OnboardingState } from "@vibe-code/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({
  api: {
    settings: { get: vi.fn() },
    repos: { list: vi.fn() },
    integrations: {
      onboarding: {
        get: vi.fn(),
        saveSecretManager: vi.fn(),
        testSecretManager: vi.fn(),
        importAll: vi.fn(),
        saveCredential: vi.fn(),
      },
    },
  },
}));
vi.mock("../../../api/client", () => ({ api }));

import { Onboarding } from "./Onboarding";

const credential = (id: string, label: string, configured = false) => ({
  id,
  label,
  hint: "dica",
  configured,
  secretName: `vibe-code-${id}`,
});
const state = (project: string | null, configured = false): OnboardingState => ({
  secretManager: { project, prefix: "vibe-code-", credentials: "service-account" },
  credentials: [
    credential("github-token", "GitHub", configured),
    credential("openai-api-key", "OpenAI"),
  ],
});

function renderOnboarding() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Onboarding onGoto={vi.fn()} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  api.settings.get.mockResolvedValue({ github: { tokenSet: false }, apiKeys: {} });
  api.repos.list.mockResolvedValue([]);
});

describe("Onboarding", () => {
  it("saves the project, tests the connection and shows how many secrets are visible", async () => {
    api.integrations.onboarding.get.mockResolvedValue(state(null));
    api.integrations.onboarding.saveSecretManager.mockResolvedValue(state("my-project-1"));
    api.integrations.onboarding.testSecretManager.mockResolvedValue({ count: 3 });
    renderOnboarding();
    await userEvent.type(await screen.findByLabelText("Projeto Google Cloud"), "my-project-1");
    await userEvent.click(screen.getByRole("button", { name: "Salvar e testar conexão" }));
    expect(await screen.findByText("Conexão ok · 3 segredos visíveis.")).toBeTruthy();
    expect(api.integrations.onboarding.saveSecretManager).toHaveBeenCalledWith(
      "my-project-1",
      "vibe-code-"
    );
  });

  it("imports from Secret Manager and reports counts, never values", async () => {
    api.integrations.onboarding.get.mockResolvedValue(state("my-project-1"));
    api.integrations.onboarding.importAll.mockResolvedValue({
      imported: ["github-token"],
      missing: ["openai-api-key"],
      failed: [],
      state: state("my-project-1", true),
    });
    renderOnboarding();
    await userEvent.click(await screen.findByRole("button", { name: "Continuar" }));
    await userEvent.click(screen.getByRole("button", { name: "Importar do Secret Manager" }));
    expect(await screen.findByText("1 importadas · 1 não encontradas.")).toBeTruthy();
    await waitFor(() =>
      expect(screen.getAllByRole("img", { name: "Configurado" })).toHaveLength(1)
    );
  });

  it("lets the user skip Secret Manager and paste a credential directly", async () => {
    api.integrations.onboarding.get.mockResolvedValue(state(null));
    api.integrations.onboarding.saveCredential.mockResolvedValue(state(null, true));
    renderOnboarding();
    await userEvent.click(
      await screen.findByRole("button", { name: "Pular, digitar manualmente" })
    );
    expect(screen.queryByRole("button", { name: "Importar do Secret Manager" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Credencial GitHub"), "ghp_abcdefgh");
    await userEvent.click(screen.getAllByRole("button", { name: "Salvar" })[0] as HTMLElement);
    expect(api.integrations.onboarding.saveCredential).toHaveBeenCalledWith(
      "github-token",
      "ghp_abcdefgh",
      false
    );
  });
});
