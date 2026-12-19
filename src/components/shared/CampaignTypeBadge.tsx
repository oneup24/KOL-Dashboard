import type { Campaign, MarketingCampaignType } from "@/types";

/** The order the type pills and filter chips appear in. */
export const CAMPAIGN_TYPE_ORDER: MarketingCampaignType[] = [
  "kol",
  "pr",
  "offline",
  "media_buy",
];

/** Display label for each campaign type — the single lookup, never a replace(). */
export const CAMPAIGN_TYPE_LABELS: Record<MarketingCampaignType, string> = {
  kol: "KOL",
  pr: "PR",
  offline: "Offline",
  media_buy: "Media Buy",
};

const typeStyles: Record<MarketingCampaignType, string> = {
  kol: "bg-[#0066cc]/10 text-[#0066cc] border-[#0066cc]/20",
  pr: "bg-violet-50 text-violet-700 border-violet-200",
  offline: "bg-amber-50 text-amber-700 border-amber-200",
  media_buy: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

/** Campaigns created before M9 carry no campaignType — they read as KOL. */
export const campaignTypeOf = (
  campaign: Pick<Campaign, "campaignType">,
): MarketingCampaignType => campaign.campaignType ?? "kol";

interface CampaignTypeBadgeProps {
  type: MarketingCampaignType;
  className?: string;
}

const CampaignTypeBadge = ({ type, className = "" }: CampaignTypeBadgeProps) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border whitespace-nowrap ${typeStyles[type]} ${className}`}
  >
    {CAMPAIGN_TYPE_LABELS[type]}
  </span>
);

export default CampaignTypeBadge;
