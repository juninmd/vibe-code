/**
 * Who GitHub calls act as. With GitHub login configured there is no shared
 * token: work runs inside an account scope that carries that account's token,
 * read from its live session. Outside a scope there is no token.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { accountStillAllowed, allowedLoginEmails } from "../accounts";
import type { Db } from "../db";
import { openOAuthToken } from "../security/oauth-token";

export interface GitHubActor {
  /** Account whose settings and credentials apply. */
  accountId?: string;
  token?: string;
  username?: string;
}

const scope = new AsyncLocalStorage<GitHubActor>();

export function currentGitHubActor(): GitHubActor {
  return scope.getStore() ?? {};
}

function sessionActor(db: Db, accountId: string | null | undefined): GitHubActor {
  if (!accountId) return {};
  if (allowedLoginEmails().size > 0 && !accountStillAllowed(db, accountId)) return {};
  const row = db.raw
    .query<{ access_token: string; username: string }, [string, string]>(
      `SELECT access_token, username FROM auth_sessions
       WHERE account_id = ? AND provider = 'github' AND access_token <> '' AND expires_at > ?
       ORDER BY expires_at DESC LIMIT 1`
    )
    .get(accountId, new Date().toISOString());
  if (!row) return {};
  const token = openOAuthToken(row.access_token, accountId);
  return token ? { token, username: row.username } : {};
}

export function runAsAccount<T>(db: Db, accountId: string | null | undefined, fn: () => T): T {
  const actor = { ...sessionActor(db, accountId), accountId: accountId ?? undefined };
  return scope.run(actor, fn);
}

/** Background work has no requester: it acts as the owner of the repository's workspace. */
export function runAsRepoOwner<T>(db: Db, repoId: string | undefined, fn: () => T): T {
  const row = repoId
    ? db.raw
        .query<{ owner: string | null }, [string]>(
          `SELECT w.owner_account_id AS owner FROM repositories r
           JOIN workspaces w ON w.id = r.workspace_id WHERE r.id = ?`
        )
        .get(repoId)
    : null;
  return runAsAccount(db, row?.owner, fn);
}

export function activeSessionTokens(db: Db): string[] {
  return db.raw
    .query<{ access_token: string; account_id: string | null }, [string]>(
      "SELECT access_token, account_id FROM auth_sessions WHERE access_token <> '' AND expires_at > ?"
    )
    .all(new Date().toISOString())
    .map((row) => openOAuthToken(row.access_token, row.account_id ?? "session"))
    .filter((token) => token.length > 0);
}
