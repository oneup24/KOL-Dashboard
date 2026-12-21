import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  FileText,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  useDocumentInbox,
  type NewDocumentInboxItemInput,
} from "@/context/DocumentInboxContext";
import { useActiveWorkspaceId } from "@/lib/workspaceStore";
import {
  MAX_DROP_IN_BYTES,
  MAX_DROP_IN_FILES,
  parseBusinessDocs,
  resolveDocMimeType,
  validateBusinessDocFiles,
  type AllowedDocMimeType,
  type ExtractedClient,
  type ExtractedInvoice,
} from "@/services/docImportApi";
import type {
  CrmContact,
  DocumentInboxType,
  DocumentLineItem,
} from "@/types";

/**
 * Drop-In AI Onboarding dialog.
 *
 * Step 1: pick 1-10 PDFs/photos. Step 2: the Edge Function reads them in
 * memory. Parsed documents are then staged in the Document Inbox — nothing
 * is written to the ledger or CRM until the founder ticks 已核對 there.
 * Raw files stay in memory for this session's preview only.
 */

interface DropInOnboardingDialogProps {
  onClose: () => void;
}

type Step = "files" | "reading";

interface PickedFile {
  id: string;
  file: File;
  mimeType: AllowedDocMimeType;
}

const normalizeKey = (value: string): string => value.trim().toLowerCase();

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

const inferDocType = (invoice: ExtractedInvoice): DocumentInboxType => {
  if (invoice.docType) return invoice.docType;
  const haystack = (invoice.referenceNo ?? "") + " " + invoice.description;
  if (/(quotation|報價單|\bqt\b|\bqm\b)/i.test(haystack)) return "quotation";
  if (/(receipt|收據|\bpaid\b|已付款)/i.test(haystack)) return "receipt";
  if (invoice.likelyStatus === "paid") return "receipt";
  return "invoice";
};

const findExtractedClient = (
  clientName: string,
  clients: ExtractedClient[],
): ExtractedClient | undefined => {
  const key = normalizeKey(clientName);
  if (!key) return undefined;
  const exact = clients.find((client) => normalizeKey(client.name) === key);
  if (exact) return exact;
  return clients.find((client) => {
    const candidate = normalizeKey(client.name);
    return candidate.length > 0 && (candidate.includes(key) || key.includes(candidate));
  });
};

const buildContacts = (
  client: ExtractedClient | undefined,
  fallbackName: string,
): CrmContact[] => {
  const contacts: CrmContact[] = [];
  if (client?.contacts?.length) {
    for (const raw of client.contacts) {
      const name = raw.name.trim();
      if (!name) continue;
      const key = normalizeKey(name);
      if (contacts.some((c) => normalizeKey(c.name) === key)) continue;
      contacts.push({
        id: "contact-" + (contacts.length + 1),
        name,
        role: raw.role?.trim() || undefined,
        whatsapp: raw.whatsapp?.trim() || undefined,
        email: raw.email?.trim() || undefined,
        isPrimary: contacts.length === 0,
      });
    }
  }
  if (
    contacts.length === 0 &&
    client &&
    (client.contactPerson || client.whatsapp || client.email)
  ) {
    contacts.push({
      id: "contact-1",
      name: client.contactPerson?.trim() || fallbackName,
      whatsapp: client.whatsapp?.trim() || undefined,
      email: client.email?.trim() || undefined,
      isPrimary: true,
    });
  }
  if (contacts.length > 0 && !contacts.some((c) => c.isPrimary)) {
    contacts[0] = { ...contacts[0], isPrimary: true };
  }
  return contacts;
};

const mapLineItems = (invoice: ExtractedInvoice): DocumentLineItem[] => {
  if (invoice.lineItems?.length) {
    return invoice.lineItems.map((item) => ({
      name: item.name,
      qty: item.qty,
      unitPriceHkd: item.unitPriceHkd,
      amountHkd: item.amountHkd,
    }));
  }
  if (invoice.amountHkd > 0) {
    return [
      {
        name: invoice.description || "Document total",
        qty: 1,
        unitPriceHkd: invoice.amountHkd,
        amountHkd: invoice.amountHkd,
      },
    ];
  }
  return [];
};

const DropInOnboardingDialog = ({ onClose }: DropInOnboardingDialogProps) => {
  const navigate = useNavigate();
  const activeWorkspaceId = useActiveWorkspaceId();
  const { addItems } = useDocumentInbox();
  const [step, setStep] = useState<Step>("files");
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);

  // Escape closes the dialog.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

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
    if (
      data.invoices.length === 0 &&
      data.clients.length === 0 &&
      data.products.length === 0
    ) {
      setParseError(
        "The AI could not find any client, product or document details in these files. Try clearer scans.",
      );
      return;
    }

    const provider = result.provider ?? "minimax";
    const entries: NewDocumentInboxItemInput[] = [];

    const fileForInvoice = (invoice: ExtractedInvoice, index: number): PickedFile => {
      const claimed = invoice.sourceFileName ? normalizeKey(invoice.sourceFileName) : "";
      if (claimed) {
        const match = picked.find(
          (item) =>
            normalizeKey(item.file.name) === claimed ||
            normalizeKey(item.file.name).includes(claimed) ||
            claimed.includes(normalizeKey(item.file.name)),
        );
        if (match) return match;
      }
      return picked[index] ?? picked[0];
    };

    if (data.invoices.length > 0) {
      data.invoices.forEach((invoice, index) => {
        const client = findExtractedClient(invoice.clientName, data.clients);
        const pickedFile = fileForInvoice(invoice, index);
        const docType = inferDocType(invoice);
        const contacts = buildContacts(client, invoice.clientName);
        entries.push({
          fileName: pickedFile?.file.name ?? invoice.sourceFileName ?? "document-" + (index + 1),
          mimeType: pickedFile?.mimeType ?? "application/pdf",
          provider,
          docType,
          previewFile: pickedFile?.file,
          payload: {
            referenceNo: invoice.referenceNo,
            issueDate: invoice.issueDate,
            dueDate: invoice.dueDate,
            amountHkd: invoice.amountHkd,
            likelyStatus: invoice.likelyStatus,
            description: invoice.description,
            clientName: invoice.clientName,
            clientAddress: undefined,
            clientContacts: contacts,
            lineItems: mapLineItems(invoice),
            products: data.products.map((product) => ({
              sku: product.sku,
              name: product.name,
              unitPriceHkd: product.unitPriceHkd,
              unitCostHkd: product.unitCostHkd,
            })),
            companyProfile: data.companyProfile,
            notes: client?.notes,
          },
        });
      });
    } else {
      // No invoice object came back, but there is still useful data: stage
      // one item per uploaded file so the founder can verify and classify.
      const firstClient = data.clients[0];
      const contacts = buildContacts(firstClient, firstClient?.name ?? "Client");
      for (const item of picked) {
        entries.push({
          fileName: item.file.name,
          mimeType: item.mimeType,
          provider,
          docType: "invoice",
          previewFile: item.file,
          payload: {
            amountHkd: firstClient?.totalAmountHkd ?? 0,
            likelyStatus: "open_ar",
            description:
              data.companyProfile?.brandName
                ? "Document from " + data.companyProfile.brandName
                : "Imported document — review extracted details",
            clientName: firstClient?.name ?? "Unknown client",
            clientAddress: undefined,
            clientContacts: contacts,
            lineItems:
              firstClient?.totalAmountHkd && firstClient.totalAmountHkd > 0
                ? [
                    {
                      name: "Document total",
                      qty: 1,
                      unitPriceHkd: firstClient.totalAmountHkd,
                      amountHkd: firstClient.totalAmountHkd,
                    },
                  ]
                : [],
            products: data.products.map((product) => ({
              sku: product.sku,
              name: product.name,
              unitPriceHkd: product.unitPriceHkd,
              unitCostHkd: product.unitCostHkd,
            })),
            companyProfile: data.companyProfile,
            notes: firstClient?.notes,
          },
        });
      }
    }

    const created = addItems(entries);
    if (created.length === 0) {
      setParseError("Nothing could be staged from these documents. Try again.");
      return;
    }
    onClose();
    navigate("/inbox", { state: { justSent: true, sentCount: created.length } });
  };

  const stepSubtitle =
    step === "files"
      ? "Add old PDFs or photos of quotations, invoices or receipts — AI reads them into the Document Inbox for verification first."
      : "Reading your documents into the staging inbox";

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
                Results wait in the Document Inbox until you verify them.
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

        {step === "reading" && parseError ? (
          <div className="px-5 sm:px-6 py-4 border-t border-slate-100 flex justify-end flex-shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default DropInOnboardingDialog;
