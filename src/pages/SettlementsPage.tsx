import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardList,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Wallet,
} from "lucide-react";
import SettlementDialog from "@/components/settlements/SettlementDialog";
import SettlementStatusBadge from "@/components/shared/SettlementStatusBadge";
import EmptyState from "@/components/shared/EmptyState";
import PageHeader from "@/components/shared/PageHeader";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useSettlements } from "@/context/SettlementsContext";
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
    generateMonthlyStaffPayouts,
  } = useSettlements();
  const [category, setCategory] = useState<"all" | SettlementCategory>("all");
  const [status, setStatus] = useState<"all" | SettlementStatus>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SettlementRecord | null>(null);
  const [month, setMonth] = useState<string>(() =>
    new Date().toISOString().slice(0, 7),
  );
  const [notice, setNotice] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      settlements.filter(
        (s) =>
          (category === "all" || s.category === category) &&
          (status === "all" || s.status === status),
      ),
    [settlements, category, status],
  );

  const countBy = (target: SettlementStatus): number =>
    settlements.filter((s) => s.status === target).length;

  const totalBy = (target: SettlementStatus): number =>
    settlements
      .filter((s) => s.status === target)
      .reduce((sum, s) => sum + s.amountHkd, 0);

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
      title: "Paid",
      value: String(countBy("paid")),
      change: formatHkd(totalBy("paid")),
      isPositive: true,
      icon: Wallet,
      color: "text-emerald-500",
      bg: "bg-emerald-100",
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

      <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-wrap">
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
        <span className="text-xs text-slate-500 sm:ml-auto">
          {filtered.length} of {settlements.length} record{settlements.length === 1 ? "" : "s"}
        </span>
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
            {filtered.map((s) => (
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
                  </div>
                  <p className="text-xs text-slate-500 mt-1 truncate">{s.description}</p>
                  <p className="text-[10px] font-mono text-slate-400 mt-1">
                    {s.id}
                    {s.referenceId ? ` · ${s.referenceId}` : ""}
                    {s.dueDate ? ` · due ${formatDay(s.dueDate)}` : ""}
                  </p>
                </div>

                <p className="font-bold text-slate-800 lg:text-right shrink-0">
                  {s.direction === "in" ? "+" : "-"}{formatHkd(s.amountHkd)}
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
                  {s.status === "locked" || s.status === "synced_to_xero" ? (
                    <button
                      type="button"
                      onClick={() => markPaid(s.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                    >
                      <Wallet size={14} /> Mark Paid
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
        Operational payout ledger only. Approved &amp; locked records push one-way to Xero for
        statutory accounting &amp; CPA audit.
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