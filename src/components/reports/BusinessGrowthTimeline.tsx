import { useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ReportEmptyState from "@/components/reports/ReportEmptyState";
import SectionCard from "@/components/shared/SectionCard";
import { useAdSpend } from "@/context/AdSpendContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useCommerce } from "@/context/CommerceContext";
import { useSalesCampaigns } from "@/context/SalesCampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { leafAdRows } from "@/utils/adSpend";
import { formatHkd } from "@/utils/format";
import type { BusinessGrowthMonth, GrowthTimelineMode } from "@/types";

/** The two pairs of series the boss can compare. */
const MODES: { id: GrowthTimelineMode; label: string }[] = [
  { id: "revenue_vs_marketing", label: "Business Revenue vs. Marketing Spend" },
  { id: "net_vs_outflow", label: "Net Cashflow vs. Total Outflow" },
];

/** "YYYY-MM" for a date. */
const monthKey = (date: Date): string =>
  date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");

/** "Dec 2026" for a "YYYY-MM" key. */
const monthLabel = (key: string): string => {
  const parts = key.split("-");
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
  return date.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
};

/** The first and last calendar day of a "YYYY-MM" month, as ISO dates. */
const monthBounds = (key: string): { first: string; last: string } => {
  const parts = key.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  return {
    first: key + "-01",
    last: key + "-" + String(new Date(year, month, 0).getDate()).padStart(2, "0"),
  };
};

/**
 * The executive growth timeline.
 *
 * One chart answering the question a boss actually asks: is the business
 * growing faster than the money we put into marketing? Revenue and net
 * cashflow come from the settlements ledger, marketing spend from KOL
 * payouts, ad spend rows and manual campaign actuals, and pipeline activity
 * from the order book and the sales pools. Months with no records stay at
 * zero — nothing is invented to make the chart look busier.
 */
const BusinessGrowthTimeline = () => {
  const { settlements } = useSettlements();
  const { orders } = useCommerce();
  const { campaigns } = useCampaigns();
  const { salesCampaigns } = useSalesCampaigns();
  const { adRows } = useAdSpend();
  const [mode, setMode] = useState<GrowthTimelineMode>("revenue_vs_marketing");

  /** The last six calendar months, oldest first. */
  const windowMonths = useMemo(() => {
    const now = new Date();
    const keys: string[] = [];
    for (let back = 5; back >= 0; back -= 1) {
      keys.push(monthKey(new Date(now.getFullYear(), now.getMonth() - back, 1)));
    }
    return keys;
  }, []);

  /** KOL campaigns whose live dates overlap a month. */
  const campaignsRunningIn = (key: string): number => {
    const bounds = monthBounds(key);
    return campaigns.filter((campaign) => {
      const start = campaign.postStartDate.slice(0, 10);
      const end = campaign.postEndDate.slice(0, 10);
      return start <= bounds.last && end >= bounds.first;
    }).length;
  };

  const months = useMemo(() => {
    const buckets = new Map<string, BusinessGrowthMonth>();
    for (const key of windowMonths) {
      buckets.set(key, {
        month: key,
        label: monthLabel(key),
        revenueInHkd: 0,
        marketingSpendHkd: 0,
        netCashflowHkd: 0,
        totalOutflowHkd: 0,
        commerceOrdersCount: 0,
        momGrowthPct: 0,
        kolCampaignsRunning: 0,
        salesCampaignsRunning: 0,
      });
    }

    for (const record of settlements) {
      const bucket = buckets.get(record.createdAt.slice(0, 7));
      if (!bucket) continue;
      // A draft is not money that happened.
      if (record.status === "draft") continue;
      if (record.direction === "in" && record.category === "client_invoice") {
        bucket.revenueInHkd += record.amountHkd;
      }
      if (record.category === "kol_payout" && record.direction === "out") {
        bucket.marketingSpendHkd += record.amountHkd;
      }
      if (record.direction === "out") {
        bucket.totalOutflowHkd += record.amountHkd;
      }
    }

    // Live ad spend rows: leaf rows by period (or last update when no period).
    const parentPeriods = new Map<string, string>();
    for (const row of adRows) {
      if (!row.parentId) parentPeriods.set(row.id, row.period);
    }
    for (const row of leafAdRows(adRows)) {
      const period =
        row.period || (row.parentId ? parentPeriods.get(row.parentId) ?? "" : "");
      const key = /^\d{4}-\d{2}/.test(period)
        ? period.slice(0, 7)
        : row.updatedAt.slice(0, 7);
      const bucket = buckets.get(key);
      if (!bucket) continue;
      bucket.marketingSpendHkd += row.spendHkd;
      bucket.totalOutflowHkd += row.spendHkd;
    }

    // Manual campaign actual spend, attributed to the campaign's end month.
    for (const campaign of campaigns) {
      const spend =
        typeof campaign.actualSpendHkd === "number" && campaign.actualSpendHkd > 0
          ? campaign.actualSpendHkd
          : 0;
      if (spend === 0) continue;
      const key = (campaign.endDate || campaign.updatedAt).slice(0, 7);
      const bucket = buckets.get(key);
      if (!bucket) continue;
      bucket.marketingSpendHkd += spend;
      bucket.totalOutflowHkd += spend;
    }

    for (const order of orders) {
      const bucket = buckets.get(order.createdAt.slice(0, 7));
      if (!bucket) continue;
      bucket.commerceOrdersCount += 1;
    }

    for (const key of windowMonths) {
      const bucket = buckets.get(key);
      if (!bucket) continue;
      bucket.kolCampaignsRunning = campaignsRunningIn(key);
      bucket.salesCampaignsRunning = salesCampaigns.filter(
        (campaign) => campaign.createdAt.slice(0, 7) === key,
      ).length;
    }

    const rows = windowMonths.map((key) => buckets.get(key) as BusinessGrowthMonth);

    // Net cashflow and month-on-month growth, once every row has its numbers.
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      row.netCashflowHkd = row.revenueInHkd - row.totalOutflowHkd;
      if (index === 0) continue;
      const previous = rows[index - 1].revenueInHkd;
      row.momGrowthPct =
        previous > 0
          ? Math.round(((row.revenueInHkd - previous) / previous) * 1000) / 10
          : 0;
    }

    return rows;
  }, [windowMonths, settlements, orders, campaigns, salesCampaigns, adRows]);

  const hasData = months.some(
    (month) =>
      month.revenueInHkd !== 0 ||
      month.marketingSpendHkd !== 0 ||
      month.totalOutflowHkd !== 0 ||
      month.commerceOrdersCount !== 0 ||
      month.kolCampaignsRunning !== 0 ||
      month.salesCampaignsRunning !== 0,
  );

  return (
    <SectionCard
      title="Executive Growth Timeline"
      description="Business revenue and net cashflow against marketing and campaign spend, month by month."
      action={
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-fit">
          {MODES.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setMode(option.id)}
              className={
                "px-3 py-1.5 text-xs font-medium rounded-md transition-colors " +
                (mode === option.id
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900")
              }
            >
              {option.label}
            </button>
          ))}
        </div>
      }
    >
      {!hasData ? (
        <ReportEmptyState />
      ) : (
        <>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={months}
                margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#64748b", fontSize: 12 }}
                  dy={6}
                />
                <YAxis
                  width={72}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#64748b", fontSize: 12 }}
                  tickFormatter={(v: number) =>
                    Math.abs(v) >= 1000
                      ? "HK$" + (v / 1000).toFixed(0) + "K"
                      : formatHkd(v)
                  }
                />
                <Tooltip
                  formatter={(v: number) => formatHkd(v)}
                  contentStyle={{
                    borderRadius: "8px",
                    border: "none",
                    boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                  }}
                />
                <Legend
                  iconType="circle"
                  wrapperStyle={{ fontSize: "12px", paddingTop: "10px" }}
                />
                {mode === "revenue_vs_marketing" ? (
                  <>
                    <Bar
                      dataKey="revenueInHkd"
                      name="Business Revenue"
                      fill="#0066cc"
                      radius={[6, 6, 0, 0]}
                    />
                    <Line
                      type="monotone"
                      dataKey="marketingSpendHkd"
                      name="Marketing Spend"
                      stroke="#0f172a"
                      strokeWidth={2}
                      dot={{ r: 3, fill: "#0f172a" }}
                    />
                  </>
                ) : (
                  <>
                    <Bar
                      dataKey="netCashflowHkd"
                      name="Net Cashflow"
                      fill="#0066cc"
                      radius={[6, 6, 0, 0]}
                    />
                    <Line
                      type="monotone"
                      dataKey="totalOutflowHkd"
                      name="Total Outflow"
                      stroke="#0f172a"
                      strokeWidth={2}
                      dot={{ r: 3, fill: "#0f172a" }}
                    />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto mt-4">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-slate-500 border-b border-slate-200/80">
                  <th className="px-4 py-3">Month</th>
                  <th className="px-4 py-3 text-right">Revenue In</th>
                  <th className="px-4 py-3 text-right">Marketing Spend</th>
                  <th className="px-4 py-3 text-right">Net Cashflow</th>
                  <th className="px-4 py-3 text-right">MoM Growth %</th>
                  <th className="px-4 py-3 text-center">Campaigns Running (KOL / Sales)</th>
                  <th className="px-4 py-3 text-right">Commerce Orders</th>
                </tr>
              </thead>
              <tbody>
                {months.map((month) => (
                  <tr key={month.month} className="border-b border-slate-50 last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-medium text-slate-800">{month.label}</span>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-800 tabular-nums">
                      {formatHkd(month.revenueInHkd)}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                      {formatHkd(month.marketingSpendHkd)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-slate-900 tabular-nums">
                      {formatHkd(month.netCashflowHkd)}
                    </td>
                    <td
                      className={
                        "px-4 py-3 text-right tabular-nums " +
                        (month.momGrowthPct > 0
                          ? "text-emerald-600"
                          : month.momGrowthPct < 0
                            ? "text-rose-600"
                            : "text-slate-400")
                      }
                    >
                      {month.momGrowthPct > 0 ? "+" : ""}
                      {month.momGrowthPct.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-center text-slate-700 tabular-nums">
                      {month.kolCampaignsRunning} / {month.salesCampaignsRunning}
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                      {month.commerceOrdersCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </SectionCard>
  );
};

export default BusinessGrowthTimeline;
