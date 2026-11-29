import type { RemoteRepo } from "@vibe-code/shared";

/** GitHub returns at most 100 repos per page; 50 pages covers accounts with up to 5000 repos. */
export const GITHUB_PER_PAGE = 100;
export const GITHUB_MAX_PAGES = 50;

/** Walk every page of `/user/repos` until a short page or the cap. */
export async function fetchAllPages(
  fetchPage: (page: number) => Promise<RemoteRepo[]>
): Promise<RemoteRepo[]> {
  const repos: RemoteRepo[] = [];
  for (let page = 1; page <= GITHUB_MAX_PAGES; page++) {
    const batch = await fetchPage(page);
    repos.push(...batch);
    if (batch.length < GITHUB_PER_PAGE) break;
  }
  return repos;
}

/**
 * Case-insensitive match of every query word against `owner/name` and description.
 * Name matches rank before description-only matches; ties keep the input order.
 */
export function filterRepos(repos: RemoteRepo[], query: string): RemoteRepo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return repos;
  const byName: RemoteRepo[] = [];
  const byDescription: RemoteRepo[] = [];
  for (const repo of repos) {
    const name = repo.name.toLowerCase();
    const text = `${name} ${repo.description.toLowerCase()}`;
    if (!words.every((w) => text.includes(w))) continue;
    (words.every((w) => name.includes(w)) ? byName : byDescription).push(repo);
  }
  return [...byName, ...byDescription];
}

/** Short-lived per-token cache so typing in the search box does not refetch every page. */
export class RepoListCache {
  private entries = new Map<string, { at: number; repos: Promise<RemoteRepo[]> }>();

  constructor(
    private readonly ttlMs = 60_000,
    private readonly maxEntries = 8,
    private readonly now: () => number = Date.now
  ) {}

  get(key: string, load: () => Promise<RemoteRepo[]>): Promise<RemoteRepo[]> {
    const hit = this.entries.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.repos;
    const repos = load();
    this.entries.delete(key);
    this.entries.set(key, { at: this.now(), repos });
    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    // A failed load must not be served from cache.
    repos.catch(() => {
      if (this.entries.get(key)?.repos === repos) this.entries.delete(key);
    });
    return repos;
  }
}
