import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle, Printer, Settings2, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { BrandedDocumentPreview } from "@/components/shared/BrandedDocumentSheet";
import { buildBrandedWhatsAppMessage, whatsAppShareUrl } from "@/utils/documentShare";
import type { BrandedDocKind, BrandedDocumentData, SettlementRecord } from "@/types";

interface BrandedDocumentModalProps {
  settlement: SettlementRecord;
  onClose: () => void;
}

type CustomValueMap = Record<BrandedDocKind, Record<string, string>>;

const KIND_PILLS: { kind: BrandedDocKind; label: string }[] = [
  { kind: "invoice", label: "Invoice 發票" },
  { kind: "receipt", label: "Receipt 收據" },
];

const emptyValues = (): CustomValueMap => ({ quotation: {}, invoice: {}, receipt: {} });

/**
 * Client-facing Invoice / Receipt preview and A4 print modal.
 *
 * Auto-selects Receipt once the settlement is paid, otherwise Invoice. Only
 * client-safe fields are passed to the renderer — never cost or margin.
 */
const BrandedDocumentModal = ({ settlement, onClose }: BrandedDocumentModalProps) => {
  const uid = useId();
  const { documentProfile } = useAuth();
  const { getEntityById } = useCrmEntities();
  const [kind, setKind] = useState<BrandedDocKind>(
    settlement.status === "paid" ? "receipt" : "invoice",
  );
  const [values, setValues] = useState<CustomValueMap>(emptyValues);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const template = documentProfile.templates[kind];
  const entity = getEntityById(settlement.entityId);
  const paid =
    kind === "receipt" || settlement.status === "paid" || Boolean(settlement.paidAt);

  const data = useMemo<BrandedDocumentData>(() => {
    const fallbackName = settlement.entityName.trim() || entity?.name.trim() || "Client";
    const lineName =
      settlement.description.trim() || settlement.referenceId?.trim() || settlement.id;
    return {
      kind,
      referenceNo: settlement.referenceId?.trim() || settlement.id,
      issueDate: settlement.createdAt ? settlement.createdAt.slice(0, 10) : undefined,
      dueDate: settlement.dueDate,
      clientName: fallbackName,
      clientContact: entity?.contactPerson?.trim() || undefined,
      clientPhone: entity?.whatsapp?.trim() || undefined,
      clientEmail: entity?.email?.trim() || undefined,
      lineItems: [
        {
          name: lineName,
          description: settlement.notes?.trim() || undefined,
          quantity: 1,
          unitPriceHkd: settlement.amountHkd,
          amountHkd: settlement.amountHkd,
        },
      ],
      totalHkd: settlement.amountHkd,
      paid,
      paidDate: settlement.paidAt,
      customValues: values[kind],
    };
  }, [kind, settlement, entity, paid, values]);

  const waMessage = buildBrandedWhatsAppMessage({
    profile: documentProfile,
    template,
    data,
  });
  const waUrl = whatsAppShareUrl(entity?.whatsapp, waMessage);

  const setCustomValue = (fieldId: string, next: string) => {
    setValues((prev) => ({
      ...prev,
      [kind]: { ...prev[kind], [fieldId]: next },
    }));
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-2 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="flex max-h-[94vh] w-full max-w-5xl min-w-0 flex-col overflow-hidden rounded-xl bg-white shadow-xl"
      >
        <div className="print-hidden flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h3 id={uid + "-title"} className="truncate text-base font-semibold text-slate-900 sm:text-lg">
              {template.title}
            </h3>
            <p className="mt-0.5 break-all text-xs text-slate-500 sm:text-sm">
              {settlement.referenceId || settlement.id} · {settlement.entityName}
            </p>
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
            {KIND_PILLS.map((pill) => {
              const active = kind === pill.kind;
              return (
                <button
                  key={pill.kind}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKind(pill.kind)}
                  className={
                    "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors " +
                    (active
                      ? "bg-[#0066cc] text-white shadow-sm"
                      : "text-slate-600 hover:text-slate-900")
                  }
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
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
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-100 px-2 py-4 sm:px-6">
          {template.customFields.length > 0 ? (
            <div className="print-hidden mx-auto mb-4 max-w-[820px] rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Per-document fields
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                Prefilled from the {kind} template — edit for this document before printing or sharing.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {template.customFields.map((field) => {
                  const inputId = uid + "-cf-" + field.id;
                  const fieldValue = values[kind][field.id] ?? field.defaultValue;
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
                        value={fieldValue}
                        onChange={(event) => setCustomValue(field.id, event.target.value)}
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
              data={data}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default BrandedDocumentModal;
