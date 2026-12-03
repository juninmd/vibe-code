// Images pasted into the composer (idea from T3 Code's composer attachments, MIT): stored in the
// session worktree, outside git, so the agent can open them by relative path.
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureGitignoreEntry } from "./executor";

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const DIR = ".vibe-code/attachments";

/** Kind decided by the file's own bytes; the declared MIME type is never trusted. */
export function sniffImage(bytes: Uint8Array): "png" | "jpg" | "gif" | "webp" | null {
  const at = (i: number) => bytes[i];
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return "png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "jpg";
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return "gif";
  if (
    at(0) === 0x52 &&
    at(1) === 0x49 &&
    at(2) === 0x46 &&
    at(3) === 0x46 &&
    at(8) === 0x57 &&
    at(9) === 0x45 &&
    at(10) === 0x42 &&
    at(11) === 0x50
  )
    return "webp";
  return null;
}

export type SavedAttachment =
  | { ok: true; path: string }
  | { ok: false; error: "too_large" | "not_an_image" };

export async function saveImageAttachment(
  worktree: string,
  base64: string
): Promise<SavedAttachment> {
  // base64 inflates by 4/3; reject before decoding a huge string.
  if (base64.length > Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 8)
    return { ok: false, error: "too_large" };
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_ATTACHMENT_BYTES) return { ok: false, error: "too_large" };
  const kind = sniffImage(bytes);
  if (!kind) return { ok: false, error: "not_an_image" };
  const dir = join(worktree, DIR);
  await mkdir(dir, { recursive: true });
  await ensureGitignoreEntry(worktree, `${DIR}/`);
  const name = `${randomUUID()}.${kind}`;
  await writeFile(join(dir, name), bytes);
  return { ok: true, path: `${DIR}/${name}` };
}
