
import type { Campaign, Platform, PublicCampaign } from "@/types";

/**
 * The public view of a campaign — the only fields a KOL on a share link is
 * allowed to see.
 *
 * Two paths produce the same shape:
 *   - local mode: `toPublicCampaign()` projects the shared campaign model
 *   - Supabase mode: the `public-campaign` Edge Function returns exactly
 *     this set of keys over the wire, and nothing else
 *
 * A campaign field that is not on this list must never reach a public
 * page — that is the whole point of the list.
 */

/**
 * The fallback wording for the fee block, derived from the campaign's fee
 * model. It is computed here rather than sent over the wire so the
 * internal fee numbers never leave the database.
 */
const defaultFeeText = (campaign: Campaign): string => {
  switch (campaign.feeModel) {
    case "flat":
      return `Flat fee of HK$${campaign.feePerKol.toLocaleString("en-US")} per KOL`;
    case "commission":
      return `${campaign.commissionPct}% commission per sale`;
    case "flat_commission":
      return `Flat fee of HK$${campaign.feePerKol.toLocaleString("en-US")} plus ${campaign.commissionPct}% commission`;
    default:
      return "A special gift for every selected KOL";
  }
};

/**
 * Projects the internal campaign record down to its public view.
 *
 * Used by the local mode (no Supabase project configured), where the
 * public page reads the shared campaign model directly.
 */
export const toPublicCampaign = (campaign: Campaign): PublicCampaign => ({
  id: String(campaign.id),
  slug: campaign.slug,
  name: campaign.name,
  status: campaign.status,
  productName: campaign.productName,
  productUrl: campaign.productUrl,
  productImage: campaign.productImage,
  productDescription: campaign.productDescription,
  campaignBrief: campaign.campaignBrief,
  requirements: campaign.requirements,
  deliverables: campaign.deliverables,
  platforms: campaign.platforms.length > 0 ? campaign.platforms : [campaign.platform],
  variants: campaign.variants,
  mandatoryTags: campaign.mandatoryTags,
  mandatoryMentions: campaign.mandatoryMentions,
  disclosureText: campaign.disclosureText,
  feeDisplayEnabled: campaign.feeDisplayEnabled,
  feeDisplayText: campaign.feeDisplayEnabled
    ? campaign.feeDisplayText.trim() || defaultFeeText(campaign)
    : "",
  applicationDeadline: campaign.applicationDeadline || campaign.endDate,
  postStartDate: campaign.postStartDate,
  postEndDate: campaign.postEndDate,
  storeIds: campaign.storeIds,
  customQuestions: campaign.customQuestions,
  region: campaign.region,
});

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Every platform the app knows about — the wire payload is filtered to these. */
const KNOWN_PLATFORMS: Platform[] = [
  "Instagram",
  "Facebook",
  "Threads",
  "TikTok",
  "Xiaohongshu",
  "YouTube",
];

/** The platform list from the wire, filtered to the platforms we know. */
const asPlatformArray = (value: unknown): Platform[] =>
  asStringArray(value).filter((item): item is Platform =>
    (KNOWN_PLATFORMS as string[]).includes(item),
  );

const asObjectArray = <T,>(value: unknown): T[] =>
  Array.isArray(value) ? (value.filter((item) => typeof item === "object" && item !== null) as T[]) : [];

/**
 * Parses the sanitised payload returned by the `public-campaign` Edge
 * Function.
 *
 * The function only ever sends the public fields, so the parser reads
 * exactly those and ignores anything else — a field that is not on the
 * list cannot reach the page even if the server were to send it.
 */
export const parsePublicCampaign = (payload: unknown): PublicCampaign | null => {
  if (!payload || typeof payload !== "object") return null;
  const raw = payload as Record<string, unknown>;
  if (typeof raw.slug !== "string" || typeof raw.name !== "string") return null;

  const feeDisplayEnabled = raw.feeDisplayEnabled === true;

  return {
    id: asString(raw.id),
    slug: raw.slug,
    name: raw.name,
    // The endpoint only ever serves campaigns that are open, so the
    // status is a client-side fact rather than a field from the server.
    status: "Active",
    productName: asString(raw.productName),
    productUrl: asString(raw.productUrl),
    productImage: asString(raw.productImage),
    productDescription: asString(raw.productDescription),
    campaignBrief: asString(raw.campaignBrief),
    requirements: asStringArray(raw.requirements),
    deliverables: asObjectArray(raw.deliverables),
    platforms: asPlatformArray(raw.platforms),
    variants: asObjectArray(raw.variants),
    mandatoryTags: asStringArray(raw.mandatoryTags),
    mandatoryMentions: asStringArray(raw.mandatoryMentions),
    disclosureText: asString(raw.disclosureText),
    feeDisplayEnabled,
    // Only sent when the fee is on display; absent means "no fee wording".
    feeDisplayText: feeDisplayEnabled ? asString(raw.feeDisplayText) : "",
    applicationDeadline: asString(raw.applicationDeadline),
    postStartDate: asString(raw.postStartDate),
    postEndDate: asString(raw.postEndDate),
    storeIds: asStringArray(raw.storeIds),
    customQuestions: asObjectArray(raw.customQuestions),
    // Only present if a future server payload includes it; the current
    // public-campaign function does not send brandName, so pages fall back
    // to the neutral "LegionOne" brand.
    brandName: asString(raw.brandName).trim() || undefined,
  };
};
