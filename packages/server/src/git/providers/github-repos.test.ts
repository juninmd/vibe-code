import { describe, expect, it } from "bun:test";
import type { RemoteRepo } from "@vibe-code/shared";
import { fetchAllPages, filterRepos, GITHUB_MAX_PAGES, RepoListCache } from "./github-repos";

const repo = (name: string, description = ""): RemoteRepo => ({
  name,
  url: `https://github.com/${name}`,
  description,
  isPrivate: false,
  provider: "github",
});

describe("filterRepos", () => {
  const repos = [repo("acme/docs", "site generator"), repo("acme/site"), repo("me/Ação-ü")];

  it("matches every word case-insensitively and ranks name hits first", () => {
    expect(filterRepos(repos, "SITE").map((r) => r.name)).toEqual(["acme/site", "acme/docs"]);
    expect(filterRepos(repos, "acme site").map((r) => r.name)).toEqual(["acme/site", "acme/docs"]);
  });

  it("handles blank, unicode and no-match queries", () => {
    expect(filterRepos(repos, "   ")).toHaveLength(3);
    expect(filterRepos(repos, "ação")[0]?.name).toBe("me/Ação-ü");
    expect(filterRepos(repos, "nope")).toEqual([]);
  });
});

describe("fetchAllPages", () => {
  it("stops at the page cap so a huge account cannot loop forever", async () => {
    let calls = 0;
    const full = Array.from({ length: 100 }, (_, i) => repo(`o/r${i}`));
    const all = await fetchAllPages(async () => {
      calls++;
      return full;
    });
    expect(calls).toBe(GITHUB_MAX_PAGES);
    expect(all).toHaveLength(GITHUB_MAX_PAGES * 100);
  });
});

describe("RepoListCache", () => {
  it("reloads after the TTL and evicts the oldest token", async () => {
    let now = 0;
    let loads = 0;
    const cache = new RepoListCache(1000, 1, () => now);
    const load = async () => {
      loads++;
      return [];
    };
    await cache.get("a", load);
    await cache.get("a", load);
    expect(loads).toBe(1);
    now = 1500;
    await cache.get("a", load);
    expect(loads).toBe(2);
    await cache.get("b", load);
    await cache.get("a", load);
    expect(loads).toBe(4);
  });
});
