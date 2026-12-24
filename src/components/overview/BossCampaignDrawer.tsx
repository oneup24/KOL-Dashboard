import { useEffect, useId, useMemo } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ExternalLink, X } from "lucide-react";
import CampaignTypeBadge, { campaignTypeOf } from "@/components/shared/CampaignTypeBadge";
import DepartmentBadge from "@/components/shared/DepartmentBadge";
import StatusBadge from "@/components/shared/StatusBadge";
import { useAdSpend } from "@/context/AdSpendContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { formatRoas, formatRoiPct } from "@/utils/adSpend";
import { campaignMetrics } from "@/utils/campaignMetrics";
import { formatDay, formatHkd, safeExternalUrl } from "@/utils/format";
import type { Campaign, SalesCampaign } from "@/types";

/** What the Boss Overview Details button opened — one campaign, two shapes. */
export type BossCampaignTarget =
  | { department: "Marketing"; campaign: Campaign }
  | { department: "Sales"; campaign: SalesCampaign };

interface BossCampaignDrawerProps {
  target: BossCampaignTarget;
  onClose: () => void;
}

/** Cost vs income, ROAS/Net ROI and the folder link for a Marketing & PR campaign. */
const MarketingBody = ({ campaign }: { campaign: Campaign }) => {
  const { applications } = useApplications();
  const { settlements } = useSettlements();
  const { adRows } = useAdSpend();
  const metrics = useMemo(
    () => campaignMetrics(campaign, applications, settlements, adRows),
    [campaign, applications, settlements, adRows],
  );
  const cost = metrics.actualSpendHkd;
  const income = metrics.revenueHkd;
  const hasCost = cost > 0;
  const filesUrl = safeExternalUrl(campaign.filesUrl);
  const platforms =
    campaign.platforms.length > 0 ? campaign.platforms.join(" · ") : campaign.platform;

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Cost (Actual Spend)
          </p>
          <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">
            {formatHkd(cost)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Budget {metrics.budgetHkd > 0 ? formatHkd(metrics.budgetHkd) : "not set"}
          </p>
        </div>
        <div className="rounded-xl border border-[#0066cc]/20 bg-[#0066cc]/5 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-[#0066cc] font-semibold">
            Income (Attributed Revenue)
          </p>
          <p className="text-xl font-bold text-[#0066cc] tabular-nums mt-0.5">
            {formatHkd(income)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Attributed to this campaign</p>
        </div>
      </div>

      {hasCost ? (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-slate-100 bg-white px-3 py-2">
            <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              ROAS
            </p>
            <p className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
              {formatRoas(income, cost)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-white px-3 py-2">
            <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Net ROI
            </p>
            <p className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
              {formatRoiPct(income, cost)}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          Add ad spend, KOL payouts or attributed revenue to this campaign to see its ROAS and Net ROI.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Manager
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5">
            {campaign.manager || "—"}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Region
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5">
            {campaign.region || "—"}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            End date
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5 tabular-nums">
            {formatDay(campaign.endDate)}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            KOLs
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5 tabular-nums">
            {metrics.kolCount}
            <span className="text-slate-400 font-normal"> / target {campaign.targetKolCount}</span>
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Platforms
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5">{platforms}</dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Campaign code
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5">
            {campaign.campaignCode || "—"}
          </dd>
        </div>
      </dl>

      {filesUrl ? (
        <a
          href={filesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 hover:border-slate-300"
        >
          <span className="flex items-center gap-2 min-w-0">
            <ExternalLink size={15} className="text-[#0066cc] shrink-0" />
            <span className="truncate">Related files / Drive folder</span>
          </span>
          <ArrowUpRight size={15} className="text-slate-400 shrink-0" />
        </a>
      ) : null}
    </>
  );
};

/** Expected vs actual revenue and pool stats for a Sales campaign. */
const SalesBody = ({ campaign }: { campaign: SalesCampaign }) => {
  let quoted = 0;
  let confirmed = 0;
  let quotedCount = 0;
  let confirmedCount = 0;
  for (const entry of campaign.pool) {
    if (entry.stage === "Quoted") {
      quoted += entry.quotedAmountHkd ?? 0;
      quotedCount += 1;
    }
    if (entry.stage === "Confirmed") {
      confirmed += entry.quotedAmountHkd ?? 0;
      confirmedCount += 1;
    }
  }
  const pitchDeckUrl = safeExternalUrl(campaign.pitchDeckUrl);

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-[#0066cc]/20 bg-[#0066cc]/5 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-[#0066cc] font-semibold">
            Expected Pipeline (Quoted)
          </p>
          <p className="text-xl font-bold text-[#0066cc] tabular-nums mt-0.5">
            {formatHkd(quoted)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {quotedCount} client{quotedCount === 1 ? "" : "s"} quoted
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="text-[11px] uppercase tracking-wider text-emerald-700 font-semibold">
            Actual Revenue (Confirmed)
          </p>
          <p className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">
            {formatHkd(confirmed)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {confirmedCount} client{confirmedCount === 1 ? "" : "s"} confirmed
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Owner
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5">
            {campaign.owner || "—"}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Pool
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5 tabular-nums">
            {campaign.pool.length} client{campaign.pool.length === 1 ? "" : "s"}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Product focus
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5">
            {campaign.productFocus || "—"}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
            Updated
          </dt>
          <dd className="text-sm text-slate-800 font-medium mt-0.5 tabular-nums">
            {formatDay(campaign.updatedAt)}
          </dd>
        </div>
      </dl>

      {pitchDeckUrl ? (
        <a
          href={pitchDeckUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-800 hover:border-slate-300"
        >
          <span className="flex items-center gap-2 min-w-0">
            <ExternalLink size={15} className="text-[#0066cc] shrink-0" />
            <span className="truncate">Pitch deck</span>
          </span>
          <ArrowUpRight size={15} className="text-slate-400 shrink-0" />
        </a>
      ) : null}
    </>
  );
};

/**
 * The slide-in portfolio brief for one campaign on the Boss Overview.
 *
 * Shows the money and the owner without leaving the screen, and links to the
 * full campaign screen when the boss wants to edit rather than review.
 */
const BossCampaignDrawer = ({ target, onClose }: BossCampaignDrawerProps) => {
  const titleId = useId();

  // Escape closes the drawer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const name = target.campaign.name;
  const status = target.campaign.status;
  const subtitle =
    target.department === "Marketing"
      ? target.campaign.productName || "Marketing campaign"
      : target.campaign.productFocus || "Sales campaign";
  const fullCampaignPath =
    target.department === "Marketing"
      ? "/campaigns/" + target.campaign.id
      : "/campaigns/sales";

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close campaign details"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative w-full sm:max-w-lg h-full bg-white shadow-2xl flex flex-col"
      >
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200/80">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <DepartmentBadge department={target.department} />
              {target.department === "Marketing" ? (
                <CampaignTypeBadge type={campaignTypeOf(target.campaign)} />
              ) : null}
              <StatusBadge status={status} />
            </div>
            <h2 id={titleId} className="text-lg font-semibold text-slate-900 mt-1 truncate">
              {name}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {target.department === "Marketing" ? (
            <MarketingBody campaign={target.campaign} />
          ) : (
            <SalesBody campaign={target.campaign} />
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/60 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
          >
            Close
          </button>
          <Link
            to={fullCampaignPath}
            onClick={onClose}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
          >
            Open Full Campaign <ArrowUpRight size={15} />
          </Link>
        </div>
      </aside>
    </div>
  );
};

export default BossCampaignDrawer;
