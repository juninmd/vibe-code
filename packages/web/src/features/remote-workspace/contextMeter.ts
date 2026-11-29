import type { WsServerMessage } from "@vibe-code/shared";

export type ContextUsage = Extract<WsServerMessage, { type: "agent_usage" }>;

/** "850", "42,3 mil", "1,2 mi": short enough for a chip, in the app's language. */
export function formatTokens(count: number): string {
  if (count < 1_000) return String(Math.round(count));
  const scaled = count < 1_000_000 ? [count / 1_000, "mil"] : [count / 1_000_000, "mi"];
  return `${(scaled[0] as number).toFixed(1).replace(".", ",").replace(/,0$/, "")} ${scaled[1]}`;
}

/** Share of the window in use, 0 to 100, or undefined when the window is unknown. */
export function contextShare(used: number, limit: number | undefined): number | undefined {
  if (!limit || limit <= 0) return undefined;
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}

/** Past this share the model is close to compacting or failing on overflow. */
export const CONTEXT_WARN_SHARE = 80;
