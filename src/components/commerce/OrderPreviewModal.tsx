import { useEffect, useId } from "react";
import { Printer, X } from "lucide-react";
import { useSettlements } from "@/context/SettlementsContext";
import { warehouseName } from "@/utils/commerceRules";
import { formatHkd } from "@/utils/format";
import type { CommerceOrder } from "@/types";

interface OrderPreviewModalProps {
  order: CommerceOrder;
  onClose: () => void;
}

/** The margin on one line, as a percentage. */
const lineMargin = (price: number, cost: number): number =>
  price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0;

/**
 * The commercial document behind an order.
 *
 * The same thing the client is sent, on screen: what was ordered, at what
 * price, from which warehouse, and what it costs us. It is a preview, so it
 * changes nothing.
 */
const OrderPreviewModal = ({ order, onClose }: OrderPreviewModalProps) => {
  const uid = useId();
  const { settlements } = useSettlements();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  const linked = order.settlementId
    ? settlements.find((record) => record.id === order.settlementId)
    : undefined;

  const totalUnits = order.lineItems.reduce((sum, line) => sum + line.quantity, 0);
  const orderMargin =
    order.totalHkd > 0
      ? Math.round(((order.totalHkd - order.costHkd) / order.totalHkd) * 1000) / 10
      : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 id={uid + "-title"} className="text-lg font-semibold text-slate-900">
              {order.orderType === "quotation" ? "Quotation" : "Sales Order"}
            </h3>
            <p className="text-sm text-slate-500 mt-0.5 break-all">
              {order.referenceNo || order.id} · {order.clientName}
            </p>
            {order.importedFromInbox ? (
              <p className="text-[11px] text-emerald-700 mt-1">
                Imported from Document Inbox · 已核對
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:border-slate-400"
            >
              <Printer size={13} />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="px-6 py-5 overflow-y-auto">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
            <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Client
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
                {order.clientName}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Fulfil from
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5">
                {warehouseName(order.warehouseId)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Items
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5 tabular-nums">
                {order.lineItems.length} line{order.lineItems.length === 1 ? "" : "s"} ·{" "}
                {totalUnits} unit{totalUnits === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Margin
              </p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5 tabular-nums">
                {orderMargin}%
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-slate-500 border-b border-slate-200/80">
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3 text-right">Qty</th>
                  <th className="py-2 pr-3 text-right">Unit price</th>
                  <th className="py-2 pr-3 text-right">Line total</th>
                  <th className="py-2 text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {order.lineItems.map((line, index) => (
                  <tr key={index} className="border-b border-slate-50 last:border-0">
                    <td className="py-2 pr-3 font-medium text-slate-900 whitespace-nowrap">
                      {line.sku}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      {line.name}
                      {line.label ? (
                        <span className="block text-[10px] text-slate-400 mt-0.5">
                          {line.label}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right text-slate-700 tabular-nums">
                      {line.quantity}
                    </td>
                    <td className="py-2 pr-3 text-right text-slate-700 tabular-nums">
                      {formatHkd(line.unitPriceHkd)}
                    </td>
                    <td className="py-2 pr-3 text-right font-medium text-slate-900 tabular-nums">
                      {formatHkd(line.quantity * line.unitPriceHkd)}
                    </td>
                    <td className="py-2 text-right text-slate-700 tabular-nums">
                      {line.unitCostHkd > 0
                        ? lineMargin(line.unitPriceHkd, line.unitCostHkd) + "%"
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200/80">
                  <td colSpan={4} className="py-3 text-right text-xs uppercase tracking-wider text-slate-500">
                    Total
                  </td>
                  <td className="py-3 text-right text-base font-bold text-slate-900 tabular-nums">
                    {formatHkd(order.totalHkd)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>

          {linked ? (
            <div className="mt-5 rounded-lg border border-slate-200/80 px-4 py-3">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                Linked settlement
              </p>
              <p className="text-sm text-slate-800 mt-1">
                {linked.id} · {formatHkd(linked.amountHkd)} · {linked.status.replace(/_/g, " ")}
              </p>
              {linked.xeroRef ? (
                <p className="text-xs text-slate-500 mt-1">Xero ref: {linked.xeroRef}</p>
              ) : null}
            </div>
          ) : null}

          {order.notes ? (
            <p className="mt-4 text-xs text-slate-500">Notes: {order.notes}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default OrderPreviewModal;
