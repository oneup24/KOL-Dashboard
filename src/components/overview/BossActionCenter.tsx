import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  Boxes,
  CheckCircle2,
  Eye,
  FileUp,
  MessageCircle,
  MessageCircleQuestion,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import BossCampaignDrawer, {
  type BossCampaignTarget,
} from "@/components/overview/BossCampaignDrawer";
import AskQuestionDialog from "@/components/settlements/AskQuestionDialog";
import DisputeDialog from "@/components/settlements/DisputeDialog";
import DocumentPreviewDrawer from "@/components/settlements/DocumentPreviewDrawer";
import CampaignTypeBadge, {
  campaignTypeOf,
} from "@/components/shared/CampaignTypeBadge";
import DepartmentBadge from "@/components/shared/DepartmentBadge";
import DropInOnboardingDialog from "@/components/shared/DropInOnboardingDialog";
import EmptyState from "@/components/shared/EmptyState";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import StatusBadge from "@/components/shared/StatusBadge";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSalesCampaigns } from "@/context/SalesCampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { formatRoas, formatRoiPct } from "@/utils/adSpend";
import { campaignMetrics, workspaceMarketingTotals } from "@/utils/campaignMetrics";
import { isLowStock, totalStock } from "@/utils/commerceRules";
import { daysOverdue, isChasePaused, todayIso } from "@/utils/cashflow";
import { formatHkd } from "@/utils/format";
import type {
  CampaignDepartment,
  CampaignStatus,
  KpiStat,
  MarketingCampaignType,
  ReviewQuestionReason,
} from "@/types";

/** Why a settlement went back to a colleague, in plain words. */
const QUESTION_REASONS: Record<ReviewQuestionReason, string> = {
  renegotiate_price: "Renegotiate final price",
  supporting_doc: "Extra supporting document required",
  other: "Other clarification",
};

interface RevenueCostMonth {
  month: string;
  label: string;
  revenue: number;
  cost: number;
}

interface PortfolioRow {
  key: string;
  department: CampaignDepartment;
  name: string;
  subtitle: string;
  type: MarketingCampaignType | null;
  status: CampaignStatus;
  cost: number | null;
  income: number;
  incomeHint?: string;
  target: BossCampaignTarget;
}

/** "YYYY-MM" for a date. */
const monthKey = (date: Date): string =>
  date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");

/** "Dec 2026" for a "YYYY-MM" key. */
const monthLabel = (key: string): string => {
  const parts = key.split("-");
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
  return date.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
};

/**
 * The first screen the boss opens.
 *
 * The portfolio half answers where money is going and coming back — revenue
 * against cost, the three department cards, and every current campaign across
 * Marketing & PR and Sales. The lower half is the decision queue: what needs
 * approving, what is late, what is about to run out. Nothing here is a vanity
 * reach or an engagement rate — a number that cannot be acted on does not
 * belong on this screen.
 */
const BossActionCenter = () => {
  const { settlements, approveSettlement, resubmitSettlementForApproval, resolveDispute } =
    useSettlements();
  const { products } = useCommerce();
  const { getEntityById } = useCrmEntities();
  const { campaigns } = useCampaigns();
  const { applications } = useApplications();
  const { salesCampaigns } = useSalesCampaigns();
  const { adRows } = useAdSpend();
  const [drawerTarget, setDrawerTarget] = useState<BossCampaignTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [askId, setAskId] = useState<string | null>(null);
  const [disputeId, setDisputeId] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const today = todayIso();

  /** Drafts are the only records the boss can still change. */
  const drafts = useMemo(
    () => settlements.filter((record) => record.status === "draft"),
    [settlements],
  );

  /**
   * Records sent back for more detail.
   *
   * These are not waiting for the boss — somebody else has the answer, so
   * they get their own list rather than crowding the approval queue.
   */
  const needsInfo = useMemo(
    () => settlements.filter((record) => record.status === "needs_info"),
    [settlements],
  );

  const money = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const record of settlements) {
      if (record.direction === "in") totalIn += record.amountHkd;
      else totalOut += record.amountHkd;
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [settlements]);

  const overdueInvoices = useMemo(
    () =>
      settlements
        .filter(
          (record) =>
            record.category === "client_invoice" &&
            record.direction === "in" &&
            record.status !== "paid" &&
            record.status !== "draft" &&
            daysOverdue(record, today) > 0,
        )
        .sort((left, right) => right.amountHkd - left.amountHkd),
    [settlements, today],
  );

  const overdueTotal = useMemo(
    () => overdueInvoices.reduce((sum, record) => sum + record.amountHkd, 0),
    [overdueInvoices],
  );

  const lowStock = useMemo(() => products.filter(isLowStock), [products]);

  /**
   * Marketing & PR cost and income: leaf ad rows, non-draft KOL payouts and
   * any manual campaign actuals, plus attributed campaign and ad revenue.
   */
  const marketingTotals = useMemo(() => {
    const totals = workspaceMarketingTotals(campaigns, adRows, settlements);
    return {
      cost: totals.spendHkd,
      income: totals.revenueHkd,
      roas: formatRoas(totals.revenueHkd, totals.spendHkd),
      netRoi: formatRoiPct(totals.revenueHkd, totals.spendHkd),
    };
  }, [campaigns, adRows, settlements]);

  /** Sales pipeline: Confirmed is money won, Quoted is still expected. */
  const salesTotals = useMemo(() => {
    let confirmed = 0;
    let quoted = 0;
    let confirmedCount = 0;
    let quotedCount = 0;
    for (const campaign of salesCampaigns) {
      for (const entry of campaign.pool) {
        if (entry.stage === "Confirmed") {
          confirmed += entry.quotedAmountHkd ?? 0;
          confirmedCount += 1;
        }
        if (entry.stage === "Quoted") {
          quoted += entry.quotedAmountHkd ?? 0;
          quotedCount += 1;
        }
      }
    }
    return { confirmed, quoted, confirmedCount, quotedCount };
  }, [salesCampaigns]);

  /** Monthly Revenue vs Cost across the last six calendar months. */
  const chartMonths = useMemo<RevenueCostMonth[]>(() => {
    const now = new Date();
    const keys: string[] = [];
    for (let back = 5; back >= 0; back -= 1) {
      keys.push(monthKey(new Date(now.getFullYear(), now.getMonth() - back, 1)));
    }
    const buckets = new Map<string, RevenueCostMonth>();
    for (const key of keys) {
      buckets.set(key, { month: key, label: monthLabel(key), revenue: 0, cost: 0 });
    }
    const addRevenue = (key: string, amount: number): void => {
      const bucket = buckets.get(key);
      if (bucket) bucket.revenue += amount;
    };
    const addCost = (key: string, amount: number): void => {
      const bucket = buckets.get(key);
      if (bucket) bucket.cost += amount;
    };

    // Ledger: client invoices in, supplier bills and payouts out. A draft is
    // not money that happened yet, so it never reaches the chart.
    for (const record of settlements) {
      if (record.status === "draft") continue;
      const key = record.createdAt.slice(0, 7);
      if (record.direction === "in" && record.category === "client_invoice") {
        addRevenue(key, record.amountHkd);
      }
      if (
        record.direction === "out" &&
        (record.category === "supplier_bill" ||
          record.category === "kol_payout" ||
          record.category === "staff_payout" ||
          record.category === "general_expense")
      ) {
        addCost(key, record.amountHkd);
      }
    }

    // Sales campaigns: a Confirmed pool entry is revenue won.
    for (const campaign of salesCampaigns) {
      const key = campaign.updatedAt.slice(0, 7);
      for (const entry of campaign.pool) {
        if (entry.stage === "Confirmed") {
          addRevenue(key, entry.quotedAmountHkd ?? 0);
        }
      }
    }

    // Marketing & PR campaigns: actual spend and attributed revenue by the
    // campaign's end month.
    for (const campaign of campaigns) {
      const spend = campaign.actualSpendHkd ?? 0;
      const revenue = campaign.revenueHkd ?? 0;
      if (spend === 0 && revenue === 0) continue;
      const key = (campaign.endDate || campaign.updatedAt).slice(0, 7);
      addCost(key, spend);
      addRevenue(key, revenue);
    }

    // Ad tracker: leaf rows only, so a rolled-up parent is never counted twice.
    const parentIds = new Set<string>();
    for (const row of adRows) {
      if (row.parentId) parentIds.add(row.parentId);
    }
    const parentPeriods = new Map<string, string>();
    for (const row of adRows) {
      if (!row.parentId) parentPeriods.set(row.id, row.period);
    }
    for (const row of adRows) {
      if (parentIds.has(row.id)) continue;
      const period =
        row.period || (row.parentId ? parentPeriods.get(row.parentId) ?? "" : "");
      const key = /^\d{4}-\d{2}/.test(period)
        ? period.slice(0, 7)
        : row.updatedAt.slice(0, 7);
      addCost(key, row.spendHkd);
      addRevenue(key, row.revenueHkd);
    }

    return keys
      .map((key) => buckets.get(key))
      .filter((month): month is RevenueCostMonth => month !== undefined);
  }, [settlements, salesCampaigns, campaigns, adRows]);

  const hasChartData = useMemo(
    () => chartMonths.some((month) => month.revenue > 0 || month.cost > 0),
    [chartMonths],
  );

  /**
   * Active, planned and draft campaigns that already have at least one
   * application, across Marketing & PR and Sales. A new draft campaign with
   * applications is real work in progress, so it must not be hidden.
   */
  const currentCampaigns = useMemo<PortfolioRow[]>(() => {
    const rows: PortfolioRow[] = [];
    for (const campaign of campaigns) {
      const campaignApps = applications.filter((a) => a.campaignId === campaign.id);
      const isLiveStatus = campaign.status === "Active" || campaign.status === "Planning";
      const isDraftWithApplications =
        campaign.status === "Draft" && campaignApps.length >= 1;
      if (!isLiveStatus && !isDraftWithApplications) continue;
      const metrics = campaignMetrics(campaign, applications, settlements, adRows);
      rows.push({
        key: "marketing-" + campaign.id,
        department: "Marketing",
        name: campaign.name,
        subtitle: (campaign.manager || "Unassigned") + " · " + (campaign.region || "—"),
        type: campaignTypeOf(campaign),
        status: campaign.status,
        cost: metrics.actualSpendHkd,
        income: metrics.revenueHkd,
        target: { department: "Marketing", campaign },
      });
    }
    for (const campaign of salesCampaigns) {
      if (campaign.status !== "Active" && campaign.status !== "Planning") continue;
      let confirmed = 0;
      let quoted = 0;
      for (const entry of campaign.pool) {
        if (entry.stage === "Confirmed") confirmed += entry.quotedAmountHkd ?? 0;
        if (entry.stage === "Quoted") quoted += entry.quotedAmountHkd ?? 0;
      }
      rows.push({
        key: "sales-" + campaign.id,
        department: "Sales",
        name: campaign.name,
        subtitle: (campaign.owner || "Unassigned") + " · " + campaign.pool.length + " in pool",
        type: null,
        status: campaign.status,
        cost: null,
        income: confirmed,
        incomeHint: quoted > 0 ? "Quoted " + formatHkd(quoted) : undefined,
        target: { department: "Sales", campaign },
      });
    }
    return rows;
  }, [campaigns, applications, settlements, adRows, salesCampaigns]);

  /** The record behind the open preview, question or dispute. */
  const previewRecord = useMemo(
    () => settlements.find((record) => record.id === previewId) ?? null,
    [settlements, previewId],
  );
  const askRecord = useMemo(
    () => settlements.find((record) => record.id === askId) ?? null,
    [settlements, askId],
  );
  const disputeRecord = useMemo(
    () => settlements.find((record) => record.id === disputeId) ?? null,
    [settlements, disputeId],
  );

  const stats: KpiStat[] = useMemo(
    () => [
      {
        title: "Net Cashflow",
        value: formatHkd(money.net),
        change: "In " + formatHkd(money.totalIn) + " · Out " + formatHkd(money.totalOut),
        isPositive: money.net >= 0,
        icon: Wallet,
        color: money.net >= 0 ? "text-emerald-500" : "text-rose-500",
        bg: money.net >= 0 ? "bg-emerald-100" : "bg-rose-100",
      },
      {
        title: "Pending Your Approval",
        value: String(drafts.length),
        change:
          drafts.length === 0
            ? "Nothing waiting"
            : formatHkd(drafts.reduce((sum, record) => sum + record.amountHkd, 0)) + " to approve",
        isPositive: drafts.length === 0,
        icon: CheckCircle2,
        color: drafts.length === 0 ? "text-emerald-500" : "text-amber-500",
        bg: drafts.length === 0 ? "bg-emerald-100" : "bg-amber-100",
      },
      {
        title: "Overdue AR",
        value: formatHkd(overdueTotal),
        change: String(overdueInvoices.length) + " invoice(s) late",
        isPositive: overdueInvoices.length === 0,
        icon: AlertTriangle,
        color: overdueInvoices.length === 0 ? "text-emerald-500" : "text-rose-500",
        bg: overdueInvoices.length === 0 ? "bg-emerald-100" : "bg-rose-100",
      },
      {
        title: "Low-Stock SKUs",
        value: String(lowStock.length),
        change: lowStock.length === 0 ? "Stock healthy" : "Restock needed",
        isPositive: lowStock.length === 0,
        icon: Boxes,
        color: lowStock.length === 0 ? "text-emerald-500" : "text-rose-500",
        bg: lowStock.length === 0 ? "bg-emerald-100" : "bg-rose-100",
      },
    ],
    [money, drafts, overdueTotal, overdueInvoices.length, lowStock.length],
  );

  /** Chases an overdue invoice by WhatsApp, or copies the reminder if the
   *  client has no usable number on file. */
  const chase = async (recordId: string) => {
    const record = settlements.find((candidate) => candidate.id === recordId);
    if (!record) return;
    const client = getEntityById(record.entityId);
    const digits = (client?.whatsapp ?? "").replace(/[^\d]/g, "");
    if (digits.length >= 6) {
      window.open(
        `https://wa.me/${digits}?text=${encodeURIComponent(
          "Hi " +
            record.entityName +
            ", a friendly reminder about invoice " +
            record.id +
            " for " +
            formatHkd(record.amountHkd) +
            ".",
        )}`,
        "_blank",
        "noopener,noreferrer",
      );
      setNotice("WhatsApp opened for " + record.entityName + ".");
      return;
    }
    try {
      await navigator.clipboard.writeText(
        "Hi " +
          record.entityName +
          ", a friendly reminder about invoice " +
          record.id +
          " for " +
          formatHkd(record.amountHkd) +
          ".",
      );
      setNotice(
        "No WhatsApp number on file for " + record.entityName +
          " — the reminder was copied to your clipboard.",
      );
    } catch {
      setNotice("No WhatsApp number on file for " + record.entityName + ".");
    }
  };

  return (
    <div className="space-y-6">
      {/*
        Portfolio grid — how the business is doing across departments before
        the decision queues. Ramp Clarity light: one area chart, three compact
        department cards, then the cross-department campaign table.
      */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <SectionCard
          className="xl:col-span-2"
          title="Revenue vs Cost"
          description="Monthly revenue against the cost of delivering it — ledger, campaigns and ad spend."
        >
          {hasChartData ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={chartMonths}
                  margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="bossRevenueFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0066cc" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#0066cc" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="bossCostFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#d97706" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#d97706" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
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
                    tickFormatter={(v: number) => "HK$" + (v / 1000).toFixed(0) + "K"}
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
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke="#0066cc"
                    strokeWidth={2}
                    fill="url(#bossRevenueFill)"
                  />
                  <Area
                    type="monotone"
                    dataKey="cost"
                    name="Cost"
                    stroke="#d97706"
                    strokeWidth={2}
                    fill="url(#bossCostFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              icon={BarChart3}
              title="No revenue or cost yet"
              description="Once invoices, confirmed sales, campaign spend or ad rows are recorded, the monthly Revenue vs Cost trend appears here."
            />
          )}
        </SectionCard>

        <div className="xl:col-span-1 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200/80 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Marketing &amp; PR</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Campaigns + Ad Spend</p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border bg-[#0066cc]/10 text-[#0066cc] border-[#0066cc]/20 whitespace-nowrap tabular-nums">
                  ROAS {marketingTotals.roas}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border border-slate-200 bg-slate-50 text-slate-600 whitespace-nowrap tabular-nums">
                  Net ROI {marketingTotals.netRoi}
                </span>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Cost
                </dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(marketingTotals.cost)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Income
                </dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(marketingTotals.income)}
                </dd>
              </div>
            </dl>
            <Link
              to="/campaigns/kol"
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open Marketing &amp; PR <ArrowUpRight size={12} />
            </Link>
          </div>

          <div className="bg-white rounded-xl border border-slate-200/80 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Sales</p>
                <p className="text-[11px] text-slate-400 mt-0.5">Sales campaigns pipeline</p>
              </div>
              <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200 whitespace-nowrap tabular-nums">
                {salesTotals.confirmedCount} won
              </span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Actual Revenue
                </dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(salesTotals.confirmed)}
                </dd>
                <dd className="text-[10px] text-slate-400 mt-0.5">
                  Confirmed · {salesTotals.confirmedCount} client
                  {salesTotals.confirmedCount === 1 ? "" : "s"}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Expected Pipeline
                </dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(salesTotals.quoted)}
                </dd>
                <dd className="text-[10px] text-slate-400 mt-0.5">
                  Quoted · {salesTotals.quotedCount} client
                  {salesTotals.quotedCount === 1 ? "" : "s"}
                </dd>
              </div>
            </dl>
            <Link
              to="/campaigns/sales"
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open Sales Campaigns <ArrowUpRight size={12} />
            </Link>
          </div>

          <Link
            to="/settlements"
            className="block bg-white rounded-xl border border-slate-200/80 p-4 hover:border-slate-300 transition-colors"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Cashflow</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Whole ledger · open Settlements
                </p>
              </div>
              <ArrowUpRight size={15} className="text-[#0066cc] shrink-0" />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Total In
                </dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(money.totalIn)}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                  Total Out
                </dt>
                <dd className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(money.totalOut)}
                </dd>
              </div>
            </dl>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-baseline justify-between">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Net Cashflow
              </span>
              <span
                className={
                  "text-sm font-semibold tabular-nums " +
                  (money.net >= 0 ? "text-emerald-600" : "text-rose-600")
                }
              >
                {formatHkd(money.net)}
              </span>
            </div>
          </Link>
        </div>
      </div>

      <SectionCard
        title="Current Campaigns"
        description="Active, planned and draft campaigns with applications across Marketing & PR and Sales, with real cost and income."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#b9d7f5] text-[#0066cc] rounded-lg text-xs font-medium hover:bg-[#f2f8ff]"
            >
              <FileUp size={14} /> Drop PDF / Photo to Onboard
            </button>
            <Link
              to="/campaigns/kol"
              className="text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open Marketing &amp; PR
            </Link>
          </div>
        }
      >
        {currentCampaigns.length === 0 ? (
          <p className="text-sm text-slate-500">
            No active, planned or draft campaigns with applications right now.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200/80">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-slate-50 text-slate-500 uppercase text-xs tracking-wider">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Campaign</th>
                  <th className="px-4 py-3 text-left font-semibold">Department</th>
                  <th className="px-4 py-3 text-left font-semibold">Type / Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Cost</th>
                  <th className="px-4 py-3 text-right font-semibold">Income</th>
                  <th className="px-4 py-3 text-right font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentCampaigns.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-800">{row.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{row.subtitle}</p>
                    </td>
                    <td className="px-4 py-3">
                      <DepartmentBadge department={row.department} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {row.type ? <CampaignTypeBadge type={row.type} /> : null}
                        <StatusBadge status={row.status} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700 tabular-nums whitespace-nowrap">
                      {row.cost === null ? "—" : formatHkd(row.cost)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <span className="font-medium text-slate-900 tabular-nums">
                        {formatHkd(row.income)}
                      </span>
                      {row.incomeHint ? (
                        <span className="block text-[11px] text-slate-400">
                          {row.incomeHint}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDrawerTarget(row.target)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      {notice ? (
        <p className="text-sm text-[#0066cc] bg-[#0066cc]/5 border border-[#0066cc]/20 rounded-lg px-3 py-2">
          {notice}
        </p>
      ) : null}

      <SectionCard
        title="Waiting for your approval"
        description="Records still in draft. Approving one moves it to approved, ready to lock."
      >
        {drafts.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing is waiting on you. Every record has been approved.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {drafts.map((record) => (
              <div
                key={record.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-slate-900 truncate">{record.entityName}</p>
                  <p className="text-xs text-slate-500 truncate">{record.description}</p>
                </div>
                <p className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                  {record.direction === "in" ? "+" : "-"}
                  {formatHkd(record.amountHkd)}
                </p>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setPreviewId(record.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white text-slate-600 text-xs font-medium rounded-lg hover:bg-slate-50"
                  >
                    <Eye size={13} />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setAskId(record.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-orange-200 bg-orange-50 text-orange-700 text-xs font-medium rounded-lg hover:bg-orange-100"
                  >
                    <MessageCircleQuestion size={13} />
                    Ask a Question
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      approveSettlement(record.id);
                      setNotice(record.id + " approved.");
                    }}
                    className="px-3 py-1.5 bg-[#0066cc] text-white text-xs font-medium rounded-lg hover:bg-[#0052a3] shrink-0"
                  >
                    Approve
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {needsInfo.length > 0 ? (
          <div className="mt-4 pt-4 border-t border-slate-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-orange-600">
              Needs Info (Waiting Reply) · {needsInfo.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Sent back for more detail. The answer is not yours to wait on — chase the
              person who owes it.
            </p>
            <div className="divide-y divide-slate-100 mt-2">
              {needsInfo.map((record) => (
                <div
                  key={record.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-900 truncate">{record.entityName}</p>
                    <p className="text-xs text-slate-500 truncate">
                      Asked of {record.reviewQuestion?.assignee ?? "someone"} ·{" "}
                      {record.reviewQuestion
                        ? QUESTION_REASONS[record.reviewQuestion.reason]
                        : "More detail needed"}
                    </p>
                    {record.reviewQuestion?.note ? (
                      <p className="text-xs text-slate-400 truncate mt-0.5">
                        {record.reviewQuestion.note}
                      </p>
                    ) : null}
                  </div>
                  <p className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                    {record.direction === "in" ? "+" : "-"}
                    {formatHkd(record.amountHkd)}
                  </p>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setPreviewId(record.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-white text-slate-600 text-xs font-medium rounded-lg hover:bg-slate-50"
                    >
                      <Eye size={13} />
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resubmitSettlementForApproval(record.id);
                        setNotice(
                          record.id +
                            " is back in Draft — it is waiting for your approval again.",
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-orange-200 bg-orange-50 text-orange-700 text-xs font-medium rounded-lg hover:bg-orange-100"
                    >
                      <BadgeCheck size={13} />
                      Mark Resolved
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </SectionCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard
          title="Overdue AR"
          description="Client invoices past their due date, largest first."
          action={
            <Link
              to="/settlements"
              className="text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open the ledger
            </Link>
          }
        >
          {overdueInvoices.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nothing is overdue. Every open invoice is still inside its due date.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {overdueInvoices.map((record) => {
                const disputed = record.dispute?.isDisputed === true;
                const paused = isChasePaused(record);
                return (
                  <div
                    key={record.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-slate-900 truncate">{record.entityName}</p>
                        {disputed ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-rose-600 text-white">
                            <ShieldAlert size={10} />
                            Disputed
                          </span>
                        ) : null}
                        {record.penaltyRisk?.detected ? (
                          <button
                            type="button"
                            onClick={() => setPreviewId(record.id)}
                            title="Open the preview to draft a penalty adjustment"
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-100 text-amber-800 border border-amber-200 hover:bg-amber-200"
                          >
                            <AlertTriangle size={10} />
                            Penalty Risk
                          </button>
                        ) : null}
                      </div>
                      <p className="text-xs text-slate-500">
                        {record.id} · {daysOverdue(record, today)}d overdue
                      </p>
                      {disputed && record.dispute ? (
                        <p className="text-xs text-rose-700 mt-0.5 truncate">
                          Follow-up: {record.dispute.owner} · {record.dispute.reason}
                        </p>
                      ) : null}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatHkd(record.amountHkd)}
                    </p>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {paused ? (
                        <span className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-slate-200 bg-slate-100 text-slate-500 text-xs font-medium rounded-lg">
                          <MessageCircle size={13} />
                          Paused (Disputed)
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void chase(record.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-[#0066cc]/30 text-[#0066cc] text-xs font-medium rounded-lg hover:bg-[#0066cc]/5 shrink-0"
                        >
                          <MessageCircle size={13} />
                          WhatsApp chase
                        </button>
                      )}
                      {disputed ? (
                        <button
                          type="button"
                          onClick={() => {
                            resolveDispute(record.id);
                            setNotice(
                              "Dispute resolved on " +
                                record.id +
                                " — chasing can start again.",
                            );
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium rounded-lg hover:bg-rose-100 shrink-0"
                        >
                          <BadgeCheck size={13} />
                          Resolve
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setDisputeId(record.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 border border-rose-200 bg-white text-rose-700 text-xs font-medium rounded-lg hover:bg-rose-50 shrink-0"
                        >
                          <ShieldAlert size={13} />
                          Flag Dispute
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Low stock"
          description="SKUs at or below their reorder threshold."
          action={
            <Link to="/commerce" className="text-xs font-medium text-[#0066cc] hover:underline">
              Open Commerce
            </Link>
          }
        >
          {lowStock.length === 0 ? (
            <p className="text-sm text-slate-500">
              Every active SKU is above its reorder threshold.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {lowStock.map((product) => (
                <div
                  key={product.sku}
                  className="py-3 flex flex-col sm:flex-row sm:items-center gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-900 truncate">{product.sku}</p>
                    <p className="text-xs text-slate-500 truncate">{product.name}</p>
                  </div>
                  <p className="text-xs text-slate-500 tabular-nums shrink-0">
                    {totalStock(product)} on hand · threshold {product.reorderThreshold}
                  </p>
                  <ArrowUpRight size={15} className="text-amber-500 shrink-0" />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {onboardingOpen ? (
        <DropInOnboardingDialog onClose={() => setOnboardingOpen(false)} />
      ) : null}

      {previewRecord ? (
        <DocumentPreviewDrawer
          settlement={previewRecord}
          onClose={() => setPreviewId(null)}
        />
      ) : null}

      {askRecord ? (
        <AskQuestionDialog settlement={askRecord} onClose={() => setAskId(null)} />
      ) : null}

      {disputeRecord ? (
        <DisputeDialog settlement={disputeRecord} onClose={() => setDisputeId(null)} />
      ) : null}

      {drawerTarget ? (
        <BossCampaignDrawer target={drawerTarget} onClose={() => setDrawerTarget(null)} />
      ) : null}
    </div>
  );
};

export default BossActionCenter;
