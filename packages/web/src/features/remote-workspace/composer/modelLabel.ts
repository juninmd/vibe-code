/** What the composer chip under the field shows for the model. */

export interface ModelLabelInput {
  /** Session already open: its model, or the override chosen for the next turn. */
  sessionModel?: string | null;
  nextModel?: string | null;
  /** No session open yet: the draft model for the session being created. */
  draftModel?: string | null;
  fallback?: string;
}

/**
 * Priority: the override for the next turn, then the open session's model, then
 * the draft. The phone chip used to skip the session model, so an open session
 * with a real model still read "Modelo padrão".
 */
export function modelLabelFor(input: ModelLabelInput): string {
  const fallback = input.fallback ?? "Modelo padrão";
  if (input.sessionModel !== undefined && input.sessionModel !== null) {
    return input.nextModel || input.sessionModel || fallback;
  }
  return input.draftModel || fallback;
}

/** Last path segment, so a 44-character id fits the chip. */
export function chipModelLabel(label: string): string {
  return label.split("/").pop() || label;
}
