import type {
  Application,
  ApplicationStatus,
  Campaign,
  MarketingAdRow,
  SettlementRecord,
} from "@/types";
import { adSpendTotals, leafAdRows } from "@/utils/adSpend";

/**
 * Live campaign rollups derived from the source records.
 *
 * The campaign record still carries legacy kols / progress fields from older
 * imports, but every screen now reads these helpers so the number on screen
 * always matches the applications, ad rows and ledger underneath it.
 */

export const APPROVED_APPLICATION_STATUSES: ApplicationStatus[] = [
  "Approved",
  "Product Ready",
  "Picked Up",
  "Brief Sent",
  "Content Live",
  "Completed",
];

export interface CampaignMetrics {
  /** Every application for the campaign — the KOL count shown on the list. */
  kolCount: number;
  /** Applications still in the pipeline (everything except Rejected). */
  activeApplications: number;
  /** Applications at Approved or later. */
  approvedCount: number;
  /** Content Live or Completed. */
  completedCount: number;
  /** Non-rejected applications as a percentage of the KOL target, capped at 100. */
  progressPct: number;
  /** Parsed campaign budget in HKD. */
  budgetHkd: number;
  /** Spend from leaf ad rows referencing this campaign. */
  linkedAdSpendHkd: number;
  /** Attributed revenue from those same leaf ad rows. */
  linkedAdRevenueHkd: number;
  /** Non-draft KOL payout settlements referencing this campaign. */
  linkedPayoutHkd: number;
  /** Manual actual spend entered on the campaign form. */
  manualSpendHkd: number;
  /** Real actual spend: linked ad rows + linked payouts + manual actual spend. */
  actualSpendHkd: number;
  /** Campaign revenue: stored attributed revenue + linked ad revenue. */
  revenueHkd: number;
  /** Actual spend as a percentage of the parsed budget. */
  budgetUsedPct: number;
  linkedAdRowCount: number;
  linkedPayoutCount: number;
}

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");

/** True when a token appears as a standalone word (so "SUM" never hits "Summer"). */
const hasStandaloneToken = (haystack: string, token: string): boolean => {
  const needle = token.trim().toLowerCase();
  if (!needle) return false;
  const pattern = new RegExp(
    "(^|[^a-z0-9])" + escapeRegExp(needle) + "([^a-z0-9]|$)",
  );
  return pattern.test(haystack.toLowerCase());
};

/**
 * Whether free text (an ad row label, a payout description) references a
 * campaign by name, campaign code or slug.
 *
 * Ad rows and settlements have no campaign id column, so the campaign name /
 * code / slug written in the row is the link. Name and slug use a substring
 * match; the short campaign code requires a word boundary to avoid false hits.
 */
export const textMatchesCampaign = (text: string, campaign: Campaign): boolean => {
  if (!text.trim()) return false;
  const lower = text.toLowerCase();
  const name = campaign.name.trim().toLowerCase();
  if (name.length >= 4 && lower.includes(name)) return true;
  const code = (campaign.campaignCode ?? "").trim();
  if (code.length >= 2 && hasStandaloneToken(lower, code)) return true;
  const slug = (campaign.slug ?? "").trim();
  if (slug.length >= 4 && lower.includes(slug.toLowerCase())) return true;
  return false;
};

/** Leaf ad rows that reference the campaign. */
export const linkedAdRowsForCampaign = (
  campaign: Campaign,
  adRows: MarketingAdRow[],
): MarketingAdRow[] =>
  leafAdRows(adRows).filter((row) =>
    textMatchesCampaign(
      [row.label, row.channel, row.notes ?? ""].join(" "),
      campaign,
    ),
  );

/**
 * Non-draft KOL payout settlements that reference the campaign — either
 * through an application id belonging to the campaign, the campaign id, or a
 * campaign name/code/slug in the reference or description.
 */
export const linkedPayoutsForCampaign = (
  campaign: Campaign,
  applications: Application[],
  settlements: SettlementRecord[],
): SettlementRecord[] => {
  const applicationIds = new Set(
    applications
      .filter((application) => application.campaignId === campaign.id)
      .map((application) => application.id.trim().toLowerCase()),
  );
  return settlements.filter((record) => {
    if (record.category !== "kol_payout") return false;
    if (record.status === "draft") return false;
    if (record.direction !== "out") return false;
    if (!(record.amountHkd > 0)) return false;
    const reference = (record.referenceId ?? "").trim();
    if (reference) {
      if (applicationIds.has(reference.toLowerCase())) return true;
      if (reference === String(campaign.id)) return true;
      if (textMatchesCampaign(reference, campaign)) return true;
    }
    return textMatchesCampaign(
      [record.description ?? "", record.notes ?? "", record.entityName ?? ""].join(" "),
      campaign,
    );
  });
};

/**
 * Progress toward the campaign's KOL target: non-rejected applications over
 * targetKolCount, rounded and capped at 100%. Shared by the campaign list,
 * the detail header and the funnel strip so those three never disagree.
 */
export const campaignProgressPct = (
  campaign: Pick<Campaign, "targetKolCount">,
  applications: Application[],
): number => {
  const target = Math.max(1, campaign.targetKolCount);
  const active = applications.filter((a) => a.status !== "Rejected").length;
  return Math.min(100, Math.round((active / target) * 100));
};

/** Parses the campaign budget label (e.g. "HK$10,000") into a number. */
export const parseBudgetHkd = (
  campaign: Pick<Campaign, "budget" | "totalBudget">,
): number => {
  const raw = (campaign.budget ?? "").replace(/,/g, "");
  const match = /(-?\d+(?:\.\d+)?)/.exec(raw);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    if (Number.isFinite(parsed) && parsed === 0 && !(campaign.totalBudget > 0)) return 0;
  }
  return Number.isFinite(campaign.totalBudget) && campaign.totalBudget > 0
    ? campaign.totalBudget
    : 0;
};

export const campaignMetrics = (
  campaign: Campaign,
  applications: Application[],
  settlements: SettlementRecord[],
  adRows: MarketingAdRow[],
): CampaignMetrics => {
  const campaignApps = applications.filter((a) => a.campaignId === campaign.id);
  const activeApplications = campaignApps.filter((a) => a.status !== "Rejected").length;
  const approvedCount = campaignApps.filter((a) =>
    APPROVED_APPLICATION_STATUSES.includes(a.status),
  ).length;
  const completedCount = campaignApps.filter(
    (a) => a.status === "Completed" || a.status === "Content Live",
  ).length;
  const progressPct = campaignProgressPct(campaign, campaignApps);

  const linkedAdRows = linkedAdRowsForCampaign(campaign, adRows);
  const linkedAdSpendHkd = linkedAdRows.reduce((sum, row) => sum + row.spendHkd, 0);
  const linkedAdRevenueHkd = linkedAdRows.reduce((sum, row) => sum + row.revenueHkd, 0);
  const linkedPayouts = linkedPayoutsForCampaign(campaign, applications, settlements);
  const linkedPayoutHkd = linkedPayouts.reduce((sum, record) => sum + record.amountHkd, 0);
  const manualSpendHkd =
    typeof campaign.actualSpendHkd === "number" &&
    Number.isFinite(campaign.actualSpendHkd) &&
    campaign.actualSpendHkd > 0
      ? campaign.actualSpendHkd
      : 0;
  const actualSpendHkd = linkedAdSpendHkd + linkedPayoutHkd + manualSpendHkd;
  const storedRevenue =
    typeof campaign.revenueHkd === "number" && Number.isFinite(campaign.revenueHkd)
      ? campaign.revenueHkd
      : 0;
  const revenueHkd = storedRevenue + linkedAdRevenueHkd;
  const budgetHkd = parseBudgetHkd(campaign);
  const budgetUsedPct =
    budgetHkd > 0 ? Math.round((actualSpendHkd / budgetHkd) * 1000) / 10 : 0;

  return {
    kolCount: campaignApps.length,
    activeApplications,
    approvedCount,
    completedCount,
    progressPct,
    budgetHkd,
    linkedAdSpendHkd,
    linkedAdRevenueHkd,
    linkedPayoutHkd,
    manualSpendHkd,
    actualSpendHkd,
    revenueHkd,
    budgetUsedPct,
    linkedAdRowCount: linkedAdRows.length,
    linkedPayoutCount: linkedPayouts.length,
  };
};

export interface MarketingTotals {
  /** All leaf ad rows. */
  adSpendHkd: number;
  adRevenueHkd: number;
  /** Every non-draft KOL payout in the ledger. */
  kolPayoutHkd: number;
  /** Manual actual spend entered on campaign records. */
  campaignManualSpendHkd: number;
  /** Stored attributed revenue on campaign records. */
  campaignRevenueHkd: number;
  /** Marketing spend: leaf ad rows + non-draft KOL payouts + manual campaign actuals. */
  spendHkd: number;
  /** Marketing revenue: leaf ad revenue + stored campaign attributed revenue. */
  revenueHkd: number;
}

/** Workspace-wide marketing totals shared by Reports, Ad Spend and Boss Overview. */
export const workspaceMarketingTotals = (
  campaigns: Campaign[],
  adRows: MarketingAdRow[],
  settlements: SettlementRecord[],
): MarketingTotals => {
  const ad = adSpendTotals(adRows);
  const kolPayoutHkd = settlements
    .filter(
      (record) =>
        record.category === "kol_payout" &&
        record.status !== "draft" &&
        record.direction === "out" &&
        record.amountHkd > 0,
    )
    .reduce((sum, record) => sum + record.amountHkd, 0);
  let campaignManualSpendHkd = 0;
  let campaignRevenueHkd = 0;
  for (const campaign of campaigns) {
    if (
      typeof campaign.actualSpendHkd === "number" &&
      Number.isFinite(campaign.actualSpendHkd) &&
      campaign.actualSpendHkd > 0
    ) {
      campaignManualSpendHkd += campaign.actualSpendHkd;
    }
    if (typeof campaign.revenueHkd === "number" && Number.isFinite(campaign.revenueHkd)) {
      campaignRevenueHkd += campaign.revenueHkd;
    }
  }
  return {
    adSpendHkd: ad.spendHkd,
    adRevenueHkd: ad.revenueHkd,
    kolPayoutHkd,
    campaignManualSpendHkd,
    campaignRevenueHkd,
    spendHkd: ad.spendHkd + kolPayoutHkd + campaignManualSpendHkd,
    revenueHkd: ad.revenueHkd + campaignRevenueHkd,
  };
};

/** True when the workspace has any live records the reports can draw on. */
export const hasReportData = (
  campaigns: Campaign[],
  adRows: MarketingAdRow[],
  settlements: SettlementRecord[],
): boolean =>
  campaigns.length > 0 ||
  adRows.length > 0 ||
  settlements.some((record) => record.status !== "draft");
