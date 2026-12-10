
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  CloudOff,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import SectionCard from "@/components/shared/SectionCard";
import { useAuth } from "@/context/AuthContext";
import { isSupabaseConfigured } from "@/lib/supabase";
import { authorizeXero, disconnectXero, getXeroStatus, listSyncLogs } from "@/services/xeroApi";
import type { XeroConnectionStatus, XeroSyncLogEntry } from "@/types";

interface Notice {
  tone: "ok" | "error" | "info";
  text: string;
}

/**
 * Xero One-Way Sync.
 *
 * This card is deliberately blunt about what the integration does and does
 * not do: it pushes LOCKED settlements one way and never writes back into
 * the accountant's Xero adjustments. The founder has to be able to trust
 * that without reading the code.
 */
const XeroSyncCard = () => {
  const { mode, activeWorkspaceId, activeRole } = useAuth();
  const { search } = useLocation();

  const [status, setStatus] = useState<XeroConnectionStatus | null>(null);
  const [logs, setLogs] = useState<XeroSyncLogEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const canManage = activeRole === "owner" || activeRole === "admin";

  const load = useCallback(async () => {
    if (mode !== "supabase" || !activeWorkspaceId) {
      setStatus(null);
      setLogs([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const [nextStatus, nextLogs] = await Promise.all([
      getXeroStatus(activeWorkspaceId),
      listSyncLogs(activeWorkspaceId, 10),
    ]);
    setStatus(nextStatus);
    setLogs(nextLogs);
    setLoading(false);
  }, [mode, activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The OAuth callback lands back here as ?xero=connected.
  useEffect(() => {
    if (!search.includes("xero=connected")) return;
    setNotice({ tone: "ok", text: "Xero connected. Locked settlements can now be pushed." });
  }, [search]);

  const connect = async () => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    const result = await authorizeXero(activeWorkspaceId);
    setBusy(false);
    if (result.ok && result.authUrl) {
      // A full navigation, not a router push: the consent screen lives on
      // Xero's domain and must own the tab.
      window.location.href = result.authUrl;
      return;
    }
    setNotice({
      tone: result.dryRun ? "info" : "error",
      text:
        result.message ??
        result.error ??
        "Xero could not be connected. Check the server-side Xero secrets.",
    });
  };

  const disconnect = async () => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    const result = await disconnectXero(activeWorkspaceId);
    setBusy(false);
    if (!result.ok) {
      setNotice({ tone: "error", text: result.error ?? "Could not disconnect Xero." });
      return;
    }
    setNotice({ tone: "ok", text: "Xero disconnected for this workspace." });
    await load();
  };

  const state = useMemo(() => {
    if (mode !== "supabase") {
      return {
        label: "Dry-run local mode",
        className: "bg-slate-100 text-slate-600 border-slate-200",
        icon: CloudOff,
      };
    }
    if (loading) {
      return {
        label: "Checking…",
        className: "bg-blue-100 text-blue-700 border-blue-200",
        icon: Loader2,
      };
    }
    if (status?.connected) {
      return {
        label: status.dryRun ? "Connected (secrets pending)" : "Connected",
        className: "bg-emerald-100 text-emerald-700 border-emerald-200",
        icon: CheckCircle2,
      };
    }
    return {
      label: status?.dryRun ? "Not connected — dry run" : "Not connected",
      className: "bg-amber-100 text-amber-700 border-amber-200",
      icon: AlertCircle,
    };
  }, [mode, loading, status]);

  const StateIcon = state.icon;
  const spinning = loading || busy;

  return (
    <SectionCard
      title="Xero One-Way Sync"
      description="Push locked invoices and bills to Xero. Nothing is ever pulled back over the accountant's work."
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border ${state.className}`}
          >
            <StateIcon size={12} className={spinning ? "animate-spin" : ""} />
            {state.label}
          </span>

          {status?.tenantName ? (
            <span className="text-sm text-slate-700">
              Tenant: <span className="font-medium">{status.tenantName}</span>
            </span>
          ) : null}

          {status?.connectedAt ? (
            <span className="text-xs text-slate-500">
              since{" "}
              {new Date(status.connectedAt).toLocaleDateString("en-GB", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </span>
          ) : null}
        </div>

        {mode !== "supabase" ? (
          <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            No Supabase project is configured, so Xero runs in dry-run mode: a push marks the
            settlement as synced with a <span className="font-mono">DRY-XERO-LOCAL-…</span>{" "}
            reference and nothing leaves the browser. Add the Supabase environment variables and
            the server-side Xero secrets to push for real.
          </p>
        ) : null}

        {mode === "supabase" && status && !status.connected ? (
          <p className="text-sm text-slate-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {status.dryRun
              ? "The server-side Xero client credentials are not set yet. Pushes will be recorded as dry runs until they are."
              : "No Xero tenant is linked to this workspace yet."}
          </p>
        ) : null}

        {!canManage && mode === "supabase" ? (
          <p className="text-xs text-slate-500">
            Only an owner or an admin of this workspace can connect or disconnect Xero.
          </p>
        ) : null}

        {notice ? (
          <p
            role="status"
            className={`text-sm rounded-lg px-3 py-2 border ${
              notice.tone === "ok"
                ? "text-emerald-800 bg-emerald-50 border-emerald-200"
                : notice.tone === "error"
                  ? "text-rose-800 bg-rose-50 border-rose-200"
                  : "text-slate-700 bg-slate-50 border-slate-200"
            }`}
          >
            {notice.text}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void connect()}
            disabled={busy || !isSupabaseConfigured || !canManage}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
            {status?.connected ? "Reconnect Xero" : "Connect Xero"}
          </button>
          <button
            type="button"
            onClick={() => void disconnect()}
            disabled={busy || !isSupabaseConfigured || !canManage || !status?.connected}
            className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Unlink size={14} /> Disconnect
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy || !isSupabaseConfigured}
            className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex items-start gap-2">
          <ShieldCheck size={16} className="mt-0.5 flex-shrink-0 text-emerald-600" />
          <p className="text-sm text-slate-700">
            <span className="font-medium">One-way push only:</span> LegionOne sends locked invoices
            and bills to Xero and never overwrites accountant adjustments. Only records that are
            <span className="font-medium"> locked </span>
            can be pushed — drafts and approved records stay in LegionOne.
          </p>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
            Recent sync events
          </p>
          {logs.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              {mode === "supabase"
                ? "No Xero sync events yet. Push a locked settlement to see them here."
                : "Sync history is only kept when a Supabase project is connected."}
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="text-left text-slate-500 uppercase tracking-wider">
                    <th className="py-2 pr-3 font-semibold">When</th>
                    <th className="py-2 pr-3 font-semibold">Settlement</th>
                    <th className="py-2 pr-3 font-semibold">Direction</th>
                    <th className="py-2 pr-3 font-semibold">Result</th>
                    <th className="py-2 font-semibold">Xero reference</th>
                  </tr>
                </thead>
                <tbody className="text-slate-700">
                  {logs.map((log) => (
                    <tr key={log.id} className="border-t border-slate-100">
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString("en-GB", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="py-2 pr-3 font-mono">{log.settlementId}</td>
                      <td className="py-2 pr-3">
                        {log.direction === "push_to_xero" ? "Push" : "Webhook paid"}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={
                            log.status === "success"
                              ? "text-emerald-700"
                              : log.status === "dry_run"
                                ? "text-slate-500"
                                : "text-rose-700"
                          }
                        >
                          {log.status === "dry_run" ? "dry run" : log.status}
                        </span>
                        {log.errorMessage ? (
                          <span className="block text-rose-700">{log.errorMessage}</span>
                        ) : null}
                      </td>
                      <td className="py-2 font-mono text-slate-500">
                        {log.xeroInvoiceId ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </SectionCard>
  );
};

export default XeroSyncCard;
