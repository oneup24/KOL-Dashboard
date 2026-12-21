import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCommerce } from "@/context/CommerceContext";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { useActiveWorkspaceId } from "@/lib/workspaceStore";
import {
  MAX_DROP_IN_BYTES,
  MAX_DROP_IN_FILES,
  parseBusinessDocs,
  resolveDocMimeType,
  validateBusinessDocFiles,
  type AllowedDocMimeType,
  type ExtractedClient,
  type ExtractedCompanyProfile,
  type ExtractedInvoice,
  type ExtractedProduct,
} from "@/services/docImportApi";
import { formatDay, formatHkd } from "@/utils/format";
import type { CommerceProduct, CrmEntity, SettlementRecord } from "@/types";

/**
 * Drop-In AI Onboarding dialog.
 *
 * Three steps: pick 1-10 PDFs/photos, let the Edge Function read them in
 * memory, then review and import the extracted clients, products and invoice
 * drafts. Raw files never leave component state and never reach storage.
 * Invoice drafts are created as drafts only — nothing is approved or sent to
 * Xero from here.
 */

interface DropInOnboardingDialogProps {
  onClose: () => void;
}

type Step = "files" | "reading" | "review" | "summary";
type ReviewTab = "clients" | "products" | "invoices";
type DuplicatePolicy = "skip" | "update";

interface PickedFile {
  id: string;
  file: File;
  mimeType: AllowedDocMimeType;
}

interface ClientDraft extends ExtractedClient {
  key: string;
  originalName: string;
  include: boolean;
}

interface ProductDraft extends ExtractedProduct {
  key: string;
  originalName: string;
  include: boolean;
}

interface InvoiceDraft extends ExtractedInvoice {
  key: string;
  originalClientName: string;
  include: boolean;
}

interface ImportSummary {
  clientsCreated: number;
  productsCreated: number;
  invoicesCreated: number;
  updated: number;
  skipped: number;
}

const normalizeKey = (value: string): string => value.trim().toLowerCase();

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const parseMoneyInput = (raw: string): number => {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, roundMoney(parsed));
};

const formatMoneyValue = (value: number): string =>
  Number.isFinite(value) ? String(value) : "0";

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
};

const fileKindLabel = (mimeType: AllowedDocMimeType): string => {
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType === "image/jpeg") return "JPG";
  if (mimeType === "image/png") return "PNG";
  return "WebP";
};

const filesFromList = (list: FileList | null): File[] => {
  const files: File[] = [];
  if (!list) return files;
  for (let index = 0; index < list.length; index += 1) {
    const file = list.item(index);
    if (file) files.push(file);
  }
  return files;
};

const matchExistingClient = (
  name: string,
  map: Map<string, CrmEntity>,
): CrmEntity | undefined => {
  const key = normalizeKey(name);
  return key ? map.get(key) : undefined;
};

const matchExistingProduct = (
  product: ProductDraft,
  bySku: Map<string, CommerceProduct>,
  byName: Map<string, CommerceProduct>,
): CommerceProduct | undefined => {
  const skuKey = normalizeKey(product.sku ?? "");
  if (skuKey) {
    const matched = bySku.get(skuKey);
    if (matched) return matched;
  }
  const nameKey = normalizeKey(product.name);
  return nameKey ? byName.get(nameKey) : undefined;
};

const matchExistingInvoice = (
  invoice: InvoiceDraft,
  byRef: Map<string, SettlementRecord>,
  byDescription: Map<string, SettlementRecord>,
): SettlementRecord | undefined => {
  const refKey = normalizeKey(invoice.referenceNo ?? "");
  if (refKey) {
    const matched = byRef.get(refKey);
    if (matched) return matched;
  }
  const descKey = normalizeKey(invoice.description);
  return descKey ? byDescription.get(descKey) : undefined;
};

const resolveInvoiceClientKey = (invoice: InvoiceDraft, keys: Set<string>): string => {
  const primary = normalizeKey(invoice.clientName);
  if (primary && keys.has(primary)) return primary;
  const original = normalizeKey(invoice.originalClientName);
  if (original && keys.has(original)) return original;
  return "";
};

const buildUniqueSku = (
  rawSku: string | undefined,
  name: string,
  usedSkus: Set<string>,
): string => {
  const explicit = (rawSku ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 24);
  if (explicit && !usedSkus.has(explicit)) return explicit;
  const base =
    explicit || name.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "ITEM";
  let candidate = base;
  let suffix = 2;
  while (usedSkus.has(candidate)) {
    candidate = base + "-" + suffix;
    suffix += 1;
  }
  return candidate;
};

const DropInOnboardingDialog = ({ onClose }: DropInOnboardingDialogProps) => {
  const { entities, addEntity, updateEntity } = useCrmEntities();
  const {
    products: existingProducts,
    warehouses,
    addProduct,
    updateProduct,
  } = useCommerce();
  const { settlements, createSettlement, updateSettlement } = useSettlements();
  const activeWorkspaceId = useActiveWorkspaceId();

  const [step, setStep] = useState<Step>("files");
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [clientDrafts, setClientDrafts] = useState<ClientDraft[]>([]);
  const [productDrafts, setProductDrafts] = useState<ProductDraft[]>([]);
  const [invoiceDrafts, setInvoiceDrafts] = useState<InvoiceDraft[]>([]);
  const [companyProfile, setCompanyProfile] = useState<ExtractedCompanyProfile | undefined>(
    undefined,
  );
  const [activeTab, setActiveTab] = useState<ReviewTab>("clients");
  const [duplicatePolicy, setDuplicatePolicy] = useState<DuplicatePolicy>("skip");
  const [useBaseline, setUseBaseline] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    return () => {
      requestSeq.current += 1;
    };
  }, []);

  const existingClientByName = useMemo(() => {
    const map = new Map<string, CrmEntity>();
    for (const entity of entities) {
      if (entity.type !== "client") continue;
      const key = normalizeKey(entity.name);
      if (key && !map.has(key)) map.set(key, entity);
    }
    return map;
  }, [entities]);

  const existingProductBySku = useMemo(() => {
    const map = new Map<string, CommerceProduct>();
    for (const product of existingProducts) {
      const key = normalizeKey(product.sku);
      if (key && !map.has(key)) map.set(key, product);
    }
    return map;
  }, [existingProducts]);

  const existingProductByName = useMemo(() => {
    const map = new Map<string, CommerceProduct>();
    for (const product of existingProducts) {
      const key = normalizeKey(product.name);
      if (key && !map.has(key)) map.set(key, product);
    }
    return map;
  }, [existingProducts]);

  const existingInvoiceByRef = useMemo(() => {
    const map = new Map<string, SettlementRecord>();
    for (const record of settlements) {
      if (record.category !== "client_invoice") continue;
      const key = normalizeKey(record.referenceId ?? "");
      if (key && !map.has(key)) map.set(key, record);
    }
    return map;
  }, [settlements]);

  const existingInvoiceByDescription = useMemo(() => {
    const map = new Map<string, SettlementRecord>();
    for (const record of settlements) {
      if (record.category !== "client_invoice") continue;
      const key = normalizeKey(record.description);
      if (key && !map.has(key)) map.set(key, record);
    }
    return map;
  }, [settlements]);

  const clientResolutionKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const entity of entities) {
      if (entity.type !== "client") continue;
      const key = normalizeKey(entity.name);
      if (key) keys.add(key);
    }
    for (const client of clientDrafts) {
      const existing = matchExistingClient(client.name, existingClientByName);
      const included = client.include && (!existing || duplicatePolicy === "update");
      if (!included) continue;
      const currentKey = normalizeKey(client.name);
      if (currentKey) keys.add(currentKey);
      const originalKey = normalizeKey(client.originalName);
      if (originalKey) keys.add(originalKey);
    }
    return keys;
  }, [entities, clientDrafts, duplicatePolicy, existingClientByName]);

  const selectedClients = useMemo(
    () =>
      clientDrafts.filter((client) => {
        if (!client.include) return false;
        const existing = matchExistingClient(client.name, existingClientByName);
        return !existing || duplicatePolicy === "update";
      }),
    [clientDrafts, existingClientByName, duplicatePolicy],
  );

  const selectedProducts = useMemo(
    () =>
      productDrafts.filter((product) => {
        if (!product.include) return false;
        const existing = matchExistingProduct(
          product,
          existingProductBySku,
          existingProductByName,
        );
        return !existing || duplicatePolicy === "update";
      }),
    [productDrafts, existingProductBySku, existingProductByName, duplicatePolicy],
  );

  const selectedInvoices = useMemo(
    () =>
      invoiceDrafts.filter((invoice) => {
        if (!invoice.include) return false;
        if (!resolveInvoiceClientKey(invoice, clientResolutionKeys)) return false;
        const existing = matchExistingInvoice(
          invoice,
          existingInvoiceByRef,
          existingInvoiceByDescription,
        );
        if (!existing) return true;
        return duplicatePolicy === "update" && existing.status === "draft";
      }),
    [
      invoiceDrafts,
      clientResolutionKeys,
      existingInvoiceByRef,
      existingInvoiceByDescription,
      duplicatePolicy,
    ],
  );

  const baselineInvoiceClientKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const invoice of selectedInvoices) {
      const key = resolveInvoiceClientKey(invoice, clientResolutionKeys);
      if (key) keys.add(key);
    }
    return keys;
  }, [selectedInvoices, clientResolutionKeys]);

  const issuerDetected = useMemo(() => {
    if (!companyProfile) return false;
    return Boolean(
      companyProfile.brandName ||
        companyProfile.bankName ||
        companyProfile.accountName ||
        companyProfile.accountRef,
    );
  }, [companyProfile]);

  const addFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const known = new Set(picked.map((item) => item.id));
    const next = [...picked];
    let error: string | null = null;
    for (const file of incoming) {
      const id = file.name + "|" + file.size + "|" + file.lastModified;
      if (known.has(id)) continue;
      const mimeType = resolveDocMimeType(file);
      if (!mimeType) {
        error = "\"" + file.name + "\" is not a PDF, JPG, PNG or WebP file.";
        continue;
      }
      if (file.size <= 0) {
        error = "\"" + file.name + "\" is empty.";
        continue;
      }
      if (file.size > MAX_DROP_IN_BYTES) {
        error = "\"" + file.name + "\" is larger than 5 MB.";
        continue;
      }
      if (next.length >= MAX_DROP_IN_FILES) {
        error = "You can import up to " + MAX_DROP_IN_FILES + " documents at a time.";
        break;
      }
      known.add(id);
      next.push({ id, file, mimeType });
    }
    setPicked(next);
    setFileError(error);
  };

  const removeFile = (id: string) => {
    setPicked((prev) => prev.filter((item) => item.id !== id));
    setFileError(null);
  };

  const onFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(filesFromList(event.target.files));
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (step !== "files") return;
    addFiles(filesFromList(event.dataTransfer.files));
  };

  const backToFiles = () => {
    requestSeq.current += 1;
    setParseError(null);
    setImportError(null);
    setSummary(null);
    setStep("files");
  };

  const startExtraction = async () => {
    const files = picked.map((item) => item.file);
    const validationError = validateBusinessDocFiles(files);
    if (validationError) {
      setFileError(validationError);
      return;
    }
    setFileError(null);
    setParseError(null);
    setImportError(null);
    setSummary(null);
    setStep("reading");

    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    const result = await parseBusinessDocs(files, activeWorkspaceId);
    if (requestSeq.current !== seq) return;

    if (!result.ok || !result.data) {
      setParseError(result.error ?? "Could not read the documents right now. Please try again.");
      return;
    }

    const data = result.data;
    setClientDrafts(
      data.clients.map((client, index) => ({
        ...client,
        key: "client-" + index,
        originalName: client.name,
        include: true,
      })),
    );
    setProductDrafts(
      data.products.map((product, index) => ({
        ...product,
        key: "product-" + index,
        originalName: product.name,
        include: true,
      })),
    );
    setInvoiceDrafts(
      data.invoices.map((invoice, index) => ({
        ...invoice,
        key: "invoice-" + index,
        originalClientName: invoice.clientName,
        include: true,
      })),
    );
    setCompanyProfile(data.companyProfile);
    setDuplicatePolicy("skip");
    setUseBaseline(false);
    setActiveTab(
      data.clients.length > 0
        ? "clients"
        : data.products.length > 0
          ? "products"
          : "invoices",
    );
    setStep("review");
  };

  const updateClient = (key: string, partial: Partial<ClientDraft>) => {
    setClientDrafts((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...partial } : row)),
    );
  };

  const updateProductDraft = (key: string, partial: Partial<ProductDraft>) => {
    setProductDrafts((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...partial } : row)),
    );
  };

  const updateInvoice = (key: string, partial: Partial<InvoiceDraft>) => {
    setInvoiceDrafts((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...partial } : row)),
    );
  };

  const runImport = () => {
    setImportError(null);
    if (
      selectedClients.length === 0 &&
      selectedProducts.length === 0 &&
      selectedInvoices.length === 0
    ) {
      setImportError("Select at least one item to import.");
      return;
    }
    for (const client of selectedClients) {
      if (!client.name.trim()) {
        setImportError("Every selected client needs a name.");
        return;
      }
    }
    for (const product of selectedProducts) {
      if (!product.name.trim()) {
        setImportError("Every selected product needs a name.");
        return;
      }
      if (!Number.isFinite(product.unitPriceHkd) || product.unitPriceHkd < 0) {
        setImportError("Unit prices must be 0 or more.");
        return;
      }
    }
    for (const invoice of selectedInvoices) {
      if (!invoice.clientName.trim()) {
        setImportError("Every selected invoice draft needs a client.");
        return;
      }
      if (!invoice.description.trim()) {
        setImportError("Every selected invoice draft needs a description.");
        return;
      }
      if (!Number.isFinite(invoice.amountHkd) || invoice.amountHkd < 0) {
        setImportError("Invoice amounts must be 0 or more.");
        return;
      }
    }

    let clientsCreated = 0;
    let productsCreated = 0;
    let invoicesCreated = 0;
    let updated = 0;
    let skipped = 0;

    const baselineAllowed = (client: ClientDraft, existing?: CrmEntity): boolean => {
      if (!useBaseline) return false;
      const amount = client.totalAmountHkd;
      if (amount === undefined || !Number.isFinite(amount) || amount <= 0) return false;
      if (
        existing &&
        typeof existing.historicalAmountHkd === "number" &&
        existing.historicalAmountHkd > 0
      ) {
        return false;
      }
      const currentKey = normalizeKey(client.name);
      const originalKey = normalizeKey(client.originalName);
      if (
        (currentKey && baselineInvoiceClientKeys.has(currentKey)) ||
        (originalKey && baselineInvoiceClientKeys.has(originalKey))
      ) {
        return false;
      }
      return true;
    };

    // ---- Clients ----
    const clientIdByName = new Map<string, string>();
    for (const entity of entities) {
      if (entity.type !== "client") continue;
      const key = normalizeKey(entity.name);
      if (key && !clientIdByName.has(key)) clientIdByName.set(key, entity.id);
    }

    for (const client of clientDrafts) {
      const name = client.name.trim();
      if (!name) continue;
      const key = normalizeKey(name);
      const existing = matchExistingClient(name, existingClientByName);
      if (existing) {
        if (duplicatePolicy !== "update" || !client.include) {
          skipped += 1;
          continue;
        }
        const partial: Partial<CrmEntity> = { name };
        const contactPerson = client.contactPerson?.trim();
        if (contactPerson) partial.contactPerson = contactPerson;
        const whatsapp = client.whatsapp?.trim();
        if (whatsapp) partial.whatsapp = whatsapp;
        const email = client.email?.trim();
        if (email) partial.email = email;
        const notes = client.notes?.trim();
        if (notes) partial.notes = notes;
        if (baselineAllowed(client, existing)) {
          partial.historicalAmountHkd = roundMoney(client.totalAmountHkd ?? 0);
        }
        updateEntity(existing.id, partial);
        updated += 1;
        clientIdByName.set(normalizeKey(existing.name), existing.id);
        clientIdByName.set(key, existing.id);
        clientIdByName.set(normalizeKey(client.originalName), existing.id);
        continue;
      }
      if (!client.include) continue;
      if (clientIdByName.has(key)) {
        skipped += 1;
        continue;
      }
      const historicalAmountHkd = baselineAllowed(client)
        ? roundMoney(client.totalAmountHkd ?? 0)
        : undefined;
      const created = addEntity({
        type: "client",
        name,
        contactPerson: client.contactPerson?.trim() || undefined,
        whatsapp: client.whatsapp?.trim() ?? "",
        email: client.email?.trim() ?? "",
        status: "active",
        tags: [],
        notes: client.notes?.trim() || undefined,
        historicalAmountHkd,
      });
      clientsCreated += 1;
      clientIdByName.set(normalizeKey(created.name), created.id);
      clientIdByName.set(normalizeKey(client.originalName), created.id);
    }

    // ---- Products / SKUs ----
    const usedSkus = new Set(
      existingProducts.map((product) => product.sku.trim().toUpperCase()),
    );
    const createdProductNameKeys = new Set<string>();
    const defaultWarehouseId =
      warehouses.find((warehouse) => warehouse.id === "HK-Main")?.id ??
      warehouses[0]?.id ??
      "HK-Main";

    for (const product of productDrafts) {
      const name = product.name.trim();
      if (!name) continue;
      const existing = matchExistingProduct(
        product,
        existingProductBySku,
        existingProductByName,
      );
      if (existing) {
        if (duplicatePolicy !== "update" || !product.include) {
          skipped += 1;
          continue;
        }
        const partial: Partial<CommerceProduct> = {
          name,
          unitPriceHkd: roundMoney(Math.max(0, product.unitPriceHkd)),
        };
        if (
          product.unitCostHkd !== undefined &&
          Number.isFinite(product.unitCostHkd) &&
          product.unitCostHkd >= 0
        ) {
          partial.unitCostHkd = roundMoney(product.unitCostHkd);
        }
        updateProduct(existing.sku, partial);
        updated += 1;
        continue;
      }
      if (!product.include) continue;
      const nameKey = normalizeKey(name);
      if (createdProductNameKeys.has(nameKey)) {
        skipped += 1;
        continue;
      }
      const sku = buildUniqueSku(product.sku, name, usedSkus);
      usedSkus.add(sku);
      createdProductNameKeys.add(nameKey);
      const unitCost =
        product.unitCostHkd !== undefined &&
        Number.isFinite(product.unitCostHkd) &&
        product.unitCostHkd >= 0
          ? roundMoney(product.unitCostHkd)
          : 0;
      addProduct({
        sku,
        name,
        unitPriceHkd: roundMoney(Math.max(0, product.unitPriceHkd)),
        unitCostHkd: unitCost,
        stockByWarehouse: { [defaultWarehouseId]: 0 },
        reorderThreshold: 5,
      });
      productsCreated += 1;
    }

    // ---- Invoice drafts ----
    const handledInvoiceRefs = new Set<string>();
    const handledInvoiceDescriptions = new Set<string>();

    for (const invoice of invoiceDrafts) {
      const description = invoice.description.trim();
      if (!description) continue;
      const clientKey = normalizeKey(invoice.clientName);
      const originalClientKey = normalizeKey(invoice.originalClientName);
      const entityId =
        (clientKey ? clientIdByName.get(clientKey) : undefined) ??
        (originalClientKey ? clientIdByName.get(originalClientKey) : undefined) ??
        "";
      if (!entityId) continue;

      const refKey = normalizeKey(invoice.referenceNo ?? "");
      const descKey = normalizeKey(description);
      const duplicateInBatch = refKey
        ? handledInvoiceRefs.has(refKey)
        : handledInvoiceDescriptions.has(descKey);
      if (duplicateInBatch) {
        skipped += 1;
        continue;
      }

      const existing = matchExistingInvoice(
        invoice,
        existingInvoiceByRef,
        existingInvoiceByDescription,
      );

      const noteParts: string[] = [];
      const issueDate = invoice.issueDate?.trim();
      if (issueDate) noteParts.push("Issued " + issueDate);
      noteParts.push(
        "AI read status: " + (invoice.likelyStatus === "paid" ? "Paid" : "Open AR"),
      );
      const inflowNote = noteParts.join(" · ");

      if (existing) {
        if (duplicatePolicy !== "update" || !invoice.include || existing.status !== "draft") {
          skipped += 1;
          if (refKey) handledInvoiceRefs.add(refKey);
          handledInvoiceDescriptions.add(descKey);
          continue;
        }
        const nextNotes =
          existing.notes && existing.notes.trim()
            ? existing.notes.trim() + " · " + inflowNote
            : inflowNote;
        updateSettlement(existing.id, {
          description,
          amountHkd: roundMoney(Math.max(0, invoice.amountHkd)),
          entityType: "client",
          entityId,
          entityName: invoice.clientName.trim() || existing.entityName,
          notes: nextNotes,
          ...(invoice.referenceNo?.trim()
            ? { referenceId: invoice.referenceNo.trim() }
            : {}),
          ...(invoice.dueDate?.trim() ? { dueDate: invoice.dueDate.trim() } : {}),
        });
        updated += 1;
        if (refKey) handledInvoiceRefs.add(refKey);
        handledInvoiceDescriptions.add(descKey);
        continue;
      }

      if (!invoice.include) continue;
      createSettlement({
        category: "client_invoice",
        entityType: "client",
        entityId,
        entityName: invoice.clientName.trim(),
        description,
        amountHkd: roundMoney(Math.max(0, invoice.amountHkd)),
        referenceId: invoice.referenceNo?.trim() || undefined,
        dueDate: invoice.dueDate?.trim() || undefined,
        notes: inflowNote,
      });
      invoicesCreated += 1;
      if (refKey) handledInvoiceRefs.add(refKey);
      handledInvoiceDescriptions.add(descKey);
    }

    setSummary({ clientsCreated, productsCreated, invoicesCreated, updated, skipped });
    setStep("summary");
  };

  const tabs: { id: ReviewTab; label: string; count: number }[] = [
    { id: "clients", label: "Clients", count: clientDrafts.length },
    { id: "products", label: "Products / SKUs", count: productDrafts.length },
    { id: "invoices", label: "Invoice Drafts", count: invoiceDrafts.length },
  ];

  const selectedTotal =
    selectedClients.length + selectedProducts.length + selectedInvoices.length;

  const stepSubtitle =
    step === "files"
      ? "Add old PDFs or photos of quotations and invoices — AI reads them into draft records."
      : step === "reading"
        ? "Reading your documents"
        : step === "review"
          ? "Review and approve what gets imported"
          : "Import complete";

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drop-in-onboarding-title"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="mt-0.5 inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-[#e6f0fb] text-[#0066cc]">
              <Sparkles size={18} />
            </span>
            <div className="min-w-0">
              <h2
                id="drop-in-onboarding-title"
                className="text-base font-semibold text-slate-900"
              >
                Drop-In AI Onboarding
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{stepSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex-shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-5 sm:px-6 py-5 overflow-y-auto flex-1">
          {step === "files" ? (
            <div className="space-y-4">
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  setDragActive(false);
                }}
                onDrop={onDrop}
                className={
                  "rounded-2xl border-2 border-dashed px-4 py-8 text-center cursor-pointer transition-colors " +
                  (dragActive
                    ? "border-[#0066cc] bg-[#eef5fd]"
                    : "border-slate-300 bg-slate-50/70 hover:border-slate-400")
                }
              >
                <Upload size={24} className="mx-auto text-[#0066cc]" />
                <p className="mt-2 text-sm font-medium text-slate-800">
                  Drag &amp; drop PDFs or photos here
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  or click to choose files · up to 10 files, max 5 MB each
                </p>
                <p className="mt-1 text-[11px] text-slate-400">PDF, JPG, PNG or WebP</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,image/jpeg,image/png,image/webp"
                  className="hidden"
                  aria-label="Choose business documents"
                  onChange={onFileInputChange}
                />
              </div>

              {fileError ? (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                  <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>{fileError}</span>
                </div>
              ) : null}

              {picked.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Selected files ({picked.length}/{MAX_DROP_IN_FILES})
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setPicked([]);
                        setFileError(null);
                      }}
                      className="text-xs font-medium text-slate-500 hover:text-slate-700"
                    >
                      Clear all
                    </button>
                  </div>
                  <ul className="space-y-2">
                    {picked.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5"
                      >
                        <span className="inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                          {item.mimeType === "application/pdf" ? (
                            <FileText size={16} />
                          ) : (
                            <ImageIcon size={16} />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-800 truncate">
                            {item.file.name}
                          </p>
                          <p className="text-[11px] text-slate-400 tabular-nums">
                            {formatFileSize(item.file.size)}
                          </p>
                        </div>
                        <span className="hidden sm:inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          {fileKindLabel(item.mimeType)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFile(item.id)}
                          aria-label={"Remove " + item.file.name}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 size={15} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                Parsed in memory only — raw PDFs and photos are never stored in LegionOne.
              </div>
            </div>
          ) : null}

          {step === "reading" ? (
            parseError ? (
              <div className="py-4">
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3">
                  <AlertTriangle size={18} className="mt-0.5 flex-shrink-0 text-rose-600" />
                  <div>
                    <p className="text-sm font-semibold text-rose-900">
                      Could not read the documents
                    </p>
                    <p className="mt-1 text-sm text-rose-800">{parseError}</p>
                  </div>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={backToFiles}
                    className="w-full sm:w-auto px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                  >
                    Back to Files
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-10 flex flex-col items-center text-center" role="status">
                <Loader2 size={28} className="animate-spin text-[#0066cc]" />
                <p className="mt-3 text-sm font-medium text-slate-800">
                  {"AI is reading " +
                    picked.length +
                    " document" +
                    (picked.length === 1 ? "" : "s") +
                    " — usually takes 5–15 seconds…"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Keep this window open — raw files stay in memory only.
                </p>
              </div>
            )
          ) : null}

          {step === "review" ? (
            <div className="space-y-4">
              <p className="text-sm font-medium text-slate-800">
                {"Found " +
                  clientDrafts.length +
                  " clients · " +
                  productDrafts.length +
                  " products · " +
                  invoiceDrafts.length +
                  " invoice drafts"}
              </p>

              {issuerDetected ? (
                <div className="flex items-start gap-2 rounded-lg border border-[#cfe2f8] bg-[#f2f8ff] px-3 py-2.5 text-xs text-[#0052a3]">
                  <Sparkles size={15} className="mt-0.5 flex-shrink-0" />
                  <span>
                    Issuer profile detected — ready for M10B PDF templates
                    {companyProfile?.brandName ? " (" + companyProfile.brandName + ")" : ""}
                  </span>
                </div>
              ) : null}

              {clientDrafts.length === 0 &&
              productDrafts.length === 0 &&
              invoiceDrafts.length === 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                  The AI could not find any clients, products or invoice drafts in these
                  files. Try clearer scans or add more documents.
                </div>
              ) : null}

              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                    If a record already exists
                  </p>
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                    <button
                      type="button"
                      onClick={() => setDuplicatePolicy("skip")}
                      aria-pressed={duplicatePolicy === "skip"}
                      className={
                        "px-3 py-1.5 text-xs font-medium rounded-md transition-colors " +
                        (duplicatePolicy === "skip"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-500 hover:text-slate-700")
                      }
                    >
                      Skip existing
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplicatePolicy("update")}
                      aria-pressed={duplicatePolicy === "update"}
                      className={
                        "px-3 py-1.5 text-xs font-medium rounded-md transition-colors " +
                        (duplicatePolicy === "update"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-500 hover:text-slate-700")
                      }
                    >
                      Update existing
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 sm:max-w-[260px]">
                  {duplicatePolicy === "skip"
                    ? "Existing clients, products and invoice drafts are left untouched."
                    : "Existing drafts are updated; fields the AI did not find keep their current values."}
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Extracted records"
                className="flex flex-wrap gap-1 border-b border-slate-200"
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
                        aria-hidden="true"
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

              {activeTab === "clients" ? (
                <div role="tabpanel" aria-label="Clients" className="space-y-3">
                  {clientDrafts.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      No clients were found in these documents.
                    </p>
                  ) : (
                    <>
                      <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useBaseline}
                          onChange={(event) => setUseBaseline(event.target.checked)}
                          className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-slate-300 text-[#0066cc] focus:ring-[#0066cc]"
                        />
                        <span>
                          <span className="font-medium text-slate-800">
                            Use document totals as client historical baseline
                          </span>
                          <span className="block text-[11px] text-slate-500 mt-0.5">
                            Applied only to clients without an existing baseline or a selected
                            invoice draft — so revenue is never counted twice.
                          </span>
                        </span>
                      </label>

                      <ul className="space-y-2">
                        {clientDrafts.map((client, index) => {
                          const existing = matchExistingClient(
                            client.name,
                            existingClientByName,
                          );
                          const selectable = !existing || duplicatePolicy === "update";
                          const checked = selectable && client.include;
                          return (
                            <li
                              key={client.key}
                              className={
                                "rounded-xl border p-3 transition-colors " +
                                (checked
                                  ? "border-[#cfe2f8] bg-white"
                                  : "border-slate-200 bg-slate-50/60")
                              }
                            >
                              <div className="flex items-start gap-3">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!selectable}
                                  onChange={(event) =>
                                    updateClient(client.key, {
                                      include: event.target.checked,
                                    })
                                  }
                                  aria-label={
                                    "Include client " +
                                    (client.name || "row " + (index + 1))
                                  }
                                  className="mt-1.5 h-4 w-4 flex-shrink-0 rounded border-slate-300 text-[#0066cc] focus:ring-[#0066cc] disabled:opacity-40"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      value={client.name}
                                      onChange={(event) =>
                                        updateClient(client.key, {
                                          name: event.target.value,
                                        })
                                      }
                                      aria-label={"Client name " + (index + 1)}
                                      className="min-w-0 flex-1 sm:min-w-[220px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800 focus:border-[#0066cc] focus:ring-2 focus:ring-[#e6f0fb] outline-none"
                                    />
                                    {existing ? (
                                      <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                                        Existing
                                      </span>
                                    ) : null}
                                    {existing && duplicatePolicy === "skip" ? (
                                      <span className="text-[11px] text-slate-400">
                                        Skipped
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-500">
                                    {client.contactPerson ? (
                                      <p className="truncate">
                                        Contact:{" "}
                                        <span className="text-slate-700">
                                          {client.contactPerson}
                                        </span>
                                      </p>
                                    ) : null}
                                    {client.whatsapp ? (
                                      <p className="truncate">
                                        WhatsApp:{" "}
                                        <span className="text-slate-700 tabular-nums">
                                          {client.whatsapp}
                                        </span>
                                      </p>
                                    ) : null}
                                    {client.email ? (
                                      <p className="truncate">
                                        Email:{" "}
                                        <span className="text-slate-700">{client.email}</span>
                                      </p>
                                    ) : null}
                                    {client.totalAmountHkd !== undefined ? (
                                      <p className="tabular-nums">
                                        Doc total:{" "}
                                        <span className="text-slate-700">
                                          {formatHkd(client.totalAmountHkd)}
                                        </span>
                                      </p>
                                    ) : null}
                                  </div>
                                  {client.notes ? (
                                    <p className="mt-1.5 text-xs text-slate-500">
                                      {client.notes}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </div>
              ) : null}

              {activeTab === "products" ? (
                <div role="tabpanel" aria-label="Products / SKUs" className="space-y-2">
                  {productDrafts.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      No products were found in these documents.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {productDrafts.map((product, index) => {
                        const existing = matchExistingProduct(
                          product,
                          existingProductBySku,
                          existingProductByName,
                        );
                        const selectable = !existing || duplicatePolicy === "update";
                        const checked = selectable && product.include;
                        return (
                          <li
                            key={product.key}
                            className={
                              "rounded-xl border p-3 transition-colors " +
                              (checked
                                ? "border-[#cfe2f8] bg-white"
                                : "border-slate-200 bg-slate-50/60")
                            }
                          >
                            <div className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!selectable}
                                onChange={(event) =>
                                  updateProductDraft(product.key, {
                                    include: event.target.checked,
                                  })
                                }
                                aria-label={
                                  "Include product " +
                                  (product.name || "row " + (index + 1))
                                }
                                className="mt-1.5 h-4 w-4 flex-shrink-0 rounded border-slate-300 text-[#0066cc] focus:ring-[#0066cc] disabled:opacity-40"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={product.name}
                                    onChange={(event) =>
                                      updateProductDraft(product.key, {
                                        name: event.target.value,
                                      })
                                    }
                                    aria-label={"Product name " + (index + 1)}
                                    className="min-w-0 flex-1 sm:min-w-[200px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800 focus:border-[#0066cc] focus:ring-2 focus:ring-[#e6f0fb] outline-none"
                                  />
                                  <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                    {product.sku ? "SKU " + product.sku : "SKU on import"}
                                  </span>
                                  {existing ? (
                                    <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                                      Existing
                                    </span>
                                  ) : null}
                                  {existing && duplicatePolicy === "skip" ? (
                                    <span className="text-[11px] text-slate-400">Skipped</span>
                                  ) : null}
                                </div>
                                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span>Unit price HKD</span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      inputMode="decimal"
                                      defaultValue={formatMoneyValue(product.unitPriceHkd)}
                                      onChange={(event) =>
                                        updateProductDraft(product.key, {
                                          unitPriceHkd: parseMoneyInput(event.target.value),
                                        })
                                      }
                                      aria-label={
                                        "Unit price HKD for " +
                                        (product.name || "product " + (index + 1))
                                      }
                                      className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs tabular-nums text-slate-800 focus:border-[#0066cc] focus:ring-2 focus:ring-[#e6f0fb] outline-none"
                                    />
                                  </span>
                                  {product.unitCostHkd !== undefined ? (
                                    <span className="tabular-nums">
                                      Cost: {formatHkd(product.unitCostHkd)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}

              {activeTab === "invoices" ? (
                <div role="tabpanel" aria-label="Invoice Drafts" className="space-y-2">
                  {invoiceDrafts.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      No invoice drafts were found in these documents.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {invoiceDrafts.map((invoice, index) => {
                        const existing = matchExistingInvoice(
                          invoice,
                          existingInvoiceByRef,
                          existingInvoiceByDescription,
                        );
                        const lockedExisting = existing ? existing.status !== "draft" : false;
                        const clientResolved = Boolean(
                          resolveInvoiceClientKey(invoice, clientResolutionKeys),
                        );
                        const selectable =
                          clientResolved &&
                          (!existing || (duplicatePolicy === "update" && !lockedExisting));
                        const checked = selectable && invoice.include;
                        const label =
                          invoice.referenceNo ||
                          invoice.description ||
                          "draft " + (index + 1);
                        return (
                          <li
                            key={invoice.key}
                            className={
                              "rounded-xl border p-3 transition-colors " +
                              (checked
                                ? "border-[#cfe2f8] bg-white"
                                : "border-slate-200 bg-slate-50/60")
                            }
                          >
                            <div className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!selectable}
                                onChange={(event) =>
                                  updateInvoice(invoice.key, {
                                    include: event.target.checked,
                                  })
                                }
                                aria-label={"Include invoice draft " + label}
                                className="mt-1.5 h-4 w-4 flex-shrink-0 rounded border-slate-300 text-[#0066cc] focus:ring-[#0066cc] disabled:opacity-40"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="min-w-0 flex-1 text-sm font-medium text-slate-800 truncate">
                                    {invoice.description}
                                  </p>
                                  {existing ? (
                                    <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                                      Existing
                                    </span>
                                  ) : null}
                                  {existing && duplicatePolicy === "skip" ? (
                                    <span className="text-[11px] text-slate-400">Skipped</span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 text-xs text-slate-500 break-words">
                                  {invoice.clientName}
                                  {invoice.referenceNo
                                    ? " · Ref " + invoice.referenceNo
                                    : ""}
                                  {invoice.issueDate
                                    ? " · Issued " + formatDay(invoice.issueDate)
                                    : ""}
                                  {invoice.dueDate
                                    ? " · Due " + formatDay(invoice.dueDate)
                                    : ""}
                                </p>
                                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span>Amount HKD</span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      inputMode="decimal"
                                      defaultValue={formatMoneyValue(invoice.amountHkd)}
                                      onChange={(event) =>
                                        updateInvoice(invoice.key, {
                                          amountHkd: parseMoneyInput(event.target.value),
                                        })
                                      }
                                      aria-label={"Amount HKD for invoice " + label}
                                      className="w-28 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs tabular-nums text-slate-800 focus:border-[#0066cc] focus:ring-2 focus:ring-[#e6f0fb] outline-none"
                                    />
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span>Likely status</span>
                                    <select
                                      value={invoice.likelyStatus}
                                      onChange={(event) =>
                                        updateInvoice(invoice.key, {
                                          likelyStatus:
                                            event.target.value === "paid"
                                              ? "paid"
                                              : "open_ar",
                                        })
                                      }
                                      aria-label={"Likely status for invoice " + label}
                                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-[#0066cc] focus:ring-2 focus:ring-[#e6f0fb] outline-none"
                                    >
                                      <option value="open_ar">Open AR</option>
                                      <option value="paid">Paid</option>
                                    </select>
                                  </span>
                                </div>
                                {!clientResolved ? (
                                  <p className="mt-1.5 text-[11px] text-amber-700">
                                    No included client matches this invoice — include its
                                    client to import this draft.
                                  </p>
                                ) : null}
                                {existing &&
                                duplicatePolicy === "update" &&
                                lockedExisting ? (
                                  <p className="mt-1.5 text-[11px] text-amber-700">
                                    Existing invoice is already approved or locked — skipped.
                                  </p>
                                ) : null}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}

              {importError ? (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                  <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
                  <span>{importError}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          {step === "summary" && summary ? (
            <div className="py-6 flex flex-col items-center text-center">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <CheckCircle2 size={26} />
              </span>
              <p className="mt-3 text-base font-semibold text-slate-900">
                {"Imported " +
                  summary.clientsCreated +
                  " clients, " +
                  summary.productsCreated +
                  " products, " +
                  summary.invoicesCreated +
                  " invoice drafts."}
              </p>
              {summary.updated > 0 ? (
                <p className="mt-1 text-sm text-slate-600 tabular-nums">
                  {"Updated " +
                    summary.updated +
                    " existing record" +
                    (summary.updated === 1 ? "" : "s") +
                    "."}
                </p>
              ) : null}
              {summary.skipped > 0 ? (
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  {"Skipped " +
                    summary.skipped +
                    " existing duplicate" +
                    (summary.skipped === 1 ? "" : "s") +
                    "."}
                </p>
              ) : null}
              <p className="mt-3 max-w-md text-xs text-slate-500">
                Invoice drafts stay in Draft until you approve them — nothing was pushed to
                Xero.
              </p>
            </div>
          ) : null}
        </div>

        {step === "files" ? (
          <div className="px-5 sm:px-6 py-4 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                void startExtraction();
              }}
              disabled={picked.length === 0}
              className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
            >
              <Sparkles size={15} /> Extract with AI
            </button>
          </div>
        ) : null}

        {step === "review" ? (
          <div className="px-5 sm:px-6 py-4 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 flex-shrink-0">
            <p className="text-xs text-slate-500 tabular-nums">
              {"Selected: " +
                selectedClients.length +
                " client" +
                (selectedClients.length === 1 ? "" : "s") +
                " · " +
                selectedProducts.length +
                " product" +
                (selectedProducts.length === 1 ? "" : "s") +
                " · " +
                selectedInvoices.length +
                " invoice draft" +
                (selectedInvoices.length === 1 ? "" : "s")}
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
              <button
                type="button"
                onClick={backToFiles}
                className="w-full sm:w-auto px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
              >
                Back to Files
              </button>
              <button
                type="button"
                onClick={runImport}
                disabled={selectedTotal === 0}
                className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium disabled:bg-slate-200 disabled:text-slate-400 disabled:hover:bg-slate-200"
              >
                <CheckCircle2 size={15} /> Confirm &amp; Import Selected
              </button>
            </div>
          </div>
        ) : null}

        {step === "summary" ? (
          <div className="px-5 sm:px-6 py-4 border-t border-slate-100 flex justify-end flex-shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2 bg-[#0066cc] hover:bg-[#0052a3] text-white rounded-lg text-sm font-medium"
            >
              Done
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default DropInOnboardingDialog;
