import type { RunFailureCode } from "@vibe-code/shared";

export interface FailureContext {
  message: string;
  timedOut: boolean;
  stalled: boolean;
  cancelled: boolean;
}

/**
 * Classifies a run failure at the boundary. Stored with the run so the UI can
 * explain what to fix instead of repeating a generic "Failed: ..." line.
 */
export function classifyFailure(context: FailureContext): RunFailureCode {
  if (context.cancelled) return "cancelled";
  if (context.timedOut) return "agent_timeout";
  if (context.stalled) return "agent_stalled";

  const message = context.message.toLowerCase();
  if (message.includes("verification failed")) return "validation_failed";
  if (/imagepull|errimagepull|imagepullbackoff/.test(message)) return "image_pull";
  if (/unschedulable|failedscheduling/.test(message)) return "unschedulable";
  if (/dependency installation failed|install exited|no lockfile/.test(message)) {
    return "install_failed";
  }
  return "unknown";
}
