// NUL-delimited git diff parsers: paths come back raw (no quoting, no `{a => b}` shorthand).

export interface NumstatEntry {
  additions: number;
  deletions: number;
  path: string;
  oldPath?: string;
}

export interface NameStatusEntry {
  status: "added" | "deleted" | "renamed" | "modified";
  oldPath?: string;
}

const STATUS = { A: "added", D: "deleted", R: "renamed" } as const;

/** Parses `git diff --numstat -z`. Renames arrive as `A\tD\t\0old\0new\0`. */
export function parseNumstatZ(out: string): NumstatEntry[] {
  const tokens = out.split("\0");
  const files: NumstatEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const head = tokens[i];
    if (!head) continue;
    const [add, del, inline] = head.split("\t");
    let path = inline ?? "";
    let oldPath: string | undefined;
    if (!path) {
      oldPath = tokens[++i];
      path = tokens[++i] ?? "";
    }
    if (!path) continue;
    files.push({
      additions: add === "-" ? 0 : Number.parseInt(add, 10) || 0,
      deletions: del === "-" ? 0 : Number.parseInt(del, 10) || 0,
      path,
      oldPath,
    });
  }
  return files;
}

/** Parses `git diff --name-status -z`: `M\0path\0` or `R100\0old\0new\0`. */
export function parseNameStatusZ(out: string): Map<string, NameStatusEntry> {
  const tokens = out.split("\0");
  const map = new Map<string, NameStatusEntry>();
  for (let i = 0; i < tokens.length; i++) {
    const code = tokens[i];
    if (!code) continue;
    const letter = code[0];
    const status = STATUS[letter as keyof typeof STATUS] ?? "modified";
    if (letter === "R" || letter === "C") {
      const oldPath = tokens[++i];
      const path = tokens[++i];
      if (path) map.set(path, { status, oldPath });
    } else {
      const path = tokens[++i];
      if (path) map.set(path, { status });
    }
  }
  return map;
}

/** Refuses refs git would parse as options (`--output=...`). */
export function assertSafeRef(ref: string): void {
  if (!ref || ref.startsWith("-") || /[\0\s]/.test(ref)) throw new Error(`Invalid git ref: ${ref}`);
}
