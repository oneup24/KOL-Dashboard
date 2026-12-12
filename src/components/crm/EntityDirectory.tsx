import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Building2,
  HeartPulse,
  Package,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
} from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import SectionCard from "@/components/shared/SectionCard";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import { useSalesCampaigns } from "@/context/SalesCampaignsContext";
import { useSettlements } from "@/context/SettlementsContext";
import { formatHkd } from "@/utils/format";
import { netPayoutFromBreakdown, tenureFromHireDate } from "@/utils/staffPayouts";
import type { CrmEntity, SettlementRecord } from "@/types";
import EntityDialog from "@/components/crm/EntityDialog";
import PayslipPrintModal from "@/components/crm/PayslipPrintModal";
import StaffProfileDrawer from "@/components/crm/StaffProfileDrawer";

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

/**
 * A settlement still owed by a counterparty.
 *
 * A draft is not a receivable and a paid one is not owed, so neither counts:
 * only the records that have been approved, locked or pushed to Xero.
 */
const isOpen = (record: SettlementRecord): boolean =>
  record.status !== "paid" && record.status !== "draft";

/**
 * The non-KOL half of the unified CRM depot — clients, suppliers and staff.
 *
 * Reads and writes go through `CrmEntitiesContext`; this component never
 * touches the seed data directly. The money columns come from the settlements
 * ledger, so a client who owes money shows it here without anyone entering
 * the figure twice.
 */
const EntityDirectory = ({ type }: EntityDirectoryProps) => {
  const { getByType, removeEntity } = useCrmEntities();
  const { settlements } = useSettlements();
  const { salesCampaigns, addClientToPool } = useSalesCampaigns();
  const navigate = useNavigate();
  const [search, setSearch] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CrmEntity | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [profileEntity, setProfileEntity] = useState<CrmEntity | null>(null);
  const [payslipEntity, setPayslipEntity] = useState<CrmEntity | null>(null);

  /** The current pay period, e.g. "2026-12". */
  const currentMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }, []);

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

  /** The open money owed to or by one counterparty, by settlement category. */
  const openFor = useMemo(() => {
    const map = new Map<string, number>();
    for (const record of settlements) {
      if (!isOpen(record)) continue;
      const relevant =
        (type === "client" && record.category === "client_invoice") ||
        (type === "supplier" && record.category === "supplier_bill");
      if (!relevant) continue;
      map.set(record.entityId, (map.get(record.entityId) ?? 0) + record.amountHkd);
    }
    return map;
  }, [settlements, type]);

  /** The sales campaign a client would be pulled into. */
  const targetCampaign = useMemo(
    () =>
      salesCampaigns.find((campaign) => campaign.status === "Active") ??
      salesCampaigns[0],
    [salesCampaigns],
  );

  const pullIntoSalesPool = (entity: CrmEntity) => {
    if (!targetCampaign) {
      navigate("/campaigns/sales");
      return;
    }
    addClientToPool(targetCampaign.id, entity);
    setNotice(`${entity.name} added to ${targetCampaign.name}.`);
  };

  const openLabel = type === "client" ? "Open AR" : "Open AP";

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
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
        >
          <Plus size={16} /> Add {meta.singular}
        </button>
      </div>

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
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
            >
              <Plus size={16} /> Add {meta.singular}
            </button>
          }
        />
      ) : (
        <SectionCard noPadding>
          <div className="divide-y divide-slate-100">
            {rows.map((entity) => {
              const open = openFor.get(entity.id) ?? 0;
              const breakdown = entity.staffPayoutBreakdown;
              // The itemised breakdown is the real payout; the simple monthly
              // amount is only the fallback for a record without one.
              const monthlyPayout = breakdown
                ? netPayoutFromBreakdown(breakdown)
                : (entity.payoutDetails?.monthlyBaseAmount ?? 0);
              return (
                <div
                  key={entity.id}
                  className="px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/60"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-slate-900 truncate">{entity.name}</p>
                      <span className="text-[10px] font-mono text-slate-400">{entity.id}</span>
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

                  <div className="lg:text-right shrink-0">
                    {type === "client" || type === "supplier" ? (
                      <>
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                          {openLabel}
                        </p>
                        <p className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatHkd(open)}
                        </p>
                      </>
                    ) : (
                      <>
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
                            {entity.payoutDetails.method.replace("_", " ")}
                            {entity.payoutDetails.payoutDayOfMonth
                              ? ` · day ${entity.payoutDetails.payoutDayOfMonth}`
                              : ""}
                          </p>
                        ) : null}
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {type === "client" ? (
                      <button
                        type="button"
                        onClick={() => pullIntoSalesPool(entity)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#0066cc]/30 text-[#0066cc] hover:bg-[#0066cc]/5"
                      >
                        Sales Pool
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
    </div>
  );
};

export default EntityDirectory;
