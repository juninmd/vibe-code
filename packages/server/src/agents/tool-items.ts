import type { RunToolKind, RunToolStatus } from "@vibe-code/shared";
import { isOpenCodeToolInterrupted, safeTruncate } from "./engines/opencode-tool-normalizer";

/** Stored output is cut here; the full text stays in the run log. */
export const TOOL_OUTPUT_LIMIT = 8_000;

const KINDS: Array<[RegExp, RunToolKind]> = [
  [/^(bash|shell|command|run|exec)$/, "command"],
  [/^(edit|write|multiedit|patch|apply_patch|notebookedit)$/, "file_change"],
  [/^(read|list|ls|glob|view)$/, "file_read"],
  [/^(grep|search|codesearch|find)$/, "file_search"],
  [/^(webfetch|websearch|fetch)$/, "web"],
  [/^(task|subagent|agent)$/, "subagent"],
  [/^(todowrite|todoread)$/, "todo"],
];

/** Which kind of work a tool call is, from the name each engine gives it. */
export function toolKind(toolName: string): RunToolKind {
  const name = toolName.toLowerCase();
  for (const [pattern, kind] of KINDS) if (pattern.test(name)) return kind;
  // MCP tools arrive as `server_tool`; a plain word is a built-in we do not know.
  return name.includes("_") || name.includes(".") ? "mcp" : "other";
}

export function clipOutput(output: string): { text: string; truncated: boolean } {
  return safeTruncate(output, TOOL_OUTPUT_LIMIT);
}

export function toolStatus(result: {
  status?: "success" | "error";
  output: string;
  toolName?: string;
  metadata?: unknown;
}): RunToolStatus {
  if (result.status !== "error") return "completed";
  return isOpenCodeToolInterrupted(result.toolName ?? "", result.output, result.metadata)
    ? "interrupted"
    : "failed";
}
