import type { SettlementStatus } from "@/types";

const statusStyles: Record<SettlementStatus, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  needs_info: "bg-orange-100 text-orange-700 border-orange-200",
  approved: "bg-blue-100 text-blue-700 border-blue-200",
  locked: "bg-amber-100 text-amber-700 border-amber-200",
  synced_to_xero: "bg-violet-100 text-violet-700 border-violet-200",
  paid: "bg-emerald-100 text-emerald-700 border-emerald-200",
};

const statusLabels: Record<SettlementStatus, string> = {
  draft: "Draft",
  needs_info: "Needs Info",
  approved: "Approved",
  locked: "Locked",
  synced_to_xero: "Synced to Xero",
  paid: "Paid",
};

/**
 * The settlement stage, shown as a badge.
 *
 * The shared `StatusBadge` handles campaign and KOL statuses only, so the
 * ledger carries its own — the vocabulary is different on purpose.
 */
const SettlementStatusBadge = ({ status }: { status: SettlementStatus }) => (
  <span
    className={`px-2.5 py-1 text-xs font-medium rounded-full border ${statusStyles[status]}`}
  >
    {statusLabels[status]}
  </span>
);

export default SettlementStatusBadge;