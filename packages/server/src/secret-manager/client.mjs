/**
 * Google Secret Manager REST client (no dependencies, runs under node and bun).
 * Auth is Application Default Credentials: a service-account key or an
 * authorized-user file (GOOGLE_APPLICATION_CREDENTIALS / gcloud ADC), else the
 * metadata server. Secret values only ever leave this module as return values.
 */
import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const API = "https://secretmanager.googleapis.com/v1";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const METADATA_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
const PROJECT_RE = /^([a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$/;
const SECRET_RE = /^[A-Za-z0-9_-]{1,255}$/;
const VERSION_RE = /^(latest|\d{1,9})$/;

export const isProjectId = (value) => PROJECT_RE.test(String(value ?? ""));
export const isSecretName = (value) => SECRET_RE.test(String(value ?? ""));

/** Where ADC would come from, without reading the key: "service-account" | "authorized-user" | "metadata" | null. */
export function credentialSource(env = process.env) {
  const file = adcFile(env);
  if (file) return readAdc(file)?.type === "service_account" ? "service-account" : "authorized-user";
  return env.K_SERVICE || env.GCE_METADATA_HOST || env.KUBERNETES_SERVICE_HOST ? "metadata" : null;
}

function adcFile(env) {
  const explicit = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (explicit) return existsSync(explicit) ? explicit : null;
  const well = join(
    env.CLOUDSDK_CONFIG || join(homedir(), ".config", "gcloud"),
    "application_default_credentials.json"
  );
  return existsSync(well) ? well : null;
}

function readAdc(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const b64url = (input) => Buffer.from(input).toString("base64url");

async function tokenRequest(fetchImpl, url, body) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Error(`Google token endpoint refused (${res.status})`);
  return { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3000) * 1000 };
}

async function fetchAdcToken(env, fetchImpl) {
  const file = adcFile(env);
  const creds = file ? readAdc(file) : null;
  if (creds?.type === "service_account") {
    const now = Math.floor(Date.now() / 1000);
    const uri = creds.token_uri || "https://oauth2.googleapis.com/token";
    const claims = { iss: creds.client_email, scope: SCOPE, aud: uri, iat: now, exp: now + 3600 };
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(creds.private_key, "base64url");
    return tokenRequest(fetchImpl, uri, {
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    });
  }
  if (creds?.type === "authorized_user") {
    return tokenRequest(fetchImpl, "https://oauth2.googleapis.com/token", {
      grant_type: "refresh_token",
      client_id: creds.client_id,
      client_secret: creds.client_secret,
      refresh_token: creds.refresh_token,
    });
  }
  const res = await fetchImpl(METADATA_URL, {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(2000),
  }).catch(() => null);
  if (!res?.ok) {
    throw new Error(
      "No Google credentials found: set GOOGLE_APPLICATION_CREDENTIALS or run `gcloud auth application-default login`."
    );
  }
  const json = await res.json();
  return { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3000) * 1000 };
}

export function createSecretManagerClient({ env = process.env, fetchImpl = fetch } = {}) {
  let cached = null;
  const accessToken = async () => {
    if (!cached || cached.expiresAt - 60_000 < Date.now()) cached = await fetchAdcToken(env, fetchImpl);
    return cached.token;
  };

  async function call(method, path, body) {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(json?.error?.message ?? `Secret Manager error ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return json;
  }

  const project = (id) => {
    if (!isProjectId(id)) throw new Error("Invalid Google Cloud project id");
    return `/projects/${id}`;
  };
  const secret = (id, name) => {
    if (!isSecretName(name)) throw new Error("Invalid secret name (letters, digits, _ and -)");
    return `${project(id)}/secrets/${name}`;
  };

  return {
    /** Names and metadata only; never values. */
    async list(projectId, { pageSize = 100, pageToken, filter } = {}) {
      const query = new URLSearchParams({ pageSize: String(Math.min(Math.max(pageSize, 1), 250)) });
      if (pageToken) query.set("pageToken", pageToken);
      if (filter) query.set("filter", filter);
      const json = await call("GET", `${project(projectId)}/secrets?${query}`);
      return {
        secrets: (json.secrets ?? []).map((item) => ({
          name: item.name.split("/").pop(),
          createTime: item.createTime,
          labels: item.labels ?? {},
        })),
        nextPageToken: json.nextPageToken,
      };
    },
    async access(projectId, name, version = "latest") {
      if (!VERSION_RE.test(String(version))) throw new Error("Invalid secret version");
      const json = await call("GET", `${secret(projectId, name)}/versions/${version}:access`);
      return Buffer.from(json.payload?.data ?? "", "base64").toString("utf8");
    },
    /** Creates the secret when missing, then adds `value` as a new version. */
    async create(projectId, name, value) {
      if (typeof value !== "string" || !value || value.length > 65_536) throw new Error("Invalid secret value");
      try {
        await call("POST", `${project(projectId)}/secrets?secretId=${name}`, {
          replication: { automatic: {} },
          labels: { "managed-by": "vibe-code" },
        });
      } catch (error) {
        if (error.status !== 409) throw error;
      }
      const json = await call("POST", `${secret(projectId, name)}:addVersion`, {
        payload: { data: Buffer.from(value, "utf8").toString("base64") },
      });
      return { version: json.name?.split("/").pop() };
    },
  };
}
