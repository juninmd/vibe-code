// Inspired by T3 Code ThreadDetailsUsage & UsageShareBar
import type { WsServerMessage } from "@vibe-code/shared";

export type ContextUsage = Extract<WsServerMessage, { type: "agent_usage" }>;
export type StepTokenBreakdown = ContextUsage["step"];
export type ContextSeverity = "normal" | "warn" | "critical";

export interface UsageBreakdownSegment {
  key: keyof StepTokenBreakdown;
  label: string;
  tokens: number;
  share: number;
  tone: "input" | "cache-read" | "cache-write" | "output" | "reasoning";
}

/** "850", "42,3 mil", "1,2 mi": short enough for a chip, in the app's language. */
export function formatTokens(count: number): string {
  if (count < 1_000) return String(Math.round(count));
  const scaled = count < 1_000_000 ? [count / 1_000, "mil"] : [count / 1_000_000, "mi"];
  return `${(scaled[0] as number).toFixed(1).replace(".", ",").replace(/,0$/, "")} ${scaled[1]}`;
}

/** Deterministic exact token count formatted with en-US separators for popover details and tests. */
export function formatExactTokens(count: number): string {
  return Math.round(Math.max(0, count)).toLocaleString("en-US");
}

/** Share of the window in use, 0 to 100, or undefined when the window is unknown. */
export function contextShare(used: number, limit: number | undefined): number | undefined {
  if (!limit || limit <= 0) return undefined;
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}

/** Past this share the model is close to compacting or failing on overflow. */
export const CONTEXT_WARN_SHARE = 80;
/** Past this share the context window is critically full. */
export const CONTEXT_CRITICAL_SHARE = 90;

export function contextSeverity(share: number | undefined): ContextSeverity {
  if (share === undefined) return "normal";
  if (share >= CONTEXT_CRITICAL_SHARE) return "critical";
  if (share >= CONTEXT_WARN_SHARE) return "warn";
  return "normal";
}

const SEGMENT_META: ReadonlyArray<{
  key: keyof StepTokenBreakdown;
  label: string;
  tone: UsageBreakdownSegment["tone"];
}> = [
  { key: "input", label: "Entrada", tone: "input" },
  { key: "cacheRead", label: "Cache (leitura)", tone: "cache-read" },
  { key: "cacheWrite", label: "Cache (escrita)", tone: "cache-write" },
  { key: "output", label: "Saída", tone: "output" },
  { key: "reasoning", label: "Raciocínio", tone: "reasoning" },
];

/** Builds proportional breakdown segments from a step's token counters, omitting zeros. */
export function usageBreakdownSegments(
  step: StepTokenBreakdown | undefined
): UsageBreakdownSegment[] {
  if (!step) return [];
  const positive = SEGMENT_META.map((meta) => ({
    ...meta,
    tokens: Math.max(0, step[meta.key] ?? 0),
  })).filter((entry) => entry.tokens > 0);
  const total = positive.reduce((sum, entry) => sum + entry.tokens, 0);
  if (total <= 0) return [];
  return positive.map((entry) => ({
    ...entry,
    share: Math.round((entry.tokens / total) * 100),
  }));
}

/** Percentage of prompt tokens served from cache, or undefined when no cache read occurred. */
export function cacheHitPercent(step: StepTokenBreakdown | undefined): number | undefined {
  if (!step || step.cacheRead <= 0) return undefined;
  const totalPrompt = Math.max(0, step.input) + Math.max(0, step.cacheRead);
  if (totalPrompt <= 0) return undefined;
  return Math.min(100, Math.round((step.cacheRead / totalPrompt) * 100));
}

/** Formats a single-step USD cost deterministically using en-US decimals, or null when absent. */
export function formatStepCostUsd(costUsd: number | undefined): string | null {
  if (costUsd == null || !Number.isFinite(costUsd) || costUsd <= 0) return null;
  const digits = costUsd < 0.01 ? 4 : 2;
  return `$${costUsd.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}
