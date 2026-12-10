
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import type { XeroConnectionStatus, XeroPushResult, XeroSyncDirection, XeroSyncLogEntry, XeroSyncStatus } from "@/types";

/**
 * The browser's only door to Xero.
 *
 * Every call goes through an Edge Function, invoked with
 * `supabase.functions.invoke` so the Supabase SDK attaches the caller's
 * session itself — this module never reads, holds or forwards a token of
 * any kind. The browser cannot reach the connections table (it has row
 * level security and no policies at all) and never speaks to Xero directly.
 *
 * Local mode (no Supabase project) still works end to end: a push is
 * simulated as a dry run so the ledger can be exercised offline.
 */

/** The JSON body a failed function returns, when it returns one. */
interface FunctionErrorBody {
  ok?: boolean;
  dryRun?: boolean;
  error?: string;
  message?: string;
  authUrl?: string;
}

/**
 * Reads the JSON error body off a failed invoke.
 *
 * The SDK surfaces a non-2xx response as a FunctionsHttpError whose
 * `context` is the original Response, so the useful reason has to be read
 * back off it. A missing or unparseable body is not an error in itself.
 */
const readErrorBody = async (error: unknown): Promise<FunctionErrorBody | null> => {
  const context = (error as { context?: Response } | null)?.context;
  if (!context || typeof context.json !== "function") return null;
  try {
    return (await context.json()) as FunctionErrorBody;
  } catch {
    return null;
  }
};

interface InvokeOutcome<T> {
  data: T | null;
  errorBody: FunctionErrorBody | null;
  failed: boolean;
}

/** Invokes one Edge Function, normalising success and failure. */
const invoke = async <T,>(
  name: string,
  body?: Record<string, unknown>,
  method: "GET" | "POST" = "POST",
): Promise<InvokeOutcome<T>> => {
  if (!supabase) return { data: null, errorBody: null, failed: true };
  const result =
    method === "GET"
      ? await supabase.functions.invoke(name, { method: "GET" })
      : await supabase.functions.invoke(name, { method: "POST", body });
  if (result.error) {
    return { data: null, errorBody: await readErrorBody(result.error), failed: true };
  }
  return { data: (result.data as T | null) ?? null, errorBody: null, failed: false };
};

/** The local-mode stand-in for a real connection. */
const LOCAL_STATUS: XeroConnectionStatus = {
  connected: false,
  tenantName: null,
  connectedAt: null,
  dryRun: true,
};

export interface XeroAuthorizeResult {
  ok: boolean;
  /** Where to send the browser for the Xero consent screen. */
  authUrl?: string;
  dryRun?: boolean;
  message?: string;
  error?: string;
}

/**
 * Reads the connection state for a workspace.
 *
 * Returns the local stand-in when no Supabase project is configured, so the
 * Settings screen has something truthful to show in fallback mode.
 */
export const getXeroStatus = async (workspaceId: string): Promise<XeroConnectionStatus> => {
  if (!isSupabaseConfigured) return { ...LOCAL_STATUS };
  const outcome = await invoke<Partial<XeroConnectionStatus>>(
    `xero-status?workspaceId=${encodeURIComponent(workspaceId)}`,
    undefined,
    "GET",
  );
  const body = outcome.data;
  if (outcome.failed || !body) return { ...LOCAL_STATUS };
  return {
    connected: body.connected === true,
    tenantName: typeof body.tenantName === "string" ? body.tenantName : null,
    connectedAt: typeof body.connectedAt === "string" ? body.connectedAt : null,
    dryRun: body.dryRun !== false,
  };
};

/** Starts the OAuth consent flow — the caller opens `authUrl`. */
export const authorizeXero = async (workspaceId: string): Promise<XeroAuthorizeResult> => {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      dryRun: true,
      message:
        "Xero needs a Supabase project. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to connect it.",
    };
  }
  const outcome = await invoke<{ ok?: boolean; authUrl?: string }>("xero-auth", {
    action: "authorize",
    workspaceId,
  });
  if (outcome.failed) {
    return {
      ok: false,
      dryRun: outcome.errorBody?.dryRun === true,
      message: outcome.errorBody?.message,
      error: outcome.errorBody?.error ?? "Xero authorisation failed.",
    };
  }
  if (!outcome.data?.authUrl) {
    return { ok: false, error: "Xero did not return a consent URL." };
  }
  return { ok: true, authUrl: outcome.data.authUrl };
};

/** Forgets the Xero connection for a workspace. */
export const disconnectXero = async (
  workspaceId: string,
): Promise<{ ok: boolean; error?: string }> => {
  if (!isSupabaseConfigured) {
    return { ok: false, error: "Xero is only available with a Supabase project." };
  }
  const outcome = await invoke<{ ok?: boolean }>("xero-auth", {
    action: "disconnect",
    workspaceId,
  });
  if (outcome.failed) {
    return { ok: false, error: outcome.errorBody?.error ?? "Could not disconnect Xero." };
  }
  return { ok: true };
};

export interface PushSettlementOptions {
  /**
   * Local mode only. The caller applies the dry-run transition to its own
   * state, so the ledger updates on screen without a database.
   */
  applyLocalDryRun?: (xeroRef: string) => void;
}

/**
 * Pushes ONE locked settlement to Xero.
 *
 * The server enforces that only `locked` records may be pushed — this
 * client never tries to widen that, it just surfaces the refusal.
 */
export const pushSettlement = async (
  workspaceId: string,
  settlementId: string,
  options: PushSettlementOptions = {},
): Promise<XeroPushResult> => {
  if (!isSupabaseConfigured) {
    // A local dry run, so the whole flow can be exercised without a backend.
    const xeroRef = `DRY-XERO-LOCAL-${settlementId}`;
    options.applyLocalDryRun?.(xeroRef);
    return { ok: true, dryRun: true, xeroRef };
  }
  const outcome = await invoke<{ ok?: boolean; dryRun?: boolean; xeroRef?: string }>(
    "xero-push-settlement",
    { workspaceId, settlementId },
  );
  if (outcome.failed || !outcome.data?.ok) {
    return {
      ok: false,
      dryRun: outcome.errorBody?.dryRun === true,
      error: outcome.errorBody?.error ?? "Xero push failed.",
    };
  }
  return {
    ok: true,
    dryRun: outcome.data.dryRun === true,
    xeroRef: outcome.data.xeroRef,
  };
};

interface SyncLogRow {
  id: string;
  workspace_id: string;
  settlement_id: string;
  direction: XeroSyncDirection;
  status: XeroSyncStatus;
  xero_invoice_id: string | null;
  error_message: string | null;
  created_at: string;
}

/** The most recent sync events for a workspace, newest first. */
export const listSyncLogs = async (
  workspaceId: string,
  limit = 10,
): Promise<XeroSyncLogEntry[]> => {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("xero_sync_logs")
    .select("id,workspace_id,settlement_id,direction,status,xero_invoice_id,error_message,created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return ((data ?? []) as SyncLogRow[]).map((row) => ({
    id: row.id,
    workspaceId: row.workspace_id,
    settlementId: row.settlement_id,
    direction: row.direction,
    status: row.status,
    xeroInvoiceId: row.xero_invoice_id ?? undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: row.created_at,
  }));
};
