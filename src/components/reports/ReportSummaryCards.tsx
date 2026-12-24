import { useMemo } from "react";
import SectionCard from "@/components/shared/SectionCard";
import ReportEmptyState from "@/components/reports/ReportEmptyState";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { useSettlements } from "@/context/SettlementsContext";
import { formatRoiPct, formatRoas } from "@/utils/adSpend";
import { hasReportData, workspaceMarketingTotals } from "@/utils/campaignMetrics";
import { formatHkd } from "@/utils/format";
import { averagePostEr } from "@/utils/kolMetrics";

const ReportSummaryCards = () => {
  const { campaigns } = useCampaigns();
  const { applications } = useApplications();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();
  const { kols } = useKol();

  const data = useMemo(() => {
    const totals = workspaceMarketingTotals(campaigns, adRows, settlements);
    const liveApplications = applications.filter(
      (application) =>
        application.status === "Content Live" || application.status === "Completed",
    ).length;
    const posts = kols.flatMap((kol) => kol.posts);
    const postsWithEr = posts.filter(
      (post) => typeof post.metrics?.er === "number" && Number.isFinite(post.metrics.er),
    ).length;
    return {
      totals,
      activeCampaigns: campaigns.filter((campaign) => campaign.status === "Active").length,
      liveApplications,
      avgPostEr: averagePostEr(posts),
      postsWithEr,
    };
  }, [campaigns, applications, settlements, adRows, kols]);

  if (!hasReportData(campaigns, adRows, settlements)) {
    return (
      <SectionCard title="Marketing Summary">
        <ReportEmptyState />
      </SectionCard>
    );
  }

  const { totals } = data;
  const cards = [
    {
      label: "Marketing Spend",
      value: formatHkd(totals.spendHkd),
      detail: formatHkd(totals.adSpendHkd) + " ads · " + formatHkd(totals.kolPayoutHkd) + " KOL payouts",
    },
    {
      label: "Attributed Revenue",
      value: formatHkd(totals.revenueHkd),
      detail: formatHkd(totals.campaignRevenueHkd) + " campaigns · " + formatHkd(totals.adRevenueHkd) + " ads",
    },
    {
      label: "ROAS",
      value: formatRoas(totals.revenueHkd, totals.spendHkd),
      detail: "Revenue ÷ Spend",
    },
    {
      label: "Net ROI",
      value: formatRoiPct(totals.revenueHkd, totals.spendHkd),
      detail: "(Revenue − Spend) ÷ Spend",
    },
    {
      label: "Campaigns",
      value: String(campaigns.length),
      detail: data.activeCampaigns + " active · " + data.liveApplications + " content live",
    },
    {
      label: "Avg. Post ER",
      value: data.postsWithEr > 0 ? data.avgPostEr + "%" : "—",
      detail:
        data.postsWithEr > 0
          ? data.postsWithEr + " post" + (data.postsWithEr === 1 ? "" : "s") + " with ER logged"
          : "No post ER logged yet",
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
      {cards.map((item) => (
        <div
          key={item.label}
          className="bg-white rounded-xl shadow-sm border border-slate-100 p-4 min-w-0"
        >
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">
            {item.label}
          </p>
          <p className="text-xl font-bold text-slate-800 mt-1 tabular-nums break-words">
            {item.value}
          </p>
          <p className="text-[11px] text-slate-400 mt-1 leading-snug">{item.detail}</p>
        </div>
      ))}
    </div>
  );
};

export default ReportSummaryCards;
