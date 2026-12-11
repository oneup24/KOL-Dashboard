
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Lock,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Wallet,
} from "lucide-react";
import SettlementDialog from "@/components/settlements/SettlementDialog";
import SettlementStatusBadge from "@/components/shared/SettlementStatusBadge";
import EmptyState from "@/components/shared/EmptyState";
import PageHeader from "@/components/shared/PageHeader";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useAuth } from "@/context/AuthContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { pushSettlement } from "@/services/xeroApi";
import {
  AGEING_LABELS,
  DEFAULT_SENDER_NAME,
  buildOverdueReminderMessage,
  daysOverdue,
  getAgeingBucket,
  todayIso,
  whatsappReminderLink,
} from "@/utils/cashflow";
import { formatDay, formatHkd } from "@/utils/format";
import type { SettlementCategory, SettlementRecord, SettlementStatus } from "@/types";

const categoryFilters: ("all" | SettlementCategory)[] = [
  "all",
  "kol_payout",
  "staff_payout",
  "supplier_bill",
  "client_invoice",
];

const statusFilters: ("all" | SettlementStatus)[] = [
  "all",
  "draft",
  "approved",
  "locked",
  "synced_to_xero",
  "paid",
];

/** The overdue buckets the founder can filter the ledger down to. */
type AgeingFilter = "all" | "overdue_1_30" | "overdue_31_60" | "overdue_60_plus";

const ageingFilters: AgeingFilter[] = [
  "all",
  "overdue_1_30",
  "overdue_31_60",
  "overdue_60_plus",
];

const categoryLabels: Record<SettlementCategory, string> = {
  kol_payout: "KOL payout",
  staff_payout: "Staff payout",
  supplier_bill: "Supplier bill",
  client_invoice: "Client invoice",
};

const statusLabels: Record<SettlementStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  locked: "Locked",
  synced_to_xero: "Synced to Xero",
  paid: "Paid",
};

const SettlementsPage = () => {
  const {
    settlements,
    approveSettlement,
    lockSettlement,
    markPaid,
    markSyncedToXero,
    generateMonthlyStaffPayouts,
  } = useSettlements();
  const { getEntityById } = useCrmEntities();
  const { mode, activeWorkspaceId, activeRole, workspaces } = useAuth();

  const [category, setCategory] = useState<"all" | SettlementCategory>("all");
  const [status, setStatus] = useState<"all" | SettlementStatus>("all");
  const [ageing, setAgeing] = useState<AgeingFilter>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SettlementRecord | null>(null);
  const [month, setMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [notice, setNotice] = useState<string | null>(null);
  const [pushingId, setPushingId] = useState<string | null>(null);

  // One clock reading for the whole render, so every row ages consistently.
  const today = todayIso();

  // The read-only accountant may look but never move money or message anyone.
  const canWrite = activeRole !== "cpa_readonly";

  /*
   * A reminder is signed by the workspace chasing the money, not by a name
   * hard-coded into the app — a channel partner running their own workspace
   * must not send a reminder signed by someone else.
   */
  const senderName = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId)?.name ?? DEFAULT_SENDER_NAME,
    [workspaces, activeWorkspaceId],
  );

  const filtered = useMemo(
    () =>
      settlements.filter((s) => {
        if (category !== "all" && s.category !== category) return false;
        if (status !== "all" && s.status !== status) return false;
        if (ageing !== "all" && getAgeingBucket(s, today) !== ageing) return false;
        return true;
      }),
    [settlements, category, status, ageing, today],
  );

  const countBy = (target: SettlementStatus): number =>
    settlements.filter((s) => s.status === target).length;

  const totalBy = (target: SettlementStatus): number =>
    settlements
      .filter((s) => s.status === target)
      .reduce((sum, s) => sum + s.amountHkd, 0);

  const overdueCount = settlements.filter(
    (s) => getAgeingBucket(s, today).startsWith("overdue"),
  ).length;

  const stats = [
    {
      title: "Drafts Pending Approval",
      value: String(countBy("draft")),
      change: formatHkd(totalBy("draft")),
      isPositive: true,
      icon: ClipboardList,
      color: "text-slate-600",
      bg: "bg-slate-100",
    },
    {
      title: "Approved (Ready to Lock)",
      value: String(countBy("approved")),
      change: formatHkd(totalBy("approved")),
      isPositive: true,
      icon: CheckCircle2,
      color: "text-blue-500",
      bg: "bg-blue-100",
    },
    {
      title: "Locked for Xero",
      value: String(countBy("locked") + countBy("synced_to_xero")),
      change: formatHkd(totalBy("locked") + totalBy("synced_to_xero")),
      isPositive: true,
      icon: Lock,
      color: "text-amber-500",
      bg: "bg-amber-100",
    },
    {
      title: "Overdue",
      value: String(overdueCount),
      change: "Past due date",
      isPositive: overdueCount === 0,
      icon: AlertTriangle,
      color: overdueCount === 0 ? "text-emerald-500" : "text-rose-500",
      bg: overdueCount === 0 ? "bg-emerald-100" : "bg-rose-100",
    },
  ];

  const runStaffPayouts = () => {
    const created = generateMonthlyStaffPayouts(month);
    setNotice(
      created.length > 0
        ? `Raised ${created.length} staff payout draft${created.length === 1 ? "" : "s"} for ${month}.`
        : `No new staff payouts for ${month} — everyone already has one, or nobody has a monthly amount set.`,
    );
  };

  /**
   * Pushes one locked settlement towards Xero.
   *
   * Local mode and Supabase mode share one code path: the service returns a
   * dry-run reference locally, and the real invoice id when a tenant is
   * linked. Either way the ledger on screen learns the new reference.
   */
  const pushToXero = async (record: SettlementRecord) => {
    if (mode === "supabase" && !activeWorkspaceId) {
      setNotice("Open a workspace before pushing to Xero.");
      return;
    }
    setPushingId(record.id);
    let appliedLocally = false;
    const result = await pushSettlement(activeWorkspaceId ?? "local", record.id, {
      applyLocalDryRun: (xeroRef) => {
        appliedLocally = true;
        markSyncedToXero(record.id, xeroRef);
      },
    });
    setPushingId(null);

    if (!result.ok) {
      setNotice(result.error ?? "Could not push this settlement to Xero.");
      return;
    }
    if (!appliedLocally && result.xeroRef) {
      markSyncedToXero(record.id, result.xeroRef);
    }
    setNotice(
      result.dryRun
        ? `Dry run — ${record.id} is marked as synced with ${result.xeroRef}. Set the server-side Xero secrets to push for real.`
        : `Pushed to Xero — ${record.id} is synced as ${result.xeroRef ?? "an invoice"}.`,
    );
  };

  /**
   * Opens a pre-filled WhatsApp reminder for an overdue invoice, and falls
   * back to the clipboard when the entity has no usable number — a founder
   * should never be left with a dead button.
   */
  const sendReminder = async (record: SettlementRecord) => {
    const entity = getEntityById(record.entityId);
    const link = whatsappReminderLink(record, entity?.whatsapp, today, senderName);
    if (link) {
      window.open(link, "_blank", "noopener,noreferrer");
      setNotice(`WhatsApp reminder opened for ${record.entityName}.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(
        buildOverdueReminderMessage(record, today, senderName),
      );
      setNotice(
        `No WhatsApp number on file for ${record.entityName} — the reminder text was copied to your clipboard.`,
      );
    } catch {
      setNotice(`No WhatsApp number on file for ${record.entityName}.`);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settlements"
        description="Every payment in and out, from draft to paid."
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
            >
              <Plus size={16} /> New Settlement Draft
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((s) => (
          <StatCard key={s.title} {...s} />
        ))}
      </div>

      <SectionCard
        title="Generate Monthly Staff Payouts"
        description="Raises one draft per staff member with a monthly amount. Running it twice for the same month never doubles a payout."
        action={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              aria-label="Month to generate staff payouts for"
              className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
            />
            <button
              type="button"
              onClick={runStaffPayouts}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              <RefreshCw size={16} /> Generate
            </button>
          </div>
        }
      >
        {notice ? (
          <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            {notice}
          </p>
        ) : (
          <p className="text-sm text-slate-500">
            Staff payouts are operational cashflow tracking only — statutory payroll is handled
            in Xero and by the CPA.
          </p>
        )}
      </SectionCard>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {categoryFilters.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={`px-3 py-1.5 text-sm font-medium rounded-full border transition-colors ${
                category === c
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {c === "all" ? "All categories" : categoryLabels[c]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {statusFilters.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={`px-3 py-1.5 text-sm font-medium rounded-full border transition-colors ${
                status === s
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {s === "all" ? "All statuses" : statusLabels[s]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ageingFilters.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAgeing(a)}
              className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                ageing === a
                  ? "bg-rose-600 text-white border-rose-600"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {a === "all" ? "All ageing" : AGEING_LABELS[a]}
            </button>
          ))}
          <span className="text-xs text-slate-500 sm:ml-auto">
            {filtered.length} of {settlements.length} record{settlements.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="No settlements match"
          description="Raise a draft to start tracking a payment, or clear the filters to see the whole ledger."
          action={
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
            >
              <Plus size={16} /> New Settlement Draft
            </button>
          }
        />
      ) : (
        <SectionCard noPadding>
          <div className="divide-y divide-slate-100">
            {filtered.map((s) => {
              const bucket = getAgeingBucket(s, today);
              const isOverdue = bucket.startsWith("overdue");
              const late = daysOverdue(s, today);
              const pushing = pushingId === s.id;
              return (
                <div
                  key={s.id}
                  className="px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/60"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-slate-800 truncate">{s.entityName}</p>
                      <SettlementStatusBadge status={s.status} />
                      <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        {categoryLabels[s.category]}
                      </span>
                      {s.direction === "in" ? (
                        <span className="text-[10px] font-medium uppercase tracking-wider text-emerald-600">
                          In
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                          Out
                        </span>
                      )}
                      {isOverdue ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                          <AlertTriangle size={10} />
                          {late}d overdue
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-500 mt-1 truncate">{s.description}</p>
                    <p className="text-[10px] font-mono text-slate-400 mt-1">
                      {s.id}
                      {s.referenceId ? ` · ${s.referenceId}` : ""}
                      {s.dueDate ? ` · due ${formatDay(s.dueDate)}` : ""}
                      {s.xeroRef ? ` · Xero ${s.xeroRef}` : ""}
                    </p>
                  </div>

                  <p className="font-bold text-slate-900 tabular-nums lg:text-right shrink-0">
                    {s.direction === "in" ? "+" : "-"}
                    {formatHkd(s.amountHkd)}
                  </p>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {s.status === "draft" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(s);
                          setDialogOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                      >
                        <Pencil size={14} /> Edit
                      </button>
                    ) : null}
                    {s.status === "draft" ? (
                      <button
                        type="button"
                        onClick={() => approveSettlement(s.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
                      >
                        <CheckCircle2 size={14} /> Approve
                      </button>
                    ) : null}
                    {s.status === "approved" ? (
                      <button
                        type="button"
                        onClick={() => lockSettlement(s.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
                      >
                        <Lock size={14} /> Lock for Xero
                      </button>
                    ) : null}

                    {/* Only LOCKED records may be pushed — the server enforces
                        the same rule, this is just the visible affordance. */}
                    {s.status === "locked" && canWrite ? (
                      <button
                        type="button"
                        onClick={() => void pushToXero(s)}
                        disabled={pushing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 disabled:opacity-60"
                      >
                        {pushing ? (
                          <RefreshCw size={14} className="animate-spin" />
                        ) : (
                          <Send size={14} />
                        )}
                        {pushing ? "Pushing…" : "Push to Xero"}
                      </button>
                    ) : null}

                    {s.status === "locked" || s.status === "synced_to_xero" ? (
                      <button
                        type="button"
                        onClick={() => markPaid(s.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                      >
                        <Wallet size={14} /> Mark Paid
                      </button>
                    ) : null}

                    {isOverdue && s.category === "client_invoice" && canWrite ? (
                      <button
                        type="button"
                        onClick={() => void sendReminder(s)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                      >
                        <MessageCircle size={14} /> WhatsApp Reminder
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
        Operational payout ledger only. Locked records push one-way to Xero for statutory
        accounting and CPA audit — LegionOne never overwrites the accountant&rsquo;s adjustments.
      </p>

      {dialogOpen ? (
        <SettlementDialog
          settlement={editing ?? undefined}
          onClose={() => {
            setDialogOpen(false);
            setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
};

export default SettlementsPage;
