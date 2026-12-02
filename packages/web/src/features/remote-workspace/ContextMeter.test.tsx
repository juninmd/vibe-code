import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextMeter } from "./ContextMeter";
import type { ContextUsage } from "./contextMeterMath";

const usage = (over: Partial<ContextUsage> = {}): ContextUsage => ({
  type: "agent_usage",
  taskId: "t1",
  runId: "r1",
  contextUsed: 50_000,
  contextLimit: 200_000,
  step: { input: 2_000, output: 1_000, reasoning: 500, cacheRead: 6_500, cacheWrite: 0 },
  stepCostUsd: 0.025,
  ...over,
});

afterEach(() => {
  cleanup();
});

describe("ContextMeter", () => {
  it("renders nothing before the first step", () => {
    const { container } = render(<ContextMeter usage={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows used, window, share and auto-compact tick as an accessible meter", () => {
    const { container } = render(<ContextMeter usage={usage()} />);
    const meter = screen.getByRole("meter", { name: "Contexto do modelo" });
    expect(meter).toHaveAttribute("aria-valuenow", "50000");
    expect(meter).toHaveAttribute("aria-valuemax", "200000");
    expect(meter).toHaveTextContent("50 mil / 200 mil · 25%");
    expect(container.querySelector("[data-compact-tick='true']")).toHaveStyle({ left: "80%" });
  });

  it("warns near the limit, marks >=90% critical, and still shows tokens when the window is unknown", () => {
    const { container, rerender } = render(
      <ContextMeter usage={usage({ contextUsed: 180_000 })} />
    );
    expect(screen.getByRole("status")).toHaveTextContent("perto do limite");
    expect(container.querySelector(".rw-context-critical")).toBeTruthy();
    rerender(<ContextMeter usage={usage({ contextLimit: undefined })} />);
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.getByText("50 mil tokens")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("opens an accessible token breakdown popover with cache hit, cost, and optional compact action", () => {
    const onCompact = vi.fn();
    render(<ContextMeter usage={usage()} onCompact={onCompact} />);
    const trigger = screen.getByRole("button", { name: "Detalhes de contexto e uso de tokens" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const dialog = screen.getByRole("dialog", { name: "Detalhes de uso de contexto" });
    expect(dialog).toHaveTextContent("50,000 / 200,000 tokens");
    expect(dialog).toHaveTextContent("Entrada");
    expect(dialog).toHaveTextContent("Cache (leitura)");
    expect(dialog).toHaveTextContent("Raciocínio");
    expect(dialog).toHaveTextContent("Cache: 76%");
    expect(dialog).toHaveTextContent("Etapa: $0.03");

    fireEvent.click(screen.getByRole("button", { name: "Compactar contexto" }));
    expect(onCompact).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});
