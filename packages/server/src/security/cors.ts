/**
 * CORS policy.
 *
 * The SPA is served by the same server, so cross-origin access is opt-in:
 * `VIBE_CODE_CORS_ORIGINS` (comma separated) plus `VIBE_CODE_PUBLIC_URL`, with
 * localhost dev ports only outside production. Reflecting every `Origin` while
 * sending credentials let any site call the API as the signed-in user if the
 * session cookie ever leaves SameSite=Lax.
 */
type Env = Record<string, string | undefined>;

function normalize(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

export function allowedCorsOrigins(env: Env = process.env): Set<string> {
  const origins = new Set<string>();
  for (const value of (env.VIBE_CODE_CORS_ORIGINS ?? "").split(",")) {
    const origin = normalize(value);
    if (origin) origins.add(origin);
  }
  const publicUrl = normalize(env.VIBE_CODE_PUBLIC_URL ?? "");
  if (publicUrl) origins.add(publicUrl);
  if (env.NODE_ENV !== "production") {
    origins.add("http://localhost:5173");
    origins.add("http://localhost:3000");
  }
  return origins;
}

/** The origin to echo back, or undefined to send no CORS header at all. */
export function corsOriginFor(origin: string | undefined, env: Env = process.env) {
  if (!origin) return undefined;
  return allowedCorsOrigins(env).has(normalize(origin)) ? origin : undefined;
}
