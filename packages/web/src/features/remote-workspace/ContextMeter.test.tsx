import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ContextMeter } from "./ContextMeter";
import type { ContextUsage } from "./contextMeter";

const usage = (over: Partial<ContextUsage> = {}): ContextUsage => ({
  type: "agent_usage",
  taskId: "t1",
  runId: "r1",
  contextUsed: 50_000,
  contextLimit: 200_000,
  step: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  ...over,
});

describe("ContextMeter", () => {
  it("renders nothing before the first step", () => {
    const { container } = render(<ContextMeter usage={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows used, window and share as an accessible meter", () => {
    render(<ContextMeter usage={usage()} />);
    const meter = screen.getByRole("meter", { name: "Contexto do modelo" });
    expect(meter).toHaveAttribute("aria-valuenow", "50000");
    expect(meter).toHaveAttribute("aria-valuemax", "200000");
    expect(meter).toHaveTextContent("50 mil / 200 mil · 25%");
  });

  it("warns near the limit and still shows tokens when the window is unknown", () => {
    const { rerender } = render(<ContextMeter usage={usage({ contextUsed: 180_000 })} />);
    expect(screen.getByRole("status")).toHaveTextContent("perto do limite");
    rerender(<ContextMeter usage={usage({ contextLimit: undefined })} />);
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.getByText("50 mil tokens")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
