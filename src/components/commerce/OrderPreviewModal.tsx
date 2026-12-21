import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle, Printer, Receipt, Settings2, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { BrandedDocumentPreview } from "@/components/shared/BrandedDocumentSheet";
import { buildBrandedWhatsAppMessage, whatsAppShareUrl } from "@/utils/documentShare";
import { warehouseName } from "@/utils/commerceRules";
import { formatHkd } from "@/utils/format";
import type { BrandedDocumentData, CommerceOrder } from "@/types";

interface OrderPreviewModalProps {
  order: CommerceOrder;
  onClose: () => void;
}

type PreviewView = "client" | "internal";

/** The margin on one line, as a percentage. */
const lineMargin = (price: number, cost: number): number =>
  price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0;

/**
 * The commercial document behind an order.
 *
 * Defaults to the client-facing A4 document rendered from the workspace
 * quotation template (never carrying cost or margin). The Internal Margin
 * View is marked print-hidden so printing can never leak internal figures.
 */
const OrderPreviewModal = ({ order, onClose }: OrderPreviewModalProps) => {
  const uid = useId();
  const { documentProfile } = useAuth();
  const { confirmSalesOrder, issueLockedInvoiceFromOrder } = useCommerce();
  const { getEntityById } = useCrmEntities();
  const { settlements } = useSettlements();
  const [view, setView] = useState<PreviewView>("client");
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setCustomValues({});
    setActionNotice(null);
    setActionError(null);
  }, [order.id]);

  const canConvertToInvoice =
    order.status !== "invoiced" && order.status !== "cancelled" && !order.settlementId;

  const handleConvertToInvoice = () => {
    setActionNotice(null);
    setActionError(null);
    if (!order.stockDeducted) {
      const check = confirmSalesOrder(order.id);
      if (!check.ok) {
        const detail = check.shortages
          .map(
            (shortage) =>
              shortage.sku +
              " needs " +
              String(shortage.required) +
              ", " +
              String(shortage.available) +
              " available",
          )
          .join("; ");
        setActionError(
          detail
            ? "Not enough stock to convert — " + detail + "."
            : "This order cannot be converted to an invoice right now.",
        );
        return;
      }
    }
    const created = issueLockedInvoiceFromOrder(order.id);
    if (!created) {
      setActionError("This order already has an invoice.");
      return;
    }
    setActionNotice(
      "Invoice " +
        created.id +
        " created — open Settlements or Client Drawer to print Invoice / Receipt PDF.",
    );
  };

  const template = documentProfile.templates.quotation;
  const entity = getEntityById(order.clientEntityId);
  const linked = order.settlementId
    ? settlements.find((record) => record.id === order.settlementId)
    : undefined;

  const totalUnits = order.lineItems.reduce((sum, line) => sum + line.quantity, 0);
  const orderMargin =
    order.totalHkd > 0
      ? Math.round(((order.totalHkd - order.costHkd) / order.totalHkd) * 1000) / 10
      : 0;

  const documentData = useMemo<BrandedDocumentData>(() => {
    const clientName = order.clientName.trim() || entity?.name.trim() || "Client";
    return {
      kind: "quotation",
      referenceNo: order.referenceNo?.trim() || order.id,
      issueDate: order.issueDate || (order.createdAt ? order.createdAt.slice(0, 10) : undefined),
      clientName,
      clientContact: entity?.contactPerson?.trim() || undefined,
      clientPhone: entity?.whatsapp?.trim() || undefined,
      clientEmail: entity?.email?.trim() || undefined,
      lineItems: order.lineItems.map((line) => ({
        name: line.name,
        description: line.label?.trim() || undefined,
        quantity: line.quantity,
        unitPriceHkd: line.unitPriceHkd,
        amountHkd: line.quantity * line.unitPriceHkd,
      })),
      totalHkd: order.totalHkd,
      paid: false,
      customValues,
    };
  }, [order, entity, customValues]);

  const waUrl = whatsAppShareUrl(
    entity?.whatsapp,
    buildBrandedWhatsAppMessage({
      profile: documentProfile,
      template,
      data: documentData,
    }),
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-2 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="flex max-h-[92vh] w-full max-w-4xl min-w-0 flex-col overflow-hidden rounded-xl bg-white shadow-xl"
      >
        <div className="print-hidden flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h3 id={uid + "-title"} className="text-base font-semibold text-slate-900 sm:text-lg">
              {order.orderType === "quotation" ? "Quotation" : "Sales Order"}
            </h3>
            <p className="mt-0.5 break-all text-xs text-slate-500 sm:text-sm">
              {order.referenceNo || order.id} · {order.clientName}
            </p>
            {order.importedFromInbox ? (
              <p className="mt-1 text-[11px] text-emerald-700">
                Imported from Document Inbox · 已核對
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 text-slate-400 hover:text-slate-600"
          >
            <X size={20} />
          </button>
        </div>

        <div className="print-hidden flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5 sm:px-6">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              aria-pressed={view === "client"}
              onClick={() => setView("client")}
              className={
                "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors " +
                (view === "client"
                  ? "bg-[#0066cc] text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900")
              }
            >
              Client A4 Document
            </button>
            <button
              type="button"
              aria-pressed={view === "internal"}
              onClick={() => setView("internal")}
              className={
                "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors " +
                (view === "internal"
                  ? "bg-slate-800 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900")
              }
            >
              Internal Margin View
            </button>
          </div>

          {view === "client" ? (
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              {canConvertToInvoice ? (
                <button
                  type="button"
                  onClick={handleConvertToInvoice}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0066cc]/30 bg-[#eef5fd] px-3 py-1.5 text-xs font-medium text-[#0066cc] hover:bg-[#dcebfb]"
                >
                  <Receipt size={13} />
                  Convert to Invoice
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0066cc] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0055ad]"
              >
                <Printer size={13} />
                Print / Save A4 PDF
              </button>
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
              >
                <MessageCircle size={13} />
                Send via WhatsApp
              </a>
              <Link
                to="/settings?tab=templates"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-400"
              >
                <Settings2 size={13} />
                Edit Template
              </Link>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400 sm:ml-auto">
              Internal view is hidden from print — switch to Client A4 Document to print or share.
            </span>
          )}
        </div>

        {actionError ? (
          <div className="print-hidden border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 sm:px-6">
            {actionError}
          </div>
        ) : null}
        {actionNotice ? (
          <div className="print-hidden border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800 sm:px-6">
            {actionNotice}
          </div>
        ) : null}

        {view === "client" ? (
          <div className="min-h-0 flex-1 overflow-y-auto bg-slate-100 px-2 py-4 sm:px-6">
            {template.customFields.length > 0 ? (
              <div className="print-hidden mx-auto mb-4 max-w-[820px] rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Per-document fields
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Prefilled from the quotation template — edit for this quotation before printing
                  or sharing.
                </p>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {template.customFields.map((field) => {
                    const inputId = uid + "-cf-" + field.id;
                    const fieldValue = customValues[field.id] ?? field.defaultValue;
                    return (
                      <div key={field.id} className="min-w-0">
                        <label
                          htmlFor={inputId}
                          className="mb-1 block break-words text-[11px] font-medium text-slate-600"
                        >
                          {field.label || "Field"}
                        </label>
                        <input
                          id={inputId}
                          type="text"
                          value={fieldValue}
                          onChange={(event) =>
                            setCustomValues((prev) => ({
                              ...prev,
                              [field.id]: event.target.value,
                            }))
                          }
                          placeholder={field.defaultValue || "Enter value"}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="mx-auto max-w-[820px]">
              <BrandedDocumentPreview
                profile={documentProfile}
                template={template}
                data={documentData}
              />
            </div>
          </div>
        ) : (
          <div className="print-hidden min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Client
                </p>
                <p className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                  {order.clientName}
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Fulfil from
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">
                  {warehouseName(order.warehouseId)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Items
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums">
                  {order.lineItems.length} line{order.lineItems.length === 1 ? "" : "s"} ·{" "}
                  {totalUnits} unit{totalUnits === 1 ? "" : "s"}
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Margin
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums">
                  {orderMargin}%
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200/80 text-left text-xs font-medium text-slate-500">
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
                      <td className="whitespace-nowrap py-2 pr-3 font-medium text-slate-900">
                        {line.sku}
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {line.name}
                        {line.label ? (
                          <span className="mt-0.5 block text-[10px] text-slate-400">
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
                    <td
                      colSpan={4}
                      className="py-3 text-right text-xs uppercase tracking-wider text-slate-500"
                    >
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
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Linked settlement
                </p>
                <p className="mt-1 text-sm text-slate-800">
                  {linked.id} · {formatHkd(linked.amountHkd)} · {linked.status.replace(/_/g, " ")}
                </p>
                {linked.xeroRef ? (
                  <p className="mt-1 text-xs text-slate-500">Xero ref: {linked.xeroRef}</p>
                ) : null}
              </div>
            ) : null}

            {order.notes ? (
              <p className="mt-4 text-xs text-slate-500">Notes: {order.notes}</p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};

export default OrderPreviewModal;
