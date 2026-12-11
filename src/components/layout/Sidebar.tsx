import { useMemo } from "react";
import { NavLink } from "react-router-dom";
import { X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import type { NavItem, NavSection } from "@/types";

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  navItems: NavItem[];
  navSections: NavSection[];
  /** Shown in the footer pill, e.g. "UI v2 · Ramp Clarity". */
  uiVersion: string;
}

/**
 * The dashboard navigation.
 *
 * Entries are grouped by the 3+1 architecture — Overview, CRM, Campaigns,
 * Commerce, Finance, then the system pages — so the operator always knows
 * which pillar a screen belongs to. Every entry here navigates; there are no
 * decorative buttons, and the iteration the build belongs to is named at the
 * foot so feedback can be pinned to a version.
 *
 * The active entry is Action Blue rather than obsidian: obsidian is kept
 * for the Ultimate PA control alone, so the one thing that speaks across
 * every pillar stays visually unique.
 */
const Sidebar = ({ isOpen, onClose, navItems, navSections, uiVersion }: SidebarProps) => {
  const { workspaces, activeWorkspaceId } = useAuth();

  const workspaceName = useMemo(
    () =>
      workspaces.find((workspace) => workspace.id === activeWorkspaceId)?.name ??
      "3+1 Operations",
    [workspaces, activeWorkspaceId],
  );

  // Resolved once: a section holds ids, and the label and icon live on the
  // item, so neither is ever written down twice.
  const itemsById = useMemo(
    () => new Map<NavItem["id"], NavItem>(navItems.map((item) => [item.id, item])),
    [navItems],
  );

  /**
   * A navigation click closes the drawer on a phone, and only on a phone.
   *
   * On a desktop the sidebar is part of the layout: collapsing it on every
   * click meant the founder reopened it after each step, which is why the
   * header toggle is the only way to close it there.
   */
  const closeOnMobile = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) onClose();
  };

  return (
    <aside
      className={
        "bg-white border-r border-slate-200/80 w-64 flex-shrink-0 transition-all duration-300 fixed md:relative z-20 h-full " +
        (isOpen ? "ml-0" : "-ml-64")
      }
    >
      <div className="h-16 flex items-center justify-between px-5 border-b border-slate-200/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 bg-[#0066cc] rounded-md flex items-center justify-center text-white font-semibold text-[11px] tracking-tight">
            L1
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-sm text-slate-900 leading-none tracking-tight truncate">
              LegionOne
            </p>
            <p className="text-[11px] text-slate-500 mt-1 truncate">{workspaceName}</p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close sidebar"
          className="md:hidden text-slate-400 hover:text-slate-600 shrink-0"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>

      <div className="flex flex-col h-[calc(100vh-4rem)]">
        <nav className="flex-1 overflow-y-auto px-3 py-4 scrollbar-thin">
          {navSections.map((section, index) => {
            const items = section.itemIds
              .map((id) => itemsById.get(id))
              .filter((item): item is NavItem => item !== undefined);
            if (items.length === 0) return null;

            return (
              <div key={section.id} className={index === 0 ? "" : "mt-5"}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5 px-3">
                  {section.label}
                </p>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.id}
                        to={item.path}
                        onClick={closeOnMobile}
                        className={({ isActive }) =>
                          "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors " +
                          (isActive
                            ? "bg-[#0066cc] text-white"
                            : "text-slate-600 hover:bg-slate-100 hover:text-slate-900")
                        }
                      >
                        <Icon size={17} />
                        <span className="flex-1 text-left truncate">{item.name}</span>
                        {typeof item.badge === "number" ? (
                          <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-[10px] font-bold rounded-full bg-rose-500 text-white tabular-nums">
                            {item.badge}
                          </span>
                        ) : item.badge ? (
                          <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                            {item.badge}
                          </span>
                        ) : null}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="px-4 pb-4 pt-1">
          <p className="text-[11px] text-slate-400 border border-slate-200/80 rounded-md px-2.5 py-1.5 bg-slate-50">
            {uiVersion}
          </p>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
