import { afterEach, describe, expect, it } from "bun:test";
import { gitHubTokenStatus, resetTokenHealthCache } from "./token-health";

afterEach(() => resetTokenHealthCache());

function response(status: number) {
  return new Response("{}", { status });
}

describe("gitHubTokenStatus", () => {
  it("marks a 401 token invalid", async () => {
    expect(
      await gitHubTokenStatus("gho_bad", { fetchImpl: (async () => response(401)) as never })
    ).toBe("invalid");
  });

  it("keeps a network failure as unknown, not invalid", async () => {
    const fetchImpl = (async () => {
      throw new Error("network down");
    }) as never;
    expect(await gitHubTokenStatus("gho_x", { fetchImpl })).toBe("unknown");
  });

  it("caches the answer per token until the ttl", async () => {
    let calls = 0;
    let now = 1_000;
    const fetchImpl = (async () => {
      calls += 1;
      return response(200);
    }) as never;
    const first = await gitHubTokenStatus("gho_good", { fetchImpl, now: () => now, ttlMs: 60_000 });
    const second = await gitHubTokenStatus("gho_good", {
      fetchImpl,
      now: () => now,
      ttlMs: 60_000,
    });
    expect(first).toBe("valid");
    expect(second).toBe("valid");
    expect(calls).toBe(1);
    now += 60_001;
    await gitHubTokenStatus("gho_good", { fetchImpl, now: () => now, ttlMs: 60_000 });
    expect(calls).toBe(2);
  });
});
