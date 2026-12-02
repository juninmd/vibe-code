import { describe, expect, it } from "bun:test";
import type { Subprocess } from "bun";
import {
  classifyOpenCodeVersion,
  OpenCodeProbeError,
  parseSemver,
  probeOpenCodeBinary,
  probeOpenCodeServer,
} from "./probe";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function htmlResponse(html = "<html><body>OpenCode</body></html>", status = 200): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function fakeProc(opts: {
  pid?: number;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  hang?: boolean;
}): Subprocess {
  let resolveExit!: (code: number) => void;
  const exited = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });
  const encoder = new TextEncoder();
  const streamOf = (text: string) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        if (text) controller.enqueue(encoder.encode(text));
        controller.close();
      },
    });
  if (!opts.hang) resolveExit(opts.exitCode ?? 0);
  return {
    pid: opts.pid ?? 12345,
    exitCode: opts.hang ? null : (opts.exitCode ?? 0),
    exited,
    stdout: streamOf(opts.stdout ?? ""),
    stderr: streamOf(opts.stderr ?? ""),
    kill() {
      resolveExit(137);
    },
  } as unknown as Subprocess;
}

describe("parseSemver & classifyOpenCodeVersion", () => {
  it("parses and classifies v1 and v2 versions", () => {
    expect(parseSemver("1.15.13")).toEqual({ major: 1, minor: 15, patch: 13, raw: "1.15.13" });
    expect(parseSemver("opencode v2.0.18-rc.1")).toEqual({
      major: 2,
      minor: 0,
      patch: 18,
      raw: "2.0.18-rc.1",
    });
    expect(classifyOpenCodeVersion("opencode 1.14.19\n")).toEqual({
      generation: "v1",
      version: "1.14.19",
    });
    expect(classifyOpenCodeVersion("2.2.5")).toEqual({
      generation: "v2",
      version: "2.2.5",
    });
    expect(classifyOpenCodeVersion("not a version")).toBeNull();
    expect(classifyOpenCodeVersion(undefined)).toBeNull();
  });
});

describe("probeOpenCodeServer", () => {
  it("detects OpenCode v2 via /api/info and sends UTF-8 Basic auth", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const result = await probeOpenCodeServer("http://127.0.0.1:4096/prefix/", {
      serverPassword: "s3cr3t-password",
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        seen.push({ url: String(input), auth: headers.get("authorization") });
        return jsonResponse({ version: "2.1.4", pid: 777 });
      },
    });

    expect(result).toEqual({ generation: "v2", version: "2.1.4" });
    expect(seen).toEqual([
      {
        url: "http://127.0.0.1:4096/prefix/api/info",
        auth: `Basic ${Buffer.from("opencode:s3cr3t-password", "utf8").toString("base64")}`,
      },
    ]);
  });

  it("falls back from HTML 200 on /api/info to /global/health for OpenCode v1", async () => {
    const visited: string[] = [];
    const result = await probeOpenCodeServer("http://127.0.0.1:4096", {
      authorization: "Basic dGVzdA==",
      fetch: async (input) => {
        const url = String(input);
        visited.push(url);
        if (url.endsWith("/api/info")) return htmlResponse();
        return jsonResponse({ healthy: true, version: "1.15.13" });
      },
    });

    expect(result).toEqual({ generation: "v1", version: "1.15.13" });
    expect(visited).toEqual([
      "http://127.0.0.1:4096/api/info",
      "http://127.0.0.1:4096/global/health",
    ]);
  });

  it("rejects 401/403 as unauthorized without leaking credentials", async () => {
    const secret = "super-secret-token-xyz";
    let caught: unknown;
    try {
      await probeOpenCodeServer("http://127.0.0.1:4096", {
        serverPassword: secret,
        fetch: async () => new Response("Unauthorized", { status: 401 }),
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpenCodeProbeError);
    expect((caught as OpenCodeProbeError).code).toBe("unauthorized");
    expect((caught as OpenCodeProbeError).message).not.toContain(secret);
  });

  it("rejects invalid or non-http URLs", async () => {
    await expect(probeOpenCodeServer("ftp://127.0.0.1:4096")).rejects.toMatchObject({
      code: "invalid_url",
    });
    await expect(probeOpenCodeServer("not a url")).rejects.toMatchObject({
      code: "invalid_url",
    });
  });

  it("rejects unrelated JSON or HTML responses as not_opencode", async () => {
    await expect(
      probeOpenCodeServer("http://127.0.0.1:4096", {
        fetch: async () => jsonResponse({ ok: true, version: "2.0.0" }),
      })
    ).rejects.toMatchObject({ code: "not_opencode" });
  });

  it("classifies transport failures as unreachable with sanitized message", async () => {
    const secret = "Bearer-secret-123";
    let caught: unknown;
    try {
      await probeOpenCodeServer("http://127.0.0.1:4096", {
        authorization: secret,
        fetch: async () => {
          throw new Error(`ECONNREFUSED with ${secret}`);
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpenCodeProbeError);
    expect((caught as OpenCodeProbeError).code).toBe("unreachable");
    expect((caught as OpenCodeProbeError).message).not.toContain(secret);
  });

  it("classifies aborted probe requests as timeout", async () => {
    await expect(
      probeOpenCodeServer("http://127.0.0.1:4096", {
        timeoutMs: 10,
        fetch: (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
      })
    ).rejects.toMatchObject({ code: "timeout" });
  });
});

describe("probeOpenCodeBinary", () => {
  it("parses CLI version output", async () => {
    const result = await probeOpenCodeBinary("opencode", {
      spawn: () => fakeProc({ stdout: "opencode 2.0.18\n" }),
    });
    expect(result).toEqual({ generation: "v2", version: "2.0.18" });
  });

  it("kills the child tree on timeout", async () => {
    const killed: number[] = [];
    await expect(
      probeOpenCodeBinary("opencode", {
        timeoutMs: 15,
        spawn: () => fakeProc({ pid: 5555, hang: true }),
        killTree: async (pid) => {
          killed.push(pid);
        },
      })
    ).rejects.toMatchObject({ code: "timeout" });
    expect(killed).toEqual([5555]);
  });

  it("classifies ENOENT as not_installed and non-zero exits as exec_failed", async () => {
    await expect(
      probeOpenCodeBinary("missing-opencode", {
        spawn: () => {
          const err = new Error("spawn missing-opencode ENOENT") as NodeJS.ErrnoException;
          err.code = "ENOENT";
          throw err;
        },
      })
    ).rejects.toMatchObject({ code: "not_installed" });

    await expect(
      probeOpenCodeBinary("opencode", {
        spawn: () => fakeProc({ exitCode: 1, stderr: "boom" }),
      })
    ).rejects.toMatchObject({ code: "exec_failed" });

    await expect(
      probeOpenCodeBinary("opencode", {
        spawn: () => fakeProc({ stdout: "unexpected output" }),
      })
    ).rejects.toMatchObject({ code: "exec_failed" });
  });
});
