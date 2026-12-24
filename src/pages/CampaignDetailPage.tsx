import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  LayoutGrid,
  List,
  MessageSquare,
  Target,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import MessageTemplatesDialog from "@/components/applications/MessageTemplatesDialog";
import CampaignAlertBar from "@/components/campaigns/CampaignAlertBar";
import CampaignBoard from "@/components/campaigns/CampaignBoard";
import CampaignCockpitTable from "@/components/campaigns/CampaignCockpitTable";
import CampaignFunnelStrip from "@/components/campaigns/CampaignFunnelStrip";
import InviteKolDialog from "@/components/campaigns/InviteKolDialog";
import PageHeader from "@/components/shared/PageHeader";
import ProgressBar from "@/components/shared/ProgressBar";
import SectionCard from "@/components/shared/SectionCard";
import StatCard from "@/components/shared/StatCard";
import StatusBadge from "@/components/shared/StatusBadge";
import EmptyState from "@/components/shared/EmptyState";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { campaignMetrics } from "@/utils/campaignMetrics";
import { formatHkd } from "@/utils/format";
import type { KpiStat } from "@/types";

const CampaignDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const { getById } = useCampaigns();
  const { applications } = useApplications();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  /*
   * Daily work starts on the flat list: every participant with their actions
   * on the row. The board is one click away for a stage overview.
   */
  const [view, setView] = useState<"table" | "board">("table");

  const campaignId = Number(id);
  const campaign = Number.isFinite(campaignId) ? getById(campaignId) : undefined;

  const applicationsForCampaign = useMemo(
    () => (campaign ? applications.filter((a) => a.campaignId === campaign.id) : []),
    [applications, campaign],
  );

  const metrics = useMemo(
    () =>
      campaign
        ? campaignMetrics(campaign, applications, settlements, adRows)
        : null,
    [campaign, applications, settlements, adRows],
  );

  if (!campaign || !metrics) {
    return (
      <SectionCard>
        <EmptyState
          icon={Target}
          title="Campaign not found"
          description="This campaign may have been deleted. Head back to the campaigns list to pick another one."
          action={
            <Link
              to="/campaigns"
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
            >
              <ArrowLeft size={16} /> Back to campaigns
            </Link>
          }
        />
      </SectionCard>
    );
  }

  const target = Math.max(1, campaign.targetKolCount);
  const approved = metrics.approvedCount;
  const live = metrics.completedCount;

  const stats: KpiStat[] = [
    {
      title: "Applications",
      value: String(metrics.kolCount),
      change: `${applicationsForCampaign.filter((a) => a.status === "New").length} new`,
      isPositive: true,
      icon: Users,
      color: "text-blue-500",
      bg: "bg-blue-100",
    },
    {
      title: "Approved",
      value: String(approved),
      change: `${Math.round((approved / target) * 100)}% of target`,
      isPositive: true,
      icon: CheckCircle2,
      color: "text-emerald-500",
      bg: "bg-emerald-100",
    },
    {
      title: "Content live",
      value: String(live),
      change: `${Math.round((live / target) * 100)}% of target`,
      isPositive: true,
      icon: TrendingUp,
      color: "text-violet-500",
      bg: "bg-violet-100",
    },
    {
      title: "Target KOLs",
      value: String(campaign.targetKolCount),
      change: campaign.campaignCode,
      isPositive: true,
      icon: Target,
      color: "text-amber-500",
      bg: "bg-amber-100",
    },
  ];

  return (
    <div className="space-y-6">
      <Link
        to="/campaigns"
        className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft size={14} /> All campaigns
      </Link>

      <PageHeader
        title={campaign.name}
        description={`${campaign.productName} · ${campaign.manager || "Unassigned"} · ${campaign.region}`}
        actions={
          <>
            <StatusBadge status={campaign.status} />
            <span
              className="inline-flex items-center rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 tabular-nums"
              title="Progress toward the KOL target"
            >
              {metrics.progressPct}% complete
            </span>
            <button
              type="button"
              onClick={() => setInviteOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
            >
              <UserPlus size={14} /> Invite KOLs
            </button>
            <button
              type="button"
              onClick={() => setTemplatesOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              <MessageSquare size={14} /> Templates
            </button>
            <a
              href={`#/c/${campaign.slug}`}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Public page <ExternalLink size={14} />
            </a>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((stat) => (
          <StatCard key={stat.title} {...stat} />
        ))}
      </div>

      <SectionCard
        title="Budget vs Actual"
        description="Actual spend combines linked ad rows, non-draft KOL payouts and any manual actual spend recorded on the campaign."
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatHkd(metrics.actualSpendHkd)}
            <span className="text-base font-medium text-slate-400"> / {formatHkd(metrics.budgetHkd)}</span>
          </p>
          <p className="text-sm font-medium text-slate-600 tabular-nums">
            {metrics.budgetHkd > 0
              ? `${metrics.budgetUsedPct}% of budget used`
              : "No budget set"}
          </p>
        </div>
        <ProgressBar value={metrics.budgetUsedPct} className="mt-3" />
        <dl className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
            <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Ad rows
            </dt>
            <dd className="font-semibold text-slate-800 tabular-nums mt-0.5">
              {formatHkd(metrics.linkedAdSpendHkd)}
            </dd>
            <dd className="text-[11px] text-slate-400">
              {metrics.linkedAdRowCount} linked row{metrics.linkedAdRowCount === 1 ? "" : "s"}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
            <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              KOL payouts
            </dt>
            <dd className="font-semibold text-slate-800 tabular-nums mt-0.5">
              {formatHkd(metrics.linkedPayoutHkd)}
            </dd>
            <dd className="text-[11px] text-slate-400">
              {metrics.linkedPayoutCount} non-draft payout{metrics.linkedPayoutCount === 1 ? "" : "s"}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
            <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Manual actual spend
            </dt>
            <dd className="font-semibold text-slate-800 tabular-nums mt-0.5">
              {formatHkd(metrics.manualSpendHkd)}
            </dd>
          </div>
        </dl>
      </SectionCard>

      <CampaignAlertBar campaign={campaign} applications={applicationsForCampaign} />

      <CampaignFunnelStrip campaign={campaign} applications={applicationsForCampaign} />

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-lg font-bold text-slate-800">Pipeline</h3>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setView("table")}
              aria-pressed={view === "table"}
              className={
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors " +
                (view === "table"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-50")
              }
            >
              <List size={13} /> Cockpit Table
            </button>
            <button
              type="button"
              onClick={() => setView("board")}
              aria-pressed={view === "board"}
              className={
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors " +
                (view === "board"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-50")
              }
            >
              <LayoutGrid size={13} /> Pipeline Board
            </button>
          </div>
        </div>

        {view === "table" ? (
          <CampaignCockpitTable campaign={campaign} />
        ) : (
          <>
            <p className="text-xs text-slate-500 mb-2">Scroll sideways to see every stage</p>
            <CampaignBoard campaign={campaign} />
          </>
        )}
      </div>

      {inviteOpen ? (
        <InviteKolDialog campaignId={campaign.id} onClose={() => setInviteOpen(false)} />
      ) : null}
      {templatesOpen ? <MessageTemplatesDialog onClose={() => setTemplatesOpen(false)} /> : null}
    </div>
  );
};

export default CampaignDetailPage;
