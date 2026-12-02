// Inspired by T3 Code toolItems

export interface ApplyPatchFileChange {
  operation: string;
  path: string;
  oldPath?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function recordString(input: unknown, ...keys: ReadonlyArray<string>): string | undefined {
  const record = asRecord(input);
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}

function recordNumber(input: unknown, ...keys: ReadonlyArray<string>): number | undefined {
  const record = asRecord(input);
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

/**
 * Strips OpenCode's native read XML envelope (`<path>...</path>\n<type>file|directory</type>\n
 * <content|entries>...</content|entries>`) while keeping any trailing instructions verbatim.
 */
export function unwrapNativeReadOutput(output: string): string {
  const header = /^<path>[^\r\n]+<\/path>\r?\n<type>(directory|file)<\/type>\r?\n/.exec(output);
  if (header === null) return output;
  const body = output.slice(header[0].length);
  const envelope =
    header[1] === "directory"
      ? /^<entries>(?:\r?\n)?([\s\S]*?)\r?\n<\/entries>(?=\r?\n|$)/.exec(body)
      : /^<content>(?:\r?\n)?([\s\S]*?)\r?\n<\/content>(?=\r?\n|$)/.exec(body);
  return envelope === null ? output : envelope[1] + body.slice(envelope[0].length);
}

/** True when `toolName` represents a shell/command execution tool (never MCP tools). */
export function isCommandToolName(toolName: string): boolean {
  if (!toolName || toolName.startsWith("mcp__")) return false;
  const normalized = toolName.toLowerCase().trim();
  return (
    normalized === "bash" ||
    normalized === "shell" ||
    normalized === "command" ||
    normalized === "run" ||
    normalized === "exec" ||
    normalized === "terminal" ||
    normalized.includes("bash") ||
    normalized.includes("shell") ||
    normalized.includes("run_command") ||
    normalized.includes("execute")
  );
}

/**
 * OpenCode reports shell commands as `status: "completed"` even when the command exits non-zero.
 * Scope exit-code failure detection to command execution tools so non-command metadata never
 * triggers false failures.
 */
export function isOpenCodeCommandFailed(toolName: string, metadata: unknown): boolean {
  if (!isCommandToolName(toolName)) return false;
  const exitCode = recordNumber(metadata, "exitCode", "exit");
  return exitCode !== undefined && exitCode !== 0;
}

/**
 * Classifies an errored tool call as interrupted (operator stop / cancellation) vs a real failure.
 */
export function isOpenCodeToolInterrupted(
  toolName: string,
  error: unknown,
  metadata?: unknown
): boolean {
  const meta = asRecord(metadata);
  if (meta?.interrupted === true) return true;
  const text = typeof error === "string" ? error.trim() : "";
  if (text === "Tool interrupted" || text === "Tool execution aborted") return true;
  return toolName.toLowerCase().trim() === "task" && text === "Task cancelled";
}

/**
 * Extracts changed files from OpenCode's native `apply_patch` completed metadata.
 */
export function extractApplyPatchFiles(metadata: unknown): ApplyPatchFileChange[] {
  const files = asRecord(metadata)?.files;
  if (!Array.isArray(files)) return [];
  const changes: ApplyPatchFileChange[] = [];
  for (const file of files) {
    const operation = recordString(file, "type")?.trim();
    const filePath = recordString(file, "filePath")?.trim();
    if (!operation || !filePath) continue;
    const movePath = recordString(file, "movePath")?.trim();
    changes.push(
      movePath ? { operation, path: movePath, oldPath: filePath } : { operation, path: filePath }
    );
  }
  return changes;
}

/** Extracts unified diff or patch text from tool completion metadata. */
export function extractToolDiff(metadata: unknown): string | undefined {
  return recordString(metadata, "diff", "patch");
}

/** True when slicing `text` at `index` would split a UTF-16 surrogate pair. */
export function splitsSurrogatePair(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return false;
  const high = text.charCodeAt(index - 1);
  const low = text.charCodeAt(index);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
}

/** Truncates `text` to at most `maxChars` UTF-16 code units without splitting a surrogate pair. */
export function safeTruncate(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (maxChars <= 0) return { text: "", truncated: text.length > 0 };
  if (text.length <= maxChars) return { text, truncated: false };
  const end = splitsSurrogatePair(text, maxChars) ? maxChars - 1 : maxChars;
  return { text: text.slice(0, end), truncated: true };
}
