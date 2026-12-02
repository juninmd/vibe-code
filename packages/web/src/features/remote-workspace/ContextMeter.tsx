// Inspired by T3 Code ThreadDetailsUsage & UsageShareBar
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Spinner } from "../../ui/Spinner";
import {
  CONTEXT_WARN_SHARE,
  type ContextUsage,
  cacheHitPercent,
  contextSeverity,
  contextShare,
  formatExactTokens,
  formatStepCostUsd,
  formatTokens,
  type StepTokenBreakdown,
  usageBreakdownSegments,
} from "./contextMeterMath";
import "./composer/composer-polish.css";

export interface ContextMeterProps {
  usage: ContextUsage | null;
  /** Optional override for the latest step's token breakdown (falls back to `usage.step`). */
  step?: StepTokenBreakdown;
  /** Optional override for the latest step's USD cost (falls back to `usage.stepCostUsd`). */
  stepCostUsd?: number;
  /** Renders as a compact chip suitable for the composer toolbar. */
  compact?: boolean;
  /** Optional callback to compact context from inside the breakdown popover. */
  onCompact?: () => void;
  /** Shows a spinner before the button text while compaction is in progress. */
  compacting?: boolean;
}

/** How full the model's context is after the latest step, with an interactive usage breakdown popover. */
export function ContextMeter({
  usage,
  step,
  stepCostUsd,
  compact = false,
  onCompact,
  compacting = false,
}: ContextMeterProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  const close = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  if (!usage) return null;

  const limit = usage.contextLimit;
  const share = contextShare(usage.contextUsed, limit);
  const severity = contextSeverity(share);
  const warn = severity === "warn" || severity === "critical";
  const effectiveStep = step ?? usage.step;
  const effectiveCost = stepCostUsd ?? usage.stepCostUsd;
  const segments = usageBreakdownSegments(effectiveStep);
  const cacheHit = cacheHitPercent(effectiveStep);
  const costLabel = formatStepCostUsd(effectiveCost);

  const text =
    share === undefined || !limit
      ? `${formatTokens(usage.contextUsed)} tokens`
      : `${formatTokens(usage.contextUsed)} / ${formatTokens(limit)} · ${share}%`;

  const severityClass =
    severity === "critical"
      ? " rw-context-warn rw-context-critical"
      : severity === "warn"
        ? " rw-context-warn"
        : "";

  return (
    <div
      ref={rootRef}
      className={`rw-context rw-context-anchor${compact ? " is-compact" : ""}${severityClass}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className="rw-context-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        aria-label="Detalhes de contexto e uso de tokens"
        onClick={() => setOpen((current) => !current)}
      >
        {share !== undefined && limit ? (
          <span
            className="rw-context-gauge"
            role="meter"
            aria-label="Contexto do modelo"
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-valuenow={Math.min(usage.contextUsed, limit)}
            aria-valuetext={text}
          >
            {!compact && <span className="rw-context-label">Contexto</span>}
            <span className="rw-context-bar" aria-hidden="true">
              <span style={{ width: `${share}%` }} />
              <span
                className="rw-context-tick"
                style={{ left: `${CONTEXT_WARN_SHARE}%` }}
                data-compact-tick="true"
              />
            </span>
            <span className="rw-context-value">{compact ? `${share}%` : text}</span>
          </span>
        ) : (
          <span className="rw-context-gauge">
            {!compact && <span className="rw-context-label">Contexto</span>}
            <span className="rw-context-value">{text}</span>
          </span>
        )}
      </button>

      {warn && !compact && (
        <span className="rw-context-hint" role="status">
          perto do limite; o agente vai compactar
        </span>
      )}

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label="Detalhes de uso de contexto"
          className="rw-context-popover"
        >
          <div className="rw-context-pop-head">
            <strong>Contexto do modelo</strong>
            {share !== undefined && <span>{share}% usado</span>}
          </div>
          <p className="rw-context-pop-sub">
            {limit
              ? `${formatExactTokens(usage.contextUsed)} / ${formatExactTokens(limit)} tokens`
              : `${formatExactTokens(usage.contextUsed)} tokens`}
          </p>
          {limit && (
            <p className="rw-context-pop-sub">
              Compactação automática perto de {CONTEXT_WARN_SHARE}%
            </p>
          )}
          {segments.length > 0 && (
            <>
              <div className="rw-usage-share-bar" aria-hidden="true">
                {segments.map((segment) => (
                  <span
                    key={segment.key}
                    className={`rw-usage-share-seg tone-${segment.tone}`}
                    style={{ flexGrow: segment.tokens }}
                    title={`${segment.label}: ${formatExactTokens(segment.tokens)} (${segment.share}%)`}
                  />
                ))}
              </div>
              <ul className="rw-usage-legend" aria-label="Distribuição de tokens da etapa">
                {segments.map((segment) => (
                  <li key={segment.key}>
                    <span className="rw-usage-legend-name">
                      <span className={`rw-usage-dot tone-${segment.tone}`} aria-hidden="true" />
                      <span>{segment.label}</span>
                    </span>
                    <span className="rw-usage-nums">
                      {formatExactTokens(segment.tokens)} ({segment.share}%)
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {(cacheHit !== undefined || costLabel !== null) && (
            <div className="rw-context-pop-meta">
              {cacheHit !== undefined && <span>Cache: {cacheHit}%</span>}
              {costLabel !== null && <span>Etapa: {costLabel}</span>}
            </div>
          )}
          {onCompact && (
            <button
              type="button"
              className="rw-context-compact-btn"
              disabled={compacting}
              onClick={onCompact}
            >
              {compacting && <Spinner size={12} />}
              <span>{compacting ? "Compactando contexto…" : "Compactar contexto"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
