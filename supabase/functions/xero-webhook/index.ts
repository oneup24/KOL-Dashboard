
/**
 * Xero webhook receiver (Supabase Edge Function).
 *
 * Xero calls this endpoint with no user and no JWT. The only thing that
 * authenticates the call is the x-xero-signature header: a base64 HMAC-SHA256
 * of the exact request body, keyed with XERO_WEBHOOK_KEY. The raw body is
 * therefore read as text first and only parsed after the signature checks
 * out, because re-serialising the JSON would change the bytes and break the
 * comparison.
 *
 * A 200 with an empty body means "accepted". An invalid or missing signature
 * answers 401 with an empty body - which is also exactly what Xero expects
 * during its Intent-to-Receive handshake, where it posts an unsigned ping and
 * wants that 401.
 *
 * The webhook payload is only a NOTIFICATION: it says an invoice changed, not
 * what it changed to. Marking money as paid on the strength of a notification
 * would let a forged-but-replayed or mis-ordered event settle an invoice that
 * is still awaiting payment. So every UPDATE event is confirmed against the
 * live Xero API - GET /Invoices/{resourceId} using the workspace's own stored
 * connection - and the settlement only moves to paid when Xero itself reports
 * Status === "PAID".
 *
 * Plain fetch plus Web Crypto only, so the function has no dependencies.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Max-Age": "86400",
};

const XERO_TOKEN_URL = "https://identity.xero.com/connect/token";
const XERO_INVOICES_URL = "https://api.xero.com/api.xro/2.0/Invoices";

/** Refresh the access token when it expires within this window. */
const REFRESH_WINDOW_MS = 60 * 1000;

/** A settlement already in Xero may still be reported paid by the webhook. */
const PAID_FROM_STATUSES: readonly string[] = ["synced_to_xero", "locked"];

/** The only Xero invoice status that may settle a settlement. */
const CONFIRMED_PAID_STATUS = "PAID";

/** Xero only tells us an invoice changed: the confirmation is a live read. */
const INVOICE_EVENT_CATEGORY = "INVOICE";
const INVOICE_EVENT_TYPE = "UPDATE";

interface RestConfig {
  url: string;
  key: string;
}

interface SettlementMatch {
  id: string;
  workspace_id: string;
  status: string;
}

interface ConnectionRow {
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
  xero_tenant_id: string;
}

interface XeroTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

interface XeroEvent {
  eventCategory: string;
  eventType: string;
  resourceId: string;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

/** The empty-body answer Xero expects for both success and rejection. */
function emptyResponse(status: number): Response {
  return new Response(null, { status, headers: CORS_HEADERS });
}

/** Reads the server side configuration; null when it is incomplete. */
function readConfig(): RestConfig | null {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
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
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function restHeaders(config: RestConfig): Record<string, string> {
  return {
    apikey: config.key,
    Authorization: "Bearer " + config.key,
    Accept: "application/json",
  };
}

// ---------------------------------------------------------------------------
// base64 and HMAC
// ---------------------------------------------------------------------------

/**
 * Decodes the signature header to raw bytes so the comparison happens on the
 * digest itself rather than on two base64 strings.
 */
function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSha256(secret: string, body: string): Promise<Uint8Array> {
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

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * Only INVOICE UPDATE events are actionable.
 *
 * A CREATE event means a brand-new invoice that this dashboard did not push,
 * and any other category is not money we track. Taking only UPDATE keeps the
 * set of events that can ever settle a settlement as small as possible.
 */
function readEvents(payload: unknown): XeroEvent[] {
  const record = asRecord(payload);
  if (!record || !Array.isArray(record.events)) return [];

  const events: XeroEvent[] = [];
  for (const entry of record.events) {
    const event = asRecord(entry);
    if (!event) continue;

    const eventCategory = readString(event.eventCategory);
    if (eventCategory !== INVOICE_EVENT_CATEGORY) continue;

    const eventType = readString(event.eventType);
    if (eventType.toUpperCase() !== INVOICE_EVENT_TYPE) continue;

    const resourceId = readString(event.resourceId);
    if (!resourceId) continue;

    events.push({
      eventCategory: INVOICE_EVENT_CATEGORY,
      eventType: INVOICE_EVENT_TYPE,
      resourceId,
    });
  }
  return events;
}

async function loadSettlements(
  config: RestConfig,
  resourceId: string,
): Promise<SettlementMatch[]> {
  const path =
    "/rest/v1/settlements_ledger?xero_ref=eq." +
    encodeURIComponent(resourceId) +
    "&select=id,workspace_id,status";

  const response = await fetch(config.url + path, { headers: restHeaders(config) });
  if (!response.ok) {
    throw new Error("settlement lookup failed with status " + response.status);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data)) return [];

  const rows: SettlementMatch[] = [];
  for (const entry of data) {
    const row = asRecord(entry);
    if (!row) continue;
    const id = readString(row.id);
    if (!id) continue;
    rows.push({
      id,
      workspace_id: readString(row.workspace_id),
      status: readString(row.status),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Xero live confirmation
// ---------------------------------------------------------------------------

async function loadConnection(
  config: RestConfig,
  workspaceId: string,
): Promise<ConnectionRow | null> {
  const path =
    "/rest/v1/xero_connections?workspace_id=eq." +
    encodeURIComponent(workspaceId) +
    "&select=access_token,refresh_token,token_expires_at,xero_tenant_id";

  const response = await fetch(config.url + path, { headers: restHeaders(config) });
  if (!response.ok) {
    throw new Error("connection lookup failed with status " + response.status);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;

  const row = asRecord(data[0]);
  if (!row) return null;

  return {
    access_token: readString(row.access_token),
    refresh_token: readString(row.refresh_token),
    token_expires_at: readString(row.token_expires_at),
    xero_tenant_id: readString(row.xero_tenant_id),
  };
}

async function patchConnection(
  config: RestConfig,
  workspaceId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(
    config.url + "/rest/v1/xero_connections?workspace_id=eq." + encodeURIComponent(workspaceId),
    {
      method: "PATCH",
      headers: { ...restHeaders(config), "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  if (!response.ok) {
    throw new Error("connection update failed with status " + response.status);
  }
}

async function refreshTokens(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<XeroTokens> {
  const body = "grant_type=refresh_token&refresh_token=" + encodeURIComponent(refreshToken);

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
    throw new Error("token refresh failed with status " + response.status);
  }

  const data: unknown = await response.json();
  const record = asRecord(data);
  if (!record) throw new Error("token refresh returned an unexpected body");

  const accessToken = readString(record.access_token);
  const nextRefreshToken = readString(record.refresh_token);
  const expiresIn = readNumber(record.expires_in);
  if (!accessToken) throw new Error("token refresh returned no access token");

  return {
    accessToken,
    // Xero usually rotates the refresh token, but falls back to the old one
    // when the response does not carry a new one.
    refreshToken: nextRefreshToken || refreshToken,
    expiresIn: expiresIn > 0 ? expiresIn : 1800,
  };
}

/**
 * Asks Xero what the invoice's status actually is.
 *
 * This is the whole point of the event handler: the webhook body is not
 * trusted for state, only as a hint that something changed. The access token
 * is refreshed first when it is close to expiry, and the rotated pair is
 * persisted before the read so a crash cannot strand the refresh token.
 *
 * Returns true only when Xero reports the invoice as PAID.
 */
async function isInvoicePaid(
  config: RestConfig,
  workspaceId: string,
  invoiceId: string,
): Promise<boolean> {
  const clientId = Deno.env.get("XERO_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("XERO_CLIENT_SECRET") ?? "";
  if (!clientId || !clientSecret) {
    throw new Error("xero client credentials are not configured");
  }

  const connection = await loadConnection(config, workspaceId);
  if (!connection) throw new Error("workspace is not connected to Xero");

  let accessToken = connection.access_token;

  const expiresAt = Date.parse(connection.token_expires_at);
  const expiringSoon =
    !Number.isFinite(expiresAt) || expiresAt - Date.now() <= REFRESH_WINDOW_MS;

  if (expiringSoon) {
    const refreshed = await refreshTokens(clientId, clientSecret, connection.refresh_token);
    accessToken = refreshed.accessToken;

    // Persist before the read, so the stored refresh token never lags behind
    // the one Xero now accepts.
    await patchConnection(config, workspaceId, {
      access_token: accessToken,
      refresh_token: refreshed.refreshToken,
      token_expires_at: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    });
  }

  const response = await fetch(
    XERO_INVOICES_URL + "/" + encodeURIComponent(invoiceId),
    {
      headers: {
        Authorization: "Bearer " + accessToken,
        "xero-tenant-id": connection.xero_tenant_id,
        Accept: "application/json",
      },
    },
  );
  if (!response.ok) {
    throw new Error("invoice verification failed with status " + response.status);
  }

  const data: unknown = await response.json();
  const record = asRecord(data);
  const invoices = record && Array.isArray(record.Invoices) ? record.Invoices : [];
  const first = invoices.length > 0 ? asRecord(invoices[0]) : null;
  const status = first ? readString(first.Status) : "";

  return status.toUpperCase() === CONFIRMED_PAID_STATUS;
}

// ---------------------------------------------------------------------------
// Settlement update
// ---------------------------------------------------------------------------

async function markPaid(
  config: RestConfig,
  settlement: SettlementMatch,
  resourceId: string,
): Promise<void> {
  const now = new Date().toISOString();

  const patchUrl =
    config.url +
    "/rest/v1/settlements_ledger?id=eq." +
    encodeURIComponent(settlement.id) +
    "&workspace_id=eq." +
    encodeURIComponent(settlement.workspace_id);

  const patchResponse = await fetch(patchUrl, {
    method: "PATCH",
    headers: { ...restHeaders(config), "Content-Type": "application/json" },
    body: JSON.stringify({ status: "paid", paid_at: now, updated_at: now }),
  });
  if (!patchResponse.ok) {
    throw new Error("settlement update failed with status " + patchResponse.status);
  }

  const logResponse = await fetch(config.url + "/rest/v1/xero_sync_logs", {
    method: "POST",
    headers: {
      ...restHeaders(config),
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      workspace_id: settlement.workspace_id,
      settlement_id: settlement.id,
      direction: "webhook_paid",
      status: "success",
      xero_invoice_id: resourceId,
    }),
  });
  if (!logResponse.ok) {
    throw new Error("sync log insert failed with status " + logResponse.status);
  }
}

/**
 * Best effort per event and per settlement: one bad row must not stop the
 * rest, and the caller still gets its 200 so Xero does not start retrying
 * the whole batch.
 *
 * A settlement that cannot be confirmed against Xero is left untouched — an
 * unverifiable notification must never move money.
 */
async function applyEvents(config: RestConfig, events: XeroEvent[]): Promise<void> {
  for (const event of events) {
    let settlements: SettlementMatch[];
    try {
      settlements = await loadSettlements(config, event.resourceId);
    } catch (error) {
      console.error("webhook lookup failed", describe(error, config));
      continue;
    }

    for (const settlement of settlements) {
      if (!PAID_FROM_STATUSES.includes(settlement.status)) continue;

      try {
        const confirmedPaid = await isInvoicePaid(
          config,
          settlement.workspace_id,
          event.resourceId,
        );
        if (!confirmedPaid) continue;
        await markPaid(config, settlement, event.resourceId);
      } catch (error) {
        console.error("webhook confirmation failed", describe(error, config));
      }
    }
  }
}

/** Keeps credentials out of the logs: tokens look like long base64 runs. */
function describe(error: unknown, config: RestConfig): string {
  let text = error instanceof Error ? error.message : String(error);
  if (config.key) text = text.split(config.key).join("[redacted]");
  if (config.url) text = text.split(config.url).join("[redacted]");
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, "Bearer [redacted]");
  text = text.replace(/eyJ[A-Za-z0-9._-]{8,}/g, "[redacted]");
  text = text.replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, "[redacted]");
  return text.slice(0, 300);
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  // Read the body before anything else: the signature covers these exact
  // bytes, not a re-serialised object.
  const rawBody = await request.text();

  const webhookKey = Deno.env.get("XERO_WEBHOOK_KEY") ?? "";
  const signature = request.headers.get("x-xero-signature") ?? "";

  // No key means no way to verify, so the call is refused. Failing closed is
  // the only safe default for an endpoint that can mark money as paid.
  if (!webhookKey) {
    return emptyResponse(401);
  }
  if (!signature) {
    return emptyResponse(401);
  }

  const provided = base64ToBytes(signature);
  if (!provided) {
    return emptyResponse(401);
  }

  const expected = await hmacSha256(webhookKey, rawBody);
  if (!constantTimeEquals(expected, provided)) {
    return emptyResponse(401);
  }

  const config = readConfig();
  if (!config) {
    // The signature was valid, so this is our own misconfiguration. Answer
    // 200 anyway: retrying will not fix it, and the events are not stored.
    console.error("webhook rejected: server configuration is missing");
    return emptyResponse(200);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return emptyResponse(200);
  }

  await applyEvents(config, readEvents(payload));

  return emptyResponse(200);
});

export {};
