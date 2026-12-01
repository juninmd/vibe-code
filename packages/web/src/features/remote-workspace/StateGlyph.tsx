import { AGENT_STATE_LABEL, type AgentState } from "./agentStatus";

const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.5 } as const;
const GLYPHS: Record<AgentState, React.ReactNode> = {
  working: (
    <>
      <circle cx="7" cy="7" r="5" {...common} strokeOpacity=".25" strokeWidth="2" />
      <path d="M7 2a5 5 0 0 1 5 5" {...common} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  waiting: (
    <>
      <circle cx="7" cy="7" r="5.6" {...common} />
      <path
        d="M5.6 5.7a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.8.6-.8 1.2"
        {...common}
        strokeLinecap="round"
      />
      <circle cx="7" cy="10" r=".8" fill="currentColor" />
    </>
  ),
  blocked: (
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M7 1.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 7 1.4ZM4 6.2h6v1.6H4Z"
    />
  ),
  permission: (
    <>
      <path
        d="M7 1.5 11.5 3.2v3.4c0 2.6-1.9 4.6-4.5 5.9-2.6-1.3-4.5-3.3-4.5-5.9V3.2Z"
        {...common}
        strokeLinejoin="round"
      />
      <path d="M7 5.2v2.6" {...common} strokeLinecap="round" />
      <circle cx="7" cy="9.4" r=".8" fill="currentColor" />
    </>
  ),
  failed: (
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M7 1.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 7 1.4ZM4.8 4.1 7 6.3l2.2-2.2.7.7L7.7 7l2.2 2.2-.7.7L7 7.7 4.8 9.9l-.7-.7L6.3 7 4.1 4.8Z"
    />
  ),
  unconfirmed: (
    <>
      <circle cx="7" cy="7" r="5.6" {...common} strokeDasharray="2.2 1.8" />
      <circle cx="7" cy="7" r="1.5" fill="currentColor" />
    </>
  ),
  monitoring: (
    <>
      <circle cx="7" cy="7" r="5.6" {...common} strokeWidth="1.4" />
      <circle cx="7" cy="7" r="2.2" fill="currentColor" />
    </>
  ),
  interrupted: (
    <>
      <circle cx="7" cy="7" r="5.6" {...common} strokeWidth="1.4" />
      <rect x="5" y="5" width="4" height="4" rx=".6" fill="currentColor" />
    </>
  ),
  unverifiable: (
    <path d="M7 1.5 12.5 7 7 12.5 1.5 7Z" {...common} strokeWidth="1.4" strokeLinejoin="round" />
  ),
  ready: (
    <>
      <circle cx="7" cy="7" r="5.6" {...common} strokeWidth="1.4" />
      <path d="m4.4 7.2 1.9 1.8 3.3-3.6" {...common} strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  idle: <circle cx="7" cy="7" r="2.6" fill="currentColor" />,
  creating: null,
};
GLYPHS.creating = GLYPHS.working;

/** The state glyph; colour comes from the `--rw-st-*` tokens, label from the shared vocabulary. */
export function StateGlyph({
  state,
  decorative = false,
}: {
  state: AgentState;
  /** Hidden from assistive tech when the state is already spelled out in text beside it. */
  decorative?: boolean;
}) {
  const spin = state === "working" || state === "creating";
  return (
    <svg
      className={`rw-state-glyph is-${state} ${spin ? "is-spinning" : ""}`}
      viewBox="0 0 14 14"
      width="14"
      height="14"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : AGENT_STATE_LABEL[state]}
    >
      {GLYPHS[state]}
    </svg>
  );
}
