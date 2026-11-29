/**
 * One-shot migration of secrets that predate per-account encrypted credentials.
 *
 * The deployment stored the OpenCode Go key in `settings` (plaintext) and the
 * GitHub PAT there too. With GitHub login the PAT is unused and is removed on
 * boot; the provider key moves into each workspace owner's encrypted credential,
 * which is what the executor already reads. Without a key ring the migration
 * leaves the setting alone so a local deployment keeps working.
 */
import type { Db } from "../db";
import { readAccountCredential, setAccountCredential } from "../security/account-credentials";
import { CredentialConfigError, type KeyRing } from "../security/credentials";

export function migrateLegacyProviderKey(
  db: Db,
  ring?: KeyRing
): { migrated: number; kept: boolean } {
  // Read the global table directly: `db.settings` is account-scoped in per-user
  // mode and returns null during boot, when no actor is signed in.
  const key = db.raw
    .query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?")
    .get("opencode_go_api_key")
    ?.value?.trim();
  if (!key) return { migrated: 0, kept: false };
  const owners = db.raw
    .query<{ owner_account_id: string }, []>(
      "SELECT DISTINCT owner_account_id FROM workspaces WHERE owner_account_id IS NOT NULL"
    )
    .all();
  // No account (local, no login) or no encryption key: keep the setting as is.
  if (owners.length === 0) return { migrated: 0, kept: true };
  let migrated = 0;
  try {
    for (const owner of owners) {
      if (readAccountCredential(db, owner.owner_account_id, "opencode_go", ring)) continue;
      setAccountCredential(db, owner.owner_account_id, "opencode_go", key, ring);
      migrated += 1;
    }
  } catch (error) {
    if (error instanceof CredentialConfigError) return { migrated: 0, kept: true };
    throw error;
  }
  // Every owner now has an encrypted credential (or already had one): the
  // plaintext setting has no reader left.
  db.raw.prepare("DELETE FROM settings WHERE key = ?").run("opencode_go_api_key");
  return { migrated, kept: false };
}
