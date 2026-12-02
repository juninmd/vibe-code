// Inspired by T3 Code EffortGlyph

const GLYPH_HEIGHT_SM = 14;
const GLYPH_HEIGHT_XS = 12;
const BASELINE_INSET = 2;
const MAX_BARS = 7;

/** Effort values that keep their name instead of a bar count. */
const NAMED_LEVELS = new Set(["default", "max", "ultra", "ultracode"]);
/** Effort values representing reasoning turned off (0 filled bars). */
const OFF_LEVELS = new Set(["off", "none"]);
/** Canonical ascending order for common harness effort identifiers. */
const CANONICAL_ORDER = ["off", "none", "minimal", "low", "medium", "med", "high", "xhigh"];

export interface ResolvedEffortGlyph {
  /** Number of bars to render (0 when only a named badge applies). */
  count: number;
  /** Number of active/filled bars, 0..count. */
  filled: number;
  /** Human-readable label for the selected effort level. */
  label: string;
  /** Non-null when the level should show as text (e.g. "Max", "Ultra") instead of bars. */
  special: string | null;
}

/** Formats an effort identifier into a readable label without hardcoding model lists. */
export function formatEffortLabel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "xhigh") return "XHigh";
  if (lower === "med") return "Medium";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Orders effort identifiers from lowest to highest when known, preserving CLI order otherwise. */
export function orderEffortLevels(efforts: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of efforts) {
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  if (unique.length <= 1) return unique;

  // If the CLI emits levels high-to-low with off/none at the end, reverse first.
  const base = OFF_LEVELS.has(unique[unique.length - 1].toLowerCase())
    ? [...unique].reverse()
    : unique;

  const knownRanks = base.map((item) => CANONICAL_ORDER.indexOf(item.toLowerCase()));
  if (knownRanks.every((rank) => rank !== -1)) {
    return [...base].sort(
      (a, b) => CANONICAL_ORDER.indexOf(a.toLowerCase()) - CANONICAL_ORDER.indexOf(b.toLowerCase())
    );
  }
  return base;
}

/**
 * Maps a model's available effort list + current choice into rising bar metrics.
 * Returns null when no effort is active or the value is empty.
 */
export function resolveEffortGlyph(
  efforts: readonly string[],
  current: string | undefined
): ResolvedEffortGlyph | null {
  const active = current?.trim() ?? "";
  if (!active) return null;

  const activeLower = active.toLowerCase();
  const label = formatEffortLabel(active);
  const ordered = orderEffortLevels(efforts);
  const barLevels = ordered.filter((item) => !NAMED_LEVELS.has(item.toLowerCase()));

  if (NAMED_LEVELS.has(activeLower)) {
    const startsAtOff = barLevels.length > 0 && OFF_LEVELS.has(barLevels[0].toLowerCase());
    const count = Math.min(MAX_BARS, startsAtOff ? barLevels.length - 1 : barLevels.length);
    return { count, filled: count, label, special: label };
  }

  if (barLevels.length < 2 || barLevels.length > MAX_BARS) {
    return { count: 0, filled: 0, label, special: label };
  }

  const startsAtOff = OFF_LEVELS.has(barLevels[0].toLowerCase());
  const count = startsAtOff ? barLevels.length - 1 : barLevels.length;
  const index = barLevels.findIndex((item) => item.toLowerCase() === activeLower);
  if (index < 0) {
    return { count: 0, filled: 0, label, special: label };
  }

  return {
    count,
    filled: startsAtOff ? index : index + 1,
    label,
    special: null,
  };
}

/** Computes whole-pixel rising bar heights from ~half height up to `maxBar`. */
export function effortBarHeights(count: number, maxBar: number): number[] {
  if (count <= 0) return [];
  const step = Math.max(1, Math.round(maxBar / 2 / Math.max(count - 1, 1)));
  return Array.from({ length: count }, (_, index) =>
    Math.max(2, maxBar - (count - 1 - index) * step)
  );
}

/** Pixel-sharp rising bars aligned to the text baseline; color follows `currentColor`. */
export function EffortGlyph({
  count,
  filled,
  size = "sm",
}: {
  count: number;
  filled: number;
  size?: "sm" | "xs";
}) {
  if (count <= 0) return null;
  const height = size === "xs" ? GLYPH_HEIGHT_XS : GLYPH_HEIGHT_SM;
  const step = 4;
  const width = step * count - 2;
  const maxBar = height - BASELINE_INSET;
  const heights = effortBarHeights(count, maxBar);

  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="rw-effort-glyph"
      data-effort-glyph="true"
      data-effort-filled={filled}
      data-effort-count={count}
    >
      {heights.map((barHeight, index) => {
        const x = index * step;
        return (
          <rect
            key={x}
            x={x}
            y={maxBar - barHeight}
            width={2}
            height={barHeight}
            rx={0.5}
            fill="currentColor"
            opacity={index < filled ? 1 : 0.35}
          />
        );
      })}
    </svg>
  );
}
