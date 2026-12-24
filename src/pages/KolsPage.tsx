import { useMemo, useState } from "react";
import { Link2, Upload, UserPlus } from "lucide-react";
import AddKolDialog from "@/components/kols/AddKolDialog";
import KolFilters from "@/components/kols/KolFilters";
import KolGrid from "@/components/kols/KolGrid";
import KolProfileDialog from "@/components/kols/KolProfileDialog";
import PageHeader from "@/components/shared/PageHeader";
import SmartImportDialog from "@/components/shared/SmartImportDialog";
import { useKol } from "@/context/KolContext";
import { parseKolSourceInput } from "@/utils/kolUrl";
import type { Kol, KolTier, Platform } from "@/types";

const KolsPage = () => {
  const { kols, findByHandle } = useKol();
  const [search, setSearch] = useState<string>("");
  const [platform, setPlatform] = useState<Platform | "All">("All");
  const [niche, setNiche] = useState<string>("All");
  const [tier, setTier] = useState<KolTier | "All">("All");
  const [list, setList] = useState<string>("All");
  const [profile, setProfile] = useState<Kol | null>(null);
  const [quickSource, setQuickSource] = useState("");
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickNotice, setQuickNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // Every custom list in the CRM, sorted — the filter row is built from data,
  // not from a hardcoded taxonomy.
  const lists = useMemo(
    () => Array.from(new Set(kols.flatMap((k) => k.lists ?? []))).sort(),
    [kols],
  );

  // The dialog is passed the live record, so edits made inside it show up at once.
  // Once the record is deleted it disappears from the list, which closes the dialog.
  const liveProfile = profile ? (kols.find((k) => k.id === profile.id) ?? null) : null;

  /**
   * The front door for a pasted link: one field, no drawer hunting.
   *
   * A handle already in the CRM opens straight away — zero duplicate step;
   * anything new opens the quick-add dialog with the paste already parsed.
   */
  const startQuickAdd = () => {
    const raw = quickSource.trim();
    if (!raw) return;
    const parsed = parseKolSourceInput(raw);
    const existing = parsed.handle ? findByHandle(parsed.handle) : undefined;
    if (existing) {
      setProfile(existing);
      setQuickNotice(
        "Already in the CRM — opened " +
          existing.name +
          (existing.name.endsWith(".") ? "" : "."),
      );
      setQuickSource("");
      return;
    }
    setQuickNotice(null);
    setQuickOpen(true);
  };

  const niches = useMemo(
    () => Array.from(new Set(kols.flatMap((k) => k.niches))).sort(),
    [kols],
  );

  const filtered = useMemo(() => {
    return kols.filter((k) => {
      const matchPlatform =
        platform === "All" || k.platforms.includes(platform) || k.primaryPlatform === platform;
      const matchNiche = niche === "All" || k.niches.includes(niche);
      const matchTier = tier === "All" || k.tier === tier;
      const matchList = list === "All" || (k.lists ?? []).includes(list);
      const q = search.trim().toLowerCase();
      const matchSearch =
        q.length === 0 ||
        k.name.toLowerCase().includes(q) ||
        k.handle.toLowerCase().includes(q) ||
        k.niches.some((n) => n.toLowerCase().includes(q)) ||
        k.tags.some((t) => t.toLowerCase().includes(q));
      return matchPlatform && matchNiche && matchTier && matchList && matchSearch;
    });
  }, [kols, search, platform, niche, tier, list]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="KOLs"
        description="Creator database — quick-add by link or @handle, filter by platform, niche, tier and custom lists."
      />

      <div className="rounded-xl border border-slate-200 bg-white p-3">
            <label
              htmlFor="kol-quick-add"
              className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold"
            >
              Quick add from a link
            </label>
            <div className="mt-1.5 flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Link2
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  id="kol-quick-add"
                  value={quickSource}
                  onChange={(event) => {
                    setQuickSource(event.target.value);
                    if (quickNotice) setQuickNotice(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      startQuickAdd();
                    }
                  }}
                  placeholder="Paste an IG / Facebook / Threads / YouTube link or @handle to quick-add…"
                  className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
                />
              </div>
              <button
                type="button"
                onClick={startQuickAdd}
                disabled={!quickSource.trim()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
              >
                <UserPlus size={14} /> Quick Add
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
              >
                <Upload size={14} /> Import Excel / CSV
              </button>
            </div>
            {quickNotice ? (
              <p className="mt-2 text-xs text-slate-500">{quickNotice}</p>
            ) : null}
          </div>

          <KolFilters
            search={search}
            onSearchChange={setSearch}
            platform={platform}
            onPlatformChange={setPlatform}
            niches={niches}
            niche={niche}
            onNicheChange={setNiche}
            tier={tier}
            onTierChange={setTier}
            lists={lists}
            list={list}
            onListChange={setList}
            onOpenExisting={setProfile}
          />
          <KolGrid kols={filtered} onOpenProfile={setProfile} />
          {liveProfile ? (
            <KolProfileDialog kol={liveProfile} onClose={() => setProfile(null)} />
          ) : null}
          {quickOpen ? (
            <AddKolDialog
              initialSource={quickSource}
              autoFetch={Boolean(quickSource.trim())}
              onOpenExisting={setProfile}
              onClose={() => {
                setQuickOpen(false);
                setQuickSource("");
              }}
            />
          ) : null}
      {importOpen ? (
        <SmartImportDialog kind="kol" onClose={() => setImportOpen(false)} />
      ) : null}
    </div>
  );
};

export default KolsPage;