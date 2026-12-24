import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Briefcase, Megaphone, TrendingUp } from "lucide-react";
import CashflowSection from "@/components/overview/CashflowSection";
import SectionCard from "@/components/shared/SectionCard";
import ProgressBar from "@/components/shared/ProgressBar";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSalesCampaigns } from "@/context/SalesCampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { campaignMetrics } from "@/utils/campaignMetrics";
import { formatHkd } from "@/utils/format";

/**
 * The second tab: what the business is doing, rather than what needs a
 * decision.
 *
 * Cash in against cash out, the campaigns running across both departments —
 * the creator campaigns and the sales campaigns — and how far each has got.
 */
const BusinessPulse = () => {
  const { campaigns } = useCampaigns();
  const { applications } = useApplications();
  const { salesCampaigns } = useSalesCampaigns();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();

  const totals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const record of settlements) {
      if (record.direction === "in") totalIn += record.amountHkd;
      else totalOut += record.amountHkd;
    }
    return { totalIn, totalOut };
  }, [settlements]);

  const peak = Math.max(totals.totalIn, totals.totalOut, 1);

  const activeKolCampaigns = useMemo(
    () => campaigns.filter((campaign) => campaign.status === "Active"),
    [campaigns],
  );

  const activeSalesCampaigns = useMemo(
    () => salesCampaigns.filter((campaign) => campaign.status === "Active"),
    [salesCampaigns],
  );

  /** A sales campaign advances as its pool moves past the first stage. */
  const salesProgress = (poolSize: number, advanced: number): number =>
    poolSize === 0 ? 0 : Math.round((advanced / poolSize) * 100);

  return (
    <div className="space-y-6">
      <SectionCard
        title="Cash in vs cash out"
        description="Every record in the ledger, paid or not — the position, not the movement."
      >
        <div className="space-y-4">
          {(
            [
              ["Money in", totals.totalIn, "bg-[#0066cc]"],
              ["Money out", totals.totalOut, "bg-slate-400"],
            ] as const
          ).map(([label, value, barClass]) => (
            <div key={label}>
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs uppercase tracking-wider text-slate-500">{label}</span>
                <span className="text-sm font-semibold text-slate-900 tabular-nums">
                  {formatHkd(value)}
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-2 rounded-full ${barClass}`}
                  style={{ width: `${Math.round((value / peak) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      <CashflowSection />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard
          title="KOL campaigns"
          description="Creator campaigns currently running."
          action={
            <Link
              to="/campaigns/kol"
              className="text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open campaigns
            </Link>
          }
        >
          {activeKolCampaigns.length === 0 ? (
            <p className="text-sm text-slate-500">No campaign is currently active.</p>
          ) : (
            <div className="space-y-4">
              {activeKolCampaigns.map((campaign) => {
                const metrics = campaignMetrics(campaign, applications, settlements, adRows);
                return (
                  <div key={campaign.id}>
                    <div className="flex items-baseline justify-between gap-3 mb-1.5">
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {campaign.name}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums shrink-0">
                        {metrics.progressPct}%
                      </span>
                    </div>
                    <ProgressBar value={metrics.progressPct} />
                    <p className="text-xs text-slate-500 mt-1">
                      {metrics.kolCount} KOL{metrics.kolCount === 1 ? "" : "s"} ·{" "}
                      {formatHkd(metrics.budgetHkd)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Sales campaigns"
          description="Pitches running against CRM clients."
          action={
            <Link
              to="/campaigns/sales"
              className="text-xs font-medium text-[#0066cc] hover:underline"
            >
              Open sales campaigns
            </Link>
          }
        >
          {activeSalesCampaigns.length === 0 ? (
            <p className="text-sm text-slate-500">No sales campaign is currently active.</p>
          ) : (
            <div className="space-y-4">
              {activeSalesCampaigns.map((campaign) => {
                const advanced = campaign.pool.filter(
                  (entry) => entry.stage !== "Target",
                ).length;
                return (
                  <div key={campaign.id}>
                    <div className="flex items-baseline justify-between gap-3 mb-1.5">
                      <span className="text-sm font-medium text-slate-900 truncate">
                        {campaign.name}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums shrink-0">
                        {advanced} of {campaign.pool.length} pitched
                      </span>
                    </div>
                    <ProgressBar value={salesProgress(campaign.pool.length, advanced)} />
                    <p className="text-xs text-slate-500 mt-1 truncate">
                      {campaign.productFocus} · {campaign.owner}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Link
          to="/campaigns/kol"
          className="flex items-center gap-3 bg-white rounded-xl border border-slate-200/80 px-5 py-4 hover:border-slate-300"
        >
          <Megaphone size={18} className="text-[#0066cc]" />
          <span className="text-sm font-medium text-slate-900">
            {activeKolCampaigns.length} KOL campaign
            {activeKolCampaigns.length === 1 ? "" : "s"} active
          </span>
        </Link>
        <Link
          to="/campaigns/sales"
          className="flex items-center gap-3 bg-white rounded-xl border border-slate-200/80 px-5 py-4 hover:border-slate-300"
        >
          <Briefcase size={18} className="text-[#0066cc]" />
          <span className="text-sm font-medium text-slate-900">
            {activeSalesCampaigns.length} sales campaign
            {activeSalesCampaigns.length === 1 ? "" : "s"} active
          </span>
        </Link>
        <Link
          to="/reports"
          className="flex items-center gap-3 bg-white rounded-xl border border-slate-200/80 px-5 py-4 hover:border-slate-300"
        >
          <TrendingUp size={18} className="text-[#0066cc]" />
          <span className="text-sm font-medium text-slate-900">Campaign performance reports</span>
        </Link>
      </div>
    </div>
  );
};

export default BusinessPulse;
