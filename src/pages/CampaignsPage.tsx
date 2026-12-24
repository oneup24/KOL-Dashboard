import { useMemo, useState } from "react";
import { Megaphone, MessageSquare, TrendingUp } from "lucide-react";
import AdSpendRoasPanel from "@/components/campaigns/AdSpendRoasPanel";
import CampaignsTable from "@/components/campaigns/CampaignsTable";
import CampaignsToolbar, {
  type CampaignStatusFilter,
  type CampaignTypeFilter,
} from "@/components/campaigns/CampaignsToolbar";
import MessageTemplatesDialog from "@/components/applications/MessageTemplatesDialog";
import NewCampaignDialog from "@/components/campaigns/NewCampaignDialog";
import ShareCampaignDialog from "@/components/applications/ShareCampaignDialog";
import { campaignTypeOf } from "@/components/shared/CampaignTypeBadge";
import PageHeader from "@/components/shared/PageHeader";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { campaignMetrics, type CampaignMetrics } from "@/utils/campaignMetrics";
import type { Campaign } from "@/types";

type DialogMode =
  | { kind: "create" }
  | { kind: "edit"; campaign: Campaign }
  | null;

type PageTab = "campaigns" | "ad-spend";

const tabs: { id: PageTab; label: string; icon: typeof Megaphone }[] = [
  { id: "campaigns", label: "Campaigns", icon: Megaphone },
  { id: "ad-spend", label: "Ad Spend & ROAS", icon: TrendingUp },
];

/**
 * Marketing & PR — the creator-facing campaigns of every type, plus the
 * lightweight ad spend tracker that rolls up campaign and ad numbers into
 * one blended return.
 */
const CampaignsPage = () => {
  const { applications } = useApplications();
  const { campaigns } = useCampaigns();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();
  const [tab, setTab] = useState<PageTab>("campaigns");
  const [search, setSearch] = useState<string>("");
  const [status, setStatus] = useState<CampaignStatusFilter>("All");
  const [typeFilter, setTypeFilter] = useState<CampaignTypeFilter>("All");
  const [sharing, setSharing] = useState<Campaign | null>(null);
  const [dialog, setDialog] = useState<DialogMode>(null);
  /*
   * The outreach copy is the first thing a marketer needs, so its editor sits
   * on the campaigns landing page instead of three levels into a campaign.
   */
  const [templatesOpen, setTemplatesOpen] = useState(false);

  // Every campaign count, progress % and actual spend is computed from the
  // live applications, settlements and ad rows — never the stored kols/
  // progress snapshots on the campaign record.
  const metricsByCampaign = useMemo<Record<number, CampaignMetrics>>(() => {
    const map: Record<number, CampaignMetrics> = {};
    for (const campaign of campaigns) {
      map[campaign.id] = campaignMetrics(campaign, applications, settlements, adRows);
    }
    return map;
  }, [campaigns, applications, settlements, adRows]);

  const filtered = useMemo<Campaign[]>(() => {
    return campaigns.filter((c) => {
      const matchStatus = status === "All" || c.status === status;
      const matchType = typeFilter === "All" || campaignTypeOf(c) === typeFilter;
      const q = search.trim().toLowerCase();
      const matchSearch =
        q.length === 0 ||
        c.name.toLowerCase().includes(q) ||
        c.manager.toLowerCase().includes(q) ||
        c.platform.toLowerCase().includes(q);
      return matchStatus && matchType && matchSearch;
    });
  }, [campaigns, search, status, typeFilter]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Marketing & PR"
        description="Manage KOL, PR, offline and media-buy campaigns alongside ad spend & blended ROAS."
        actions={
          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
          >
            <MessageSquare size={14} /> Templates
          </button>
        }
      />

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Marketing & PR views">
        {tabs.map((entry) => {
          const Icon = entry.icon;
          const active = tab === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(entry.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${
                active
                  ? "bg-[#0066cc] text-white border-[#0066cc]"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
              }`}
            >
              <Icon size={16} />
              {entry.label}
            </button>
          );
        })}
      </div>

      {tab === "campaigns" ? (
        <>
          <CampaignsToolbar
            search={search}
            onSearchChange={setSearch}
            status={status}
            onStatusChange={setStatus}
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            onNewCampaign={() => setDialog({ kind: "create" })}
          />
          <CampaignsTable
            campaigns={filtered}
            metricsByCampaign={metricsByCampaign}
            onShare={setSharing}
            onEdit={(c) => setDialog({ kind: "edit", campaign: c })}
          />
        </>
      ) : (
        <AdSpendRoasPanel />
      )}
      {sharing ? (
        <ShareCampaignDialog campaign={sharing} onClose={() => setSharing(null)} />
      ) : null}
      <NewCampaignDialog mode={dialog} onClose={() => setDialog(null)} />
      {templatesOpen ? (
        <MessageTemplatesDialog onClose={() => setTemplatesOpen(false)} />
      ) : null}
    </div>
  );
};

export default CampaignsPage;
