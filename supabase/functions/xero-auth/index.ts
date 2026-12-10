/**
 * Xero OAuth endpoint (Supabase Edge Function).
 *
 * Three modes share this endpoint:
 *
 *   POST { action: "authorize" }   - owner/admin: returns the Xero consent URL
 *   GET  ?code=&state=             - the OAuth redirect back from Xero
 *   POST { action: "disconnect" }  - owner/admin: forgets the stored tokens
 *
 * The callback carries no JWT (the browser is redirected here by Xero), so
 * the workspace and the user who started the flow travel inside the state
 * parameter: a base64url JSON payload signed with HMAC-SHA256 using
 * XERO_STATE_SECRET. That signature is what stops anybody from attaching an
 * arbitrary workspace to their own Xero tenant.
 *
 * Plain fetch plus Web Crypto only, so the function has no dependencies.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Max-Age": "86400",
};

const XERO_AUTHORIZE_URL = "https://login.xero.com/identity/connect/authorize";
const XERO_TOKEN_URL = "https://identity.xero.com/connect/token";
const XERO_CONNECTIONS_URL = "https://api.xero.com/connections";
const XERO_SCOPE = "openid profile email accounting.transactions offline_access";

/** Owners and admins are the only roles allowed to connect or disconnect. */
const ADMIN_ROLES: readonly string[] = ["owner", "admin"];

const STATE_TTL_SECONDS = 600;

interface RestConfig {
  url: string;
  key: string;
}

interface XeroTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

interface XeroTenant {
  tenantId: string;
  tenantName: string;
}

interface VerifiedState {
  workspaceId: string;
  userId: string;
}

interface AuthorizeBody {
  action: "authorize";
  workspaceId: string;
}

interface DisconnectBody {
  action: "disconnect";
  workspaceId: string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

/** Reads the server side configuration; null when it is incomplete. */
function readConfig(): RestConfig | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

function readBearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (base64.length % 4)) % 4;
  const binary = atob(base64 + "=".repeat(padding));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// HMAC
// ---------------------------------------------------------------------------

async function signStateBody(secret: string, body: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return new Uint8Array(signature);
}

/** Length check first, then an XOR accumulator over every byte. */
function constantTimeEquals(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length === 0 || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

/**
 * Signs { workspaceId, userId, exp, nonce } into "payload.signature".
 * The nonce keeps two flows started in the same second distinct, and exp
 * bounds how long a leaked state parameter stays usable.
 */
async function createState(
  secret: string,
  workspaceId: string,
  userId: string,
): Promise<string> {
  const nonceBytes = crypto.getRandomValues(new Uint8Array(16));
  const body = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        workspaceId,
        userId,
        exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
        nonce: bytesToBase64Url(nonceBytes),
      }),
    ),
  );
  const signature = await signStateBody(secret, body);
  return body + "." + bytesToBase64Url(signature);
}

/** Returns the state payload, or null for anything not properly signed. */
async function verifyState(secret: string, state: string): Promise<VerifiedState | null> {
  const separator = state.indexOf(".");
  if (separator <= 0 || separator === state.length - 1) return null;

  const body = state.slice(0, separator);
  const signature = state.slice(separator + 1);

  const expected = await signStateBody(secret, body);
  let provided: Uint8Array;
  try {
    provided = base64UrlToBytes(signature);
  } catch {
    return null;
  }
  if (!constantTimeEquals(expected, provided)) return null;

  let decoded = "";
  try {
    decoded = new TextDecoder().decode(base64UrlToBytes(body));
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  const payload = asRecord(parsed);
  if (!payload) return null;

  const workspaceId = readString(payload.workspaceId);
  const userId = readString(payload.userId);
  const exp = readNumber(payload.exp);
  if (!workspaceId || !userId || exp <= 0) return null;
  if (exp <= Math.floor(Date.now() / 1000)) return null;

  return { workspaceId, userId };
}

// ---------------------------------------------------------------------------
// Caller identity
// ---------------------------------------------------------------------------

async function loadUserId(config: RestConfig, token: string): Promise<string | null> {
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!anonKey) return null;

  const response = await fetch(config.url + "/auth/v1/user", {
    headers: { apikey: anonKey, Authorization: "Bearer " + token },
  });
  if (response.status !== 200) return null;

  const data: unknown = await response.json();
  const user = asRecord(data);
  const id = user ? readString(user.id) : "";
  return id ? id : null;
}

async function loadRole(
  config: RestConfig,
  workspaceId: string,
  userId: string,
): Promise<string | null> {
  const path =
    "/rest/v1/workspace_members?workspace_id=eq." +
    encodeURIComponent(workspaceId) +
    "&user_id=eq." +
    encodeURIComponent(userId) +
    "&select=role";

  const response = await fetch(config.url + path, {
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      Accept: "application/json",
    },
  });
  if (!response.ok) return null;

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = asRecord(data[0]);
  return row ? readString(row.role) : null;
}

/**
 * Resolves the caller and their role, returning the user id on success. The
 * two failure shapes are encoded with a status so the caller can answer with
 * 401 or 403 without repeating itself.
 */
async function requireAdmin(
  config: RestConfig,
  request: Request,
  workspaceId: string,
): Promise<{ userId: string } | { status: number }> {
  const token = readBearerToken(request);
  if (!token) return { status: 401 };

  const userId = await loadUserId(config, token);
  if (!userId) return { status: 401 };

  const role = await loadRole(config, workspaceId, userId);
  if (!role || !ADMIN_ROLES.includes(role)) return { status: 403 };

  return { userId };
}

// ---------------------------------------------------------------------------
// Xero calls
// ---------------------------------------------------------------------------

async function exchangeCode(
  clientId: string,
  clientSecret: string,
  redirectUri: string,
  code: string,
): Promise<XeroTokens> {
  const body =
    "grant_type=authorization_code&code=" +
    encodeURIComponent(code) +
    "&redirect_uri=" +
    encodeURIComponent(redirectUri);

  const response = await fetch(XERO_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(clientId + ":" + clientSecret),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  if (!response.ok) {
    throw new Error("token exchange failed with status " + response.status);
  }

  const data: unknown = await response.json();
  const record = asRecord(data);
  if (!record) throw new Error("token exchange returned an unexpected body");

  const accessToken = readString(record.access_token);
  const refreshToken = readString(record.refresh_token);
  const expiresIn = readNumber(record.expires_in);
  if (!accessToken || !refreshToken) throw new Error("token exchange returned no tokens");

  return { accessToken, refreshToken, expiresIn: expiresIn > 0 ? expiresIn : 1800 };
}

async function loadFirstTenant(accessToken: string): Promise<XeroTenant | null> {
  const response = await fetch(XERO_CONNECTIONS_URL, {
    headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error("tenant lookup failed with status " + response.status);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;

  const tenant = asRecord(data[0]);
  if (!tenant) return null;

  const tenantId = readString(tenant.tenantId);
  if (!tenantId) return null;

  const tenantName = readString(tenant.tenantName) || tenantId;
  return { tenantId, tenantName };
}

/**
 * Stores the token pair. on_conflict=workspace_id plus merge-duplicates makes
 * reconnecting an already connected workspace the same call as connecting it
 * the first time.
 */
async function storeConnection(
  config: RestConfig,
  workspaceId: string,
  userId: string,
  tenant: XeroTenant,
  tokens: XeroTokens,
): Promise<void> {
  const expiresAt = new Date(Date.now() + tokens.expiresIn * 1000).toISOString();

  const response = await fetch(
    config.url + "/rest/v1/xero_connections?on_conflict=workspace_id",
    {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: "Bearer " + config.key,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify({
        workspace_id: workspaceId,
        xero_tenant_id: tenant.tenantId,
        xero_tenant_name: tenant.tenantName,
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        token_expires_at: expiresAt,
        connected_by: userId,
        connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    },
  );

  if (!response.ok) {
    throw new Error("connection store failed with status " + response.status);
  }
}

/** Keeps the key and the project URL out of anything that reaches a log. */
function redact(error: unknown, config: RestConfig): string {
  let text = error instanceof Error ? error.message : String(error);
  if (config.key) text = text.split(config.key).join("[redacted]");
  if (config.url) text = text.split(config.url).join("[redacted]");
  text = text.replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer [redacted]");
  text = text.replace(/eyJ[A-Za-z0-9._-]{8,}/g, "[redacted]");
  return text.slice(0, 300);
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleAuthorize(
  request: Request,
  config: RestConfig,
  body: AuthorizeBody,
): Promise<Response> {
  const identity = await requireAdmin(config, request, body.workspaceId);
  if ("status" in identity) {
    return identity.status === 401
      ? jsonResponse({ ok: false, error: "unauthorized" }, 401)
      : jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  const clientId = Deno.env.get("XERO_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("XERO_CLIENT_SECRET") ?? "";
  if (!clientId || !clientSecret) {
    return jsonResponse(
      {
        dryRun: true,
        message:
          "Xero environment secrets are not configured yet (XERO_CLIENT_ID / XERO_CLIENT_SECRET).",
      },
      503,
    );
  }

  // Without a state secret the state cannot be signed, and an unsigned state
  // would let any caller attach any workspace to their own Xero tenant. Fail
  // instead of inventing a secret.
  const stateSecret = Deno.env.get("XERO_STATE_SECRET") ?? "";
  if (!stateSecret) {
    return jsonResponse(
      {
        ok: false,
        error: "server_misconfigured",
        message: "XERO_STATE_SECRET is not configured, so the OAuth flow cannot be protected.",
      },
      500,
    );
  }

  const redirectUri = (Deno.env.get("XERO_REDIRECT_URI") ?? "").trim();
  if (!redirectUri) {
    return jsonResponse(
      {
        ok: false,
        error: "server_misconfigured",
        message: "XERO_REDIRECT_URI is not configured.",
      },
      500,
    );
  }

  const state = await createState(stateSecret, body.workspaceId, identity.userId);
  const authUrl =
    XERO_AUTHORIZE_URL +
    "?response_type=code" +
    "&client_id=" +
    encodeURIComponent(clientId) +
    "&redirect_uri=" +
    encodeURIComponent(redirectUri) +
    "&scope=" +
    encodeURIComponent(XERO_SCOPE) +
    "&state=" +
    encodeURIComponent(state);

  return jsonResponse({ ok: true, authUrl }, 200);
}

async function handleCallback(request: Request, config: RestConfig): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const code = (params.get("code") ?? "").trim();
  const state = (params.get("state") ?? "").trim();

  // Every failure in this handler answers the same way on purpose: the reason
  // a state was rejected is not something the browser needs to learn.
  if (!code || !state) {
    return jsonResponse({ ok: false, error: "invalid_state" }, 400);
  }

  const stateSecret = Deno.env.get("XERO_STATE_SECRET") ?? "";
  if (!stateSecret) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  const verified = await verifyState(stateSecret, state);
  if (!verified) {
    return jsonResponse({ ok: false, error: "invalid_state" }, 400);
  }

  const clientId = Deno.env.get("XERO_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("XERO_CLIENT_SECRET") ?? "";
  const redirectUri = (Deno.env.get("XERO_REDIRECT_URI") ?? "").trim();
  if (!clientId || !clientSecret || !redirectUri) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  try {
    const tokens = await exchangeCode(clientId, clientSecret, redirectUri, code);
    const tenant = await loadFirstTenant(tokens.accessToken);
    if (!tenant) {
      return jsonResponse({ ok: false, error: "no_tenant" }, 502);
    }

    await storeConnection(config, verified.workspaceId, verified.userId, tenant, tokens);
  } catch (error) {
    console.error("xero-auth callback failed", redact(error, config));
    return jsonResponse({ ok: false, error: "xero_authorization_failed" }, 502);
  }

  const appOrigin = (Deno.env.get("APP_ORIGIN") ?? "").trim().replace(/\/+$/, "");
  const location = appOrigin
    ? appOrigin + "/#/settings?xero=connected"
    : new URL(request.url).origin + "/#/settings?xero=connected";

  return new Response(null, {
    status: 302,
    headers: { ...CORS_HEADERS, Location: location },
  });
}

async function handleDisconnect(
  request: Request,
  config: RestConfig,
  body: DisconnectBody,
): Promise<Response> {
  const identity = await requireAdmin(config, request, body.workspaceId);
  if ("status" in identity) {
    return identity.status === 401
      ? jsonResponse({ ok: false, error: "unauthorized" }, 401)
      : jsonResponse({ ok: false, error: "forbidden" }, 403);
  }

  const path =
    "/rest/v1/xero_connections?workspace_id=eq." + encodeURIComponent(body.workspaceId);

  const response = await fetch(config.url + path, {
    method: "DELETE",
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    return jsonResponse({ ok: false, error: "disconnect_failed" }, 502);
  }

  return jsonResponse({ ok: true }, 200);
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  if (request.method === "GET") {
    return handleCallback(request, config);
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  const body = asRecord(raw);
  if (!body) {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  const workspaceId = readString(body.workspaceId).trim();
  const action = readString(body.action);
  if (!workspaceId) {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  if (action === "authorize") {
    return handleAuthorize(request, config, { action: "authorize", workspaceId });
  }
  if (action === "disconnect") {
    return handleDisconnect(request, config, { action: "disconnect", workspaceId });
  }

  return jsonResponse({ ok: false, error: "bad_request" }, 400);
});

export {};
