import { useMemo, useState } from "react";
import { Outlet } from "react-router-dom";
import Header from "@/components/layout/Header";
import PageContainer from "@/components/layout/PageContainer";
import Sidebar from "@/components/layout/Sidebar";
import SupabaseSyncBanner from "@/components/shared/SupabaseSyncBanner";
import SyncBanner from "@/components/shared/SyncBanner";
import { useDocumentInbox } from "@/context/DocumentInboxContext";
import { UI_VERSION, navItems, navSections } from "@/data/dashboardMeta";
import type { NavItem } from "@/types";

/**
 * The sidebar starts open on a desktop and closed on a phone.
 *
 * A drawer covering the whole screen on first load is wrong on a phone, and
 * a sidebar that has to be opened before it can be read is wrong on a
 * desktop. The breakpoint matches the Tailwind `md` the layout itself uses.
 */
const startsOpen = (): boolean =>
  typeof window !== "undefined" ? window.innerWidth >= 768 : true;

const DashboardLayout = () => {
  const [isSidebarOpen, setSidebarOpen] = useState<boolean>(startsOpen);
  const { pendingCount } = useDocumentInbox();

  /** The inbox badge is live: pending items waiting for 已核對 / 已導入. */
  const liveNavItems = useMemo<NavItem[]>(
    () =>
      navItems.map((item) =>
        item.id === "inbox"
          ? { ...item, badge: pendingCount > 0 ? pendingCount : undefined }
          : item,
      ),
    [pendingCount],
  );

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden font-sans">
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setSidebarOpen(false)}
        navItems={liveNavItems}
        navSections={navSections}
        uiVersion={`${UI_VERSION.id} · ${UI_VERSION.codename}`}
      />
      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        <Header onToggleSidebar={() => setSidebarOpen((v) => !v)} />
        <PageContainer>
          {/* The sync state is never hidden — a write that failed silently
              used to cost the marketer a campaign. */}
          <div className="space-y-4">
            <SupabaseSyncBanner />
            <SyncBanner />
            <Outlet />
          </div>
        </PageContainer>
      </main>
    </div>
  );
};

export default DashboardLayout;
