// Inspired by T3 Code providerErrorMessage

export type ProviderErrorHintFn = (status: unknown, message: string) => string | undefined;

interface OpenCodeErrorLike {
  name?: unknown;
  message?: unknown;
  statusCode?: unknown;
  status?: unknown;
  responseBody?: unknown;
  body?: unknown;
  data?: {
    message?: unknown;
    statusCode?: unknown;
    status?: unknown;
    responseBody?: unknown;
    body?: unknown;
  };
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Turns OpenCode provider error fields into a readable message.
 * OpenCode stores literal `<none>` when it cannot parse the provider response body
 * (for example, an HTML gateway error page).
 */
export function readableProviderErrorMessage(
  message?: string,
  status?: number,
  responseBody?: string
): string | undefined {
  const text = message?.trim() ?? "";
  if (text && text.toLowerCase() !== "<none>") return text;

  const title = responseBody
    ?.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]
    ?.replace(/\s+/g, " ")
    .trim();
  const hasStatus = typeof status === "number" && Number.isFinite(status);
  if (title) return hasStatus ? `${title} (HTTP ${status}).` : title;
  if (hasStatus) return `The model provider failed the request (HTTP ${status}).`;

  return text
    ? "The model provider failed the request and did not include an error message."
    : undefined;
}

/**
 * Extracts and humanizes an error payload emitted by OpenCode CLI or `opencode serve`.
 * Optionally composes with a caller-provided status/message hint function (e.g. 402/429 hints).
 */
export function humanizeOpenCodeError(error: unknown, hintFn?: ProviderErrorHintFn): string {
  if (typeof error === "string") {
    const resolved = readableProviderErrorMessage(error) ?? "Unknown error";
    const hint = hintFn?.(undefined, resolved);
    return hint && !resolved.startsWith(hint) ? `${hint}: ${resolved}` : resolved;
  }

  if (error instanceof Error) {
    const record = error as Error & OpenCodeErrorLike;
    const status =
      asFiniteNumber(record.data?.statusCode) ??
      asFiniteNumber(record.data?.status) ??
      asFiniteNumber(record.statusCode) ??
      asFiniteNumber(record.status);
    const body =
      asNonEmptyString(record.data?.responseBody) ??
      asNonEmptyString(record.data?.body) ??
      asNonEmptyString(record.responseBody) ??
      asNonEmptyString(record.body);
    const rawMessage = asNonEmptyString(record.data?.message) ?? asNonEmptyString(record.message);
    const resolved =
      readableProviderErrorMessage(rawMessage, status, body) ??
      asNonEmptyString(record.name) ??
      "Unknown error";
    const hint = hintFn?.(status, resolved);
    return hint && !resolved.startsWith(hint) ? `${hint}: ${resolved}` : resolved;
  }

  if (error && typeof error === "object") {
    const record = error as OpenCodeErrorLike;
    const status =
      asFiniteNumber(record.data?.statusCode) ??
      asFiniteNumber(record.data?.status) ??
      asFiniteNumber(record.statusCode) ??
      asFiniteNumber(record.status);
    const body =
      asNonEmptyString(record.data?.responseBody) ??
      asNonEmptyString(record.data?.body) ??
      asNonEmptyString(record.responseBody) ??
      asNonEmptyString(record.body);
    const rawMessage = asNonEmptyString(record.data?.message) ?? asNonEmptyString(record.message);
    const name = asNonEmptyString(record.name);
    const resolved =
      readableProviderErrorMessage(rawMessage, status, body) ??
      (name && name.toLowerCase() !== "<none>" ? name : undefined) ??
      "Unknown error";
    const hint = hintFn?.(status, resolved);
    return hint && !resolved.startsWith(hint) ? `${hint}: ${resolved}` : resolved;
  }

  const fallback = error == null ? "Unknown error" : String(error);
  const resolved = readableProviderErrorMessage(fallback) ?? "Unknown error";
  const hint = hintFn?.(undefined, resolved);
  return hint && !resolved.startsWith(hint) ? `${hint}: ${resolved}` : resolved;
}

/** Classifies transient SQLite lock failures on `opencode serve` startup stderr. */
export function isDatabaseLockedStderr(stderr: string): boolean {
  return /SQLITE_BUSY|database is locked/i.test(stderr);
}
