
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Wallet } from "lucide-react";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useSettlements } from "@/context/SettlementsContext";
import { formatHkd } from "@/utils/format";
import { AGEING_LABELS, summarizeCashflow } from "@/utils/cashflow";
import type { KpiStat } from "@/types";

/**
 * The boss view of the money.
 *
 * Everything here comes from the settlement ledger — the same records the
 * Settlements page manages — rolled up into what is coming in, what is
 * going out, and what is late. Nothing is cached separately, so the moment
 * a settlement is approved, locked or paid this section agrees with it.
 */
const CashflowSection = () => {
  const { settlements } = useSettlements();
  const summary = useMemo(() => summarizeCashflow(settlements), [settlements]);

  const net = summary.netCashflow;
  const netPositive = net >= 0;

  const stats: KpiStat[] = [
    {
      title: "Net Cashflow",
      value: formatHkd(net),
      change: `${summary.recordCount} record${summary.recordCount === 1 ? "" : "s"}`,
      isPositive: netPositive,
      icon: Wallet,
      color: netPositive ? "text-emerald-500" : "text-rose-500",
      bg: netPositive ? "bg-emerald-100" : "bg-rose-100",
    },
    {
      title: "Money In",
      value: formatHkd(summary.totalIn),
      change: "Client invoices",
      isPositive: true,
      icon: ArrowDownRight,
      color: "text-blue-500",
      bg: "bg-blue-100",
    },
    {
      title: "Money Out",
      value: formatHkd(summary.totalOut),
      change: "Staff · KOL · Suppliers",
      isPositive: true,
      icon: ArrowUpRight,
      color: "text-amber-500",
      bg: "bg-amber-100",
    },
    {
      title: "Overdue Items",
      value: String(summary.overdueCount),
      change: formatHkd(summary.overdueTotalHkd),
      isPositive: summary.overdueCount === 0,
      icon: AlertTriangle,
      color: summary.overdueCount === 0 ? "text-emerald-500" : "text-rose-500",
      bg: summary.overdueCount === 0 ? "bg-emerald-100" : "bg-rose-100",
    },
  ];

  const buckets = ["overdue_1_30", "overdue_31_60", "overdue_60_plus"] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-800">Boss Cashflow &amp; AR / AP Ageing</h2>
          <p className="text-sm text-slate-500">
            What is coming in, what is going out, and what has gone past its due date.
          </p>
        </div>
        <Link
          to="/settlements"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 shrink-0"
        >
          Open the ledger
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      <SectionCard
        title="Overdue ageing"
        description="Only records that are still open appear here. Paid records leave the ageing the moment they settle."
      >
        {summary.overdueCount === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing is overdue. Every open record is still inside its due date.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {buckets.map((bucket) => {
              const total = summary.ageing[bucket];
              const severity =
                bucket === "overdue_60_plus"
                  ? "border-rose-200 bg-rose-50"
                  : bucket === "overdue_31_60"
                    ? "border-amber-200 bg-amber-50"
                    : "border-slate-200 bg-slate-50";
              return (
                <div key={bucket} className={`rounded-lg border p-4 ${severity}`}>
                  <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                    {AGEING_LABELS[bucket]}
                  </p>
                  <p className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
                    {formatHkd(total.totalHkd)}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {total.count} record{total.count === 1 ? "" : "s"}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 border-t border-slate-100 pt-4">
          {(
            [
              ["Client invoices", summary.byCategory.client_invoice],
              ["KOL payouts", summary.byCategory.kol_payout],
              ["Supplier bills", summary.byCategory.supplier_bill],
              ["Staff payouts", summary.byCategory.staff_payout],
              ["General expenses", summary.byCategory.general_expense],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <p className="text-xs uppercase tracking-wider text-slate-500">{label}</p>
              <p className="text-sm font-semibold text-slate-800">{formatHkd(value)}</p>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
};

export default CashflowSection;
