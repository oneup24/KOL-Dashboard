import { useEffect } from "react";
import { AlertTriangle, Boxes, RotateCcw, X } from "lucide-react";
import { warehouseName } from "@/utils/commerceRules";
import { formatHkd } from "@/utils/format";
import type { CommerceOrder } from "@/types";

interface ConfirmConsequenceDialogProps {
  order: CommerceOrder;
  /** "Confirm Sales Order" takes the stock; "Issue Locked Invoice" moves the money. */
  action: "confirm_sales_order" | "issue_locked_invoice";
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * The consequence check before an action that cannot be quietly undone.
 *
 * Confirming a sales order takes stock out of a warehouse; issuing an
 * invoice moves money into the ledger and can be pushed to Xero. Both are
 * shown here first — exactly what changes, and what the way back is — so
 * neither is a single click that nobody read.
 */
const ConfirmConsequenceDialog = ({
  order,
  action,
  onConfirm,
  onClose,
}: ConfirmConsequenceDialogProps) => {
  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const isConfirm = action === "confirm_sales_order";
  const totalUnits = order.lineItems.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <span className="p-2 rounded-lg bg-[#0066cc]/10 text-[#0066cc]">
              {isConfirm ? <Boxes size={16} /> : <AlertTriangle size={16} />}
            </span>
            <div>
              <h3 className="text-lg font-semibold text-slate-900">
                {isConfirm ? "Confirm sales order" : "Issue locked invoice"}
              </h3>
              <p className="text-sm text-slate-500 mt-0.5">
                {order.id} · {order.clientName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <p className="text-xs font-medium text-slate-600">What will happen</p>
            {isConfirm ? (
              <p className="text-sm text-slate-800 mt-1">
                This order becomes a confirmed sales order and the stock below is taken out of{" "}
                <span className="font-medium">{warehouseName(order.warehouseId)}</span>.
              </p>
            ) : (
              <p className="text-sm text-slate-800 mt-1">
                A client invoice for{" "}
                <span className="font-medium tabular-nums">{formatHkd(order.totalHkd)}</span> is
                raised, approved and locked into the settlements ledger. The order then reads as
                invoiced and the stock stays deducted.
              </p>
            )}
          </div>

          <div>
            <p className="text-xs font-medium text-slate-600 mb-1.5">Stock impact</p>
            <div className="rounded-lg border border-slate-200/80 divide-y divide-slate-100">
              <div className="px-3 py-2 flex items-center justify-between text-xs text-slate-500">
                <span>Warehouse</span>
                <span className="font-medium text-slate-800">
                  {warehouseName(order.warehouseId)}
                </span>
              </div>
              {order.lineItems.map((line) => (
                <div
                  key={line.sku}
                  className="px-3 py-2 flex items-center justify-between text-xs"
                >
                  <span className="text-slate-700">
                    {line.sku} × {line.quantity}
                  </span>
                  <span className="font-medium text-rose-600 tabular-nums">
                    −{line.quantity} pcs
                  </span>
                </div>
              ))}
              <div className="px-3 py-2 flex items-center justify-between text-xs border-t border-slate-100">
                <span className="text-slate-500">Total units affected</span>
                <span className="font-medium text-slate-900 tabular-nums">{totalUnits} pcs</span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <div className="flex items-start gap-2">
              <RotateCcw size={15} className="text-amber-600 mt-0.5 flex-shrink-0" />
              <p className="text-xs text-amber-800">
                Before pushing to Xero, you can revert to Draft and the stock is restored
                automatically. Once the invoice is synced to Xero, changes require a Credit Note.
              </p>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 bg-[#0066cc] text-white text-sm font-medium rounded-lg hover:bg-[#0052a3]"
          >
            Confirm &amp; Execute
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfirmConsequenceDialog;
