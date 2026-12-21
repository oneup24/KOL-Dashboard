import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Inbox,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import PageHeader from "@/components/shared/PageHeader";
import DropInOnboardingDialog from "@/components/shared/DropInOnboardingDialog";
import {
  useCommerce,
  type NewCommerceProductInput,
} from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useDocumentInbox } from "@/context/DocumentInboxContext";
import { useSettlements } from "@/context/SettlementsContext";
import { resolveDocMimeType } from "@/services/docImportApi";
import { formatDay, formatHkd } from "@/utils/format";
import type {
  ClientStage,
  CommerceProduct,
  CrmContact,
  CrmEntity,
  DocumentInboxItem,
  DocumentInboxPayload,
  DocumentInboxStatus,
  DocumentInboxType,
} from "@/types";

const DOC_TYPE_META: Record<
  DocumentInboxType,
  { short: string; pill: string; label: string }
> = {
  quotation: { short: "Quotation", pill: "Quotation 報價單", label: "Quotation 報價單" },
  invoice: { short: "Invoice", pill: "Invoice 發票", label: "Invoice 發票" },
  receipt: { short: "Receipt", pill: "Receipt 收據", label: "Receipt 收據" },
};

const DOC_TYPES: DocumentInboxType[] = ["quotation", "invoice", "receipt"];

const normalizeKey = (value: string): string => value.trim().toLowerCase();

const round2 = (value: number): number => Math.round(value * 100) / 100;

const newContactId = (): string =>
  "contact-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);

const parseAmountInput = (raw: string): number | null => {
  const trimmed = raw.replace(/,/g, "").trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return round2(parsed);
};

const formatAmountInput = (value: number): string =>
  Number.isFinite(value) ? String(value) : "0";

/** Dedupes by lowercased name or email, trims, and guarantees one primary. */
const normalizeContactList = (contacts: CrmContact[]): CrmContact[] => {
  const cleaned: CrmContact[] = [];
  for (const contact of contacts) {
    const name = contact.name.trim();
    if (!name) continue;
    const email = contact.email?.trim() || undefined;
    const key = name.toLowerCase();
    const emailKey = email?.toLowerCase() ?? "";
    const matchIndex = cleaned.findIndex(
      (candidate) =>
        candidate.name.trim().toLowerCase() === key ||
        (emailKey.length > 0 &&
          (candidate.email?.trim().toLowerCase() ?? "") === emailKey),
    );
    if (matchIndex >= 0) {
      const existing = cleaned[matchIndex];
      cleaned[matchIndex] = {
        ...existing,
        role: existing.role || contact.role?.trim() || undefined,
        whatsapp: existing.whatsapp || contact.whatsapp?.trim() || undefined,
        email: existing.email || email,
        isPrimary: existing.isPrimary === true || contact.isPrimary === true,
      };
      continue;
    }
    cleaned.push({
      id: contact.id || newContactId(),
      name,
      role: contact.role?.trim() || undefined,
      whatsapp: contact.whatsapp?.trim() || undefined,
      email,
      isPrimary: contact.isPrimary === true,
    });
  }
  if (cleaned.length === 0) return [];
  const primaryIndexRaw = cleaned.findIndex((contact) => contact.isPrimary === true);
  const primaryIndex = primaryIndexRaw >= 0 ? primaryIndexRaw : 0;
  return cleaned.map((contact, index) => ({
    ...contact,
    isPrimary: index === primaryIndex,
  }));
};

const matchClientByName = (
  name: string,
  clients: CrmEntity[],
): CrmEntity | undefined => {
  const key = normalizeKey(name);
  if (!key) return undefined;
  const exact = clients.find((client) => normalizeKey(client.name) === key);
  if (exact) return exact;
  return clients.find((client) => {
    const candidate = normalizeKey(client.name);
    return candidate.length > 0 && (candidate.includes(key) || key.includes(candidate));
  });
};

const legacyContactFromEntity = (entity: CrmEntity): CrmContact | undefined => {
  if (!entity.contactPerson && !entity.whatsapp && !entity.email) return undefined;
  return {
    id: "legacy-primary",
    name: entity.contactPerson?.trim() || entity.name,
    whatsapp: entity.whatsapp.trim() || undefined,
    email: entity.email.trim() || undefined,
    isPrimary: true,
  };
};

/** Merges incoming contacts into an existing client without duplicates or wiping fields. */
const mergeContactsForExisting = (
  entity: CrmEntity,
  incoming: CrmContact[],
): CrmContact[] => {
  const base = entity.contacts?.length
    ? normalizeContactList(entity.contacts)
    : (() => {
        const legacy = legacyContactFromEntity(entity);
        return legacy ? [legacy] : [];
      })();
  const hadPrimary = base.some((contact) => contact.isPrimary === true);
  const merged = [...base];
  for (const contact of incoming) {
    const nameKey = contact.name.trim().toLowerCase();
    const emailKey = contact.email?.trim().toLowerCase() ?? "";
    const matchIndex = merged.findIndex(
      (candidate) =>
        candidate.name.trim().toLowerCase() === nameKey ||
        (emailKey.length > 0 &&
          (candidate.email?.trim().toLowerCase() ?? "") === emailKey),
    );
    if (matchIndex >= 0) {
      const existing = merged[matchIndex];
      merged[matchIndex] = {
        ...existing,
        role: existing.role || contact.role,
        whatsapp: existing.whatsapp || contact.whatsapp,
        email: existing.email || contact.email,
      };
      continue;
    }
    if (merged.length >= 20) continue;
    merged.push({
      ...contact,
      id: contact.id || newContactId(),
      isPrimary: hadPrimary ? false : contact.isPrimary === true,
    });
  }
  if (merged.length === 0) return [];
  let seenPrimary = false;
  return merged.map((contact) => {
    const isPrimary = contact.isPrimary === true && !seenPrimary;
    if (isPrimary) seenPrimary = true;
    return { ...contact, isPrimary };
  });
};

/** Adds missing service/catalogue lines to commerce_products when opted in. */
const addMissingProducts = (
  payload: DocumentInboxPayload,
  warehouseId: string,
  existingProducts: CommerceProduct[],
  addProduct: (input: NewCommerceProductInput) => unknown,
): void => {
  const candidates: {
    sku?: string;
    name: string;
    unitPriceHkd: number;
    unitCostHkd?: number;
  }[] = [];
  const seenNames = new Set<string>();
  const pushCandidate = (
    sku: string | undefined,
    name: string,
    unitPriceHkd: number,
    unitCostHkd?: number,
  ) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    const key = cleanName.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);
    candidates.push({
      sku,
      name: cleanName,
      unitPriceHkd: round2(Math.max(0, unitPriceHkd)),
      unitCostHkd,
    });
  };

  if (payload.products?.length) {
    for (const product of payload.products) {
      pushCandidate(product.sku, product.name, product.unitPriceHkd, product.unitCostHkd);
    }
  }
  for (const line of payload.lineItems ?? []) {
    const qty = line.qty !== undefined && line.qty > 0 ? line.qty : 1;
    const price =
      line.unitPriceHkd !== undefined
        ? line.unitPriceHkd
        : line.amountHkd !== undefined
          ? line.amountHkd / qty
          : 0;
    pushCandidate(undefined, line.name, price, 0);
  }

  const existingSkus = new Set(existingProducts.map((product) => product.sku.toLowerCase()));
  const existingNames = new Set(
    existingProducts.map((product) => product.name.trim().toLowerCase()),
  );
  const usedSkus = new Set(existingSkus);

  for (const candidate of candidates) {
    if (existingNames.has(candidate.name.toLowerCase())) continue;
    const rawSku = (candidate.sku ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 24);
    if (rawSku && existingSkus.has(rawSku.toLowerCase())) continue;
    const base =
      rawSku ||
      "SVC-" + candidate.name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) ||
      "SVC-ITEM";
    let sku = base;
    let suffix = 2;
    while (usedSkus.has(sku.toLowerCase())) {
      sku = base.slice(0, 20) + "-" + suffix;
      suffix += 1;
    }
    usedSkus.add(sku.toLowerCase());
    existingNames.add(candidate.name.toLowerCase());
    addProduct({
      sku,
      name: candidate.name,
      unitPriceHkd: candidate.unitPriceHkd,
      unitCostHkd: candidate.unitCostHkd ?? 0,
      stockByWarehouse: { [warehouseId]: 0 },
      reorderThreshold: 5,
    });
  }
};

interface InboxFormState {
  docType: DocumentInboxType;
  selectedClientId: string;
  clientName: string;
  clientAddress: string;
  contacts: CrmContact[];
  referenceNo: string;
  issueDate: string;
  dueDate: string;
  amount: string;
  description: string;
  notes: string;
  addProducts: boolean;
  verified: boolean;
}

const buildForm = (item: DocumentInboxItem, clients: CrmEntity[]): InboxFormState => {
  const contacts = normalizeContactList(item.payload.clientContacts ?? []);
  const matched = matchClientByName(item.payload.clientName, clients);
  return {
    docType: item.docType,
    selectedClientId: matched ? matched.id : "",
    clientName: matched ? matched.name : item.payload.clientName,
    clientAddress: item.payload.clientAddress ?? "",
    contacts,
    referenceNo: item.payload.referenceNo ?? "",
    issueDate: item.payload.issueDate ?? "",
    dueDate: item.payload.dueDate ?? "",
    amount: formatAmountInput(item.payload.amountHkd),
    description: item.payload.description ?? "",
    notes: item.payload.notes ?? "",
    addProducts: false,
    verified: item.verified,
  };
};

interface ImportConfirmation {
  itemId: string;
  clientId: string;
  clientName: string;
  recordType: DocumentInboxType;
  recordId: string;
  label: string;
  amountHkd: number;
}

interface InboxDetailProps {
  item: DocumentInboxItem;
  clients: CrmEntity[];
  onImported: (confirmation: ImportConfirmation) => void;
  onOpenClient: (clientId: string) => void;
}

const inputClass =
  "w-full min-w-0 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none disabled:bg-slate-50 disabled:text-slate-500";
const labelClass =
  "block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1";

const InboxDetail = ({ item, clients, onImported, onOpenClient }: InboxDetailProps) => {
  const {
    updateItem,
    toggleVerified,
    dismissItem,
    markImported,
    attachPreviewFile,
    getPreviewUrl,
  } = useDocumentInbox();
  const { products, warehouses, addProduct, createImportedQuotation } = useCommerce();
  const { addEntity, updateEntity } = useCrmEntities();
  const { createSettlement } = useSettlements();

  const editable = item.status === "pending";
  const [form, setForm] = useState<InboxFormState>(() => buildForm(item, clients));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const previewUrl = getPreviewUrl(item.id);
  const isPdf = item.mimeType === "application/pdf";
  const amountValue = parseAmountInput(form.amount);
  const payloadLineItems = item.payload.lineItems ?? [];

  const updateForm = (patch: Partial<InboxFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const unverifyIfNeeded = (wasVerified: boolean) => {
    if (!wasVerified || !editable) return;
    toggleVerified(item.id, false);
  };

  const changeDocType = (next: DocumentInboxType) => {
    if (!editable || next === form.docType) return;
    const wasVerified = form.verified;
    setForm((prev) => ({ ...prev, docType: next, verified: false }));
    unverifyIfNeeded(wasVerified);
    setNotice(null);
  };

  const changeMoneyField = (key: "referenceNo" | "amount", value: string) => {
    if (!editable) return;
    const wasVerified = form.verified && form[key] !== value;
    setForm((prev) => ({
      ...prev,
      [key]: value,
      verified: wasVerified ? false : prev.verified,
    }));
    if (wasVerified) toggleVerified(item.id, false);
    setNotice(null);
  };

  const handleVerifiedToggle = (next: boolean) => {
    if (!editable) return;
    setForm((prev) => ({ ...prev, verified: next }));
    toggleVerified(item.id, next);
    setError(null);
  };

  const updateContact = (id: string, patch: Partial<CrmContact>) => {
    setForm((prev) => ({
      ...prev,
      contacts: prev.contacts.map((contact) =>
        contact.id === id ? { ...contact, ...patch } : contact,
      ),
    }));
  };

  const setPrimaryContact = (id: string) => {
    setForm((prev) => ({
      ...prev,
      contacts: prev.contacts.map((contact) => ({
        ...contact,
        isPrimary: contact.id === id,
      })),
    }));
  };

  const addContact = () => {
    setForm((prev) => ({
      ...prev,
      contacts: [
        ...prev.contacts,
        {
          id: newContactId(),
          name: "",
          isPrimary: prev.contacts.length === 0,
        },
      ],
    }));
  };

  const removeContact = (id: string) => {
    setForm((prev) => {
      const next = prev.contacts.filter((contact) => contact.id !== id);
      if (next.length > 0 && !next.some((contact) => contact.isPrimary === true)) {
        next[0] = { ...next[0], isPrimary: true };
      }
      return { ...prev, contacts: next };
    });
  };

  const selectClient = (value: string) => {
    if (value === "__new__") {
      setForm((prev) => ({ ...prev, selectedClientId: "" }));
      return;
    }
    const match = clients.find((client) => client.id === value);
    if (!match) return;
    setForm((prev) => ({
      ...prev,
      selectedClientId: match.id,
      clientName: match.name,
    }));
  };

  const changeClientName = (value: string) => {
    setForm((prev) => {
      let selectedClientId = prev.selectedClientId;
      if (selectedClientId) {
        const selected = clients.find((client) => client.id === selectedClientId);
        if (selected && normalizeKey(selected.name) !== normalizeKey(value)) {
          selectedClientId = "";
        }
      }
      return { ...prev, clientName: value, selectedClientId };
    });
  };

  const handlePreviewFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!resolveDocMimeType(file)) {
      setError("The preview file must be a PDF, JPG, PNG or WebP.");
      return;
    }
    attachPreviewFile(item.id, file);
    setError(null);
  };

  const buildPayload = (
    contacts: CrmContact[],
    amount: number,
  ): DocumentInboxPayload => {
    const referenceNo = form.referenceNo.trim();
    return {
      ...item.payload,
      referenceNo: referenceNo || undefined,
      issueDate: form.issueDate.trim() || undefined,
      dueDate: form.dueDate.trim() || undefined,
      amountHkd: amount,
      likelyStatus:
        form.docType === "receipt"
          ? "paid"
          : form.docType === "quotation"
            ? "open_ar"
            : item.payload.likelyStatus ?? "open_ar",
      description: form.description.trim(),
      clientName: form.clientName.trim(),
      clientAddress: form.clientAddress.trim() || undefined,
      clientContacts: contacts,
      notes: form.notes.trim() || undefined,
    };
  };

  const handleSave = () => {
    if (!editable) return;
    setError(null);
    const amount = parseAmountInput(form.amount);
    if (amount === null) {
      setError("Enter a valid total amount in HKD to save.");
      return;
    }
    const contacts = normalizeContactList(form.contacts);
    updateItem(item.id, {
      docType: form.docType,
      payload: buildPayload(contacts, amount),
    });
    toggleVerified(item.id, form.verified);
    setNotice("Saved — still in Pending until you confirm and import.");
  };

  const handleDismiss = () => {
    if (!editable) return;
    dismissItem(item.id);
  };

  const handleConfirmImport = () => {
    if (!editable) return;
    setError(null);
    setNotice(null);
    if (!form.verified) {
      setError("Tick 已核對 before importing this document.");
      return;
    }
    const clientName = form.clientName.trim();
    if (!clientName) {
      setError("Enter the client name before importing.");
      return;
    }
    const amount = parseAmountInput(form.amount);
    if (amount === null) {
      setError("Enter a valid total amount in HKD before importing.");
      return;
    }
    const referenceNo = form.referenceNo.trim();
    const description =
      form.description.trim() ||
      (referenceNo
        ? (form.docType === "receipt" ? "Receipt " : "Invoice ") + referenceNo
        : form.docType === "receipt"
          ? "Imported receipt"
          : form.docType === "invoice"
            ? "Imported invoice"
            : "Imported quotation");

    try {
      const contacts = normalizeContactList(form.contacts);
      const selected = form.selectedClientId
        ? clients.find((client) => client.id === form.selectedClientId)
        : undefined;
      const existing =
        selected ??
        clients.find((client) => normalizeKey(client.name) === normalizeKey(clientName));
      let client: CrmEntity;

      if (existing) {
        const mergedContacts = mergeContactsForExisting(existing, contacts);
        const currentStage: ClientStage = existing.clientStage ?? "active";
        let nextStage: ClientStage = currentStage;
        if (currentStage === "lead") {
          nextStage = form.docType === "quotation" ? "quoted" : "active";
        }
        const primary =
          mergedContacts.find((contact) => contact.isPrimary === true) ??
          mergedContacts[0];
        const partial: Partial<CrmEntity> = {
          contacts: mergedContacts,
          clientStage: nextStage,
        };
        if (primary) {
          partial.contactPerson = primary.name || existing.contactPerson;
          partial.whatsapp = primary.whatsapp || existing.whatsapp;
          partial.email = primary.email || existing.email;
        }
        updateEntity(existing.id, partial);
        client = { ...existing, ...partial };
      } else {
        const primary =
          contacts.find((contact) => contact.isPrimary === true) ?? contacts[0];
        const noteParts = [form.clientAddress.trim(), form.notes.trim()].filter(Boolean);
        client = addEntity({
          type: "client",
          name: clientName,
          contactPerson: primary?.name,
          whatsapp: primary?.whatsapp ?? "",
          email: primary?.email ?? "",
          status: "active",
          clientStage: form.docType === "quotation" ? "quoted" : "active",
          contacts,
          tags: [],
          notes: noteParts.length > 0 ? noteParts.join("\n") : undefined,
        });
      }

      if (form.addProducts) {
        addMissingProducts(
          item.payload,
          warehouses[0]?.id ?? "HK-KwaiChung",
          products,
          addProduct,
        );
      }

      const payload = buildPayload(contacts, amount);
      let linkedRecordId = "";

      if (form.docType === "quotation") {
        const sourceLines = item.payload.lineItems ?? [];
        const lines = sourceLines.map((line) => {
          const quantity = line.qty !== undefined && line.qty > 0 ? line.qty : 1;
          let unitPrice = line.unitPriceHkd;
          if (unitPrice === undefined) {
            unitPrice =
              line.amountHkd !== undefined ? round2(line.amountHkd / quantity) : 0;
          }
          return {
            sku: "IMPORTED",
            label: "Imported document line",
            name: line.name.trim() || "Service",
            quantity,
            unitPriceHkd: round2(Math.max(0, unitPrice)),
          };
        });
        if (lines.length === 0) {
          lines.push({
            sku: "IMPORTED",
            label: "Imported document total",
            name: description,
            quantity: 1,
            unitPriceHkd: amount,
          });
        }
        const order = createImportedQuotation({
          clientEntityId: client.id,
          clientName: client.name,
          warehouseId: warehouses[0]?.id,
          referenceNo: referenceNo || undefined,
          issueDate: form.issueDate.trim() || undefined,
          lines,
          totalHkd: amount,
          notes: form.notes.trim() || undefined,
        });
        linkedRecordId = order.id;
      } else {
        const noteParts = [
          form.docType === "receipt" ? "AI read: Receipt / Paid" : "",
          form.notes.trim(),
        ].filter(Boolean);
        const settlement = createSettlement({
          category: "client_invoice",
          entityType: "client",
          entityId: client.id,
          entityName: client.name,
          description,
          amountHkd: amount,
          referenceId: referenceNo || undefined,
          dueDate: form.dueDate.trim() || undefined,
          notes: noteParts.length > 0 ? noteParts.join("\n") : undefined,
          verified: true,
          importedFromInbox: true,
        });
        linkedRecordId = settlement.id;
      }

      updateItem(item.id, { docType: form.docType, payload });
      markImported(item.id, {
        linkedClientId: client.id,
        linkedRecordType: form.docType,
        linkedRecordId,
      });
      onImported({
        itemId: item.id,
        clientId: client.id,
        clientName: client.name,
        recordType: form.docType,
        recordId: linkedRecordId,
        label: referenceNo || description,
        amountHkd: amount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import this document.");
    }
  };

  const lineItemsRows = payloadLineItems;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6 items-start">
      {/* Left column: preview + line items */}
      <section className="min-w-0 bg-white rounded-xl border border-slate-200/80 overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Original document
            </p>
            <p className="text-sm font-semibold text-slate-900 mt-0.5 break-all">
              {item.fileName}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {DOC_TYPE_META[item.docType].short} · {item.provider} ·{" "}
              {formatDay(item.createdAt)}
            </p>
          </div>
          <span
            className={
              "inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full border shrink-0 " +
              (item.status === "pending"
                ? "bg-amber-50 text-amber-700 border-amber-200"
                : item.status === "imported"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-slate-100 text-slate-500 border-slate-200")
            }
          >
            {item.status === "pending"
              ? "Pending"
              : item.status === "imported"
                ? "Imported"
                : "Dismissed"}
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {previewUrl ? (
            isPdf ? (
              <iframe
                title={"Preview of " + item.fileName}
                src={previewUrl}
                className="w-full h-[460px] rounded-lg border border-slate-200 bg-slate-50"
              />
            ) : (
              <img
                src={previewUrl}
                alt={"Preview of " + item.fileName}
                className="w-full max-h-[460px] object-contain rounded-lg border border-slate-200 bg-slate-50"
              />
            )
          ) : (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white border border-slate-200 text-slate-400">
                {isPdf ? <FileText size={18} /> : <ImageIcon size={18} />}
              </span>
              <p className="mt-3 text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                Original file preview is only kept during the upload session to save
                storage costs. Re-attach the file locally if you want to compare
                side-by-side.
              </p>
              <label className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-slate-400 cursor-pointer">
                <Upload size={13} /> Preview file
                <input
                  type="file"
                  accept=".pdf,image/jpeg,image/png,image/webp"
                  className="sr-only"
                  aria-label="Re-attach local preview file"
                  onChange={handlePreviewFile}
                />
              </label>
            </div>
          )}

          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Extracted line items
              </p>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {lineItemsRows.length} line{lineItemsRows.length === 1 ? "" : "s"}
              </span>
            </div>
            {lineItemsRows.length === 0 ? (
              <p className="text-xs text-slate-400 rounded-lg border border-dashed border-slate-200 px-3 py-3">
                No line items were extracted. The verified total below is used as a
                single service line on import.
              </p>
            ) : (
              <div className="w-full overflow-x-auto rounded-lg border border-slate-200/80">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 bg-slate-50 border-b border-slate-200/80">
                      <th className="py-2 px-3 font-semibold">Item</th>
                      <th className="py-2 px-2 font-semibold text-right">Qty</th>
                      <th className="py-2 px-2 font-semibold text-right">Unit</th>
                      <th className="py-2 px-3 font-semibold text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineItemsRows.map((line, index) => {
                      const qty = line.qty;
                      const lineAmount =
                        line.amountHkd !== undefined
                          ? line.amountHkd
                          : qty !== undefined && line.unitPriceHkd !== undefined
                            ? qty * line.unitPriceHkd
                            : undefined;
                      return (
                        <tr
                          key={index}
                          className="border-b border-slate-50 last:border-0"
                        >
                          <td className="py-2 px-3 text-slate-700 break-words">
                            {line.name}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-600 tabular-nums whitespace-nowrap">
                            {qty !== undefined ? qty : "—"}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-600 tabular-nums whitespace-nowrap">
                            {line.unitPriceHkd !== undefined
                              ? formatHkd(line.unitPriceHkd)
                              : "—"}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-900 font-medium tabular-nums whitespace-nowrap">
                            {lineAmount !== undefined ? formatHkd(lineAmount) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Right column: verification form */}
      <section className="min-w-0 bg-white rounded-xl border border-slate-200/80 overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Editable verification
            </p>
            <p className="text-sm font-semibold text-slate-900 mt-0.5">
              {editable ? "Check before importing" : "Reviewed document"}
            </p>
          </div>
          {!editable && item.linkedClientId ? (
            <button
              type="button"
              onClick={() => onOpenClient(item.linkedClientId ?? "")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#0066cc]/30 text-[#0066cc] text-xs font-medium hover:bg-[#0066cc]/5 shrink-0"
            >
              <Building2 size={13} /> Open client
            </button>
          ) : null}
        </div>

        <div className="p-4 sm:p-5 space-y-5">
          {!editable ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
              {item.status === "imported"
                ? "This document was imported" +
                  (item.linkedRecordId ? " as " + item.linkedRecordId : "") +
                  ". The stored payload is shown read-only."
                : "This document was dismissed and is kept for reference. It was not imported."}
            </div>
          ) : null}

          {/* Document type selector */}
          <div>
            <p className={labelClass}>Document Type</p>
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5 gap-0.5">
              {DOC_TYPES.map((type) => {
                const active = form.docType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    disabled={!editable}
                    aria-pressed={active}
                    onClick={() => changeDocType(type)}
                    className={
                      "px-3 py-1.5 text-xs font-medium rounded-md transition-colors disabled:opacity-60 " +
                      (active
                        ? "bg-[#0066cc] text-white shadow-sm"
                        : "text-slate-600 hover:text-slate-900 hover:bg-white")
                    }
                  >
                    {DOC_TYPE_META[type].pill}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Client match / create */}
          <div className="space-y-3">
            <div>
              <label htmlFor={"inbox-client-match-" + item.id} className={labelClass}>
                Client Match / Create
              </label>
              <select
                id={"inbox-client-match-" + item.id}
                value={form.selectedClientId || "__new__"}
                disabled={!editable}
                onChange={(event) => selectClient(event.target.value)}
                className={inputClass}
              >
                <option value="__new__">
                  + Create new client: {form.clientName.trim() || "…"}
                </option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name} — {client.id}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor={"inbox-client-name-" + item.id} className={labelClass}>
                  Client Name
                </label>
                <input
                  id={"inbox-client-name-" + item.id}
                  type="text"
                  value={form.clientName}
                  disabled={!editable}
                  onChange={(event) => changeClientName(event.target.value)}
                  placeholder="Client company name"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor={"inbox-client-address-" + item.id} className={labelClass}>
                  Client Address
                </label>
                <input
                  id={"inbox-client-address-" + item.id}
                  type="text"
                  value={form.clientAddress}
                  disabled={!editable}
                  onChange={(event) => updateForm({ clientAddress: event.target.value })}
                  placeholder="Billing address (optional)"
                  className={inputClass}
                />
              </div>
            </div>
          </div>

          {/* Multi-contacts */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className={labelClass + " mb-0"}>
                Contacts ({form.contacts.length})
              </p>
              {editable ? (
                <button
                  type="button"
                  onClick={addContact}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0066cc] hover:text-[#0052a3]"
                >
                  <Plus size={13} /> Add Contact
                </button>
              ) : null}
            </div>
            {form.contacts.length === 0 ? (
              <p className="text-xs text-slate-400 rounded-lg border border-dashed border-slate-200 px-3 py-2.5">
                No contacts extracted. Add a contact with a name, role, WhatsApp or
                email if the document shows one.
              </p>
            ) : (
              <div className="space-y-2">
                {form.contacts.map((contact, index) => (
                  <div
                    key={contact.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/40 p-2.5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={contact.name}
                        disabled={!editable}
                        onChange={(event) =>
                          updateContact(contact.id, { name: event.target.value })
                        }
                        placeholder={"Contact name " + (index + 1)}
                        aria-label={"Contact name " + (index + 1)}
                        className={inputClass + " flex-1"}
                      />
                      <label className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 whitespace-nowrap">
                        <input
                          type="radio"
                          name={"inbox-primary-" + item.id}
                          checked={contact.isPrimary === true}
                          disabled={!editable}
                          onChange={() => setPrimaryContact(contact.id)}
                          className="h-3.5 w-3.5 text-[#0066cc] focus:ring-[#0066cc]"
                        />
                        Primary
                      </label>
                      {editable ? (
                        <button
                          type="button"
                          onClick={() => removeContact(contact.id)}
                          aria-label={"Remove contact " + (index + 1)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                        >
                          <Trash2 size={14} />
                        </button>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={contact.role ?? ""}
                        disabled={!editable}
                        onChange={(event) =>
                          updateContact(contact.id, { role: event.target.value })
                        }
                        placeholder="Role e.g. ATTN / AP"
                        aria-label={"Role for contact " + (index + 1)}
                        className={inputClass}
                      />
                      <input
                        type="text"
                        value={contact.whatsapp ?? ""}
                        disabled={!editable}
                        onChange={(event) =>
                          updateContact(contact.id, { whatsapp: event.target.value })
                        }
                        placeholder="WhatsApp"
                        aria-label={"WhatsApp for contact " + (index + 1)}
                        className={inputClass}
                      />
                      <input
                        type="email"
                        value={contact.email ?? ""}
                        disabled={!editable}
                        onChange={(event) =>
                          updateContact(contact.id, { email: event.target.value })
                        }
                        placeholder="Email"
                        aria-label={"Email for contact " + (index + 1)}
                        className={inputClass}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Money verification box */}
          <div
            className={
              "rounded-xl border-2 p-4 space-y-3 transition-colors " +
              (form.verified
                ? "border-emerald-400 bg-emerald-50/40"
                : "border-amber-300 bg-amber-50/40")
            }
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Money Verification
              </p>
              <span
                className={
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border " +
                  (form.verified
                    ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                    : "bg-amber-100 text-amber-800 border-amber-200")
                }
              >
                {form.verified ? "已核對 Verified" : "Needs verification"}
              </span>
            </div>

            <div>
              <label htmlFor={"inbox-ref-" + item.id} className={labelClass}>
                Reference No.
              </label>
              <input
                id={"inbox-ref-" + item.id}
                type="text"
                value={form.referenceNo}
                disabled={!editable}
                onChange={(event) => changeMoneyField("referenceNo", event.target.value)}
                placeholder="e.g. QM25-016"
                className={inputClass + " font-medium"}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor={"inbox-issue-" + item.id} className={labelClass}>
                  Issue Date
                </label>
                <input
                  id={"inbox-issue-" + item.id}
                  type="date"
                  value={form.issueDate}
                  disabled={!editable}
                  onChange={(event) => updateForm({ issueDate: event.target.value })}
                  className={inputClass + " tabular-nums"}
                />
              </div>
              <div>
                <label htmlFor={"inbox-due-" + item.id} className={labelClass}>
                  Due Date
                </label>
                <input
                  id={"inbox-due-" + item.id}
                  type="date"
                  value={form.dueDate}
                  disabled={!editable}
                  onChange={(event) => updateForm({ dueDate: event.target.value })}
                  className={inputClass + " tabular-nums"}
                />
              </div>
            </div>

            <div>
              <label htmlFor={"inbox-amount-" + item.id} className={labelClass}>
                Total Amount (HKD)
              </label>
              <input
                id={"inbox-amount-" + item.id}
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={form.amount}
                disabled={!editable}
                onChange={(event) => changeMoneyField("amount", event.target.value)}
                className="w-full min-w-0 px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-2xl font-bold text-slate-900 tabular-nums focus:border-[#0066cc] focus:ring-2 focus:ring-[#e6f0fb] outline-none disabled:bg-slate-50 disabled:text-slate-500"
              />
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {amountValue !== null
                  ? "Preview: " + formatHkd(amountValue)
                  : "Enter a valid HKD amount."}
              </p>
            </div>

            <div>
              <label htmlFor={"inbox-desc-" + item.id} className={labelClass}>
                Description / Job Title
              </label>
              <input
                id={"inbox-desc-" + item.id}
                type="text"
                value={form.description}
                disabled={!editable}
                onChange={(event) => updateForm({ description: event.target.value })}
                placeholder="What the document is for"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor={"inbox-notes-" + item.id} className={labelClass}>
                Notes
              </label>
              <textarea
                id={"inbox-notes-" + item.id}
                rows={2}
                value={form.notes}
                disabled={!editable}
                onChange={(event) => updateForm({ notes: event.target.value })}
                placeholder="Anything to remember about this document"
                className={inputClass}
              />
            </div>
          </div>

          {/* Optional products toggle */}
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={form.addProducts}
              disabled={!editable}
              onChange={(event) => updateForm({ addProducts: event.target.checked })}
              className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-slate-300 text-[#0066cc] focus:ring-[#0066cc]"
            />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-slate-700">
                Also add line items to Products (SKU inventory)
              </span>
              <span className="block text-[11px] text-slate-500 mt-0.5">
                Off by default for service quotations so service lines do not pollute
                SKU inventory. The quotation itself keeps its exact lines either way.
              </span>
            </span>
          </label>

          {/* Mandatory tick-box gate */}
          <label
            className={
              "flex items-start gap-2.5 rounded-lg border px-3 py-3 cursor-pointer transition-colors " +
              (form.verified
                ? "border-emerald-300 bg-emerald-50"
                : "border-amber-300 bg-amber-50/70")
            }
          >
            <input
              type="checkbox"
              checked={form.verified}
              disabled={!editable}
              onChange={(event) => handleVerifiedToggle(event.target.checked)}
              className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span className="text-xs font-medium text-slate-800 leading-relaxed">
              已核對銀碼、單號與文件類型 (Verified amount, reference &amp; document
              type)
            </span>
          </label>

          {notice ? (
            <p
              role="status"
              className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2"
            >
              {notice}
            </p>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800"
            >
              <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {editable ? (
            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleDismiss}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-50"
              >
                <XCircle size={14} /> Dismiss
              </button>
              <div className="flex-1 hidden sm:block" />
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
              >
                <Save size={14} /> Save / Review Later
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={!form.verified}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0066cc] text-white text-xs font-semibold hover:bg-[#0052a3] disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
              >
                <CheckCircle2 size={14} /> 確認正式導入 (Confirm &amp; Import)
              </button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
};

const DocumentInboxPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { items, pendingCount } = useDocumentInbox();
  const { getByType } = useCrmEntities();
  const [activeTab, setActiveTab] = useState<DocumentInboxStatus>("pending");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ImportConfirmation | null>(null);
  const handledLocationKey = useRef<string>("");

  const clients = useMemo(() => getByType("client"), [getByType]);

  useEffect(() => {
    const state = location.state as
      | { justSent?: boolean; sentCount?: number }
      | null;
    if (state?.justSent && handledLocationKey.current !== location.key) {
      handledLocationKey.current = location.key;
      const count = state.sentCount ?? 1;
      setSentNotice(
        "Sent to Document Inbox — verify amounts before importing. (" +
          count +
          " document" +
          (count === 1 ? "" : "s") +
          ")",
      );
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.key, location.pathname, location.state, navigate]);

  const tabItems = useMemo(
    () => items.filter((item) => item.status === activeTab),
    [items, activeTab],
  );
  const selectedItem =
    tabItems.find((item) => item.id === selectedId) ?? tabItems[0] ?? null;

  const counts = useMemo(
    () => ({
      pending: pendingCount,
      imported: items.filter((item) => item.status === "imported").length,
      dismissed: items.filter((item) => item.status === "dismissed").length,
    }),
    [items, pendingCount],
  );

  const tabs: { id: DocumentInboxStatus; label: string; count: number }[] = [
    { id: "pending", label: "Pending", count: counts.pending },
    { id: "imported", label: "Imported", count: counts.imported },
    { id: "dismissed", label: "Dismissed", count: counts.dismissed },
  ];

  const openClient = (clientId: string) => {
    navigate("/crm/clients?client=" + encodeURIComponent(clientId));
  };

  const goToClient = () => {
    setUploadOpen(true);
  };

  return (
    <div className="space-y-5 min-w-0">
      <PageHeader
        title="Document Inbox"
        description="Parsed quotations, invoices and receipts wait here for verification. Tick 已核對 before 正式導入 — nothing reaches the ledger or CRM unverified."
        actions={
          <button
            type="button"
            onClick={goToClient}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
          >
            <Upload size={16} /> + Upload PDF / Photo
          </button>
        }
      />

      {sentNotice ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-[#cfe2f8] bg-[#f2f8ff] px-4 py-3 text-sm text-[#0052a3]"
        >
          <CheckCircle2 size={17} className="mt-0.5 flex-shrink-0" />
          <p className="flex-1 min-w-0">{sentNotice}</p>
          <button
            type="button"
            onClick={() => setSentNotice(null)}
            aria-label="Dismiss upload notice"
            className="text-[#0066cc] hover:text-[#0052a3] shrink-0"
          >
            <X size={16} />
          </button>
        </div>
      ) : null}

      {confirmation ? (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2 size={18} className="mt-0.5 flex-shrink-0 text-emerald-600" />
          <div className="flex-1 min-w-0">
            <p className="font-semibold">
              Imported {confirmation.label} — {confirmation.clientName}
            </p>
            <p className="text-xs text-emerald-700 mt-0.5 tabular-nums">
              {DOC_TYPE_META[confirmation.recordType].short} ·{" "}
              {formatHkd(confirmation.amountHkd)} · linked record{" "}
              {confirmation.recordId}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openClient(confirmation.clientId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-xs font-medium hover:bg-emerald-100"
            >
              <Building2 size={13} /> Open client
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("imported");
                setSelectedId(confirmation.itemId);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-xs font-medium hover:bg-emerald-100"
            >
              <ArrowRight size={13} /> View document
            </button>
            <button
              type="button"
              onClick={() => setConfirmation(null)}
              aria-label="Dismiss import confirmation"
              className="p-1 text-emerald-700 hover:text-emerald-900"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ) : null}

      <div
        role="tablist"
        aria-label="Document Inbox status"
        className="flex flex-wrap items-center gap-1 border-b border-slate-200"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={
                "inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors " +
                (active
                  ? "border-[#0066cc] text-[#0066cc]"
                  : "border-transparent text-slate-500 hover:text-slate-700")
              }
            >
              {tab.label}
              <span
                className={
                  "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums " +
                  (active
                    ? "bg-[#e6f0fb] text-[#0066cc]"
                    : "bg-slate-100 text-slate-500")
                }
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {tabItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-12 text-center">
          <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Inbox size={20} />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-700">
            {activeTab === "pending"
              ? "No documents waiting for verification"
              : activeTab === "imported"
                ? "Nothing imported yet"
                : "No dismissed documents"}
          </p>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            {activeTab === "pending"
              ? "Upload a quotation, invoice or receipt photo/PDF and AI will stage it here for you to verify."
              : "Documents appear here after you confirm or dismiss them from Pending."}
          </p>
          {activeTab === "pending" ? (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-[#0066cc] text-white rounded-lg text-sm font-medium hover:bg-[#0052a3]"
            >
              <Upload size={15} /> + Upload PDF / Photo
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4 min-w-0">
          {tabItems.length > 1 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {tabItems.map((item) => {
                const active = selectedItem?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    aria-pressed={active}
                    className={
                      "min-w-0 text-left rounded-lg border px-3 py-2.5 transition-colors " +
                      (active
                        ? "border-[#0066cc] bg-[#f2f8ff] ring-1 ring-[#0066cc]/20"
                        : "border-slate-200 bg-white hover:border-slate-300")
                    }
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 shrink-0">
                        {DOC_TYPE_META[item.docType].short}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 truncate">
                        {item.payload.referenceNo || item.fileName}
                      </span>
                      <span className="ml-auto text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                        {formatHkd(item.payload.amountHkd)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate mt-1">
                      {item.payload.clientName || "Unknown client"}
                    </p>
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <span
                        className={
                          "inline-flex items-center gap-1 text-[10px] font-medium " +
                          (item.verified ? "text-emerald-600" : "text-amber-600")
                        }
                      >
                        {item.verified ? "☑" : "☐"} 已核對
                      </span>
                      {item.imported ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600">
                          ☑ 已導入
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400">
                          ☐ 已導入
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}

          {selectedItem ? (
            <InboxDetail
              key={selectedItem.id}
              item={selectedItem}
              clients={clients}
              onImported={(nextConfirmation) => {
                setSentNotice(null);
                setConfirmation(nextConfirmation);
              }}
              onOpenClient={openClient}
            />
          ) : null}
        </div>
      )}

      {uploadOpen ? (
        <DropInOnboardingDialog onClose={() => setUploadOpen(false)} />
      ) : null}
    </div>
  );
};

export default DocumentInboxPage;
