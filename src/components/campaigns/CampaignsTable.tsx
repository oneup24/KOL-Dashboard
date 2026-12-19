import { Clock, DollarSign, ExternalLink, Eye, Share2, Users } from "lucide-react";
import { Link } from "react-router-dom";
import CampaignTypeBadge, { campaignTypeOf } from "@/components/shared/CampaignTypeBadge";
import ProgressBar from "@/components/shared/ProgressBar";
import PlatformBadge from "@/components/shared/PlatformBadge";
import SectionCard from "@/components/shared/SectionCard";
import StatusBadge from "@/components/shared/StatusBadge";
import EmptyState from "@/components/shared/EmptyState";
import CampaignRowActions from "@/components/campaigns/CampaignRowActions";
import { Calendar as CalendarIcon } from "lucide-react";
import { formatHkd, safeExternalUrl } from "@/utils/format";
import type { Campaign } from "@/types";

interface CampaignsTableProps {
  campaigns: Campaign[];
  applicationCounts: Record<number, number>;
  onShare: (campaign: Campaign) => void;
  onEdit: (campaign: Campaign) => void;
}

const CampaignsTable = ({ campaigns, applicationCounts, onShare, onEdit }: CampaignsTableProps) => {
  if (campaigns.length === 0) {
    return (
      <SectionCard>
        <EmptyState
          icon={CalendarIcon}
          title="No campaigns found"
          description="Try adjusting your filters or create a new campaign to get started."
        />
      </SectionCard>
    );
  }

  return (
    <SectionCard noPadding>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-500 uppercase text-xs tracking-wider">
            <tr>
              <th className="px-6 py-3 text-left font-semibold">Campaign</th>
              <th className="px-6 py-3 text-left font-semibold">Type</th>
              <th className="px-6 py-3 text-left font-semibold">Status</th>
              <th className="px-6 py-3 text-left font-semibold">Platform</th>
              <th className="px-6 py-3 text-left font-semibold">KOLs</th>
              <th className="px-6 py-3 text-left font-semibold">Budget / Actual</th>
              <th className="px-6 py-3 text-left font-semibold w-48">Progress</th>
              <th className="px-6 py-3 text-left font-semibold">End Date</th>
              <th className="px-6 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {campaigns.map((c) => {
              const apps = applicationCounts[c.id] ?? 0;
              const actualSpend = c.actualSpendHkd ?? 0;
              const filesUrl = safeExternalUrl(c.filesUrl);
              return (
                <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <span>{c.name}</span>
                      {filesUrl ? (
                        <a
                          href={filesUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open related files"
                          aria-label={`Open related files for ${c.name}`}
                          className="text-slate-400 hover:text-[#0066cc] shrink-0"
                        >
                          <ExternalLink size={13} />
                        </a>
                      ) : null}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                      <span>
                        {c.manager || "—"} • {c.region || "—"}
                      </span>
                      {apps > 0 ? (
                        <span className="inline-flex items-center gap-1 text-violet-600 font-medium">
                          · {apps} application{apps === 1 ? "" : "s"}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <CampaignTypeBadge type={campaignTypeOf(c)} />
                  </td>
                  <td className="px-6 py-4">
                    <StatusBadge status={c.status} />
                  </td>
                  <td className="px-6 py-4">
                    <PlatformBadge platform={c.platform} />
                  </td>
                  <td className="px-6 py-4 text-slate-700">
                    <span className="inline-flex items-center gap-1">
                      <Users size={14} className="text-slate-400" /> {c.kols}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-slate-700">
                    {actualSpend > 0 ? (
                      <div>
                        <span className="inline-flex items-center gap-1 font-medium text-slate-900 tabular-nums">
                          <DollarSign size={14} className="text-slate-400" />
                          {formatHkd(actualSpend)}
                        </span>
                        <span className="block text-xs text-slate-400 mt-0.5 pl-5">
                          Budget {c.budget || "—"}
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <DollarSign size={14} className="text-slate-400" /> {c.budget || "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <ProgressBar value={c.progress} className="flex-1" />
                      <span className="text-xs font-medium text-slate-600 w-9 text-right">
                        {c.progress}%
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-slate-600 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={14} className="text-slate-400" /> {c.endDate}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="inline-flex items-center gap-1">
                      <Link
                        to={`/campaigns/${c.id}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                      >
                        <Eye size={14} /> View
                      </Link>
                      <button
                        type="button"
                        onClick={() => onShare(c)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                      >
                        <Share2 size={14} /> Share
                      </button>
                      <CampaignRowActions campaign={c} onEdit={onEdit} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
};

export default CampaignsTable;
