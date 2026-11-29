import { CONTEXT_WARN_SHARE, type ContextUsage, contextShare, formatTokens } from "./contextMeter";

/** How full the model's context is after the latest step. */
export function ContextMeter({ usage }: { usage: ContextUsage | null }) {
  if (!usage) return null;
  const limit = usage.contextLimit;
  const share = contextShare(usage.contextUsed, limit);
  const warn = share !== undefined && share >= CONTEXT_WARN_SHARE;
  const text =
    share === undefined || !limit
      ? `${formatTokens(usage.contextUsed)} tokens`
      : `${formatTokens(usage.contextUsed)} / ${formatTokens(limit)} · ${share}%`;
  return (
    <div className={`rw-context${warn ? " rw-context-warn" : ""}`}>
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
          <span className="rw-context-label">Contexto</span>
          <span className="rw-context-bar" aria-hidden="true">
            <span style={{ width: `${share}%` }} />
          </span>
          <span className="rw-context-value">{text}</span>
        </span>
      ) : (
        <span className="rw-context-gauge">
          <span className="rw-context-label">Contexto</span>
          <span className="rw-context-value">{text}</span>
        </span>
      )}
      {warn && (
        <span className="rw-context-hint" role="status">
          perto do limite; o agente vai compactar
        </span>
      )}
    </div>
  );
}
