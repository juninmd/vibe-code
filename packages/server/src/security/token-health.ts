/**
 * GitHub token health for OAuth sessions.
 *
 * The session cookie outlives a revoked/expired GitHub token; without a check
 * the user stays "logged in" but every git/PR call fails with git's generic
 * "could not read Username". One cached probe per token keeps /auth/me honest.
 */
import { hashToken } from "../oauth/common";

export type TokenStatus = "valid" | "invalid" | "unknown";

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { expiresAt: number; status: TokenStatus }>();

export function resetTokenHealthCache(): void {
  cache.clear();
}

export async function gitHubTokenStatus(
  token: string,
  options: {
    fetchImpl?: typeof fetch;
    now?: () => number;
    ttlMs?: number;
  } = {}
): Promise<TokenStatus> {
  if (!token) return "unknown";
  const now = options.now ?? Date.now;
  const key = hashToken(token);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now()) return hit.status;
  let status: TokenStatus = "unknown";
  try {
    const response = await (options.fetchImpl ?? fetch)("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "vibe-code",
      },
      signal: AbortSignal.timeout(5000),
    });
    status = response.status === 200 ? "valid" : response.status === 401 ? "invalid" : "unknown";
  } catch {
    // Network failure is not proof of a bad token; keep the session.
    status = "unknown";
  }
  cache.set(key, { expiresAt: now() + (options.ttlMs ?? TTL_MS), status });
  return status;
}
