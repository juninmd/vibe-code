import { describe, expect, it } from "bun:test";
import {
  humanizeOpenCodeError,
  isDatabaseLockedStderr,
  readableProviderErrorMessage,
} from "./opencode-errors";

describe("readableProviderErrorMessage", () => {
  it("returns trimmed message when non-empty and not <none>", () => {
    expect(readableProviderErrorMessage("  invalid api key  ", 401)).toBe("invalid api key");
  });

  it("extracts HTML <title> when message is <none> or empty", () => {
    const html = "<html><head><title>  502 Bad\n  Gateway  </title></head><body>Oops</body></html>";
    expect(readableProviderErrorMessage("<none>", 502, html)).toBe("502 Bad Gateway (HTTP 502).");
    expect(readableProviderErrorMessage("<NONE>", undefined, html)).toBe("502 Bad Gateway");
    expect(readableProviderErrorMessage("", 503, html)).toBe("502 Bad Gateway (HTTP 503).");
  });

  it("falls back to HTTP status when message is missing or <none> and body has no title", () => {
    expect(readableProviderErrorMessage("<none>", 524, "plain gateway error")).toBe(
      "The model provider failed the request (HTTP 524)."
    );
    expect(readableProviderErrorMessage(undefined, 500)).toBe(
      "The model provider failed the request (HTTP 500)."
    );
  });

  it("returns generic message for <none> without status or title, and undefined for empty", () => {
    expect(readableProviderErrorMessage("<none>")).toBe(
      "The model provider failed the request and did not include an error message."
    );
    expect(readableProviderErrorMessage("")).toBeUndefined();
    expect(readableProviderErrorMessage(undefined)).toBeUndefined();
  });
});

describe("humanizeOpenCodeError", () => {
  it("unwraps OpenCode APIError envelope with <none> message and HTML responseBody", () => {
    const err = {
      name: "APIError",
      data: {
        message: "<none>",
        statusCode: 502,
        responseBody: "<!doctype html><title>Cloudflare 502</title>",
      },
    };
    expect(humanizeOpenCodeError(err)).toBe("Cloudflare 502 (HTTP 502).");
  });

  it("falls back to error.name when data has no message, status, or body", () => {
    expect(humanizeOpenCodeError({ name: "ProviderAuthError", data: {} })).toBe(
      "ProviderAuthError"
    );
  });

  it("composes cleanly with caller-provided Portuguese 402/429 hints", () => {
    const hintFn = (status: unknown, msg: string) => {
      if (status === 429 || /rate.?limit/i.test(msg)) {
        return "Limite do provedor atingido; tente de novo em instantes";
      }
      if (status === 402) return "Sem crédito ou plano esgotado no provedor";
      return undefined;
    };

    expect(
      humanizeOpenCodeError(
        { name: "APIError", data: { message: "Too Many Requests", statusCode: 429 } },
        hintFn
      )
    ).toBe("Limite do provedor atingido; tente de novo em instantes: Too Many Requests");

    expect(
      humanizeOpenCodeError(
        { name: "APIError", data: { message: "<none>", statusCode: 402 } },
        hintFn
      )
    ).toBe(
      "Sem crédito ou plano esgotado no provedor: The model provider failed the request (HTTP 402)."
    );
  });

  it("handles plain strings, Error instances, and nullish values", () => {
    expect(humanizeOpenCodeError("<none>")).toBe(
      "The model provider failed the request and did not include an error message."
    );
    expect(humanizeOpenCodeError(new Error("socket hang up"))).toBe("socket hang up");
    expect(humanizeOpenCodeError(null)).toBe("Unknown error");
  });
});

describe("isDatabaseLockedStderr", () => {
  it("detects SQLITE_BUSY and database is locked errors", () => {
    expect(isDatabaseLockedStderr("Error: SQLITE_BUSY: database is locked")).toBe(true);
    expect(isDatabaseLockedStderr("sqlite_busy while opening opencode.db")).toBe(true);
    expect(isDatabaseLockedStderr("Database Is Locked")).toBe(true);
    expect(isDatabaseLockedStderr("ENOENT: no such file")).toBe(false);
  });
});
