/**
 * Push a settlement to Xero (Supabase Edge Function).
 *
 * A settlement is locked first on the dashboard, then pushed here. This
 * function creates the matching Xero invoice and records the result in
 * xero_sync_logs. Owners, admins and members may push; cpa_readonly may not.
 *
 * Two modes:
 *   dry run  - no Xero credentials or no connection: the settlement is marked
 *              synced_to_xero with a DRY-XERO- reference and nothing leaves
 *              the building.
 *   live     - a real invoice is created in the connected Xero tenant.
 *
 * A settlement that is not locked is rejected outright: nothing is written.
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

/**
 * Chart of accounts codes the invoice lines are booked to. These are the
 * defaults of the Xero demo chart (200 = sales revenue, 300 = purchases);
 * a workspace with its own chart needs these mapped explicitly, which is a
 * later change. They are named constants so that mapping has one place to go.
 */
const SALES_ACCOUNT_CODE = "200";
const PURCHASE_ACCOUNT_CODE = "300";

/** Client invoices are receivables; every other category is a payable. */
const RECEIVABLE_CATEGORY = "client_invoice";

/** Refresh the access token when it expires within this window. */
const REFRESH_WINDOW_MS = 60 * 1000;

/** Roles allowed to push; cpa_readonly is deliberately absent. */
const PUSH_ROLES: readonly string[] = ["owner", "admin", "member"];

interface RestConfig {
  url: string;
  key: string;
}

interface SettlementRow {
  id: string;
  workspace_id: string;
  category: string;
  description: string;
  /** The CRM entity's display name — becomes the Xero invoice's Contact. */
  entity_name: string;
  /** ISO date the money was due — becomes the Xero invoice's DueDate. */
  due_date: string | null;
  amount_hkd: number | string;
  status: string;
  xero_ref: string | null;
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

interface InvoiceResult {
  invoiceId: string;
  invoiceNumber: string;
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
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/** Today as a plain date string, which is what Xero expects for Date fields. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function restHeaders(config: RestConfig): Record<string, string> {
  return {
    apikey: config.key,
    Authorization: "Bearer " + config.key,
    Accept: "application/json",
  };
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

  const response = await fetch(config.url + path, { headers: restHeaders(config) });
  if (!response.ok) return null;

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = asRecord(data[0]);
  return row ? readString(row.role) : null;
}

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

async function loadSettlement(
  config: RestConfig,
  workspaceId: string,
  settlementId: string,
): Promise<SettlementRow | null> {
  const path =
    "/rest/v1/settlements_ledger?id=eq." +
    encodeURIComponent(settlementId) +
    "&workspace_id=eq." +
    encodeURIComponent(workspaceId) +
    "&select=*";

  const response = await fetch(config.url + path, { headers: restHeaders(config) });
  if (!response.ok) {
    throw new Error("settlement lookup failed with status " + response.status);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;

  const row = asRecord(data[0]);
  if (!row) return null;

  return {
    id: readString(row.id),
    workspace_id: readString(row.workspace_id),
    category: readString(row.category),
    description: readString(row.description),
    entity_name: readString(row.entity_name),
    due_date:
      row.due_date === null || row.due_date === undefined ? null : readString(row.due_date),
    amount_hkd: typeof row.amount_hkd === "number" ? row.amount_hkd : readString(row.amount_hkd),
    status: readString(row.status),
    xero_ref: row.xero_ref === null ? null : readString(row.xero_ref),
  };
}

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

/**
 * Updates a settlement, but only while it is still in the expected status.
 *
 * The filter carries the workspace as well as the id, so a bug here can never
 * reach another tenant's row, and `status=eq.<expected>` means the update is a
 * compare-and-set: if another operator already pushed or paid this settlement
 * in the meantime, the patch matches no row instead of silently overwriting
 * their state.
 */
async function patchSettlement(
  config: RestConfig,
  workspaceId: string,
  settlementId: string,
  expectedStatus: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const url =
    config.url +
    "/rest/v1/settlements_ledger?id=eq." +
    encodeURIComponent(settlementId) +
    "&workspace_id=eq." +
    encodeURIComponent(workspaceId) +
    "&status=eq." +
    encodeURIComponent(expectedStatus);

  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      ...restHeaders(config),
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    throw new Error("settlement update failed with status " + response.status);
  }

  // A guarded patch that matched nothing means the settlement moved on while
  // this request was in flight — that is a conflict, not a success.
  const data: unknown = await response.json().catch(() => null);
  if (Array.isArray(data) && data.length === 0) {
    throw new Error("settlement is no longer locked; the guarded update matched no row");
  }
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

async function insertLog(config: RestConfig, row: Record<string, unknown>): Promise<void> {
  const response = await fetch(config.url + "/rest/v1/xero_sync_logs", {
    method: "POST",
    headers: {
      ...restHeaders(config),
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(row),
  });
  if (!response.ok) {
    throw new Error("sync log insert failed with status " + response.status);
  }
}

// ---------------------------------------------------------------------------
// Xero calls
// ---------------------------------------------------------------------------

async function refreshTokens(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<XeroTokens> {
  const body =
    "grant_type=refresh_token&refresh_token=" + encodeURIComponent(refreshToken);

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
 * The settlement id goes into Reference so the webhook can match the paid
 * invoice back to the row it came from.
 */
async function createInvoice(
  accessToken: string,
  tenantId: string,
  settlement: SettlementRow,
  amount: number,
): Promise<InvoiceResult> {
  const isReceivable = settlement.category === RECEIVABLE_CATEGORY;

  /*
   * The invoice is wrapped in { Invoices: [...] } because that is the shape
   * Xero's POST expects, and it carries the contact, the currency and the due
   * date — without them Xero either rejects the invoice or books it against
   * no one, in AUD, undated.
   */
  const invoice: Record<string, unknown> = {
    Type: isReceivable ? "ACCREC" : "ACCPAY",
    Contact: { Name: settlement.entity_name },
    Date: todayIso(),
    CurrencyCode: "HKD",
    Reference: settlement.id,
    LineAmountTypes: "Exclusive",
    Status: "AUTHORISED",
    LineItems: [
      {
        Description: settlement.description,
        Quantity: 1,
        UnitAmount: amount,
        AccountCode: isReceivable ? SALES_ACCOUNT_CODE : PURCHASE_ACCOUNT_CODE,
      },
    ],
  };

  // Only send a DueDate when the ledger actually has one; an empty string
  // would be rejected.
  if (settlement.due_date) invoice.DueDate = settlement.due_date;

  const response = await fetch(XERO_INVOICES_URL, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + accessToken,
      "xero-tenant-id": tenantId,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ Invoices: [invoice] }),
  });

  if (!response.ok) {
    throw new Error("invoice creation failed with status " + response.status);
  }

  const data: unknown = await response.json();
  const record = asRecord(data);
  const invoices = record && Array.isArray(record.Invoices) ? record.Invoices : [];
  const first = invoices.length > 0 ? asRecord(invoices[0]) : null;
  const invoiceId = first ? readString(first.InvoiceID) : "";
  if (!invoiceId) throw new Error("invoice creation returned no InvoiceID");

  return { invoiceId, invoiceNumber: first ? readString(first.InvoiceNumber) : "" };
}

// ---------------------------------------------------------------------------
// Error hygiene
// ---------------------------------------------------------------------------

/**
 * Xero and Postgres messages travel into the log table, so anything that
 * looks like a credential is stripped: the service key, the project URL,
 * Authorization headers, JWTs and long base64 blobs (which is what a token
 * looks like when it ends up quoted inside a message).
 */
function safeMessage(error: unknown, config: RestConfig): string {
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

  const config = readConfig();
  if (!config) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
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
  const settlementId = readString(body.settlementId).trim();
  if (!workspaceId || !settlementId) {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  const token = readBearerToken(request);
  if (!token) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  try {
    const userId = await loadUserId(config, token);
    if (!userId) {
      return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    }

    const role = await loadRole(config, workspaceId, userId);
    if (!role || !PUSH_ROLES.includes(role)) {
      return jsonResponse({ ok: false, error: "forbidden" }, 403);
    }

    const settlement = await loadSettlement(config, workspaceId, settlementId);
    if (!settlement) {
      return jsonResponse({ ok: false, error: "settlement_not_found" }, 404);
    }

    // Hard guard: only a locked settlement may be pushed. Nothing has been
    // written yet at this point, so a rejected push leaves no trace.
    if (settlement.status !== "locked") {
      return jsonResponse(
        { ok: false, error: "Only locked settlements can be pushed to Xero." },
        409,
      );
    }

    const clientId = Deno.env.get("XERO_CLIENT_ID") ?? "";
    const clientSecret = Deno.env.get("XERO_CLIENT_SECRET") ?? "";
    const envConfigured = Boolean(clientId && clientSecret);
    const connection = await loadConnection(config, workspaceId);

    const amount = readNumber(settlement.amount_hkd);

    if (!envConfigured || !connection) {
      const xeroRef = "DRY-XERO-" + settlement.id;
      const now = new Date().toISOString();

      await patchSettlement(config, workspaceId, settlement.id, "locked", {
        status: "synced_to_xero",
        xero_ref: xeroRef,
        updated_at: now,
      });

      await insertLog(config, {
        workspace_id: workspaceId,
        settlement_id: settlement.id,
        direction: "push_to_xero",
        status: "dry_run",
        xero_invoice_id: xeroRef,
      });

      return jsonResponse({ ok: true, dryRun: true, xeroRef }, 200);
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      return jsonResponse({ ok: false, error: "invalid_amount" }, 400);
    }

    // Xero requires a contact on every invoice. Refusing here is far clearer
    // than letting Xero answer with a 400 the operator cannot act on.
    if (!settlement.entity_name.trim()) {
      return jsonResponse({ ok: false, error: "missing_contact_name" }, 400);
    }

    try {
      let accessToken = connection.access_token;
      let refreshToken = connection.refresh_token;

      const expiresAt = Date.parse(connection.token_expires_at);
      const expiringSoon =
        !Number.isFinite(expiresAt) || expiresAt - Date.now() <= REFRESH_WINDOW_MS;

      if (expiringSoon) {
        const refreshed = await refreshTokens(clientId, clientSecret, refreshToken);
        accessToken = refreshed.accessToken;
        refreshToken = refreshed.refreshToken;

        // Persist the rotated pair before the invoice call, so a crash here
        // cannot leave the stored refresh token behind the one Xero now
        // accepts.
        await patchConnection(config, workspaceId, {
          access_token: accessToken,
          refresh_token: refreshToken,
          token_expires_at: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        });
      }

      const invoice = await createInvoice(
        accessToken,
        connection.xero_tenant_id,
        settlement,
        amount,
      );

      const now = new Date().toISOString();
      await patchSettlement(config, workspaceId, settlement.id, "locked", {
        status: "synced_to_xero",
        xero_ref: invoice.invoiceId,
        updated_at: now,
      });

      await insertLog(config, {
        workspace_id: workspaceId,
        settlement_id: settlement.id,
        direction: "push_to_xero",
        status: "success",
        xero_invoice_id: invoice.invoiceId,
      });

      return jsonResponse({ ok: true, dryRun: false, xeroRef: invoice.invoiceId }, 200);
    } catch (error) {
      const message = safeMessage(error, config);
      console.error("xero push failed", message);

      // The settlement keeps its locked status: the money was not booked, so
      // the row must stay where an operator can retry it.
      try {
        await insertLog(config, {
          workspace_id: workspaceId,
          settlement_id: settlementId,
          direction: "push_to_xero",
          status: "error",
          error_message: message,
        });
      } catch (logError) {
        console.error("xero sync log failed", safeMessage(logError, config));
      }

      return jsonResponse({ ok: false, error: "xero_push_failed" }, 502);
    }
  } catch (error) {
    console.error("xero-push-settlement failed", safeMessage(error, config));
    return jsonResponse({ ok: false, error: "server_error" }, 500);
  }
});

export {};
