import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Percent,
  Receipt,
  TrendingUp,
  Wallet,
} from "lucide-react";
import BookkeepingControls from "@/components/settlements/BookkeepingControls";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import { useSettlements } from "@/context/SettlementsContext";
import {
  buildManagementPnl,
  buildPnlMatrix,
  filterSettlementRecords,
  type BookkeepingPeriod,
  type PnlBasis,
  type PnlMatrixRow,
} from "@/utils/bookkeeping";
import { formatHkd } from "@/utils/format";

const hkd = (value: number): string =>
  value < 0 ? `-${formatHkd(Math.abs(value))}` : formatHkd(value);

const formatRowValue = (row: PnlMatrixRow, value: number): string =>
  row.kind === "margin" ? `${value.toFixed(1)}%` : hkd(value);

/**
 * HK fiscal-year (Apr–Mar) monthly management P&L.
 *
 * Operational management bookkeeping only — not a statutory audited
 * financial statement.
 */
const ManagementPnlPanel = () => {
  const { settlements } = useSettlements();
  const [period, setPeriod] = useState<BookkeepingPeriod>("hk_fy_current");
  const [basis, setBasis] = useState<PnlBasis>("approved_plus");
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const pnl = useMemo(
    () => buildManagementPnl(settlements, { period, basis }),
    [settlements, period, basis],
  );
  const filtered = useMemo(
    () => filterSettlementRecords(settlements, { period, basis }),
    [settlements, period, basis],
  );
  const matrix = useMemo(() => buildPnlMatrix(pnl, true), [pnl]);
  const visibleRows = useMemo(
    () => matrix.filter((row) => breakdownOpen || row.kind !== "expense_breakdown"),
    [matrix, breakdownOpen],
  );

  const incomeCount = filtered.filter((record) => record.category === "client_invoice").length;
  const outflowCount = filtered.length - incomeCount;

  const stats = [
    {
      title: "Total Revenue",
      value: hkd(pnl.total.revenue),
      change: `${incomeCount} invoice${incomeCount === 1 ? "" : "s"}`,
      isPositive: pnl.total.revenue >= 0,
      icon: TrendingUp,
      color: "text-emerald-600",
      bg: "bg-emerald-100",
    },
    {
      title: "Total Expenses",
      value: hkd(pnl.total.totalOutflows),
      change: `${outflowCount} outflow${outflowCount === 1 ? "" : "s"}`,
      isPositive: pnl.total.netProfit >= 0,
      icon: Receipt,
      color: "text-rose-600",
      bg: "bg-rose-100",
    },
    {
      title: "Net Operating Profit",
      value: hkd(pnl.total.netProfit),
      change: `${pnl.total.netMarginPct.toFixed(1)}% margin`,
      isPositive: pnl.total.netProfit >= 0,
      icon: Wallet,
      color: "text-[#0066cc]",
      bg: "bg-[#0066cc]/10",
    },
    {
      title: "Operating Margin",
      value: `${pnl.total.netMarginPct.toFixed(1)}%`,
      change: `${pnl.recordCount} record${pnl.recordCount === 1 ? "" : "s"}`,
      isPositive: pnl.total.netMarginPct >= 0,
      icon: Percent,
      color: "text-amber-600",
      bg: "bg-amber-100",
    },
  ];

  return (
    <div className="space-y-4">
      <SectionCard
        title="Management P&L"
        description="HK fiscal year (Apr–Mar) monthly operational view in HKD. Drafts and Needs Info records are excluded by default."
      >
        <BookkeepingControls
          period={period}
          onPeriodChange={setPeriod}
          basis={basis}
          onBasisChange={setBasis}
        />
        <p className="mt-3 text-xs text-slate-500">
          {pnl.periodLabel} · {pnl.recordCount} record{pnl.recordCount === 1 ? "" : "s"} in scope
        </p>
      </SectionCard>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      <SectionCard
        title="Monthly Matrix"
        description="Revenue against supplier costs, marketing & KOL, staff payouts and operating expenses. Expand Operating Expenses to see each expense sub-category."
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-max border-separate border-spacing-0 text-xs sm:text-sm">
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky left-0 z-20 bg-slate-50 border-b border-slate-200 px-3 sm:px-4 py-2.5 text-left text-[11px] uppercase tracking-wider text-slate-500 font-semibold min-w-[180px] sm:min-w-[230px]"
                >
                  Line Item
                </th>
                {pnl.months.map((month) => (
                  <th
                    key={month.key}
                    scope="col"
                    className="bg-slate-50 border-b border-slate-200 px-3 py-2.5 text-right text-[11px] font-semibold text-slate-500 whitespace-nowrap min-w-[92px] tabular-nums"
                  >
                    {month.label}
                  </th>
                ))}
                <th
                  scope="col"
                  className="bg-slate-100 border-b border-slate-200 px-3 sm:px-4 py-2.5 text-right text-[11px] font-semibold text-slate-700 whitespace-nowrap min-w-[112px]"
                >
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const isOperating = row.id === "operating_expenses";
                const isBreakdown = row.kind === "expense_breakdown";
                const rowTone =
                  row.kind === "net"
                    ? "bg-[#eef5fd]"
                    : row.kind === "subtotal" || isBreakdown
                      ? "bg-slate-50"
                      : "bg-white";
                return (
                  <tr key={row.id} className={rowTone}>
                    <th
                      scope="row"
                      className={`sticky left-0 z-10 px-3 sm:px-4 py-2.5 text-left border-b border-slate-100 ${rowTone} ${
                        row.kind === "net" || row.kind === "subtotal"
                          ? "font-semibold text-slate-900"
                          : isBreakdown
                            ? "font-normal text-slate-500"
                            : "font-medium text-slate-700"
                      }`}
                    >
                      {isOperating ? (
                        <button
                          type="button"
                          onClick={() => setBreakdownOpen((open) => !open)}
                          aria-expanded={breakdownOpen}
                          className="inline-flex items-center gap-1 text-left font-medium text-slate-800 hover:text-[#0066cc]"
                        >
                          {breakdownOpen ? (
                            <ChevronDown size={13} className="shrink-0" />
                          ) : (
                            <ChevronRight size={13} className="shrink-0" />
                          )}
                          <span className="whitespace-nowrap">{row.label}</span>
                        </button>
                      ) : (
                        <span className={isBreakdown ? "pl-4 whitespace-nowrap" : "whitespace-nowrap"}>
                          {row.label.trim()}
                        </span>
                      )}
                    </th>
                    {pnl.months.map((month) => (
                      <td
                        key={month.key}
                        className={`px-3 py-2.5 text-right whitespace-nowrap tabular-nums border-b border-slate-100 ${
                          row.kind === "net"
                            ? "font-semibold text-slate-900"
                            : row.kind === "subtotal"
                              ? "font-semibold text-slate-900"
                              : isBreakdown
                                ? "text-slate-500"
                                : "text-slate-700"
                        }`}
                      >
                        {formatRowValue(row, row.values[month.key] ?? 0)}
                      </td>
                    ))}
                    <td
                      className={`px-3 sm:px-4 py-2.5 text-right whitespace-nowrap tabular-nums border-b border-slate-100 ${
                        row.kind === "net"
                          ? "font-bold text-slate-900"
                          : row.kind === "subtotal"
                            ? "font-semibold text-slate-900"
                            : isBreakdown
                              ? "text-slate-500"
                              : "font-medium text-slate-800"
                      }`}
                    >
                      {formatRowValue(row, row.total)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {pnl.months.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            No dated records are in scope for this period and basis.
          </p>
        ) : null}
      </SectionCard>

      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
        Management P&L — operational view only, not a statutory audited financial statement.
      </p>
    </div>
  );
};

export default ManagementPnlPanel;
