import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HarnessModel } from "@vibe-code/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filterModels, groupModels, ModelPicker, modelNote, providerNote } from "./ModelPicker";

const models: HarnessModel[] = [
  { id: "google/gemini-4-neon", name: "google/gemini-4-neon", efforts: [] },
  { id: "opencode-go/glm-5.3", name: "opencode-go/glm-5.3", efforts: ["high", "low"] },
  { id: "opencode-go/deepseek-v4.1-flash", name: "DeepSeek 4.1 Flash", efforts: [] },
  { id: "litellm/cloud/auto", name: "litellm/cloud/auto", efforts: [] },
];

function setup(value = "", onChange = vi.fn()) {
  render(
    <ModelPicker
      value={value}
      models={models}
      onChange={onChange}
      defaultLabel="Modelo padrão"
      ariaLabel="Modelo da sessão"
    />
  );
  return { onChange };
}

function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: "Modelo da sessão" }));
  return screen.getByRole("combobox", { name: "Pesquisar modelo da sessão" });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("filterModels", () => {
  it("matches provider and model with independent tokens", () => {
    expect(filterModels(models, "go glm").map((model) => model.id)).toEqual([
      "opencode-go/glm-5.3",
    ]);
    expect(filterModels(models, "litellm").map((model) => model.id)).toEqual([
      "litellm/cloud/auto",
    ]);
  });

  it("matches the display name and ignores accents and case", () => {
    expect(filterModels(models, "DEEPSEEK").map((model) => model.id)).toEqual([
      "opencode-go/deepseek-v4.1-flash",
    ]);
    expect(filterModels([{ id: "x/áudio", name: "Áudio", efforts: [] }], "audio")).toHaveLength(1);
  });

  it("returns every model for an empty query", () => {
    expect(filterModels(models, "  ")).toBe(models);
  });
});

describe("groupModels", () => {
  it("puts the first-party providers first and keeps CLI order inside a group", () => {
    expect(groupModels(models).map(([provider]) => provider)).toEqual([
      "opencode-go",
      "litellm",
      "google",
    ]);
    expect(groupModels(models)[0][1].map((model) => model.id)).toEqual([
      "opencode-go/glm-5.3",
      "opencode-go/deepseek-v4.1-flash",
    ]);
  });
});

describe("provider cost notes", () => {
  it("separates the OpenCode Go subscription from paid Zen credits", () => {
    expect(providerNote("opencode-go")).toBe("assinatura");
    expect(providerNote("opencode")).toBe("zen");
    expect(providerNote("litellm")).toBe("gateway");
    expect(providerNote("google")).toBeNull();
    expect(modelNote("opencode-go/deepseek-v4.1-flash")).toBe("assinatura");
    expect(modelNote("opencode/deepseek-v4.1-flash-free")).toBe("grátis");
    expect(modelNote("opencode/deepseek-v4.1-flash")).toBe("créditos");
  });

  it("shows the note next to each option", () => {
    render(
      <ModelPicker
        value=""
        models={[
          { id: "opencode/deepseek-v4.1-flash", name: "deepseek-v4.1-flash", efforts: [] },
          { id: "opencode-go/glm-5.3", name: "glm-5.3", efforts: [] },
        ]}
        onChange={vi.fn()}
        defaultLabel="Modelo padrão"
        ariaLabel="Modelo da sessão"
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Modelo da sessão" }));
    expect(screen.getByRole("option", { name: /deepseek-v4\.1-flash.*créditos/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /glm-5\.3.*assinatura/ })).toBeTruthy();
    expect(screen.getByText("zen")).toBeTruthy();
  });
});

describe("ModelPicker", () => {
  it("opens with a search field and every model grouped by provider", () => {
    setup();
    openPicker();
    expect(screen.getByRole("option", { name: "Modelo padrão" })).toBeTruthy();
    expect(screen.getByRole("option", { name: /glm-5\.3/ })).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(models.length + 1);
    expect(screen.getByText("google")).toBeTruthy();
    // Efforts are surfaced as a hint on the option.
    expect(screen.getByText("high, low")).toBeTruthy();
  });

  it("filters while typing and selects the clicked model", () => {
    const { onChange } = setup();
    const search = openPicker();
    fireEvent.change(search, { target: { value: "glm" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.queryByText("google/gemini-4-neon")).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /glm-5\.3/ }));
    expect(onChange).toHaveBeenCalledWith("opencode-go/glm-5.3");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("selects with the keyboard and closes on Escape without changing", () => {
    const { onChange } = setup();
    const search = openPicker();
    fireEvent.change(search, { target: { value: "glm" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("opencode-go/glm-5.3");

    onChange.mockClear();
    const reopened = openPicker();
    fireEvent.keyDown(reopened, { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("goes back to the harness default", () => {
    const { onChange } = setup("opencode-go/glm-5.3");
    openPicker();
    fireEvent.click(screen.getByRole("option", { name: "Modelo padrão" }));
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("explains an empty result instead of showing a blank list", () => {
    setup();
    fireEvent.change(openPicker(), { target: { value: "nao-existe" } });
    expect(screen.getByText(/Nenhum modelo encontrado/)).toBeTruthy();
    expect(screen.getByText("0 de 4 modelos")).toBeTruthy();
  });

  it("shows the current model and flags one that left the catalog", () => {
    const { unmount } = render(
      <ModelPicker
        value="old/model"
        models={models}
        onChange={vi.fn()}
        defaultLabel="Modelo padrão"
        ariaLabel="Modelo da sessão"
      />
    );
    expect(screen.getByRole("button", { name: "Modelo da sessão" }).textContent).toContain(
      "old/model (indisponível agora)"
    );
    unmount();
  });

  it("refreshes the catalog from the footer", () => {
    const onRefresh = vi.fn();
    render(
      <ModelPicker
        value=""
        models={models}
        onChange={vi.fn()}
        defaultLabel="Modelo padrão"
        ariaLabel="Modelo da sessão"
        onRefresh={onRefresh}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Modelo da sessão" }));
    fireEvent.click(screen.getByRole("button", { name: "Atualizar lista" }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("pins starred models into a Favoritos group at the top and persists them", () => {
    setup();
    openPicker();
    expect(screen.queryByText("Favoritos")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Adicionar google/gemini-4-neon aos favoritos" })
    );
    expect(screen.getByText("Favoritos")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Favoritos" })).toHaveTextContent(
      "google/gemini-4-neon"
    );
    expect(screen.getAllByRole("option")).toHaveLength(models.length + 1);
  });

  it("renders inline EffortGlyph and a docked Effort radio column with keyboard navigation", () => {
    const onEffortChange = vi.fn();
    const { container } = render(
      <ModelPicker
        value="opencode-go/glm-5.3"
        models={models}
        onChange={vi.fn()}
        defaultLabel="Modelo padrão"
        ariaLabel="Modelo da sessão"
        effort="high"
        efforts={["high", "low"]}
        onEffortChange={onEffortChange}
      />
    );
    expect(container.querySelector("svg[data-effort-glyph='true']")).toBeTruthy();

    openPicker();
    const radioGroup = screen.getByRole("radiogroup", { name: "Effort do modelo" });
    expect(radioGroup).toBeInTheDocument();
    const highRadio = screen.getByRole("radio", { name: "High" });
    expect(highRadio).toHaveAttribute("aria-checked", "true");

    const lowRadio = screen.getByRole("radio", { name: "Low" });
    fireEvent.click(lowRadio);
    expect(onEffortChange).toHaveBeenCalledWith("low");

    // Keyboard jump by first letter moves focus inside the docked effort column.
    highRadio.focus();
    fireEvent.keyDown(radioGroup, { key: "l" });
    expect(document.activeElement).toBe(lowRadio);
  });
});
