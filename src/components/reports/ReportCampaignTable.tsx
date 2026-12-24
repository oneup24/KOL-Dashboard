import { useMemo } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import PlatformBadge from "@/components/shared/PlatformBadge";
import SectionCard from "@/components/shared/SectionCard";
import StatusBadge from "@/components/shared/StatusBadge";
import ReportEmptyState from "@/components/reports/ReportEmptyState";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { formatRoiPct, formatRoas } from "@/utils/adSpend";
import { campaignMetrics, type CampaignMetrics } from "@/utils/campaignMetrics";
import { formatHkd } from "@/utils/format";
import type { Campaign } from "@/types";

interface CampaignRoiRow {
  campaign: Campaign;
  metrics: CampaignMetrics;
}

const roiOf = (row: CampaignRoiRow): number =>
  row.metrics.actualSpendHkd > 0
    ? (row.metrics.revenueHkd - row.metrics.actualSpendHkd) / row.metrics.actualSpendHkd
    : Number.NEGATIVE_INFINITY;

const ReportCampaignTable = () => {
  const { campaigns } = useCampaigns();
  const { applications } = useApplications();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();

  const rows = useMemo<CampaignRoiRow[]>(
    () =>
      campaigns
        .map((campaign) => ({
          campaign,
          metrics: campaignMetrics(campaign, applications, settlements, adRows),
        }))
        .sort((a, b) => {
          const roiDiff = roiOf(b) - roiOf(a);
          if (Number.isFinite(roiDiff) && roiDiff !== 0) return roiDiff;
          return b.metrics.revenueHkd - a.metrics.revenueHkd;
        }),
    [campaigns, applications, settlements, adRows],
  );

  return (
    <SectionCard
      title="Campaign ROI"
      description="Live spend, attributed revenue, ROAS and Net ROI by campaign."
      noPadding
    >
      {rows.length === 0 ? (
        <div className="p-6">
          <ReportEmptyState />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 uppercase text-xs tracking-wider">
              <tr>
                <th className="px-6 py-3 text-left font-semibold">Campaign</th>
                <th className="px-6 py-3 text-left font-semibold">Status</th>
                <th className="px-6 py-3 text-left font-semibold">Platform</th>
                <th className="px-6 py-3 text-right font-semibold">Spend</th>
                <th className="px-6 py-3 text-right font-semibold">Revenue</th>
                <th className="px-6 py-3 text-right font-semibold">ROAS</th>
                <th className="px-6 py-3 text-right font-semibold">Net ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ campaign, metrics }) => {
                const hasSpend = metrics.actualSpendHkd > 0;
                const profit = metrics.revenueHkd - metrics.actualSpendHkd;
                return (
                  <tr key={campaign.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-4 font-semibold text-slate-800">{campaign.name}</td>
                    <td className="px-6 py-4">
                      <StatusBadge status={campaign.status} />
                    </td>
                    <td className="px-6 py-4">
                      <PlatformBadge platform={campaign.platform} />
                    </td>
                    <td className="px-6 py-4 text-right text-slate-700 tabular-nums whitespace-nowrap">
                      {formatHkd(metrics.actualSpendHkd)}
                    </td>
                    <td className="px-6 py-4 text-right text-slate-700 tabular-nums whitespace-nowrap">
                      {formatHkd(metrics.revenueHkd)}
                    </td>
                    <td className="px-6 py-4 text-right text-slate-700 tabular-nums whitespace-nowrap">
                      {formatRoas(metrics.revenueHkd, metrics.actualSpendHkd)}
                    </td>
                    <td className="px-6 py-4 text-right whitespace-nowrap">
                      <span
                        className={
                          "inline-flex items-center gap-1 font-semibold tabular-nums " +
                          (!hasSpend
                            ? "text-slate-400"
                            : profit >= 0
                              ? "text-emerald-600"
                              : "text-rose-600")
                        }
                      >
                        {formatRoiPct(metrics.revenueHkd, metrics.actualSpendHkd)}
                        {hasSpend && profit !== 0 ? (
                          profit > 0 ? (
                            <ArrowUpRight size={14} />
                          ) : (
                            <ArrowDownRight size={14} />
                          )
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
};

export default ReportCampaignTable;
