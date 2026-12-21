import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Building2,
  ExternalLink,
  FileUp,
  HeartPulse,
  Package,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserCog,
} from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import SectionCard from "@/components/shared/SectionCard";
import DropInOnboardingDialog from "@/components/shared/DropInOnboardingDialog";
import SmartImportDialog from "@/components/shared/SmartImportDialog";
import EntityDetailDrawer from "@/components/crm/EntityDetailDrawer";
import EntityDialog from "@/components/crm/EntityDialog";
import PayslipPrintModal from "@/components/crm/PayslipPrintModal";
import SalesPoolPickerModal from "@/components/crm/SalesPoolPickerModal";
import StaffProfileDrawer from "@/components/crm/StaffProfileDrawer";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import {
  CLIENT_STAGES,
  CLIENT_STAGE_LABELS,
  clientStageBadgeClass,
  clientStageOf,
} from "@/utils/clientStages";
import { formatDay, formatHkd } from "@/utils/format";
import { netPayoutFromBreakdown, tenureFromHireDate } from "@/utils/staffPayouts";
import type { ClientStage, CrmEntity, PayoutMethod } from "@/types";

interface EntityDirectoryProps {
  type: StoredEntityType;
}

export const TYPE_META: Record<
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

const payoutMethodLabels: Record<PayoutMethod, string> = {
  fps: "FPS",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  other: "Other",
};

/** Ensures an external folder link carries a scheme so the browser opens it. */
const externalHref = (raw: string): string => {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return "https://" + trimmed.replace(/^\/+/, "");
};

/**
 * The non-KOL half of the unified CRM depot — clients, suppliers and staff.
 *
 * Reads and writes go through `CrmEntitiesContext`; this component never
 * touches the seed data directly. The money columns come from the settlements
 * ledger plus each record's Excel baseline, so Total Revenue / Total Spend
 * read the same everywhere without anyone entering a figure twice.
 */
const EntityDirectory = ({ type }: EntityDirectoryProps) => {
  const { getByType, getEntityById, removeEntity } = useCrmEntities();
  const { settlements } = useSettlements();
  const { orders } = useCommerce();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [stageFilter, setStageFilter] = useState<ClientStage | "All">("All");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CrmEntity | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [profileEntity, setProfileEntity] = useState<CrmEntity | null>(null);
  const [payslipEntity, setPayslipEntity] = useState<CrmEntity | null>(null);
  const [poolPickerEntity, setPoolPickerEntity] = useState<CrmEntity | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [dropInOpen, setDropInOpen] = useState(false);

  /** The current pay period, e.g. "2026-12". */
  const currentMonth = useMemo(() => {
    const now = new Date();
    return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  }, []);

  const meta = TYPE_META[type];

  /** Every row of this type, before search / category filters. */
  const allRows = useMemo(() => getByType(type), [getByType, type]);

  /** Distinct supplier categories, sorted — the filter chips are built from data. */
  const categories = useMemo(() => {
    if (type !== "supplier") return [];
    const set = new Set<string>();
    for (const entity of allRows) {
      const category = entity.category?.trim();
      if (category) set.add(category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allRows, type]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((entity) => {
      if (
        type === "supplier" &&
        categoryFilter !== "All" &&
        (entity.category ?? "") !== categoryFilter
      ) {
        return false;
      }
      if (
        type === "client" &&
        stageFilter !== "All" &&
        clientStageOf(entity.clientStage) !== stageFilter
      ) {
        return false;
      }
      if (q.length === 0) return true;
      return (
        entity.name.toLowerCase().includes(q) ||
        entity.email.toLowerCase().includes(q) ||
        entity.whatsapp.toLowerCase().includes(q) ||
        (entity.contactPerson ?? "").toLowerCase().includes(q) ||
        (entity.category ?? "").toLowerCase().includes(q) ||
        entity.tags.some((tag) => tag.toLowerCase().includes(q)) ||
        (entity.contacts ?? []).some(
          (contact) =>
            contact.name.toLowerCase().includes(q) ||
            (contact.role ?? "").toLowerCase().includes(q) ||
            (contact.email ?? "").toLowerCase().includes(q) ||
            (contact.whatsapp ?? "").toLowerCase().includes(q),
        )
      );
    });
  }, [allRows, type, search, categoryFilter, stageFilter]);

  /** Lifetime billed (non-draft), open money, earliest open due and quoted value. */
  const money = useMemo(() => {
    const lifetime = new Map<string, number>();
    const open = new Map<string, number>();
    const nextDue = new Map<string, string>();
    const quoted = new Map<string, number>();
    const category =
      type === "client"
        ? "client_invoice"
        : type === "supplier"
          ? "supplier_bill"
          : null;
    if (!category) return { lifetime, open, nextDue, quoted };

    for (const record of settlements) {
      if (record.category !== category) continue;
      if (record.status === "draft") continue;
      lifetime.set(
        record.entityId,
        (lifetime.get(record.entityId) ?? 0) + record.amountHkd,
      );
      if (record.status === "paid") continue;
      open.set(record.entityId, (open.get(record.entityId) ?? 0) + record.amountHkd);
      if (type === "supplier" && record.dueDate) {
        const current = nextDue.get(record.entityId);
        if (!current || record.dueDate < current) {
          nextDue.set(record.entityId, record.dueDate);
        }
      }
    }

    if (type === "client") {
      for (const order of orders) {
        if (order.orderType !== "quotation") continue;
        if (order.status === "cancelled" || order.status === "invoiced") continue;
        quoted.set(
          order.clientEntityId,
          (quoted.get(order.clientEntityId) ?? 0) + order.totalHkd,
        );
      }
    }
    return { lifetime, open, nextDue, quoted };
  }, [settlements, orders, type]);

  const linkedClientParam = type === "client" ? searchParams.get("client") : null;
  useEffect(() => {
    if (linkedClientParam) {
      setNotice(null);
      setDrawerId(linkedClientParam);
    }
  }, [linkedClientParam]);

  const drawerEntity = drawerId ? (getEntityById(drawerId) ?? null) : null;
  const clickableRow = type === "client" || type === "supplier";

  /** One line of the itemised breakdown, or nothing when it does not apply. */
  const breakdownChip = (label: string, value?: number) => {
    if (!value) return null;
    return (
      <span
        key={label}
        className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600"
      >
        {label} {formatHkd(value)}
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative w-full lg:max-w-sm">
          <Search
            size={18}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={"Search " + meta.label.toLowerCase() + "..."}
            aria-label={"Search " + meta.label}
            className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
          >
            <Upload size={16} /> Import Excel / CSV
          </button>
          {type === "client" ? (
            <button
              type="button"
              onClick={() => setDropInOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white border border-[#b9d7f5] text-[#0066cc] rounded-lg text-sm font-medium hover:bg-[#f2f8ff]"
            >
              <FileUp size={16} /> Import PDF / Photo
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
          >
            <Plus size={16} /> Add {meta.singular}
          </button>
        </div>
      </div>

      {type === "client" ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter clients by stage"
        >
          {(["All", ...CLIENT_STAGES] as (ClientStage | "All")[]).map((stage) => {
            const active = stageFilter === stage;
            return (
              <button
                key={stage}
                type="button"
                onClick={() => setStageFilter(stage)}
                aria-pressed={active}
                className={
                  "px-3 py-1 text-xs font-medium rounded-full border transition-colors " +
                  (active
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50")
                }
              >
                {stage === "All" ? "All" : CLIENT_STAGE_LABELS[stage]}
              </button>
            );
          })}
        </div>
      ) : null}

      {type === "supplier" && categories.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter suppliers by category">
          {["All", ...categories].map((category) => {
            const active = categoryFilter === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setCategoryFilter(category)}
                aria-pressed={active}
                className={
                  "px-3 py-1 text-xs font-medium rounded-full border transition-colors " +
                  (active
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50")
                }
              >
                {category}
              </button>
            );
          })}
        </div>
      ) : null}

      {type === "staff" ? (
        <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
          {meta.blurb}
        </p>
      ) : null}

      {notice ? (
        <p className="text-sm text-[#0066cc] bg-[#0066cc]/5 border border-[#0066cc]/20 rounded-lg px-3 py-2">
          {notice}
        </p>
      ) : null}

      {rows.length === 0 ? (
        allRows.length > 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-600">
              No {meta.label.toLowerCase()} match your filters
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setCategoryFilter("All");
                setStageFilter("All");
              }}
              className="mt-3 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:border-slate-400"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <EmptyState
            icon={meta.icon}
            title={"No " + meta.label.toLowerCase() + " yet"}
            description={meta.blurb + " Add your first " + meta.singular.toLowerCase() + " to get started."}
            action={
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setDialogOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
              >
                <Plus size={16} /> Add {meta.singular}
              </button>
            }
          />
        )
      ) : (
        <SectionCard noPadding>
          <div className="divide-y divide-slate-100">
            {rows.map((entity) => {
              const open = money.open.get(entity.id) ?? 0;
              const total = (entity.historicalAmountHkd ?? 0) + (money.lifetime.get(entity.id) ?? 0);
              const due = money.nextDue.get(entity.id);
              const quoted = money.quoted.get(entity.id) ?? 0;
              const stage = clientStageOf(entity.clientStage);
              const breakdown = entity.staffPayoutBreakdown;
              // The itemised breakdown is the real payout; the simple monthly
              // amount is only the fallback for a record without one.
              const monthlyPayout = breakdown
                ? netPayoutFromBreakdown(breakdown)
                : (entity.payoutDetails?.monthlyBaseAmount ?? 0);
              return (
                <div
                  key={entity.id}
                  onClick={
                    clickableRow
                      ? () => {
                          setNotice(null);
                          setDrawerId(entity.id);
                        }
                      : undefined
                  }
                  className={
                    "px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/60" +
                    (clickableRow ? " cursor-pointer" : "")
                  }
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {clickableRow ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setNotice(null);
                            setDrawerId(entity.id);
                          }}
                          className="font-semibold text-slate-900 truncate hover:text-[#0066cc] hover:underline text-left"
                        >
                          {entity.name}
                        </button>
                      ) : (
                        <p className="font-semibold text-slate-900 truncate">{entity.name}</p>
                      )}
                      <span className="text-[10px] font-mono text-slate-400">{entity.id}</span>
                      {entity.category ? (
                        <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                          {entity.category}
                        </span>
                      ) : null}
                      {type === "client" ? (
                        <span
                          className={
                            "px-2 py-0.5 text-[10px] font-medium rounded-full border " +
                            clientStageBadgeClass(stage)
                          }
                        >
                          {CLIENT_STAGE_LABELS[stage]}
                        </span>
                      ) : (
                        <span
                          className={
                            "px-2 py-0.5 text-[10px] font-medium rounded-full border " +
                            (entity.status === "active"
                              ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-600 border-slate-200")
                          }
                        >
                          {entity.status === "active" ? "Active" : "Inactive"}
                        </span>
                      )}
                      {type === "supplier" && entity.folderUrl ? (
                        <a
                          href={externalHref(entity.folderUrl)}
                          target="_blank"
                          rel="noreferrer noopener"
                          onClick={(event) => event.stopPropagation()}
                          aria-label={"Open folder for " + entity.name}
                          title="Open folder / sheet"
                          className="inline-flex items-center gap-1 text-slate-400 hover:text-[#0066cc]"
                        >
                          <ExternalLink size={13} />
                        </a>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-500 mt-1 truncate">
                      {entity.contactPerson ? entity.contactPerson + " · " : ""}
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

                    {type === "staff" && breakdown ? (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {breakdownChip("Base", breakdown.baseSalaryHkd)}
                        {breakdownChip("Travel", breakdown.travelAllowanceHkd)}
                        {breakdownChip("Petty Cash", breakdown.pettyCashHkd)}
                        {breakdownChip("MPF", breakdown.mpfEmployeeHkd)}
                      </div>
                    ) : null}

                    {type === "staff" && entity.staffProfile ? (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {entity.staffProfile.hireDate ? (
                          <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-slate-100 text-slate-600">
                            {tenureFromHireDate(entity.staffProfile.hireDate)}
                          </span>
                        ) : null}
                        {entity.staffProfile.insurancePlan ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <ShieldCheck size={10} />
                            Insured
                          </span>
                        ) : null}
                        {entity.staffProfile.medicalPlan ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                            <HeartPulse size={10} />
                            Medical
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {type === "client" ? (
                    <div className="lg:text-right shrink-0 flex flex-wrap items-center gap-x-5 gap-y-2">
                      <div className="text-left lg:text-right">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Quoted Value
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(quoted)}
                        </p>
                      </div>
                      <div className="text-left lg:text-right">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Invoiced / Total
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(total)}
                        </p>
                      </div>
                      <div className="text-left lg:text-right">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Open AR
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(open)}
                        </p>
                      </div>
                    </div>
                  ) : type === "supplier" ? (
                    <div className="lg:text-right shrink-0 flex flex-wrap items-center gap-5">
                      <div className="text-left lg:text-right">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Total Spend
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(total)}
                        </p>
                      </div>
                      <div className="text-left lg:text-right">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Open AP
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(open)}
                        </p>
                      </div>
                      <div className="text-left lg:text-right">
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          Next Due Date
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {due ? formatDay(due) : "—"}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="lg:text-right shrink-0">
                      {monthlyPayout > 0 ? (
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(monthlyPayout)}
                          <span className="text-xs font-normal text-slate-500"> / month</span>
                        </p>
                      ) : (
                        <p className="text-sm text-slate-400">No monthly amount</p>
                      )}
                      {entity.payoutDetails ? (
                        <p className="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">
                          {payoutMethodLabels[entity.payoutDetails.method]}
                          {entity.payoutDetails.payoutDayOfMonth
                            ? " · day " + entity.payoutDetails.payoutDayOfMonth
                            : ""}
                        </p>
                      ) : null}
                    </div>
                  )}

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {type === "client" ? (
                      <button
                        type="button"
                        onClick={() => setPoolPickerEntity(entity)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#0066cc]/30 text-[#0066cc] hover:bg-[#0066cc]/5"
                      >
                        Sales Pool
                      </button>
                    ) : null}
                    {clickableRow ? (
                      <button
                        type="button"
                        onClick={() => {
                          setNotice(null);
                          setDrawerId(entity.id);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-600 hover:border-slate-400"
                      >
                        View
                      </button>
                    ) : null}
                    {type === "staff" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setProfileEntity(entity)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#0066cc]/30 text-[#0066cc] hover:bg-[#0066cc]/5"
                        >
                          Profile
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayslipEntity(entity)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-600 hover:border-slate-400"
                        >
                          Payslip PDF
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      aria-label={"Edit " + entity.name}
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
                      aria-label={"Remove " + entity.name}
                      onClick={() => removeEntity(entity.id)}
                      className="p-2 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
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

      {profileEntity ? (
        <StaffProfileDrawer
          entity={profileEntity}
          onClose={() => setProfileEntity(null)}
        />
      ) : null}

      {payslipEntity ? (
        <PayslipPrintModal
          entity={payslipEntity}
          month={currentMonth}
          onClose={() => setPayslipEntity(null)}
        />
      ) : null}

      {poolPickerEntity ? (
        <SalesPoolPickerModal
          client={poolPickerEntity}
          onClose={() => setPoolPickerEntity(null)}
          onAdded={(campaignName) => {
            setNotice(poolPickerEntity.name + " added to " + campaignName + ".");
          }}
        />
      ) : null}

      {drawerEntity ? (
        <EntityDetailDrawer
          entity={drawerEntity}
          type={type}
          onClose={() => {
            setDrawerId(null);
            if (linkedClientParam) {
              const next = new URLSearchParams(searchParams);
              next.delete("client");
              setSearchParams(next, { replace: true });
            }
          }}
        />
      ) : null}

      {importOpen ? (
        <SmartImportDialog kind={type} onClose={() => setImportOpen(false)} />
      ) : null}

      {dropInOpen && type === "client" ? (
        <DropInOnboardingDialog onClose={() => setDropInOpen(false)} />
      ) : null}
    </div>
  );
};

export default EntityDirectory;
