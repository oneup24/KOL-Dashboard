import { useMemo, useState } from "react";
import { Building2, Package, Pencil, Plus, Search, Trash2, UserCog } from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import SectionCard from "@/components/shared/SectionCard";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import { formatHkd } from "@/utils/format";
import type { CrmEntity } from "@/types";
import EntityDialog from "@/components/crm/EntityDialog";

interface EntityDirectoryProps {
  type: StoredEntityType;
}

const TYPE_META: Record<
  StoredEntityType,
  { label: string; singular: string; icon: typeof Building2; blurb: string }
> = {
  client: {
    label: "Clients",
    singular: "Client",
    icon: Building2,
    blurb: "Brands and trading companies we run campaigns for.",
  },
  supplier: {
    label: "Suppliers",
    singular: "Supplier",
    icon: Package,
    blurb: "Vendors we buy packaging, logistics and services from.",
  },
  staff: {
    label: "Staff",
    singular: "Staff member",
    icon: UserCog,
    blurb: "Staff Directory & Recurring Payouts — operational cashflow tracking only (statutory payroll/MPF handled in Xero/CPA).",
  },
};

/**
 * The non-KOL half of the unified CRM depot — clients, suppliers and staff.
 *
 * Reads and writes go through `CrmEntitiesContext`; this component never
 * touches the seed data directly.
 */
const EntityDirectory = ({ type }: EntityDirectoryProps) => {
  const { getByType, removeEntity } = useCrmEntities();
  const [search, setSearch] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CrmEntity | null>(null);

  const meta = TYPE_META[type];

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return getByType(type).filter((e) => {
      if (q.length === 0) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.whatsapp.toLowerCase().includes(q) ||
        (e.contactPerson ?? "").toLowerCase().includes(q) ||
        e.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [getByType, type, search]);

  return (
    <div className="space-y-4">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="relative w-full sm:max-w-sm">
        <Search
          size={18}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search ${meta.label.toLowerCase()}...`}
          aria-label={`Search ${meta.label}`}
          className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
        />
      </div>
      <button
        type="button"
        onClick={() => {
          setEditing(null);
          setDialogOpen(true);
        }}
        className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
      >
        <Plus size={16} /> Add {meta.singular}
      </button>
    </div>

    {type === "staff" ? (
      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
        {meta.blurb}
      </p>
    ) : null}

    {rows.length === 0 ? (
      <EmptyState
        icon={meta.icon}
        title={`No ${meta.label.toLowerCase()} yet`}
        description={`${meta.blurb} Add your first ${meta.singular.toLowerCase()} to get started.`}
        action={
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
          >
            <Plus size={16} /> Add {meta.singular}
          </button>
        }
      />
    ) : (
      <SectionCard noPadding>
        <div className="divide-y divide-slate-100">
          {rows.map((entity) => (
            <div
              key={entity.id}
              className="px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3 hover:bg-slate-50/60"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-semibold text-slate-800 truncate">{entity.name}</p>
                  <span className="text-[10px] font-mono text-slate-400">
                    {entity.id}
                  </span>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                      entity.status === "active"
                        ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                    }`}
                  >
                    {entity.status === "active" ? "Active" : "Inactive"}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 truncate">
                  {entity.contactPerson ? `${entity.contactPerson} · ` : ""}
                  {entity.email || "No email"} · {entity.whatsapp || "No WhatsApp"}
                </p>
                {entity.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {entity.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="sm:text-right shrink-0">
                {entity.payoutDetails?.monthlyBaseAmount ? (
                  <p className="text-sm font-semibold text-slate-800">
                    {formatHkd(entity.payoutDetails.monthlyBaseAmount)}
                    <span className="text-xs font-normal text-slate-500"> / month</span>
                  </p>
                ) : null}
                {entity.payoutDetails ? (
                  <p className="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">
                    {entity.payoutDetails.method.replace("_", " ")}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  aria-label={`Edit ${entity.name}`}
                  onClick={() => {
                    setEditing(entity);
                    setDialogOpen(true);
                  }}
                  className="p-2 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${entity.name}`}
                  onClick={() => removeEntity(entity.id)}
                  className="p-2 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>
    )}

    {dialogOpen ? (
      <EntityDialog
        type={type}
        entity={editing}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
      />
    ) : null}
    </div>
  );
};

export default EntityDirectory;