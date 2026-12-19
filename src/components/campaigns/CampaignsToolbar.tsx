import { Plus, Search } from "lucide-react";
import {
  CAMPAIGN_TYPE_LABELS,
  CAMPAIGN_TYPE_ORDER,
} from "@/components/shared/CampaignTypeBadge";
import type { CampaignStatus, MarketingCampaignType } from "@/types";

export type CampaignStatusFilter = "All" | CampaignStatus;
export type CampaignTypeFilter = "All" | MarketingCampaignType;

interface CampaignsToolbarProps {
  search: string;
  onSearchChange: (v: string) => void;
  status: CampaignStatusFilter;
  onStatusChange: (s: CampaignStatusFilter) => void;
  typeFilter: CampaignTypeFilter;
  onTypeFilterChange: (t: CampaignTypeFilter) => void;
  onNewCampaign: () => void;
}

const statuses: CampaignStatusFilter[] = ["All", "Active", "Planning", "Completed", "Draft"];
const typeFilters: CampaignTypeFilter[] = ["All", ...CAMPAIGN_TYPE_ORDER];

const CampaignsToolbar = ({
  search,
  onSearchChange,
  status,
  onStatusChange,
  typeFilter,
  onTypeFilterChange,
  onNewCampaign,
}: CampaignsToolbarProps) => (
  <div className="flex flex-col gap-4 mb-4">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="relative w-full sm:max-w-sm">
        <Search
          size={18}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search campaigns by name or manager..."
          aria-label="Search campaigns by name or manager"
          className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none transition"
        />
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onNewCampaign}
          className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
        >
          <Plus size={16} /> New Campaign
        </button>
      </div>
    </div>

    <div className="flex flex-wrap items-center gap-2">
      {statuses.map((s) => {
        const isActive = status === s;
        return (
          <button
            key={s}
            type="button"
            onClick={() => onStatusChange(s)}
            aria-pressed={isActive}
            className={`px-3 py-1.5 text-sm font-medium rounded-full border transition-colors ${
              isActive
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {s}
          </button>
        );
      })}
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
        Type
      </span>
      {typeFilters.map((type) => {
        const isActive = typeFilter === type;
        return (
          <button
            key={type}
            type="button"
            onClick={() => onTypeFilterChange(type)}
            aria-pressed={isActive}
            className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
              isActive
                ? "bg-[#0066cc] text-white border-[#0066cc]"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {type === "All" ? "All" : CAMPAIGN_TYPE_LABELS[type]}
          </button>
        );
      })}
    </div>
  </div>
);

export default CampaignsToolbar;
