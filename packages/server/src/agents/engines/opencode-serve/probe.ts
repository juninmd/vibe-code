// Inspired by T3 Code versionProbe & OpenCodeRuntime

import type { Subprocess } from "bun";
import { z } from "zod";
import { killProcessTree } from "../../../utils/process-tree";

const DEFAULT_BINARY_PROBE_TIMEOUT_MS = 10_000;
const DEFAULT_SERVER_PROBE_TIMEOUT_MS = 5_000;

export interface SemverVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly raw: string;
}

export type OpenCodeGeneration = "v1" | "v2";

export interface ProbedOpenCode {
  readonly generation: OpenCodeGeneration;
  readonly version: string;
}

export type OpenCodeProbeErrorCode =
  | "invalid_url"
  | "unauthorized"
  | "unreachable"
  | "timeout"
  | "not_opencode"
  | "not_installed"
  | "exec_failed";

export class OpenCodeProbeError extends Error {
  readonly code: OpenCodeProbeErrorCode;

  constructor(code: OpenCodeProbeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OpenCodeProbeError";
    this.code = code;
  }
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ProbeServerOptions {
  readonly authorization?: string;
  readonly serverPassword?: string;
  readonly timeoutMs?: number;
  readonly fetch?: FetchLike;
}

export interface ProbeBinaryOptions {
  readonly env?: Record<string, string | undefined>;
  readonly timeoutMs?: number;
  readonly spawn?: (args: string[], env: Record<string, string | undefined>) => Subprocess;
  readonly killTree?: (pid: number) => Promise<void>;
}

const SEMVER_RE = /\bv?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\b/;

// OpenCode 2.x serves `{ version, pid }` on `/api/info`; requiring both filters unrelated JSON.
const ApiInfoSchema = z.object({
  version: z.string().min(1),
  pid: z.number().int(),
});

// OpenCode 1.x serves `{ healthy: true, version }` on `/global/health`.
const GlobalHealthSchema = z.object({
  healthy: z.literal(true),
  version: z.string().min(1),
});

/** Extract the first semantic version (`X.Y.Z`) from a version string or CLI output. */
export function parseSemver(input: string): SemverVersion | null {
  const match = SEMVER_RE.exec(input.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  const raw = match[0].startsWith("v") ? match[0].slice(1) : match[0];
  return { major, minor, patch, raw };
}

/** Classify a version string or `opencode --version` output into OpenCode v1 or v2. */
export function classifyOpenCodeVersion(input: string | null | undefined): ProbedOpenCode | null {
  if (!input) return null;
  const parsed = parseSemver(input);
  if (!parsed) return null;
  return {
    generation: parsed.major >= 2 ? "v2" : "v1",
    version: parsed.raw,
  };
}

function resolveAuthorization(options: ProbeServerOptions): string | undefined {
  if (options.authorization) return options.authorization;
  if (options.serverPassword) {
    return `Basic ${Buffer.from(`opencode:${options.serverPassword}`, "utf8").toString("base64")}`;
  }
  return undefined;
}

function classifyServerResponse(
  endpoint: "/api/info" | "/global/health",
  status: number,
  contentType: string | null,
  body: string
): ProbedOpenCode | "unauthorized" | undefined {
  if (status === 401 || status === 403) return "unauthorized";
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase();
  // Cross-version routes return HTML 200s; require JSON with a valid OpenCode schema.
  if (status !== 200 || mediaType !== "application/json") return undefined;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (endpoint === "/api/info") {
    const info = ApiInfoSchema.safeParse(parsedJson);
    if (!info.success) return undefined;
    return classifyOpenCodeVersion(info.data.version) ?? undefined;
  }
  const health = GlobalHealthSchema.safeParse(parsedJson);
  if (!health.success) return undefined;
  return classifyOpenCodeVersion(health.data.version) ?? undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * Probes an OpenCode HTTP server across `/api/info` (v2) and `/global/health` (v1).
 * Uses fixed credential-safe messages so passwords or auth headers never leak into logs.
 */
export async function probeOpenCodeServer(
  serverUrl: string,
  options: ProbeServerOptions = {}
): Promise<ProbedOpenCode> {
  let baseUrl: URL;
  try {
    baseUrl = new URL(serverUrl.trim());
  } catch {
    throw new OpenCodeProbeError(
      "invalid_url",
      "The OpenCode server URL is not a valid http:// or https:// URL."
    );
  }
  if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") {
    throw new OpenCodeProbeError(
      "invalid_url",
      "The OpenCode server URL is not a valid http:// or https:// URL."
    );
  }

  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SERVER_PROBE_TIMEOUT_MS;
  const authorization = resolveAuthorization(options);
  const basePath = baseUrl.pathname.replace(/\/+$/, "");

  for (const endpoint of ["/api/info", "/global/health"] as const) {
    const target = new URL(baseUrl.href);
    target.pathname = `${basePath}${endpoint}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    let body: string;
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (authorization) headers.Authorization = authorization;
      response = await fetchFn(target.href, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      body = await response.text();
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        throw new OpenCodeProbeError(
          "timeout",
          "Timed out while checking the OpenCode server health.",
          { cause: error }
        );
      }
      throw new OpenCodeProbeError("unreachable", "Could not reach the OpenCode server.", {
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }

    const classified = classifyServerResponse(
      endpoint,
      response.status,
      response.headers.get("content-type"),
      body
    );
    if (classified === "unauthorized") {
      throw new OpenCodeProbeError(
        "unauthorized",
        "OpenCode server rejected authentication. Check the server password."
      );
    }
    if (classified !== undefined) {
      return classified;
    }
  }

  throw new OpenCodeProbeError("not_opencode", "The server did not identify itself as OpenCode.");
}

function isNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return true;
  return /enoent|not found/i.test(error.message);
}

/**
 * Probes an OpenCode CLI binary via `--version` with a hard timeout that cleans up
 * the child process tree if the binary hangs.
 */
export async function probeOpenCodeBinary(
  binary: string,
  options: ProbeBinaryOptions = {}
): Promise<ProbedOpenCode> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_BINARY_PROBE_TIMEOUT_MS;
  const env = options.env ?? process.env;
  const killTree = options.killTree ?? killProcessTree;
  const args = [binary, "--version"];

  let proc: Subprocess;
  try {
    proc = options.spawn
      ? options.spawn(args, env)
      : Bun.spawn(args, {
          env,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          detached: process.platform !== "win32",
        });
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new OpenCodeProbeError(
        "not_installed",
        `OpenCode CLI (${binary}) is not installed or not on PATH.`,
        { cause: error }
      );
    }
    throw new OpenCodeProbeError("exec_failed", "Failed to execute OpenCode CLI version probe.", {
      cause: error,
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });

  try {
    const outcome = await Promise.race([proc.exited.then(() => "done" as const), timeout]);
    if (outcome === "timeout") {
      if (proc.pid > 0) {
        await killTree(proc.pid).catch(() => {});
      }
      throw new OpenCodeProbeError(
        "timeout",
        `OpenCode CLI version probe timed out after ${timeoutMs}ms.`
      );
    }

    const stdout =
      proc.stdout && typeof proc.stdout !== "number" ? await new Response(proc.stdout).text() : "";
    const stderr =
      proc.stderr && typeof proc.stderr !== "number" ? await new Response(proc.stderr).text() : "";

    if (proc.exitCode !== 0) {
      if (
        process.platform === "win32" &&
        (proc.exitCode === 9009 || /is not recognized/i.test(stderr))
      ) {
        throw new OpenCodeProbeError(
          "not_installed",
          `OpenCode CLI (${binary}) is not installed or not on PATH.`
        );
      }
      throw new OpenCodeProbeError(
        "exec_failed",
        `OpenCode CLI exited with code ${proc.exitCode ?? "unknown"} during version probe.`
      );
    }

    const probed = classifyOpenCodeVersion(stdout);
    if (!probed) {
      throw new OpenCodeProbeError(
        "exec_failed",
        "Unable to determine OpenCode version from `opencode --version` output."
      );
    }
    return probed;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
