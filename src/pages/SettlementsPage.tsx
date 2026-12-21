import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Eye,
  FileSpreadsheet,
  FileText,
  LayoutList,
  Lock,
  MessageCircle,
  MessageCircleQuestion,
  Pencil,
  Plus,
  RefreshCw,
  Rows3,
  Send,
  Settings2,
  ShieldAlert,
  Wallet,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import AccountingExportPanel from "@/components/settlements/AccountingExportPanel";
import AskQuestionDialog from "@/components/settlements/AskQuestionDialog";
import DisputeDialog from "@/components/settlements/DisputeDialog";
import DocumentPreviewDrawer from "@/components/settlements/DocumentPreviewDrawer";
import ManagementPnlPanel from "@/components/settlements/ManagementPnlPanel";
import QuickExpenseDialog from "@/components/settlements/QuickExpenseDialog";
import SettlementDialog from "@/components/settlements/SettlementDialog";
import BrandedDocumentModal from "@/components/shared/BrandedDocumentModal";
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
  isChasePaused,
  todayIso,
  whatsappReminderLink,
} from "@/utils/cashflow";
import { EXPENSE_CATEGORY_LABELS, resolveExpenseCategory } from "@/utils/bookkeeping";
import { formatDay, formatHkd } from "@/utils/format";
import type { SettlementCategory, SettlementRecord, SettlementStatus } from "@/types";

const categoryFilters: ("all" | SettlementCategory)[] = [
  "all",
  "kol_payout",
  "staff_payout",
  "supplier_bill",
  "client_invoice",
  "general_expense",
];

const statusFilters: ("all" | SettlementStatus)[] = [
  "all",
  "draft",
  "needs_info",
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

/** How the long list is ordered. */
type SortBy = "due_asc" | "amount_desc" | "created_desc" | "overdue_desc" | "entity_asc";

/** Cards read well on a phone; a compact table reads better with many rows. */
type ViewMode = "cards" | "table";

/** The grouping the list is broken into. */
type GroupBy = "none" | "status" | "category" | "entity";

const sortOptions: { id: SortBy; label: string }[] = [
  { id: "due_asc", label: "Due Date: Earliest" },
  { id: "amount_desc", label: "Amount: High → Low" },
  { id: "created_desc", label: "Newest First" },
  { id: "overdue_desc", label: "Most Overdue" },
  { id: "entity_asc", label: "Counterparty A–Z" },
];

const groupOptions: { id: GroupBy; label: string }[] = [
  { id: "none", label: "No grouping" },
  { id: "status", label: "Status" },
  { id: "category", label: "Category" },
  { id: "entity", label: "Counterparty" },
];

const categoryLabels: Record<SettlementCategory, string> = {
  kol_payout: "KOL payout",
  staff_payout: "Staff payout",
  supplier_bill: "Supplier bill",
  client_invoice: "Client invoice",
  general_expense: "General Expense",
};

/** The three Finance views: operational ledger, monthly P&L, CPA export. */
type FinanceTab = "ledger" | "pnl" | "export";

const financeTabs = [
  { id: "ledger" as const, label: "Ledger (明細)", icon: Wallet },
  { id: "pnl" as const, label: "Monthly P&L (損益表)", icon: BarChart3 },
  { id: "export" as const, label: "CPA & Export (會計匯出)", icon: FileSpreadsheet },
] satisfies { id: FinanceTab; label: string; icon: typeof Wallet }[];

const statusLabels: Record<SettlementStatus, string> = {
  draft: "Draft",
  needs_info: "Needs Info",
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
    resubmitSettlementForApproval,
    resolveDispute,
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
  const [sortBy, setSortBy] = useState<SortBy>("due_asc");
  const [view, setView] = useState<ViewMode>("cards");
  const [groupBy, setGroupBy] = useState<GroupBy>("none");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [brandedId, setBrandedId] = useState<string | null>(null);
  const [askId, setAskId] = useState<string | null>(null);
  const [disputeId, setDisputeId] = useState<string | null>(null);
  const [tab, setTab] = useState<FinanceTab>("ledger");
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseNotice, setExpenseNotice] = useState<string | null>(null);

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

  /**
   * The filtered list, ordered and then grouped.
   *
   * The long list is the real shape of this ledger — a dozen rows is not a
   * list — so the founder can order it by what they are looking for and
   * break it into the groups they think in.
   */
  const sorted = useMemo(() => {
    const rows = [...filtered];
    if (sortBy === "due_asc") {
      rows.sort((left, right) =>
        (left.dueDate ?? "9999-12-31").localeCompare(right.dueDate ?? "9999-12-31"),
      );
    } else if (sortBy === "amount_desc") {
      rows.sort((left, right) => right.amountHkd - left.amountHkd);
    } else if (sortBy === "created_desc") {
      rows.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    } else if (sortBy === "overdue_desc") {
      rows.sort((left, right) => daysOverdue(right, today) - daysOverdue(left, today));
    } else {
      rows.sort((left, right) => left.entityName.localeCompare(right.entityName));
    }
    return rows;
  }, [filtered, sortBy, today]);

  /** The groups the ordered list is broken into. */
  const groups = useMemo(() => {
    if (groupBy === "none") {
      return [{ label: "", records: sorted }];
    }
    const buckets = new Map<string, SettlementRecord[]>();
    for (const record of sorted) {
      const key =
        groupBy === "status"
          ? statusLabels[record.status]
          : groupBy === "category"
            ? categoryLabels[record.category]
            : record.entityName;
      const existing = buckets.get(key);
      if (existing) existing.push(record);
      else buckets.set(key, [record]);
    }
    return [...buckets.entries()].map(([label, records]) => ({ label, records }));
  }, [sorted, groupBy]);

  /** The record behind the open preview, question or dispute. */
  const previewRecord = useMemo(
    () => settlements.find((s) => s.id === previewId) ?? null,
    [settlements, previewId],
  );
  const brandedRecord = useMemo(
    () => settlements.find((s) => s.id === brandedId) ?? null,
    [settlements, brandedId],
  );
  const askRecord = useMemo(
    () => settlements.find((s) => s.id === askId) ?? null,
    [settlements, askId],
  );
  const disputeRecord = useMemo(
    () => settlements.find((s) => s.id === disputeId) ?? null,
    [settlements, disputeId],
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
   *
   * A disputed invoice is never chased: the money is in question, so the
   * reminder would be the wrong thing to send.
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

  /**
   * The flags a record carries.
   *
   * Cards and the compact table show the same flags, so a record reads the
   * same way whichever view the founder is in.
   */
  const renderFlags = (s: SettlementRecord) => {
    const late = daysOverdue(s, today);
    const disputed = s.dispute?.isDisputed === true;
    return (
      <>
        <SettlementStatusBadge status={s.status} />
        {disputed ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-rose-600 text-white border border-rose-600">
            <ShieldAlert size={10} />
            Disputed
          </span>
        ) : null}
        {s.penaltyRisk?.detected ? (
          <button
            type="button"
            onClick={() => setPreviewId(s.id)}
            title="Open the preview to draft a penalty adjustment"
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-100 text-amber-800 border border-amber-200 hover:bg-amber-200"
          >
            <AlertTriangle size={10} />
            Penalty Risk
          </button>
        ) : null}
        {late > 0 ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-rose-100 text-rose-700 border border-rose-200">
            <AlertTriangle size={10} />
            {late}d overdue
          </span>
        ) : null}
      </>
    );
  };

  /**
   * The decisions one record offers.
   *
   * Both views show the same set in the same order — the compact table is
   * for scanning a long ledger, not for learning a second menu.
   */
  const renderActions = (s: SettlementRecord) => {
    const pushing = pushingId === s.id;
    const disputed = s.dispute?.isDisputed === true;
    const overdue = daysOverdue(s, today) > 0;
    const paused = isChasePaused(s);
    return (
      <>
        <button
          type="button"
          onClick={() => setPreviewId(s.id)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
        >
          <Eye size={14} /> Preview
        </button>

        {s.category === "client_invoice" ? (
          <button
            type="button"
            onClick={() => setBrandedId(s.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
          >
            <FileText size={14} /> PDF
          </button>
        ) : null}

        {s.status === "draft" ? (
          <button
            type="button"
            onClick={() => setAskId(s.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100"
          >
            <MessageCircleQuestion size={14} /> Ask a Question
          </button>
        ) : null}

        {s.status === "needs_info" ? (
          <button
            type="button"
            onClick={() => {
              resubmitSettlementForApproval(s.id);
              setNotice(s.id + " is back in Draft — it is waiting for your approval again.");
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100"
          >
            <CheckCircle2 size={14} /> Mark Resolved
          </button>
        ) : null}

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

        {/*
            A dispute can be raised on any record that is still live — the same
            set the ledger allows — because the money can be in question at
            any stage before it is paid. A paid record is closed, and a
            disputed one already carries the flag.
        */}
        {canWrite && !disputed && s.status !== "paid" ? (
          <button
            type="button"
            onClick={() => setDisputeId(s.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
          >
            <ShieldAlert size={14} /> Flag Dispute
          </button>
        ) : null}

        {disputed ? (
          <button
            type="button"
            onClick={() => {
              resolveDispute(s.id);
              setNotice("Dispute resolved on " + s.id + " — chasing can start again.");
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
          >
            <ShieldAlert size={14} /> Resolve Dispute
          </button>
        ) : null}

        {overdue && s.category === "client_invoice" && canWrite ? (
          paused ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 text-slate-500 border border-slate-200">
              <MessageCircle size={14} /> Paused (Disputed)
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void sendReminder(s)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
            >
              <MessageCircle size={14} /> WhatsApp Reminder
            </button>
          )
        ) : null}
      </>
    );
  };

  /** One settlement as a card row. */
  const renderCard = (s: SettlementRecord) => (
    <div
      key={s.id}
      className="px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/60"
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="font-semibold text-slate-800 truncate">{s.entityName}</p>
          {renderFlags(s)}
          <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
            {categoryLabels[s.category]}
            {s.category === "general_expense"
              ? ` · ${EXPENSE_CATEGORY_LABELS[resolveExpenseCategory(s)].en}`
              : ""}
          </span>
          <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
            {s.direction === "in" ? "In" : "Out"}
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-1 truncate">{s.description}</p>
        <p className="text-[10px] font-mono text-slate-400 mt-1">
          {s.id}
          {s.referenceId ? ` · ${s.referenceId}` : ""}
          {s.receiptDate
            ? ` · receipt ${formatDay(s.receiptDate)}`
            : s.dueDate
              ? ` · due ${formatDay(s.dueDate)}`
              : ""}
          {s.xeroRef ? ` · Xero ${s.xeroRef}` : ""}
        </p>
      </div>

      <p className="font-bold text-slate-900 tabular-nums lg:text-right shrink-0">
        {s.direction === "in" ? "+" : "-"}
        {formatHkd(s.amountHkd)}
      </p>

      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        {renderActions(s)}
      </div>
    </div>
  );

  /** One settlement as a compact table row. */
  const renderRow = (s: SettlementRecord) => (
    <tr key={s.id} className="hover:bg-slate-50/70 align-top">
      <td className="px-4 py-3 whitespace-nowrap">
        <p className="font-mono text-xs text-slate-700">{s.id}</p>
        <p className="text-[11px] text-slate-400 mt-0.5">
          {s.receiptDate
            ? "receipt " + formatDay(s.receiptDate)
            : s.dueDate
              ? "due " + formatDay(s.dueDate)
              : "no due date"}
        </p>
      </td>
      <td className="px-4 py-3">
        <p className="font-medium text-slate-900">{s.entityName}</p>
        <p className="text-[11px] text-slate-500 truncate max-w-[220px]">{s.description}</p>
      </td>
      <td className="px-4 py-3 whitespace-nowrap">
        <p className="text-xs text-slate-600">
          {categoryLabels[s.category]}
          {s.category === "general_expense"
            ? " · " + EXPENSE_CATEGORY_LABELS[resolveExpenseCategory(s)].en
            : ""}
        </p>
        <p className="text-[11px] text-slate-400">
          {s.direction === "in" ? "In" : "Out"}
          {s.referenceId ? " · " + s.referenceId : ""}
        </p>
      </td>
      <td className="px-4 py-3 text-right whitespace-nowrap font-semibold text-slate-900 tabular-nums">
        {s.direction === "in" ? "+" : "-"}
        {formatHkd(s.amountHkd)}
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">{renderFlags(s)}</div>
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">{renderActions(s)}</div>
      </td>
    </tr>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settlements"
        description="Every payment in and out, from draft to paid."
        actions={
          <>
            <Link
              to="/settings?tab=templates"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              <Settings2 size={16} /> Templates
            </Link>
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
            {canWrite ? (
              <button
                type="button"
                onClick={() => setExpenseOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
              >
                <Plus size={16} /> Log Expense
              </button>
            ) : null}
          </>
        }
      />

      <div
        role="tablist"
        aria-label="Finance views"
        className="grid grid-cols-1 sm:grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-white p-1"
      >
        {financeTabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
                active
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Icon size={15} className="shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {expenseNotice ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
        >
          <span className="min-w-0 break-words">{expenseNotice}</span>
          <button
            type="button"
            onClick={() => setExpenseNotice(null)}
            aria-label="Dismiss notice"
            className="shrink-0 text-emerald-700 hover:text-emerald-900"
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {tab === "ledger" ? (
        <>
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

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <div className="flex items-center gap-2">
            <label
              htmlFor="settlement-sort"
              className="text-xs font-medium text-slate-500"
            >
              Sort by
            </label>
            <select
              id="settlement-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
            >
              {sortOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => setView("cards")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                view === "cards"
                  ? "bg-[#0066cc] text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <LayoutList size={14} /> Cards
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                view === "table"
                  ? "bg-[#0066cc] text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Rows3 size={14} /> Compact Table
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="settlement-group"
              className="text-xs font-medium text-slate-500"
            >
              Group by
            </label>
            <select
              id="settlement-group"
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupBy)}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
            >
              {groupOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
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
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.label || "all"} className="space-y-3">
              {group.label ? (
                <div className="flex items-center gap-3">
                  <h3 className="text-sm font-semibold text-slate-700">{group.label}</h3>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {group.records.length} record{group.records.length === 1 ? "" : "s"}
                  </span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>
              ) : null}

              {view === "cards" ? (
                <SectionCard noPadding>
                  <div className="divide-y divide-slate-100">
                    {group.records.map((s) => renderCard(s))}
                  </div>
                </SectionCard>
              ) : (
                <SectionCard noPadding>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[1100px] text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                          <th scope="col" className="px-4 py-2.5 font-semibold">
                            ID / Due
                          </th>
                          <th scope="col" className="px-4 py-2.5 font-semibold">
                            Counterparty
                          </th>
                          <th scope="col" className="px-4 py-2.5 font-semibold">
                            Category
                          </th>
                          <th scope="col" className="px-4 py-2.5 font-semibold text-right">
                            Amount
                          </th>
                          <th scope="col" className="px-4 py-2.5 font-semibold">
                            Status / Flags
                          </th>
                          <th scope="col" className="px-4 py-2.5 font-semibold">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {group.records.map((s) => renderRow(s))}
                      </tbody>
                    </table>
                  </div>
                </SectionCard>
              )}
            </div>
          ))}
        </div>
      )}

          <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            Operational payout ledger only. Locked records push one-way to Xero for statutory
            accounting and CPA audit — LegionOne never overwrites the accountant&rsquo;s adjustments.
          </p>
        </>
      ) : null}

      {tab === "pnl" ? <ManagementPnlPanel /> : null}
      {tab === "export" ? <AccountingExportPanel /> : null}

      {dialogOpen ? (
        <SettlementDialog
          settlement={editing ?? undefined}
          onClose={() => {
            setDialogOpen(false);
            setEditing(null);
          }}
        />
      ) : null}

      {previewRecord ? (
        <DocumentPreviewDrawer
          settlement={previewRecord}
          onClose={() => setPreviewId(null)}
        />
      ) : null}

      {brandedRecord ? (
        <BrandedDocumentModal
          settlement={brandedRecord}
          onClose={() => setBrandedId(null)}
        />
      ) : null}

      {askRecord ? (
        <AskQuestionDialog settlement={askRecord} onClose={() => setAskId(null)} />
      ) : null}

      {disputeRecord ? (
        <DisputeDialog settlement={disputeRecord} onClose={() => setDisputeId(null)} />
      ) : null}

      {expenseOpen ? (
        <QuickExpenseDialog
          onClose={() => setExpenseOpen(false)}
          onSaved={(message) => setExpenseNotice(message)}
        />
      ) : null}
    </div>
  );
};

export default SettlementsPage;
