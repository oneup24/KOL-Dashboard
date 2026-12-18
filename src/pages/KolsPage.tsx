import { useMemo, useState } from "react";
import { Building2, Package, UserCog, Users } from "lucide-react";
import EntityDirectory from "@/components/crm/EntityDirectory";
import KolFilters from "@/components/kols/KolFilters";
import KolGrid from "@/components/kols/KolGrid";
import KolProfileDialog from "@/components/kols/KolProfileDialog";
import PageHeader from "@/components/shared/PageHeader";
import { useKol } from "@/context/KolContext";
import type { StoredEntityType } from "@/context/CrmEntitiesContext";
import type { Kol, KolTier, Platform } from "@/types";

type DepotTab = "kol" | StoredEntityType;

const tabs: { id: DepotTab; label: string; icon: typeof Users }[] = [
  { id: "kol", label: "KOLs", icon: Users },
  { id: "client", label: "Clients", icon: Building2 },
  { id: "supplier", label: "Suppliers", icon: Package },
  { id: "staff", label: "Staff", icon: UserCog },
];

const KolsPage = () => {
  const { kols } = useKol();
  const [tab, setTab] = useState<DepotTab>("kol");
  const [search, setSearch] = useState<string>("");
  const [platform, setPlatform] = useState<Platform | "All">("All");
  const [niche, setNiche] = useState<string>("All");
  const [tier, setTier] = useState<KolTier | "All">("All");
  const [list, setList] = useState<string>("All");
  const [profile, setProfile] = useState<Kol | null>(null);

  // Every custom list in the CRM, sorted — the filter row is built from data,
  // not from a hardcoded taxonomy.
  const lists = useMemo(
    () => Array.from(new Set(kols.flatMap((k) => k.lists ?? []))).sort(),
    [kols],
  );

  // The dialog is passed the live record, so edits made inside it show up at once.
  const liveProfile = profile ? (kols.find((k) => k.id === profile.id) ?? profile) : null;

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
        title="CRM"
        description="One directory for every counterparty — creators, clients, suppliers and staff."
      />

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-pressed={active}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${
                active
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <Icon size={16} />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "kol" ? (
        <>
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
        </>
      ) : (
        <EntityDirectory type={tab} />
      )}
    </div>
  );
};

export default KolsPage;