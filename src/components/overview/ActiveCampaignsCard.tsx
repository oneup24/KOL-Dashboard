import { Clock, DollarSign, Users } from "lucide-react";
import { Link } from "react-router-dom";
import ProgressBar from "@/components/shared/ProgressBar";
import SectionCard from "@/components/shared/SectionCard";
import StatusBadge from "@/components/shared/StatusBadge";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { campaignMetrics } from "@/utils/campaignMetrics";
import { formatHkd } from "@/utils/format";

const ActiveCampaignsCard = () => {
  const { campaigns } = useCampaigns();
  const { applications } = useApplications();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();
  return (
  <SectionCard
    title="Active Campaigns"
    action={
      <Link to="/campaigns" className="text-sm font-medium text-blue-600 hover:text-blue-700">
        View All
      </Link>
    }
    noPadding
  >
    <div className="divide-y divide-slate-100">
      {campaigns.slice(0, 4).map((campaign) => {
        const metrics = campaignMetrics(campaign, applications, settlements, adRows);
        return (
        <div
          key={campaign.id}
          className="p-4 sm:p-6 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 mb-1 flex-wrap">
              <h4 className="font-semibold text-slate-800 truncate">{campaign.name}</h4>
              <StatusBadge status={campaign.status} />
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-500 flex-wrap">
              <span className="flex items-center gap-1">
                <Users size={14} /> {metrics.kolCount} KOLs
              </span>
              <span className="flex items-center gap-1">
                <DollarSign size={14} /> {formatHkd(metrics.budgetHkd)}
              </span>
              <span className="flex items-center gap-1">
                <Clock size={14} /> Ends {campaign.endDate}
              </span>
            </div>
          </div>
          <div className="w-full sm:w-32 flex flex-col gap-1">
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Progress</span>
              <span>{metrics.progressPct}%</span>
            </div>
            <ProgressBar value={metrics.progressPct} />
          </div>
        </div>
        );
      })}
    </div>
  </SectionCard>
  );
};

export default ActiveCampaignsCard;
