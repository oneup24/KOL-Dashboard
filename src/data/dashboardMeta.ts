import {
  Activity,
  Briefcase,
  Building2,
  Inbox,
  Megaphone,
  Package,
  Settings2,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
} from "lucide-react";
import type { NavItem, NavSection } from "@/types";

/**
 * The named UI iteration this build ships.
 *
 * Shown once, small, at the foot of the sidebar, so the founder can say
 * "the spacing on UI v1 was wrong" and know exactly which build they meant.
 */
export const UI_VERSION = { id: "UI v4", codename: "Portfolio & PR Hub" } as const;

/**
 * Every screen the sidebar reaches.
 *
 * The route lives on the item, not beside the id: the CRM and campaign
 * sub-sections sit under their own paths, so a sub-section is a real screen
 * with its own tailored layout rather than a tab inside another page.
 */
export const navItems: NavItem[] = [
  { id: "overview", name: "Boss Overview", icon: Activity, path: "/overview" },

  { id: "inbox", name: "Document Inbox", icon: Inbox, path: "/inbox" },
  { id: "crm-clients", name: "Clients", icon: Building2, path: "/crm/clients" },
  { id: "crm-suppliers", name: "Suppliers", icon: Package, path: "/crm/suppliers" },
  { id: "crm-kols", name: "KOLs", icon: Users, path: "/crm/kols" },
  { id: "crm-staff", name: "Staff", icon: UserCog, path: "/crm/staff" },

  { id: "campaigns-kol", name: "Marketing & PR", icon: Megaphone, path: "/campaigns/kol" },
  { id: "campaigns-sales", name: "Sales Campaigns", icon: Briefcase, path: "/campaigns/sales" },
  {
    id: "campaigns-supplier",
    name: "Supplier Seasonal",
    icon: Package,
    path: "/campaigns/supplier",
    badge: "Soon",
    comingSoon: true,
  },
  {
    id: "campaigns-hr",
    name: "HR Hiring",
    icon: UserCog,
    path: "/campaigns/hr",
    badge: "Soon",
    comingSoon: true,
  },

  { id: "commerce", name: "Commerce", icon: Package, path: "/commerce" },
  { id: "settlements", name: "Settlements", icon: Wallet, path: "/settlements" },
  { id: "reports", name: "Reports", icon: TrendingUp, path: "/reports" },
  { id: "settings", name: "Settings", icon: Settings2, path: "/settings" },
];

/**
 * The 3+1 architecture, as the sidebar groups it.
 *
 * Overview on its own, then CRM and Campaigns, then the three pillars, then
 * the system pages. Ids rather than copies of the items, so a label or icon
 * is only ever defined once, in `navItems`.
 */
export const navSections: NavSection[] = [
  { id: "overview", label: "Overview", itemIds: ["overview"] },
  { id: "crm", label: "01 · CRM", itemIds: ["inbox", "crm-clients", "crm-suppliers", "crm-kols", "crm-staff"] },
  {
    id: "campaigns",
    label: "Campaigns",
    itemIds: ["campaigns-kol", "campaigns-sales", "campaigns-supplier", "campaigns-hr"],
  },
  { id: "commerce", label: "02 · Commerce", itemIds: ["commerce"] },
  { id: "finance", label: "03 · Finance", itemIds: ["settlements", "reports"] },
  { id: "system", label: "System", itemIds: ["settings"] },
];
