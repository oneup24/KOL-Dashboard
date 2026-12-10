/**
 * Xero connection status (Supabase Edge Function).
 *
 * Answers whether the workspace has authorised Xero yet, so the settings page
 * can render the connected card or the "connect Xero" button. Any member of
 * the workspace may read this.
 *
 * The response never contains a token: only the tenant name, the connection
 * date and whether the integration would run in dry-run mode.
 *
 * Plain fetch against the REST API, so the function has no dependencies.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Max-Age": "86400",
};

interface RestConfig {
  url: string;
  key: string;
}

interface ConnectionRow {
  xero_tenant_name: string;
  connected_at: string;
}

const READER_ROLES: readonly string[] = ["owner", "admin", "member", "cpa_readonly"];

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

/** Confirms the caller's JWT with the auth server and returns the user id. */
async function loadUserId(config: RestConfig, token: string): Promise<string | null> {
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!anonKey) return null;

  const response = await fetch(config.url + "/auth/v1/user", {
    headers: { apikey: anonKey, Authorization: "Bearer " + token },
  });
  if (response.status !== 200) return null;

  const data: unknown = await response.json();
  const user = asRecord(data);
  return user ? readString(user.id) : "";
}

/** Returns the caller's role in the workspace, or null when not a member. */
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

async function loadConnection(
  config: RestConfig,
  workspaceId: string,
): Promise<ConnectionRow | null> {
  const path =
    "/rest/v1/xero_connections?workspace_id=eq." +
    encodeURIComponent(workspaceId) +
    "&select=xero_tenant_name,connected_at";

  const response = await fetch(config.url + path, {
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    throw new Error("connection lookup failed with status " + response.status);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = asRecord(data[0]);
  if (!row) return null;
  return {
    xero_tenant_name: readString(row.xero_tenant_name),
    connected_at: readString(row.connected_at),
  };
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const config = readConfig();
  if (!config) {
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  const token = readBearerToken(request);
  if (!token) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const workspaceId = (new URL(request.url).searchParams.get("workspaceId") ?? "").trim();
  if (!workspaceId) {
    return jsonResponse({ ok: false, error: "bad_request" }, 400);
  }

  try {
    const userId = await loadUserId(config, token);
    if (!userId) {
      return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    }

    const role = await loadRole(config, workspaceId, userId);
    if (!role || !READER_ROLES.includes(role)) {
      return jsonResponse({ ok: false, error: "forbidden" }, 403);
    }

    const envConfigured = Boolean(
      Deno.env.get("XERO_CLIENT_ID") && Deno.env.get("XERO_CLIENT_SECRET"),
    );
    const connection = await loadConnection(config, workspaceId);

    return jsonResponse(
      {
        connected: connection !== null,
        tenantName: connection ? connection.xero_tenant_name : null,
        connectedAt: connection ? connection.connected_at : null,
        dryRun: !envConfigured || connection === null,
      },
      200,
    );
  } catch (error) {
    console.error("xero-status failed", error);
    return jsonResponse({ ok: false, error: "server_error" }, 500);
  }
});

export {};
