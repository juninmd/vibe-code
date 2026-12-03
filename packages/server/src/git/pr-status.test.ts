import { describe, expect, it } from "bun:test";
import {
  fetchPrStatus,
  PrStatusCache,
  parsePrUrl,
  reviewDecision,
  summarizeChecks,
} from "./pr-status";

const user = (login: string) => ({ login, avatar_url: `https://avatars/${login}` });

describe("parsePrUrl", () => {
  it("accepts GitHub PR links only", () => {
    expect(parsePrUrl("https://github.com/acme/app/pull/42")).toEqual({
      repo: "acme/app",
      number: 42,
    });
    expect(parsePrUrl("https://github.com/acme/app/pull/42/files")?.number).toBe(42);
    expect(parsePrUrl("https://gitlab.com/acme/app/-/merge_requests/4")).toBeNull();
    expect(parsePrUrl("https://github.com/acme/app/pull/../../x")).toBeNull();
  });
});

describe("summarizeChecks", () => {
  it("counts skipped as passed and unfinished runs as pending", () => {
    expect(
      summarizeChecks([
        { status: "completed", conclusion: "success" },
        { status: "completed", conclusion: "skipped" },
        { status: "completed", conclusion: "failure" },
        { status: "in_progress", conclusion: null },
      ])
    ).toEqual({ total: 4, passed: 2, failed: 1, pending: 1 });
  });
  it("is null when the commit has no checks, so the card shows no CI line", () => {
    expect(summarizeChecks([])).toBeNull();
  });
});

describe("reviewDecision", () => {
  it("uses each reviewer's latest verdict and lets changes requested win", () => {
    expect(
      reviewDecision([
        { user: user("a"), state: "CHANGES_REQUESTED" },
        { user: user("a"), state: "APPROVED" },
      ])
    ).toBe("approved");
    expect(
      reviewDecision([
        { user: user("a"), state: "APPROVED" },
        { user: user("b"), state: "CHANGES_REQUESTED" },
        { user: user("b"), state: "COMMENTED" },
      ])
    ).toBe("changes_requested");
    expect(reviewDecision([{ user: user("a"), state: "COMMENTED" }])).toBeNull();
  });

  it("ignores dismissed verdicts", () => {
    expect(
      reviewDecision([
        { user: user("a"), state: "CHANGES_REQUESTED" },
        { user: user("a"), state: "DISMISSED" },
      ])
    ).toBeNull();
  });
});

describe("fetchPrStatus", () => {
  it("joins the PR, its reviews and the head commit's checks", async () => {
    const calls: string[] = [];
    const f = async (url: string) => {
      calls.push(url.replace("https://api.github.com/repos/acme/app", ""));
      if (url.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          state: "open",
          merged: false,
          draft: false,
          mergeable: true,
          comments: 2,
          review_comments: 1,
          head: { sha: "abc" },
          user: user("dev"),
          requested_reviewers: [user("lead"), user("dev")],
        });
      if (url.includes("/reviews")) return Response.json([{ user: user("qa"), state: "APPROVED" }]);
      return Response.json({ check_runs: [{ status: "completed", conclusion: "success" }] });
    };
    const status = await fetchPrStatus("t", "https://github.com/acme/app/pull/7", f);
    expect(calls).toEqual([
      "/pulls/7",
      "/pulls/7/reviews?per_page=100",
      "/commits/abc/check-runs?per_page=100",
    ]);
    expect(status).toMatchObject({
      number: 7,
      state: "open",
      comments: 3,
      reviewDecision: "approved",
      checks: { total: 1, passed: 1, failed: 0, pending: 0 },
    });
    expect(status?.people.map((p) => p.login)).toEqual(["dev", "qa", "lead"]);
  });

  it("is unknown (null) when only the checks call fails, never 'no CI'", async () => {
    const f = async (url: string) => {
      if (url.endsWith("/pulls/7"))
        return Response.json({ number: 7, state: "open", merged: false, head: { sha: "abc" } });
      if (url.includes("/reviews")) return Response.json([]);
      return new Response("rate limited", { status: 403 });
    };
    expect(await fetchPrStatus("t", "https://github.com/acme/app/pull/7", f)).toBeNull();
  });

  it("is null when GitHub refuses the PR (no token scope, deleted repo)", async () => {
    const f = async () => new Response("nope", { status: 404 });
    expect(await fetchPrStatus("t", "https://github.com/acme/app/pull/7", f)).toBeNull();
  });
});

describe("PrStatusCache", () => {
  it("keeps successes for the TTL but retries a failed load on the next call", async () => {
    let loads = 0;
    const cache = new PrStatusCache(async () => {
      loads++;
      return loads === 1 ? null : ({ number: 1 } as never);
    });
    expect(await cache.get("u")).toBeNull();
    expect(await cache.get("u")).toMatchObject({ number: 1 });
    await cache.get("u");
    expect(loads).toBe(2);
  });

  it("loads a URL once per TTL and swallows load errors as null", async () => {
    let now = 0;
    let loads = 0;
    const cache = new PrStatusCache(
      async () => {
        loads++;
        throw new Error("rate limited");
      },
      1000,
      () => now
    );
    const [a, b] = await Promise.all([cache.get("u"), cache.get("u")]);
    expect([a, b]).toEqual([null, null]);
    expect(loads).toBe(1);
    now = 1000;
    await cache.get("u");
    expect(loads).toBe(2);
  });
});
