import campaignSeedData from "../../campaign-seeds.json";
import type {
  Campaign,
  PerformancePoint,
  PlatformShare,
} from "@/types";

export const CHART_COLORS = ["#8b5cf6", "#ec4899", "#ef4444", "#f59e0b"];

export const performanceData: PerformancePoint[] = [
  { name: "Jan", reach: 4000, engagement: 2400, conversions: 400 },
  { name: "Feb", reach: 3000, engagement: 1398, conversions: 350 },
  { name: "Mar", reach: 2000, engagement: 9800, conversions: 800 },
  { name: "Apr", reach: 2780, engagement: 3908, conversions: 500 },
  { name: "May", reach: 1890, engagement: 4800, conversions: 650 },
  { name: "Jun", reach: 2390, engagement: 3800, conversions: 450 },
  { name: "Jul", reach: 3490, engagement: 4300, conversions: 700 },
];

export const platformData: PlatformShare[] = [
  { name: "Instagram", value: 45 },
  { name: "TikTok", value: 35 },
  { name: "Xiaohongshu", value: 15 },
  { name: "YouTube", value: 5 },
];


/**
 * The campaign seed data lives in `campaign-seeds.json` at the repo root so
 * that both the app and the Vite config (which generates the static
 * link-preview pages) can read the same source without crossing a
 * TypeScript project boundary.
 */
export const seedCampaigns = campaignSeedData as Campaign[];

/**
 * Legacy alias — the campaigns list is now owned by `CampaignsContext`.
 * Kept so existing imports keep working.
 */
export const campaigns = seedCampaigns;

// Note: campaigns are now managed via CampaignsContext (see src/context/CampaignsContext.tsx)
