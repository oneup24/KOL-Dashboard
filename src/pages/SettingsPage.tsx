import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  CloudUpload,
  Database,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  Stethoscope,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useSheets, type SheetDiagnostics } from "@/context/SheetsContext";
import { useApplications } from "@/context/ApplicationsContext";
import { useCampaigns } from "@/context/CampaignsContext";
import { useKol } from "@/context/KolContext";
import { isDashboardGated } from "@/components/layout/dashboardAccess";
import PageHeader from "@/components/shared/PageHeader";
import SectionCard from "@/components/shared/SectionCard";
import XeroSyncCard from "@/components/settings/XeroSyncCard";
import DocumentTemplateCard from "@/components/settings/DocumentTemplateCard";
import type { Store } from "@/types";

/** A branch id derived from its name, unique against the branches already held. */
const branchId = (name: string, taken: string[]): string => {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "branch";
  let candidate = base;
  let suffix = 2;
  while (taken.includes(candidate)) {
    candidate = base + "-" + suffix;
    suffix += 1;
  }
  return candidate;
};

const emptyBranch = { name: "", district: "", address: "", hours: "", phone: "" };

const statusMeta: Record<
  string,
  { label: string; className: string; icon: typeof CheckCircle2 }
> = {
  disabled: {
    label: "Not connected",
    className: "bg-slate-100 text-slate-600 border-slate-200",
    icon: Database,
  },
  idle: {
    label: "Ready",
    className: "bg-slate-100 text-slate-600 border-slate-200",
    icon: Database,
  },
  loading: {
    label: "Loading…",
    className: "bg-blue-100 text-blue-700 border-blue-200",
    icon: Loader2,
  },
  syncing: {
    label: "Syncing…",
    className: "bg-blue-100 text-blue-700 border-blue-200",
    icon: Loader2,
  },
  ok: {
    label: "Synced",
    className: "bg-emerald-100 text-emerald-700 border-emerald-200",
    icon: CheckCircle2,
  },
  error: {
    label: "Sync error",
    className: "bg-rose-100 text-rose-700 border-rose-200",
    icon: AlertCircle,
  },
};

type SettingsTab = "general" | "templates" | "accounting" | "sheets" | "system";

interface SettingsNavItem {
  id: SettingsTab;
  label: string;
  description: string;
  icon: typeof Building2;
  badge?: string;
}

interface SettingsNavGroup {
  label: string;
  items: SettingsNavItem[];
}

const SETTINGS_GROUPS: SettingsNavGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        id: "general",
        label: "General & Brand",
        description: "Workspace name, brand variable and pickup branches.",
        icon: Building2,
      },
      {
        id: "templates",
        label: "Document Templates",
        description: "Auto-generate templates, drag-and-drop block builder and A4 PDF branding.",
        icon: FileText,
      },
    ],
  },
  {
    label: "Integrations",
    items: [
      {
        id: "accounting",
        label: "Accounting & Xero",
        description: "Connect 1-way Xero sync and jump to multi-platform CPA exports.",
        icon: RefreshCw,
      },
      {
        id: "sheets",
        label: "Google Sheets",
        description: "Legacy Apps Script sync, link previews and diagnostics.",
        icon: Database,
        badge: "Legacy",
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        id: "system",
        label: "System & Info",
        description: "Workspace mode, access role and protection status.",
        icon: Settings2,
      },
    ],
  },
];

const VALID_TABS: SettingsTab[] = ["general", "templates", "accounting", "sheets", "system"];

const normalizeTab = (raw: string | null): SettingsTab => {
  const value = (raw ?? "").trim().toLowerCase();
  return (VALID_TABS as string[]).includes(value) ? (value as SettingsTab) : "general";
};

const SettingsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = normalizeTab(searchParams.get("tab"));
  const [navSearch, setNavSearch] = useState("");
  const setTab = (next: SettingsTab) => {
    setSearchParams(next === "general" ? {} : { tab: next }, { replace: true });
  };
  const {
    url,
    setUrl,
    buildHookUrl,
    setBuildHookUrl,
    status,
    lastSyncedAt,
    error,
    errorHint,
    spreadsheetName,
    spreadsheetUrl,
    lastWrite,
    refresh,
    testConnection,
    diagnose,
    triggerBuild,
    pushAll,
  } = useSheets();

  const { campaigns } = useCampaigns();
  const { kols } = useKol();
  const { applications, messageLog } = useApplications();
  const {
    mode,
    activeRole,
    activeWorkspaceId,
    brandName,
    workspaceStores,
    updateWorkspaceSettings,
  } = useAuth();
  const [urlDraft, setUrlDraft] = useState(url);
  const [hookDraft, setHookDraft] = useState(buildHookUrl);
  const [brandDraft, setBrandDraft] = useState(brandName);
  const [storeDrafts, setStoreDrafts] = useState<Store[]>(workspaceStores);
  const [newBranch, setNewBranch] = useState(emptyBranch);
  const [savingBrand, setSavingBrand] = useState(false);
  const [brandSaved, setBrandSaved] = useState(false);
  const [brandError, setBrandError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmSeeding, setConfirmSeeding] = useState(false);
  const [diagnostics, setDiagnostics] = useState<SheetDiagnostics | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);

  const meta = statusMeta[status] ?? statusMeta.idle;
  const StatusIcon = meta.icon;

  const save = () => {
    setUrl(urlDraft);
    setBuildHookUrl(hookDraft);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  /**
   * Asks the web app what the sheet actually looks like. `diagnose()` rejects
   * on failure — the context has already recorded the error by then, so the
   * rejection is swallowed here.
   */
  const runDiagnostics = () => {
    setDiagnosing(true);
    void diagnose()
      .then((report) => setDiagnostics(report))
      .catch(() => setDiagnostics(null))
      .finally(() => setDiagnosing(false));
  };

  /*
   * Step 0 keeps its own drafts so a half-typed branch is never written to
   * the workspace until Save. The key re-syncs the drafts when the workspace
   * itself arrives (a Supabase cold load) and when a save lands.
   */
  const settingsKey = [
    activeWorkspaceId ?? "local",
    brandName,
    workspaceStores.map((store) => store.id).join(","),
  ].join("|");
  const syncedKey = useRef<string | null>(null);
  useEffect(() => {
    if (syncedKey.current === settingsKey) return;
    syncedKey.current = settingsKey;
    setBrandDraft(brandName);
    setStoreDrafts(workspaceStores);
  }, [settingsKey, brandName, workspaceStores]);

  // Only the owner may write the workspace row; RLS enforces it too.
  const canEditStepZero = mode === "local" || activeRole === "owner";

  const addBranch = () => {
    const name = newBranch.name.trim();
    if (!name) {
      setBrandError("Give the branch a name first.");
      return;
    }
    const store: Store = {
      id: branchId(
        name,
        storeDrafts.map((existing) => existing.id),
      ),
      name,
      district: newBranch.district.trim(),
      address: newBranch.address.trim(),
      hours: newBranch.hours.trim(),
      phone: newBranch.phone.trim(),
    };
    setStoreDrafts((prev) => [...prev, store]);
    setNewBranch(emptyBranch);
    setBrandError(null);
    setBrandSaved(false);
  };

  const removeBranch = (id: string) => {
    setStoreDrafts((prev) => prev.filter((store) => store.id !== id));
    setBrandSaved(false);
  };

  const saveStepZero = async () => {
    setBrandError(null);
    setSavingBrand(true);
    try {
      const message = await updateWorkspaceSettings({
        brandName: brandDraft,
        stores: storeDrafts,
      });
      if (message) {
        setBrandError(message);
        return;
      }
      setBrandSaved(true);
      setTimeout(() => setBrandSaved(false), 2500);
    } finally {
      setSavingBrand(false);
    }
  };

  const filteredGroups = useMemo(() => {
    const query = navSearch.trim().toLowerCase();
    return SETTINGS_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (!query) return true;
        return (
          item.label.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query) ||
          group.label.toLowerCase().includes(query)
        );
      }),
    })).filter((group) => group.items.length > 0);
  }, [navSearch]);

  const activeNav =
    SETTINGS_GROUPS.flatMap((group) => group.items).find((item) => item.id === activeTab) ??
    SETTINGS_GROUPS[0].items[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage your workspace brand, document templates, accounting integrations and system preferences."
      />

      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Settings Sub-Navigation */}
        <aside className="w-full lg:w-60 shrink-0 lg:sticky lg:top-4">
          <div className="rounded-xl border border-slate-200/80 bg-white p-3 space-y-4">
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                value={navSearch}
                onChange={(event) => setNavSearch(event.target.value)}
                placeholder="Search settings…"
                aria-label="Search settings"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white outline-none"
              />
            </div>

            {filteredGroups.length === 0 ? (
              <p className="px-2 py-3 text-xs text-slate-400">No matching settings.</p>
            ) : (
              <nav aria-label="Settings sections" className="space-y-4">
                {filteredGroups.map((group) => (
                  <div key={group.label}>
                    <p className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {group.label}
                    </p>
                    <div className="flex flex-wrap gap-1 lg:flex-col lg:flex-nowrap">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const isActive = item.id === activeTab;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setTab(item.id)}
                            aria-current={isActive ? "page" : undefined}
                            className={
                              "inline-flex lg:w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors " +
                              (isActive
                                ? "bg-[#0066cc] text-white"
                                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900")
                            }
                          >
                            <Icon size={14} className="shrink-0" />
                            <span className="truncate flex-1 text-left">{item.label}</span>
                            {item.badge && mode !== "local" ? (
                              <span
                                className={
                                  "rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider " +
                                  (isActive
                                    ? "bg-white/20 text-white"
                                    : "bg-slate-100 text-slate-500")
                                }
                              >
                                {item.badge}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            )}
          </div>
        </aside>

        {/* Right Active Section Content */}
        <div className="min-w-0 flex-1 w-full space-y-6">
          <div className="border-b border-slate-200/80 pb-3">
            <h2 className="text-lg font-semibold text-slate-900">{activeNav.label}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{activeNav.description}</p>
          </div>

          {activeTab === "general" ? (
            <SectionCard
              title="Step 0 · Brand &amp; Pickup Stores"
              description={
                mode === "local"
                  ? "Saved in this browser. The brand fills the brand_name template variable and the branches replace the demo store list."
                  : "Saved to your workspace. The brand fills the brand_name template variable and the branches replace the demo store list."
              }
            >
        <div className="space-y-5">
          <div>
            <label
              htmlFor="step0-brand"
              className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
            >
              Brand name
            </label>
            <input
              id="step0-brand"
              value={brandDraft}
              disabled={!canEditStepZero}
              onChange={(event) => {
                setBrandDraft(event.target.value);
                if (brandSaved) setBrandSaved(false);
              }}
              placeholder={brandName || "e.g. Your Brand Name"}
              className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none disabled:bg-slate-50 disabled:text-slate-500"
            />
            <p className="mt-2 text-xs text-slate-500">
              Used wherever a template says {"{{brand_name}}"}. Left empty, it falls back to the
              workspace name.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                Pickup branches
              </p>
              <span className="text-xs text-slate-400">
                {storeDrafts.length} branch{storeDrafts.length === 1 ? "" : "es"}
              </span>
            </div>

            {storeDrafts.length === 0 ? (
              <p className="text-sm text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2.5">
                No branches yet. The KOL pickup step lists whatever is saved here.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                {storeDrafts.map((store) => (
                  <li
                    key={store.id}
                    className="flex items-start justify-between gap-3 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800 break-words">{store.name}</p>
                      <p className="text-xs text-slate-500 break-words">
                        {[store.district, store.address].filter(Boolean).join(" · ") ||
                          "No address yet"}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {[store.hours, store.phone].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={"Remove " + store.name}
                      onClick={() => removeBranch(store.id)}
                      disabled={!canEditStepZero}
                      className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-100 p-3">
            <p className="text-sm font-medium text-slate-800 flex items-center gap-1.5">
              <Building2 size={14} className="text-slate-400" /> Add a branch
            </p>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={newBranch.name}
                disabled={!canEditStepZero}
                onChange={(event) => setNewBranch({ ...newBranch, name: event.target.value })}
                placeholder="Branch name"
                aria-label="Branch name"
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none disabled:bg-slate-100"
              />
              <input
                value={newBranch.district}
                disabled={!canEditStepZero}
                onChange={(event) => setNewBranch({ ...newBranch, district: event.target.value })}
                placeholder="District"
                aria-label="District"
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none disabled:bg-slate-100"
              />
              <input
                value={newBranch.address}
                disabled={!canEditStepZero}
                onChange={(event) => setNewBranch({ ...newBranch, address: event.target.value })}
                placeholder="Full address"
                aria-label="Full address"
                className="sm:col-span-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none disabled:bg-slate-100"
              />
              <input
                value={newBranch.hours}
                disabled={!canEditStepZero}
                onChange={(event) => setNewBranch({ ...newBranch, hours: event.target.value })}
                placeholder="Opening hours (e.g. 11:00 – 22:00)"
                aria-label="Opening hours"
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none disabled:bg-slate-100"
              />
              <input
                value={newBranch.phone}
                disabled={!canEditStepZero}
                onChange={(event) => setNewBranch({ ...newBranch, phone: event.target.value })}
                placeholder="Phone"
                aria-label="Branch phone"
                className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 outline-none disabled:bg-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={addBranch}
              disabled={!canEditStepZero || !newBranch.name.trim()}
              className="mt-3 inline-flex items-center gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Plus size={14} /> Add branch
            </button>
          </div>

          {brandError ? (
            <p
              role="alert"
              className="flex items-start gap-1.5 text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
            >
              <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
              {brandError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void saveStepZero()}
              disabled={!canEditStepZero || savingBrand}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {savingBrand ? (
                <Loader2 size={14} className="animate-spin" />
              ) : brandSaved ? (
                <CheckCircle2 size={14} />
              ) : (
                <Save size={14} />
              )}
              {savingBrand ? "Saving…" : brandSaved ? "Saved" : "Save brand & stores"}
            </button>
            {!canEditStepZero ? (
              <span className="text-xs text-slate-500">
                Only the workspace owner can change these settings.
              </span>
            ) : null}
          </div>
        </div>
      </SectionCard>
          ) : null}

          {activeTab === "templates" ? <DocumentTemplateCard /> : null}

          {activeTab === "accounting" ? (
            <div className="space-y-6">
              <XeroSyncCard />
              <SectionCard
                title="CPA &amp; Multi-Platform Exports"
                description="Export HK CPA Year-End Pack, Xero Import CSV, QuickBooks Online CSV or ABSS / MYOB CSV directly from Finance."
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-600">
                    All exports use UTF-8 with BOM so Traditional Chinese opens cleanly in Excel.
                  </p>
                  <Link
                    to="/settlements"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0066cc] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0055ad]"
                  >
                    Open Finance &amp; Exports <ArrowRight size={13} />
                  </Link>
                </div>
              </SectionCard>
            </div>
          ) : null}

          {activeTab === "sheets" ? (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2 space-y-6">
                <SectionCard title="Google Sheets">
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="sheets-url"
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Apps Script web app URL
                </label>
                <input
                  id="sheets-url"
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://script.google.com/macros/s/AKfycbXXXX/exec"
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm font-mono focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                />
                <p className="mt-2 text-xs text-slate-500">
                  Stored in this browser only. See{" "}
                  <code className="font-mono bg-slate-100 px-1 rounded">scripts/google-sheets.gas</code>{" "}
                  for the setup steps.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={save}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
                >
                  {saved ? <CheckCircle2 size={14} /> : <Save size={14} />}
                  {saved ? "Saved" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => void testConnection()}
                  disabled={!url.trim() || status === "loading"}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <CloudUpload size={14} /> Test connection
                </button>
                <button
                  type="button"
                  onClick={() => void refresh()}
                  disabled={!url.trim() || status === "loading"}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw size={14} /> Reload from sheet
                </button>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-100 p-3">
                <p className="text-sm font-medium text-slate-800">Start from the current data</p>
                <p className="mt-1 text-xs text-slate-500">
                  A new sheet starts empty while the dashboard shows the demo records. Push
                  everything once to make the sheet match what you see, then edit either side —
                  changes flow both ways from then on.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (!confirmSeeding) {
                      setConfirmSeeding(true);
                      return;
                    }
                    pushAll("campaigns", campaigns);
                    pushAll("kols", kols);
                    pushAll("applications", applications);
                    pushAll("messageLog", messageLog);
                    setConfirmSeeding(false);
                  }}
                  disabled={!url.trim()}
                  className="mt-3 inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <CloudUpload size={14} />
                  {confirmSeeding
                    ? "Click again to confirm"
                    : "Push everything to the sheet"}
                </button>
              </div>

              {error ? (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-3">
                  <p className="text-sm font-medium text-rose-800 flex items-start gap-2">
                    <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                    {error}
                  </p>
                  {errorHint ? (
                    <p className="mt-1.5 text-xs text-rose-700 pl-6">{errorHint}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </SectionCard>

          <SectionCard
            title="Link previews"
            description="Each campaign gets a static page with Open Graph tags so the link preview in Messenger, WhatsApp and Facebook shows the product instead of a blank card."
          >
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="build-hook"
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Netlify build hook URL
                </label>
                <input
                  id="build-hook"
                  type="url"
                  value={hookDraft}
                  onChange={(e) => setHookDraft(e.target.value)}
                  placeholder="https://api.netlify.com/build_hooks/xxxx"
                  className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm font-mono focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                />
                <p className="mt-2 text-xs text-slate-500">
                  Optional. When set, creating a campaign triggers a rebuild so its preview page
                  appears. Create one in Netlify under{" "}
                  <span className="font-medium">Site configuration → Build &amp; deploy → Build hooks</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBuildHookUrl(hookDraft);
                  triggerBuild();
                }}
                disabled={!hookDraft.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw size={14} /> Save &amp; trigger rebuild
              </button>
            </div>
          </SectionCard>

          <SectionCard
            title="Diagnostics"
            description="Asks the web app what each tab of the sheet actually looks like right now."
          >
            <div className="space-y-4">
              <button
                type="button"
                onClick={runDiagnostics}
                disabled={diagnosing || !url.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {diagnosing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Stethoscope size={14} />
                )}
                {diagnosing ? "Running…" : "Run diagnostics"}
              </button>

              {error ? (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-3">
                  <p className="text-sm font-medium text-rose-800 flex items-start gap-2">
                    <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
                    {error}
                  </p>
                  {errorHint ? (
                    <p className="mt-1.5 text-xs text-rose-700 pl-6">{errorHint}</p>
                  ) : null}
                </div>
              ) : null}

              {diagnostics ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="text-left text-slate-500 uppercase tracking-wider">
                        <th className="py-2 pr-3 font-semibold">Tab</th>
                        <th className="py-2 pr-3 font-semibold">Rows</th>
                        <th className="py-2 pr-3 font-semibold">Columns</th>
                        <th className="py-2 pr-3 font-semibold">Last row</th>
                        <th className="py-2 pr-3 font-semibold">ID column</th>
                        <th className="py-2 font-semibold">Missing columns</th>
                      </tr>
                    </thead>
                    <tbody className="text-slate-700">
                      {Object.entries(diagnostics.tabs).map(([name, tab]) => (
                        <tr key={name} className="border-t border-slate-100">
                          <td className="py-2 pr-3 font-medium text-slate-800">{name}</td>
                          <td className="py-2 pr-3">{tab.rows}</td>
                          <td className="py-2 pr-3">{tab.columns}</td>
                          <td className="py-2 pr-3">{tab.lastRow}</td>
                          <td className="py-2 pr-3">
                            {tab.hasIdColumn ? (
                              <span className="text-emerald-700">yes</span>
                            ) : (
                              <span className="text-rose-700">no</span>
                            )}
                          </td>
                          <td className="py-2">
                            {tab.missing.length > 0 ? (
                              <span className="text-rose-700">{tab.missing.join(", ")}</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <p className="text-xs text-slate-500">
                If <span className="font-mono text-slate-600">rows</span> is 0 but you know you added
                records, the write failed — check the Apps Script Executions panel.
              </p>
            </div>
          </SectionCard>
        </div>

        <div className="space-y-6">
          <SectionCard title="Status">
            <div className="space-y-4">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border ${meta.className}`}
              >
                <StatusIcon size={12} className={status === "loading" || status === "syncing" ? "animate-spin" : ""} />
                {meta.label}
              </span>

              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-xs uppercase tracking-wider text-slate-500">Spreadsheet</dt>
                  <dd className="text-slate-800">
                    {spreadsheetUrl ? (
                      <a
                        href={spreadsheetUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-1 text-slate-700 underline"
                      >
                        {spreadsheetName} <ExternalLink size={11} />
                      </a>
                    ) : (
                      (spreadsheetName ?? "—")
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wider text-slate-500">Last synced</dt>
                  <dd className="text-slate-800">
                    {lastSyncedAt
                      ? new Date(lastSyncedAt).toLocaleString("en-GB", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wider text-slate-500">Last write</dt>
                  <dd className="text-slate-800">
                    {lastWrite ? (
                      <>
                        <span
                          className={
                            lastWrite.ok ? "text-emerald-700" : "text-rose-700"
                          }
                        >
                          {lastWrite.entity} — {lastWrite.ok ? "saved" : "failed"}
                        </span>
                        <span className="text-slate-500">
                          {" · "}
                          {new Date(lastWrite.at).toLocaleString("en-GB", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </span>
                        {lastWrite.error ? (
                          <p className="mt-1 text-xs text-rose-700">{lastWrite.error}</p>
                        ) : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          </SectionCard>

          <SectionCard title="How it works">
            <ul className="space-y-3 text-sm text-slate-600">
              <li className="flex gap-2">
                <Settings2 size={14} className="mt-0.5 flex-shrink-0 text-slate-400" />
                The sheet has four tabs: Campaigns, KOLs, Applications, MessageLog.
              </li>
              <li className="flex gap-2">
                <Settings2 size={14} className="mt-0.5 flex-shrink-0 text-slate-400" />
                Every change in the dashboard writes straight back to its tab.
              </li>
              <li className="flex gap-2">
                <Settings2 size={14} className="mt-0.5 flex-shrink-0 text-slate-400" />
                The sheet loads once when you open the dashboard. Later edits here win — two
                marketers editing at the same time is last-write-wins.
              </li>
              <li className="flex gap-2">
                <ExternalLink size={14} className="mt-0.5 flex-shrink-0 text-slate-400" />
                <a
                  href="https://script.google.com/home"
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-slate-700 underline"
                >
                  Open Google Apps Script
                </a>
              </li>
            </ul>
          </SectionCard>
        </div>
      </div>
          ) : null}

          {activeTab === "system" ? (
            <div className="space-y-6">
              <SectionCard
                title="Workspace &amp; Access"
                description="Current runtime mode, role permissions and authentication boundary."
              >
                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5">
                    <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Data Mode
                    </dt>
                    <dd className="mt-1 font-medium text-slate-900">
                      {mode === "local" ? "Local demo" : "Supabase live"}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5">
                    <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Your Role
                    </dt>
                    <dd className="mt-1 font-medium text-slate-900 capitalize">
                      {activeRole ?? "owner"}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5">
                    <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Workspace ID
                    </dt>
                    <dd className="mt-1 font-mono text-xs text-slate-700 break-all">
                      {activeWorkspaceId ?? "local"}
                    </dd>
                  </div>
                </dl>
              </SectionCard>

              {mode === "local" && !isDashboardGated() ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <p className="text-sm font-semibold text-amber-900 flex items-center gap-2">
                    <ShieldAlert size={16} className="flex-shrink-0" />
                    This local dashboard is not protected
                  </p>
                  <p className="mt-2 text-sm text-amber-800">
                    When running without Supabase Auth, set{" "}
                    <code className="font-mono bg-amber-100 px-1 rounded">VITE_DASHBOARD_CODE</code>{" "}
                    if you share this link. In production, Supabase multi-tenant Auth + RLS protects
                    every row.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;
