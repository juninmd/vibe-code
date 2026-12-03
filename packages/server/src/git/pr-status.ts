import type { PrCheckSummary, PrStatus } from "@vibe-code/shared";

const GH_API = "https://api.github.com";
const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;
const MAX_PEOPLE = 3;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

interface GhUser {
  login: string;
  avatar_url: string;
}
interface GhPull {
  number: number;
  state: "open" | "closed";
  merged: boolean;
  draft?: boolean;
  mergeable: boolean | null;
  comments?: number;
  review_comments?: number;
  head: { sha: string };
  user: GhUser | null;
  requested_reviewers?: GhUser[];
}
interface GhReview {
  user: GhUser | null;
  state: string;
}
interface GhCheckRun {
  status: string;
  conclusion: string | null;
}

export function parsePrUrl(url: string): { repo: string; number: number } | null {
  const match = PR_URL.exec(url);
  return match ? { repo: match[1], number: Number(match[2]) } : null;
}

const OK_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

export function summarizeChecks(runs: GhCheckRun[]): PrCheckSummary | null {
  if (runs.length === 0) return null;
  const summary = { total: runs.length, passed: 0, failed: 0, pending: 0 };
  for (const run of runs) {
    if (run.status !== "completed") summary.pending++;
    else if (OK_CONCLUSIONS.has(run.conclusion ?? "")) summary.passed++;
    else summary.failed++;
  }
  return summary;
}

/** Each reviewer's latest verdict decides: any "changes requested" wins over approvals. */
export function reviewDecision(reviews: GhReview[]): PrStatus["reviewDecision"] {
  const latest = new Map<string, string>();
  for (const review of reviews) {
    if (!review.user) continue;
    if (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED")
      latest.set(review.user.login, review.state);
    // A dismissed verdict no longer counts, whichever way it went.
    else if (review.state === "DISMISSED") latest.delete(review.user.login);
  }
  const verdicts = [...latest.values()];
  if (verdicts.includes("CHANGES_REQUESTED")) return "changes_requested";
  return verdicts.includes("APPROVED") ? "approved" : null;
}

export function toPrStatus(pull: GhPull, reviews: GhReview[], runs: GhCheckRun[]): PrStatus {
  const people = new Map<string, string>();
  for (const user of [
    pull.user,
    ...reviews.map((r) => r.user),
    ...(pull.requested_reviewers ?? []),
  ])
    if (user && !people.has(user.login)) people.set(user.login, user.avatar_url);
  return {
    number: pull.number,
    state: pull.merged ? "merged" : pull.state,
    draft: pull.draft === true,
    mergeable: pull.mergeable,
    reviewDecision: reviewDecision(reviews),
    comments: (pull.comments ?? 0) + (pull.review_comments ?? 0),
    people: [...people].slice(0, MAX_PEOPLE).map(([login, avatarUrl]) => ({ login, avatarUrl })),
    checks: summarizeChecks(runs),
  };
}

/** PR, reviews and head-commit check runs: three GitHub calls, null on any failure. */
export async function fetchPrStatus(
  token: string,
  prUrl: string,
  f: Fetch = fetch
): Promise<PrStatus | null> {
  const parsed = parsePrUrl(prUrl);
  if (!parsed) return null;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "vibe-code",
  };
  const base = `${GH_API}/repos/${parsed.repo}`;
  const get = async <T>(path: string): Promise<T | null> => {
    const res = await f(`${base}${path}`, { headers });
    return res.ok ? ((await res.json()) as T) : null;
  };
  const pull = await get<GhPull>(`/pulls/${parsed.number}`);
  if (!pull) return null;
  const [reviews, checks] = await Promise.all([
    get<GhReview[]>(`/pulls/${parsed.number}/reviews?per_page=100`),
    get<{ check_runs: GhCheckRun[] }>(`/commits/${pull.head.sha}/check-runs?per_page=100`),
  ]);
  // A failed side call (rate limit, 403) is "unknown", never "no CI / no reviews".
  if (!reviews || !checks) return null;
  return toPrStatus(pull, reviews, checks.check_runs ?? []);
}

/** Per-URL cache so a board refresh costs GitHub at most one round per TTL. */
export class PrStatusCache {
  private entries = new Map<string, { at: number; value: Promise<PrStatus | null> }>();

  constructor(
    private load: (prUrl: string) => Promise<PrStatus | null>,
    private ttlMs = 60_000,
    private now = () => Date.now()
  ) {}

  get(prUrl: string): Promise<PrStatus | null> {
    const hit = this.entries.get(prUrl);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    const value = this.load(prUrl).catch(() => null);
    const entry = { at: this.now(), value };
    this.entries.set(prUrl, entry);
    // Do not pin a failed fetch for the whole TTL: the next refresh retries.
    void value.then((v) => {
      if (v === null && this.entries.get(prUrl) === entry) this.entries.delete(prUrl);
    });
    for (const [url, entry] of this.entries)
      if (this.now() - entry.at >= this.ttlMs) this.entries.delete(url);
    return value;
  }
}
