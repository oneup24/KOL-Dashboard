import {
  Activity,
  Calendar as CalendarIcon,
  DollarSign,
  Inbox,
  Package,
  Settings2,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import type { KpiStat, NavSection } from "@/types";

export const kpiData: KpiStat[] = [
  {
    title: "Total Reach",
    value: "2.4M",
    change: "+12.5%",
    isPositive: true,
    icon: Users,
    color: "text-blue-500",
    bg: "bg-blue-100",
  },
  {
    title: "Engagement Rate",
    value: "4.8%",
    change: "+0.8%",
    isPositive: true,
    icon: Activity,
    color: "text-indigo-500",
    bg: "bg-indigo-100",
  },
  {
    title: "Campaign ROI",
    value: "320%",
    change: "-2.4%",
    isPositive: false,
    icon: TrendingUp,
    color: "text-emerald-500",
    bg: "bg-emerald-100",
  },
  {
    title: "Total Spend",
    value: "$45,200",
    change: "+5.1%",
    isPositive: true,
    icon: DollarSign,
    color: "text-rose-500",
    bg: "bg-rose-100",
  },
];

/**
 * The named UI iteration this build ships.
 *
 * Shown once, small, at the foot of the sidebar, so the founder can say
 * "the spacing on UI v1 was wrong" and know exactly which build they meant.
 */
export const UI_VERSION = { id: "UI v1", codename: "Executive Slate" } as const;

export const navItems = [
  { id: "overview" as const, name: "Overview", icon: Activity },
  { id: "campaigns" as const, name: "Campaigns", icon: CalendarIcon },
  { id: "applications" as const, name: "Applications", icon: Inbox },
  { id: "kols" as const, name: "CRM Directory", icon: Users },
  { id: "settlements" as const, name: "Settlements", icon: Wallet },
  { id: "commerce" as const, name: "Commerce", icon: Package },
  { id: "reports" as const, name: "Reports", icon: TrendingUp },
  { id: "settings" as const, name: "Settings", icon: Settings2 },
];

/**
 * The 3+1 architecture, as the sidebar groups it.
 *
 * Overview on its own, then the three pillars in the order the business runs
 * them, then the system pages. Ids rather than copies of the items, so a
 * label or icon is only ever defined once, in `navItems`.
 */
export const navSections: NavSection[] = [
  { id: "overview", label: "Overview", itemIds: ["overview"] },
  { id: "crm", label: "01 · CRM", itemIds: ["kols", "campaigns", "applications"] },
  { id: "commerce", label: "02 · Commerce", itemIds: ["commerce"] },
  { id: "finance", label: "03 · Finance", itemIds: ["settlements", "reports"] },
  { id: "system", label: "System", itemIds: ["settings"] },
];
