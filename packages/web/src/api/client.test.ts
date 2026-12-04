import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";

describe("request storage resilience", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not leak a raw DOMException or the abort timer when localStorage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("storage blocked", "SecurityError");
    });
    const fetchSpy = vi
      .spyOn(window, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ data: { ok: true } })));
    const setSpy = vi.spyOn(globalThis, "setTimeout");
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");

    await expect(api.auth.me()).resolves.toEqual({ ok: true });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const timerIndex = setSpy.mock.calls.findIndex(([, ms]) => ms === 30_000);
    expect(timerIndex).toBeGreaterThanOrEqual(0);
    expect(clearSpy).toHaveBeenCalledWith(setSpy.mock.results[timerIndex].value);
  });
});
