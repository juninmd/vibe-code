import { describe, expect, it, spyOn } from "bun:test";
import type { Context } from "hono";
import { exchangeCodeForToken, fetchGitHubUser, fetchVerifiedGitHubEmail } from "./github";

const fakeContext = {
  req: { url: "http://localhost:3000/x", header: () => undefined },
} as unknown as Context;

// A hung GitHub response must not block the login request forever: every call needs a deadline.
function expectDeadline(spy: { mock: { calls: unknown[][] } }) {
  const init = spy.mock.calls[0]?.[1] as RequestInit | undefined;
  expect(init?.signal).toBeInstanceOf(AbortSignal);
}

describe("GitHub OAuth outbound calls", () => {
  it("exchangeCodeForToken sets a timeout signal", async () => {
    const spy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ access_token: "t" }), { status: 200 })
    );
    await exchangeCodeForToken(fakeContext, "code");
    expectDeadline(spy);
    spy.mockRestore();
  });

  it("fetchGitHubUser sets a timeout signal", async () => {
    const spy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: 1, login: "a", name: null, avatar_url: null }), {
        status: 200,
      })
    );
    await fetchGitHubUser("t");
    expectDeadline(spy);
    spy.mockRestore();
  });

  it("fetchVerifiedGitHubEmail sets a timeout signal", async () => {
    const spy = spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]", { status: 200 }));
    await fetchVerifiedGitHubEmail("t");
    expectDeadline(spy);
    spy.mockRestore();
  });
});
