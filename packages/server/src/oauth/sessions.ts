/** Browser login sessions (`auth_sessions`), shared by every login provider. */
import type { AuthUser } from "@vibe-code/shared";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import { parse as parseCookie } from "hono/utils/cookie";
import type { Db } from "../db";
import { sealOAuthToken } from "../security/oauth-token";
import { hashToken, isSecureCookie, randomToken } from "./common";

export const SESSION_COOKIE = "vibe_session";
const SESSION_DAYS = 30;
/** Google identities live in the same table; their id carries this prefix. */
export const GOOGLE_ID_PREFIX = "google:";

export interface SessionRow {
  id: string;
  github_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  /** GitHub token for GitHub logins; empty for Google logins. */
  access_token: string;
  expires_at: string;
  /** Internal account (issue #262). Legacy sessions have none and are rejected. */
  account_id: string | null;
  provider: string | null;
}

export interface LoginIdentity {
  /** `123` for GitHub, `google:<sub>` for Google. */
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  accessToken: string;
  /** Provider subject and account this login belongs to. */
  provider?: "github" | "google";
  subject?: string;
  accountId?: string;
}

export function mapSession(row: SessionRow): AuthUser {
  const google = row.github_id.startsWith(GOOGLE_ID_PREFIX);
  return {
    githubId: row.github_id,
    username: row.username,
    displayName: row.display_name ?? undefined,
    avatarUrl: row.avatar_url ?? undefined,
    provider: google ? "google" : "github",
    accountId: row.account_id ?? undefined,
  };
}

export function getSession(db: Db, token: string | undefined): SessionRow | null {
  if (!token) return null;
  const row = db.raw
    .query<SessionRow, [string, string]>(
      "SELECT * FROM auth_sessions WHERE id = ? AND expires_at > ?"
    )
    .get(hashToken(token), new Date().toISOString());
  return row ?? null;
}

/** Hash of the live login session a request carries, identifying it after logout. */
export function liveSessionHash(db: Db, req: Request): string | undefined {
  const token = parseCookie(req.headers.get("cookie") ?? "")[SESSION_COOKIE];
  return getSession(db, token) ? hashToken(token) : undefined;
}

/** Whether a hash from `liveSessionHash` still names an unexpired login. */
export function isLiveSessionHash(db: Db, sessionHash: string): boolean {
  return Boolean(
    db.raw
      .query<{ id: string }, [string, string]>(
        "SELECT id FROM auth_sessions WHERE id = ? AND expires_at > ?"
      )
      .get(sessionHash, new Date().toISOString())
  );
}

export function deleteSession(db: Db, token: string | undefined): void {
  if (!token) return;
  db.raw.prepare("DELETE FROM auth_sessions WHERE id = ?").run(hashToken(token));
}

/** Store a new session and hand its cookie to the browser. */
export function startSession(db: Db, c: Context, identity: LoginIdentity): void {
  const sessionToken = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const accountId = identity.accountId ?? identity.id;
  db.raw
    .prepare(
      `INSERT OR REPLACE INTO auth_sessions
       (id, github_id, username, display_name, avatar_url, access_token, expires_at, account_id, provider)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      hashToken(sessionToken),
      identity.id,
      identity.username,
      identity.displayName,
      identity.avatarUrl,
      // Sealed with the credential key ring; the column never holds a live token in production.
      sealOAuthToken(identity.accessToken, accountId),
      expiresAt.toISOString(),
      identity.accountId ?? null,
      identity.provider ?? null
    );
  setCookie(c, SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    secure: isSecureCookie(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}
