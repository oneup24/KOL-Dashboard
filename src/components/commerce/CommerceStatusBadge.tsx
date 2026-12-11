import type { CommerceOrderStatus } from "@/types";

const orderStyles: Record<CommerceOrderStatus, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  sent: "bg-blue-100 text-blue-700 border-blue-200",
  confirmed: "bg-amber-100 text-amber-700 border-amber-200",
  fulfilled: "bg-violet-100 text-violet-700 border-violet-200",
  invoiced: "bg-emerald-100 text-emerald-700 border-emerald-200",
  cancelled: "bg-rose-100 text-rose-700 border-rose-200",
};

const orderLabels: Record<CommerceOrderStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  confirmed: "Confirmed",
  fulfilled: "Fulfilled",
  invoiced: "Invoiced",
  cancelled: "Cancelled",
};

/**
 * Where a quotation or sales order has got to.
 *
 * The shared `StatusBadge` speaks the campaign and KOL vocabulary, so the
 * order book carries its own — the stages are genuinely different, and
 * widening the shared prop union would let a campaign status be rendered on
 * an order.
 */
const CommerceStatusBadge = ({ status }: { status: CommerceOrderStatus }) => (
  <span
    className={"px-2.5 py-1 text-xs font-medium rounded-full border " + orderStyles[status]}
  >
    {orderLabels[status]}
  </span>
);

/** Whether a SKU has fallen to or below the level that wants reordering. */
export const StockBadge = ({ low }: { low: boolean }) => (
  <span
    className={
      "px-2.5 py-1 text-xs font-medium rounded-full border " +
      (low
        ? "bg-amber-100 text-amber-700 border-amber-200"
        : "bg-emerald-100 text-emerald-700 border-emerald-200")
    }
  >
    {low ? "Low stock" : "In stock"}
  </span>
);

export default CommerceStatusBadge;
