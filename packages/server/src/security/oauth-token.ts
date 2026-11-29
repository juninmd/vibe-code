/**
 * OAuth access tokens at rest.
 *
 * GitHub login stores the provider token so server-side git/PR calls act as the
 * user. It used to sit in plaintext in `auth_sessions`; anyone able to read the
 * database file (an agent in local mode, a PVC snapshot, a backup) could reuse
 * it. Seal it with the same AES-256-GCM key ring as per-account credentials.
 *
 * A deployment without `VIBE_CODE_CREDENTIAL_KEY` keeps the old plaintext
 * behaviour so local setups still log in; the prefix makes the two forms
 * distinguishable and lets a later boot migrate plaintext rows.
 */
import type { Db } from "../db";
import {
  CredentialConfigError,
  type CredentialKind,
  decryptCredential,
  encryptCredential,
  type KeyRing,
  readKeyRing,
} from "./credentials";

const KIND: CredentialKind = "github_oauth";
const PREFIX = "enc:";

function ringOrNull(ring?: KeyRing): KeyRing | null {
  if (ring) return ring;
  try {
    return readKeyRing();
  } catch (error) {
    if (error instanceof CredentialConfigError) return null;
    throw error;
  }
}

export function sealOAuthToken(
  token: string | null | undefined,
  accountId: string,
  ring?: KeyRing
): string {
  if (!token) return "";
  const resolved = ringOrNull(ring);
  if (!resolved) return token;
  const encrypted = encryptCredential(token, accountId, KIND, resolved);
  return [
    PREFIX.slice(0, -1),
    encrypted.version,
    encrypted.iv.toString("base64"),
    encrypted.tag.toString("base64"),
    encrypted.ciphertext.toString("base64"),
  ].join(":");
}

/** Plaintext token, or "" when the value is sealed with a key we do not hold. */
export function openOAuthToken(
  stored: string | null | undefined,
  accountId: string,
  ring?: KeyRing
): string {
  if (!stored) return "";
  if (!stored.startsWith(PREFIX)) return stored;
  const [, version, iv, tag, ciphertext] = stored.split(":");
  if (!version || !iv || !tag || !ciphertext) return "";
  const resolved = ringOrNull(ring);
  if (!resolved) return "";
  try {
    return decryptCredential(
      {
        version,
        iv: Buffer.from(iv, "base64"),
        tag: Buffer.from(tag, "base64"),
        ciphertext: Buffer.from(ciphertext, "base64"),
      },
      accountId,
      KIND,
      resolved
    );
  } catch {
    // Rotation without the old key or a tampered row: refuse the session token.
    return "";
  }
}

/**
 * Seals plaintext session tokens and drops the duplicate copy kept on
 * identities. Returns how many rows changed.
 */
export function migrateStoredOAuthTokens(db: Db, ring?: KeyRing): number {
  let changed = 0;
  const sessions = db.raw
    .query<{ id: string; account_id: string | null; access_token: string }, []>(
      "SELECT id, account_id, access_token FROM auth_sessions WHERE access_token <> ''"
    )
    .all();
  const updateSession = db.raw.prepare("UPDATE auth_sessions SET access_token = ? WHERE id = ?");
  for (const session of sessions) {
    if (session.access_token.startsWith(PREFIX)) continue;
    const sealed = sealOAuthToken(session.access_token, session.account_id ?? "session", ring);
    if (sealed !== session.access_token) {
      updateSession.run(sealed, session.id);
      changed += 1;
    }
  }
  const identities = db.raw
    .prepare("UPDATE account_identities SET access_token = '' WHERE access_token <> ''")
    .run();
  changed += Number(identities.changes ?? 0);
  return changed;
}
