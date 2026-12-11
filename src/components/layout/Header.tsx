
import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  CloudOff,
  Loader2,
  LogOut,
  Menu,
  Sparkles,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import UltimatePADrawer from "@/components/pa/UltimatePADrawer";
import { useAuth } from "@/context/AuthContext";
import { useSheets } from "@/context/SheetsContext";

interface HeaderProps {
  onToggleSidebar: () => void;
}

const titleMap: Record<string, string> = {
  "/overview": "Boss Overview",
  "/crm/clients": "Clients",
  "/crm/suppliers": "Suppliers",
  "/crm/kols": "KOL Directory",
  "/crm/staff": "Staff",
  "/campaigns/kol": "KOL Campaigns",
  "/campaigns/sales": "Sales Campaigns",
  "/campaigns/supplier": "Supplier Seasonal",
  "/campaigns/hr": "HR Hiring",
  "/campaigns": "KOL Campaigns",
  "/kols": "KOL Directory",
  "/settlements": "Settlements",
  "/commerce": "Commerce",
  "/reports": "Reports",
  "/applications": "Applications",
  "/settings": "Settings",
};

/**
 * Small live indicator so the marketer knows whether their work is saved.
 *
 * It is always visible — it used to disappear on small screens, which is
 * exactly where a failed sync went unnoticed — and it matches the colour of
 * the sync banner. Clicking it opens Settings, where the sheet is configured.
 */
const SyncIndicator = () => {
  const { enabled, status } = useSheets();
  const { mode } = useAuth();
  const navigate = useNavigate();

  const openSettings = () => navigate("/settings");

  if (mode === "supabase") {
    return (
      <button
        type="button"
        onClick={openSettings}
        className="inline-flex items-center gap-1.5 text-xs text-emerald-600 hover:text-emerald-800"
        title="Connected to the Supabase project"
      >
        <CheckCircle2 size={13} />
        Workspace live
      </button>
    );
  }

  if (!enabled) {
    return (
      <button
        type="button"
        onClick={openSettings}
        className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"
        title="Not connected to Google Sheets — open Settings"
      >
        <CloudOff size={13} />
        Not connected
      </button>
    );
  }

  if (status === "loading" || status === "syncing") {
    return (
      <button
        type="button"
        onClick={openSettings}
        className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800"
        title="Syncing with Google Sheets — open Settings"
      >
        <Loader2 size={13} className="animate-spin" />
        Syncing
      </button>
    );
  }
  if (status === "error") {
    return (
      <button
        type="button"
        onClick={openSettings}
        className="inline-flex items-center gap-1.5 text-xs text-rose-600 hover:text-rose-800"
        title="Google Sheets sync failed — open Settings"
      >
        <CloudOff size={13} />
        Sync failed
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={openSettings}
      className="inline-flex items-center gap-1.5 text-xs text-emerald-600 hover:text-emerald-800"
      title="Synced with Google Sheets — open Settings"
    >
      <CheckCircle2 size={13} />
      Sheet synced
    </button>
  );
};

/**
 * Who is signed in, and which workspace the dashboard is pointed at.
 *
 * In local mode there is no account, so the original hard-coded block
 * stays. In multi-tenant mode it is replaced by the real workspace, the
 * real email and a sign-out button.
 */
const AccountBlock = () => {
  const { mode, email, workspaces, activeWorkspaceId, setActiveWorkspaceId, signOut } =
    useAuth();

  if (mode === "local") {
    return (
      <div className="flex items-center gap-3 border-l border-slate-200 pl-4 sm:pl-6">
        <img
          src="https://ui-avatars.com/api/?name=Admin+User&background=0D8ABC&color=fff"
          alt="Profile"
          className="w-8 h-8 rounded-full"
        />
        <div className="hidden sm:block text-sm">
          <p className="font-medium text-slate-700 leading-none">Marketing Admin</p>
          <p className="text-slate-500 text-xs mt-1">Local mode</p>
        </div>
        <ChevronDown size={16} className="text-slate-400 hidden sm:block" />
      </div>
    );
  }

  const active = workspaces.find((w) => w.id === activeWorkspaceId);

  return (
    <div className="flex items-center gap-3 border-l border-slate-200 pl-4 sm:pl-6">
      <div className="hidden sm:block text-sm">
        <p className="font-medium text-slate-700 leading-none">
          {active?.name ?? "Workspace"}
        </p>
        <p className="text-slate-500 text-xs mt-1 max-w-[160px] truncate">
          {email ?? ""}
        </p>
      </div>

      {workspaces.length > 1 ? (
        <>
          <label htmlFor="header-workspace-switcher" className="sr-only">
            Workspace
          </label>
          <select
            id="header-workspace-switcher"
            value={activeWorkspaceId ?? ""}
            onChange={(event) => setActiveWorkspaceId(event.target.value)}
            className="text-xs bg-slate-100 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700 focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </>
      ) : null}

      <button
        type="button"
        onClick={() => void signOut()}
        className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"
        title="Sign out"
      >
        <LogOut size={14} />
        Sign out
      </button>
    </div>
  );
};

const Header = ({ onToggleSidebar }: HeaderProps) => {
  const { pathname } = useLocation();
  const [paOpen, setPaOpen] = useState(false);
  const title = pathname.startsWith("/campaigns/")
    ? "Campaign pipeline"
    : (titleMap[pathname] ?? "Dashboard");

  return (
    <header className="h-16 bg-white/90 backdrop-blur-sm border-b border-slate-200/80 flex items-center justify-between px-4 sm:px-6 z-10 flex-shrink-0">
      <div className="flex items-center gap-4">
        <button
          type="button"
          aria-label="Toggle sidebar"
          className="text-slate-500 hover:text-slate-700"
          onClick={onToggleSidebar}
        >
          <Menu size={24} />
        </button>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 hidden sm:block">
          {title}
        </h1>
      </div>

      <div className="flex items-center gap-4 sm:gap-6">
        <button
          type="button"
          onClick={() => setPaOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-full hover:bg-slate-800 transition-colors shrink-0"
          title="Ask the cross-pillar assistant for a draft"
        >
          <Sparkles size={14} />
          Ultimate PA
        </button>
        <SyncIndicator />
        <AccountBlock />
      </div>

      <UltimatePADrawer open={paOpen} onClose={() => setPaOpen(false)} />
    </header>
  );
};

export default Header;
