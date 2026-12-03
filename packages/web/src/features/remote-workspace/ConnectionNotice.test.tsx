import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionNotice } from "./WorkspaceViews";

function setOnline(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

describe("ConnectionNotice", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says nothing while connected and online", () => {
    setOnline(true);
    const { container } = render(<ConnectionNotice connected />);
    expect(container).toBeEmptyDOMElement();
  });

  it("names the network, immediately, when the browser is offline", () => {
    setOnline(false);
    render(<ConnectionNotice connected />);
    expect(screen.getByRole("status")).toHaveTextContent("Sem internet");
  });

  it("reacts to the offline event without a reload", () => {
    setOnline(true);
    render(<ConnectionNotice connected />);
    act(() => {
      setOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Sem internet");
  });

  it("waits a grace period before reporting a server drop", () => {
    vi.useFakeTimers();
    setOnline(true);
    render(<ConnectionNotice connected={false} />);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => void vi.advanceTimersByTime(2_100));
    expect(screen.getByRole("status")).toHaveTextContent("Conexão perdida");
    vi.useRealTimers();
  });
});
