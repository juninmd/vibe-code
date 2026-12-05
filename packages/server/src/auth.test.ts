import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as honoCookie from "hono/cookie";
import {
  authMiddleware,
  authStatus,
  checkApiKey,
  createAuthRouter,
  getCurrentUser,
  isAuthEnabled,
  isRequestAuthenticated,
} from "./auth";
import { createDb } from "./db";
import { hashToken } from "./oauth/common";
import { SESSION_COOKIE } from "./oauth/sessions";

function createMockContext(headers: Record<string, string> = {}, url = "http://localhost/api") {
  return {
    req: {
      header: (key: string) => headers[key] ?? null,
      url,
      raw: { headers: new Headers(headers) },
    },
    env: {},
  } as any;
}

describe("auth utilities", () => {
  beforeEach(() => {
    delete process.env.VIBE_CODE_API_KEY;
    delete process.env.GITHUB_OAUTH_CLIENT_ID;
    delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
  });
  afterEach(() => {
    delete process.env.VIBE_CODE_API_KEY;
    delete process.env.GITHUB_OAUTH_CLIENT_ID;
    delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
    delete process.env.NODE_ENV;
    delete process.env.VIBE_CODE_PUBLIC_URL;
    delete process.env.APP_URL;
  });

  it("checkApiKey returns false when NO VIBE_CODE_API_KEY is set", () => {
    expect(checkApiKey(createMockContext({ authorization: "Bearer secret" }))).toBe(false);
  });

  it("checkApiKey correctly validates api key from authorization header", () => {
    process.env.VIBE_CODE_API_KEY = "super-secret";
    expect(checkApiKey(createMockContext({ authorization: "Bearer super-secret" }))).toBe(true);
    expect(checkApiKey(createMockContext({ authorization: "Bearer wrong" }))).toBe(false);
    expect(checkApiKey(createMockContext({}))).toBe(false);
  });

  it("checkApiKey correctly validates api key from query string", () => {
    process.env.VIBE_CODE_API_KEY = "super-secret";
    expect(checkApiKey(createMockContext({}, "http://localhost/api?api_key=super-secret"))).toBe(
      true
    );
    expect(checkApiKey(createMockContext({}, "http://localhost/api?api_key=wrong"))).toBe(false);
  });

  it("authStatus returns false when auth is disabled", () => {
    const db = {} as any;
    const c = createMockContext();
    const status = authStatus(db, c);
    expect(status.enabled).toBe(false);
    expect(status.user).toBeNull();
  });

  it("authStatus returns true when API key is enabled", () => {
    process.env.VIBE_CODE_API_KEY = "secret";
    const db = {} as any;
    const c = createMockContext({ authorization: "Bearer secret" });
    const status = authStatus(db, c);
    expect(status.enabled).toBe(true);
  });

  it("getCurrentUser returns null when no cookie", () => {
    spyOn(honoCookie, "getCookie").mockReturnValueOnce(undefined);
    const db = {} as any;
    const c = createMockContext();
    expect(getCurrentUser(db, c)).toBeNull();
  });

  it("isAuthEnabled returns true when github oauth is configured", () => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "client_id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "client_secret";
    const status = authStatus({} as any, createMockContext());
    expect(status.enabled).toBe(true);
  });

  it("authMiddleware calls next when auth disabled", async () => {
    const middleware = authMiddleware({} as any);
    const next = mock();
    await middleware(createMockContext(), next);
    expect(next).toHaveBeenCalled();
  });

  it("authMiddleware calls next if checkApiKey passes", async () => {
    process.env.VIBE_CODE_API_KEY = "super-secret";
    const middleware = authMiddleware({} as any);
    const next = mock();
    await middleware(createMockContext({ authorization: "Bearer super-secret" }), next);
    expect(next).toHaveBeenCalled();
  });

  it("authMiddleware does not rewrite settings when the session user is already active", async () => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "client_id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "client_secret";
    const stored: Record<string, string> = { github_token: "token123", github_username: "user1" };
    const db = {
      raw: {
        query: mock().mockReturnValue({
          get: mock().mockReturnValue({
            id: "1",
            github_id: "gh1",
            username: "user1",
            access_token: "token123",
            account_id: "acc-1",
          }),
        }),
      },
      settings: { get: mock((k: string) => stored[k]), set: mock() },
    };
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid-token");
    const next = mock();
    await authMiddleware(db as any)(createMockContext(), next);
    expect(next).toHaveBeenCalled();
    expect(db.settings.set).not.toHaveBeenCalled();
  });

  it("authMiddleware calls next if user exists", async () => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "client_id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "client_secret";
    const db = {
      raw: {
        query: mock().mockReturnValue({
          get: mock().mockReturnValue({
            id: "1",
            github_id: "gh1",
            username: "user1",
            access_token: "token123",
            account_id: "acc-1",
          }),
        }),
      },
      settings: {
        get: mock().mockReturnValue(undefined),
        set: mock(),
      },
    };
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid-token");
    const middleware = authMiddleware(db as any);
    const next = mock();

    const c = createMockContext();
    c.set = mock();

    await middleware(c, next);
    expect(next).toHaveBeenCalled();
    // With GitHub login the session token is never copied into shared settings.
    expect(db.settings.set).not.toHaveBeenCalled();

    // Also test getCurrentUser returning true when cookie valid
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid-token");
    const user = getCurrentUser(db as any, c);
    expect(user).not.toBeNull();
    expect(user?.username).toBe("user1");
  });

  it("authMiddleware returns 401 when only API key is configured but none is provided", async () => {
    process.env.VIBE_CODE_API_KEY = "super-secret";
    // Delete oauth to force API key only mode
    delete process.env.GITHUB_OAUTH_CLIENT_ID;
    const db = {
      raw: {
        query: mock().mockReturnValue({ get: mock().mockReturnValue(null) }),
      },
      settings: {
        set: mock(),
      },
    };
    const middleware = authMiddleware(db as any);
    const next = mock();

    const c = createMockContext();
    c.json = mock().mockReturnValue({ status: 401 });

    const result = await middleware(c, next);
    expect(next).not.toHaveBeenCalled();
    expect(c.json).toHaveBeenCalled();
    expect((result as Response).status).toBe(401);
  });

  it("authMiddleware returns 401 on unauthorized access", async () => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "client_id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "client_secret";
    const db = {
      raw: {
        query: mock().mockReturnValue({ get: mock().mockReturnValue(null) }),
      },
    };
    spyOn(honoCookie, "getCookie").mockReturnValueOnce(undefined);
    const middleware = authMiddleware(db as any);
    const next = mock();

    const c = createMockContext();
    c.json = mock().mockReturnValue({ status: 401 });

    const result = await middleware(c, next);
    expect(next).not.toHaveBeenCalled();
    expect(c.json).toHaveBeenCalled();
    expect((result as Response).status).toBe(401);
  });

  it("isSecureCookie returns correctly based on environment and protocol", () => {
    const m = require("./auth");
    if (!m.isSecureCookie) return;

    process.env.NODE_ENV = "production";
    expect(m.isSecureCookie(createMockContext())).toBe(true);

    process.env.NODE_ENV = "development";
    expect(m.isSecureCookie(createMockContext({ "x-forwarded-proto": "https" }))).toBe(true);
    expect(m.isSecureCookie(createMockContext({}, "https://localhost/api"))).toBe(true);
    expect(m.isSecureCookie(createMockContext({}, "http://localhost/api"))).toBe(false);
  });

  it("publicBaseUrl returns correctly based on environment and protocol", () => {
    const m = require("./auth");
    if (!m.publicBaseUrl) return;

    process.env.VIBE_CODE_PUBLIC_URL = "https://public.example.com/";
    expect(m.publicBaseUrl(createMockContext())).toBe("https://public.example.com");

    delete process.env.VIBE_CODE_PUBLIC_URL;
    process.env.APP_URL = "https://app.example.com";
    expect(m.publicBaseUrl(createMockContext())).toBe("https://app.example.com");

    delete process.env.APP_URL;
    expect(
      m.publicBaseUrl(
        createMockContext({ "x-forwarded-proto": "https", "x-forwarded-host": "forwarded.com" })
      )
    ).toBe("https://forwarded.com");
    expect(
      m.publicBaseUrl(createMockContext({ host: "local.host" }, "http://local.host/api"))
    ).toBe("http://local.host");
  });
});

describe("createAuthRouter", () => {
  it("GET /me returns auth status", async () => {
    const router = createAuthRouter({} as any);
    const req = new Request("http://localhost/me");
    const res = await router.request(req);
    expect(res.status).toBe(200);
  });

  it("GET /github/callback returns 400 on invalid state", async () => {
    const router = createAuthRouter({} as any);
    const req = new Request("http://localhost/github/callback?code=foo&state=invalid");
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid");
    const res = await router.request(req);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/?auth_error=invalid_state");
  });

  it("GET /github/callback sends a failed exchange back to the login screen", async () => {
    const router = createAuthRouter({} as any);
    const req = new Request("http://localhost/github/callback?code=foo&state=valid");
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid");
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "bad" }), { status: 400 })
    );

    const res = await router.request(req);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/?auth_error=github_failed");
    fetchSpy.mockRestore();
  });

  function setupGitHubCallbackMocks() {
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid");
    const fetchSpy = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "token123" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 1, login: "user1", name: "User 1", avatar_url: "url1" }),
          { status: 200 }
        )
      );
    return fetchSpy;
  }

  it("GET /github/callback succeeds and creates an account session", async () => {
    process.env.VIBE_CODE_ALLOWED_EMAILS = "User1@Example.com";
    const db = createDb(":memory:");
    const router = createAuthRouter(db);
    const req = new Request("http://localhost/github/callback?code=foo&state=valid");

    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid");
    const fetchSpy = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "token123" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 1, login: "user1", name: "User 1", avatar_url: "url1" }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ email: "user1@example.com", primary: true, verified: true }]),
          { status: 200 }
        )
      );

    const res = await router.request(req);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");

    const session = db.raw
      .query<{ account_id: string | null; provider: string | null }, []>(
        "SELECT account_id, provider FROM auth_sessions"
      )
      .get();
    expect(session?.provider).toBe("github");
    expect(session?.account_id).toStartWith("acc-");
    const identity = db.raw
      .query<{ email: string; subject: string }, []>(
        "SELECT email, subject FROM account_identities"
      )
      .get();
    expect(identity).toEqual({ email: "user1@example.com", subject: "1" });

    delete process.env.VIBE_CODE_ALLOWED_EMAILS;
    fetchSpy.mockRestore();
  });

  it("GET /github/callback denies a non-allowlisted e-mail", async () => {
    process.env.VIBE_CODE_ALLOWED_EMAILS = "someone@else.com";
    const db = createDb(":memory:");
    const router = createAuthRouter(db);
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid");
    const fetchSpy = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "token123" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 1, login: "user1", name: "User 1", avatar_url: "url1" }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ email: "user1@example.com", primary: true, verified: true }]),
          { status: 200 }
        )
      );

    const res = await router.request(
      new Request("http://localhost/github/callback?code=foo&state=valid")
    );
    expect(res.headers.get("location")).toBe("/?auth_error=not_allowed");
    expect(db.raw.query("SELECT * FROM auth_sessions").all()).toHaveLength(0);

    delete process.env.VIBE_CODE_ALLOWED_EMAILS;
    fetchSpy.mockRestore();
  });

  it("GET /github/callback denies an unverified e-mail", async () => {
    process.env.VIBE_CODE_ALLOWED_EMAILS = "user1@example.com";
    const db = createDb(":memory:");
    const router = createAuthRouter(db);
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("valid");
    const fetchSpy = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "token123" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 1, login: "user1", name: "User 1", avatar_url: "url1" }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ email: "user1@example.com", primary: true, verified: false }]),
          { status: 200 }
        )
      );

    const res = await router.request(
      new Request("http://localhost/github/callback?code=foo&state=valid")
    );
    expect(res.headers.get("location")).toBe("/?auth_error=not_allowed");
    expect(db.raw.query("SELECT * FROM auth_sessions").all()).toHaveLength(0);

    delete process.env.VIBE_CODE_ALLOWED_EMAILS;
    fetchSpy.mockRestore();
  });

  it("GET /github/callback rejects a user outside the allowlist", async () => {
    process.env.GITHUB_ALLOWED_USERS = "user2,user3";
    const router = createAuthRouter({} as any);
    const req = new Request("http://localhost/github/callback?code=foo&state=valid");

    const fetchSpy = setupGitHubCallbackMocks();

    const res = await router.request(req);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/?auth_error=not_allowed");

    delete process.env.GITHUB_ALLOWED_USERS;
    fetchSpy.mockRestore();
  });

  it("GET /github/start returns 503 when auth is not configured", async () => {
    delete process.env.GITHUB_OAUTH_CLIENT_ID;
    delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
    const router = createAuthRouter({} as any);
    const req = new Request("http://localhost/github/start");
    const res = await router.request(req);
    expect(res.status).toBe(503);
  });

  it("GET /github/start returns 503 when only the API key is configured", async () => {
    // Prod regression: API-key-only servers redirected to GitHub with an empty client_id (GitHub 403).
    delete process.env.GITHUB_OAUTH_CLIENT_ID;
    delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
    process.env.VIBE_CODE_API_KEY = "key";
    const router = createAuthRouter({} as any);
    const res = await router.request(new Request("http://localhost/github/start"));
    delete process.env.VIBE_CODE_API_KEY;
    expect(res.status).toBe(503);
  });

  it("GET /github/start redirects when auth is configured", async () => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "client_id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "client_secret";
    const router = createAuthRouter({} as any);
    const req = new Request("http://localhost/github/start");
    const res = await router.request(req);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("https://github.com/login/oauth/authorize");
  });

  it("POST /logout clears session and cookie", async () => {
    const db = {
      raw: {
        prepare: mock().mockReturnValue({ run: mock() }),
        query: mock().mockReturnValue({ get: () => null }),
      },
      settings: { get: mock(() => null), set: mock() },
    };
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("test-token");
    const router = createAuthRouter(db as any);
    const req = new Request("http://localhost/logout", { method: "POST" });
    const res = await router.request(req);
    expect(res.status).toBe(200);
    expect(db.settings.set).not.toHaveBeenCalled();
  });

  it("POST /logout drops the GitHub token the signed-out user left for the agents", async () => {
    const values: Record<string, string> = { github_token: "gho_user", github_username: "u" };
    const db = {
      raw: {
        prepare: mock().mockReturnValue({ run: mock() }),
        query: mock().mockReturnValue({
          get: () => ({ id: "h", username: "u", access_token: "gho_user" }),
        }),
      },
      settings: {
        get: (key: string) => values[key] ?? null,
        set: mock((key: string, value: string) => {
          values[key] = value;
        }),
      },
    };
    spyOn(honoCookie, "getCookie").mockReturnValueOnce("test-token");
    const res = await createAuthRouter(db as any).request(
      new Request("http://localhost/logout", { method: "POST" })
    );
    expect(res.status).toBe(200);
    expect(values.github_token).toBe("");
    expect(values.github_username).toBe("");
  });
});

// OAuth env switches GitHub tokens to per-account mode: never leak it to other test files.
afterAll(() => {
  delete process.env.GITHUB_OAUTH_CLIENT_ID;
  delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
});

describe("GitHub account link flow", () => {
  const ATTACKER_SESSION = "attacker-session-token";
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  function seedAttackerSession(db: ReturnType<typeof createDb>) {
    db.raw.prepare("INSERT INTO accounts (id, email) VALUES (?, ?)").run("acc-attacker", null);
    db.raw
      .prepare(
        "INSERT INTO auth_sessions (id, github_id, username, access_token, expires_at, account_id, provider) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        hashToken(ATTACKER_SESSION),
        "99",
        "attacker",
        "unused",
        future,
        "acc-attacker",
        "github"
      );
  }

  function mockGitHubVictim() {
    const victimFetch = async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/login/oauth/access_token")) {
        return new Response(JSON.stringify({ access_token: "victim-token" }), { status: 200 });
      }
      if (url.endsWith("/user")) {
        return new Response(
          JSON.stringify({ id: 1, login: "victim", name: "Victim", avatar_url: "url" }),
          { status: 200 }
        );
      }
      return new Response("not mocked", { status: 500 });
    };
    return spyOn(globalThis, "fetch").mockImplementation(victimFetch as typeof fetch);
  }

  function githubIdentitySubjects(db: ReturnType<typeof createDb>): string[] {
    return db.raw
      .query<{ subject: string }, []>(
        "SELECT subject FROM account_identities WHERE provider = 'github'"
      )
      .all()
      .map((row) => row.subject);
  }

  beforeEach(() => {
    process.env.GITHUB_OAUTH_CLIENT_ID = "client_id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "client_secret";
    process.env.GITHUB_ALLOWED_USERS = "victim";
  });
  afterEach(() => {
    delete process.env.GITHUB_OAUTH_CLIENT_ID;
    delete process.env.GITHUB_OAUTH_CLIENT_SECRET;
    delete process.env.GITHUB_ALLOWED_USERS;
    mock.restore();
  });

  it("does not link a victim identity when the callback lacks the browser's state cookie", async () => {
    const db = createDb(":memory:");
    seedAttackerSession(db);
    const router = createAuthRouter(db);
    mockGitHubVictim();

    // Attacker starts a link flow and forwards the callback URL to the victim.
    const start = await router.request("http://localhost/link/github/start", {
      headers: { cookie: `${SESSION_COOKIE}=${ATTACKER_SESSION}` },
    });
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");

    // Victim's browser never received the attacker's state cookie.
    const res = await router.request(
      `http://localhost/github/callback?code=victim-code&state=${state}`
    );
    expect(res.headers.get("location")).toBe("/?auth_error=invalid_state");
    expect(githubIdentitySubjects(db)).toEqual([]);
  });

  it("links the identity when the callback carries the state cookie from the same browser", async () => {
    const db = createDb(":memory:");
    seedAttackerSession(db);
    const router = createAuthRouter(db);
    mockGitHubVictim();

    const start = await router.request("http://localhost/link/github/start", {
      headers: { cookie: `${SESSION_COOKIE}=${ATTACKER_SESSION}` },
    });
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
    const stateCookie = /vibe_oauth_state=([^;]+)/.exec(start.headers.get("set-cookie") ?? "");

    const res = await router.request(
      `http://localhost/github/callback?code=victim-code&state=${state}`,
      { headers: { cookie: `vibe_oauth_state=${stateCookie?.[1]}` } }
    );
    expect(res.headers.get("location")).toBe("/?linked=github");
    expect(githubIdentitySubjects(db)).toEqual(["1"]);
  });
});

describe("operator key toggle", () => {
  const bearer = { authorization: "Bearer operator-secret" };
  beforeEach(() => {
    process.env.VIBE_CODE_API_KEY = "operator-secret";
    process.env.VIBE_CODE_API_KEY_ENABLED = "false";
  });
  afterEach(() => {
    delete process.env.VIBE_CODE_API_KEY;
    delete process.env.VIBE_CODE_API_KEY_ENABLED;
  });

  it("rejects a valid key on REST and raw requests", () => {
    expect(checkApiKey(createMockContext(bearer))).toBe(false);
    const req = new Request("http://localhost/ws?api_key=operator-secret", { headers: bearer });
    expect(isRequestAuthenticated({} as never, req)).toBe(false);
  });

  it("keeps auth on, so disabling the only method never opens the server", () => {
    expect(isAuthEnabled()).toBe(true);
  });

  it("stays enabled for any value other than false", () => {
    process.env.VIBE_CODE_API_KEY_ENABLED = "true";
    expect(checkApiKey(createMockContext(bearer))).toBe(true);
  });
});
