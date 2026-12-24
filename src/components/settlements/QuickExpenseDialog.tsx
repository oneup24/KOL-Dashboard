import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { Loader2, Receipt, ScanLine, Upload, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useSettlements } from "@/context/SettlementsContext";
import {
  MAX_DROP_IN_BYTES,
  parseBusinessDocs,
  resolveDocMimeType,
} from "@/services/docImportApi";
import { EXPENSE_CATEGORY_LABELS, EXPENSE_CATEGORY_ORDER } from "@/utils/bookkeeping";
import { todayIso } from "@/utils/cashflow";
import { formatHkd } from "@/utils/format";
import { hasNegativeNumber } from "@/utils/inputValidation";
import { expenseEntityId } from "@/utils/settlementRules";
import type { ExpenseCategory } from "@/types";

interface QuickExpenseDialogProps {
  onClose: () => void;
  onSaved?: (message: string) => void;
}

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

const normalizeIsoDate = (value?: string): string | undefined => {
  const head = value?.trim().slice(0, 10);
  return head && /^\d{4}-\d{2}-\d{2}$/.test(head) ? head : undefined;
};

/**
 * Quick Expense — manual everyday expense logging with an optional 1-click
 * AI receipt scan. The file is parsed in memory only; no file bytes are stored.
 */
const QuickExpenseDialog = ({ onClose, onSaved }: QuickExpenseDialogProps) => {
  const uid = useId();
  const scanInputId = `${uid}-scan`;
  const { activeWorkspaceId } = useAuth();
  const { createSettlement, createPaidExpense } = useSettlements();

  const [vendor, setVendor] = useState("");
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory>("other");
  const [amount, setAmount] = useState("");
  const [receiptDate, setReceiptDate] = useState(() => todayIso());
  const [reference, setReference] = useState("");
  const [description, setDescription] = useState("");
  const [paid, setPaid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanSeq = useRef(0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    return () => {
      // Invalidate an in-flight scan if the dialog closes first.
      scanSeq.current += 1;
    };
  }, []);

  const categoryOptions = useMemo(
    () =>
      EXPENSE_CATEGORY_ORDER.map((id) => ({
        id,
        label: `${EXPENSE_CATEGORY_LABELS[id].en} ${EXPENSE_CATEGORY_LABELS[id].zh}`,
      })),
    [],
  );

  const scanReceipt = async (file: File) => {
    setScanError(null);
    setScanNotice(null);

    if (!resolveDocMimeType(file)) {
      setScanError(`"${file.name}" is not a JPG, PNG, WebP or PDF file.`);
      return;
    }
    if (file.size <= 0) {
      setScanError(`"${file.name}" is empty.`);
      return;
    }
    if (file.size > MAX_DROP_IN_BYTES) {
      setScanError(`"${file.name}" is larger than 5 MB.`);
      return;
    }

    const seq = scanSeq.current + 1;
    scanSeq.current = seq;
    setScanning(true);
    try {
      const result = await parseBusinessDocs([file], activeWorkspaceId);
      if (seq !== scanSeq.current) return;
      if (!result.ok || !result.data) {
        setScanError(result.error ?? "Could not read the receipt right now. Please try again.");
        return;
      }

      const extracted = result.data;
      const invoice = extracted.invoices[0];
      const detectedVendor =
        extracted.companyProfile?.brandName?.trim() || invoice?.clientName?.trim() || "";
      const filled: string[] = [];

      if (detectedVendor) {
        setVendor(detectedVendor);
        filled.push("merchant");
      }
      if (invoice) {
        if (Number.isFinite(invoice.amountHkd) && invoice.amountHkd > 0) {
          setAmount(String(invoice.amountHkd));
          filled.push("amount");
        }
        const detectedDate =
          normalizeIsoDate(invoice.issueDate) ?? normalizeIsoDate(invoice.dueDate);
        if (detectedDate) {
          setReceiptDate(detectedDate);
          filled.push("date");
        }
        if (invoice.referenceNo?.trim()) {
          setReference(invoice.referenceNo.trim());
          filled.push("reference");
        }
        if (invoice.description?.trim()) {
          setDescription(invoice.description.trim());
          filled.push("description");
        }
      }

      if (filled.length > 0) {
        setScanNotice("Receipt read — filled " + filled.join(", ") + ". Review before saving.");
      } else {
        setScanNotice("Receipt read — no matching fields detected. Fill the form manually.");
      }
    } catch {
      if (seq === scanSeq.current) {
        setScanError("Could not read the receipt right now. Please try again.");
      }
    } finally {
      if (seq === scanSeq.current) setScanning(false);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void scanReceipt(file);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (scanning) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (scanning) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void scanReceipt(file);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const merchant = vendor.trim();
    if (!merchant) {
      setError("Enter the merchant or vendor name.");
      return;
    }
    const rawAmount = amount.trim();
    if (hasNegativeNumber(rawAmount) || Number(rawAmount) < 0) {
      setError("Amount cannot be negative.");
      return;
    }
    const value = Number(rawAmount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) {
      setError("Choose a valid receipt date.");
      return;
    }

    const categoryMeta = EXPENSE_CATEGORY_LABELS[expenseCategory];
    const finalDescription = description.trim() || `${categoryMeta.en} — ${merchant}`;
    const referenceValue = reference.trim() || undefined;
    const entityId = expenseEntityId(merchant);

    if (paid) {
      const created = createPaidExpense({
        entityName: merchant,
        entityId,
        description: finalDescription,
        amountHkd: value,
        expenseCategory,
        receiptDate,
        referenceId: referenceValue,
      });
      onSaved?.("Paid expense " + created.id + " logged — " + merchant + " · " + formatHkd(value) + ".");
    } else {
      const created = createSettlement({
        category: "general_expense",
        entityType: "expense",
        entityId,
        entityName: merchant,
        description: finalDescription,
        amountHkd: value,
        referenceId: referenceValue,
        receiptDate,
        expenseCategory,
        verified: false,
      });
      onSaved?.(
        "Expense draft " + created.id + " logged — " + merchant + " · " + formatHkd(value) + ".",
      );
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="min-w-0">
            <h3 id={`${uid}-title`} className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <Receipt size={18} className="text-[#0066cc] shrink-0" />
              <span className="truncate">Log Expense</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Everyday operating bookkeeping — draft or already-paid receipt.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`rounded-xl border-2 border-dashed p-4 transition-colors ${
                dragActive
                  ? "border-[#0066cc] bg-[#eef5fd]"
                  : "border-slate-200 bg-slate-50/70"
              }`}
            >
              <input
                ref={fileInputRef}
                id={scanInputId}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={handleFileChange}
                disabled={scanning}
              />
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#0066cc] shrink-0">
                  <ScanLine size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800">
                    AI Receipt Scan{" "}
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0066cc]">
                      optional
                    </span>
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    JPG, PNG, WebP or PDF, max 5 MB. Parsed in memory only — no file is stored.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={scanning}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-xs font-medium hover:bg-slate-100 disabled:opacity-60 shrink-0"
                >
                  {scanning ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Upload size={14} />
                  )}
                  {scanning ? "Reading…" : "Scan receipt"}
                </button>
              </div>
              <p className="text-[11px] text-slate-400 mt-2">Or drop a receipt file here.</p>
              {scanError ? (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 break-words"
                >
                  {scanError}
                </p>
              ) : null}
              {scanNotice ? (
                <p
                  role="status"
                  className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 break-words"
                >
                  {scanNotice}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label
                  htmlFor={`${uid}-vendor`}
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Merchant / Vendor Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id={`${uid}-vendor`}
                  type="text"
                  required
                  value={vendor}
                  onChange={(event) => setVendor(event.target.value)}
                  placeholder="e.g. Pacific Coffee / Adobe"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor={`${uid}-category`}
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Expense Category
                </label>
                <select
                  id={`${uid}-category`}
                  value={expenseCategory}
                  onChange={(event) => setExpenseCategory(event.target.value as ExpenseCategory)}
                  className={inputClass}
                >
                  {categoryOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor={`${uid}-amount`}
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Amount (HKD) <span className="text-rose-500">*</span>
                </label>
                <input
                  id={`${uid}-amount`}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  required
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="0.00"
                  className={`${inputClass} tabular-nums`}
                />
              </div>

              <div>
                <label
                  htmlFor={`${uid}-date`}
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Receipt Date <span className="text-rose-500">*</span>
                </label>
                <input
                  id={`${uid}-date`}
                  type="date"
                  required
                  value={receiptDate}
                  onChange={(event) => setReceiptDate(event.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor={`${uid}-reference`}
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Reference / Receipt No.
                </label>
                <input
                  id={`${uid}-reference`}
                  type="text"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="REC-2026-001"
                  className={inputClass}
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor={`${uid}-description`}
                  className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
                >
                  Description / Memo
                </label>
                <input
                  id={`${uid}-description`}
                  type="text"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder={`${EXPENSE_CATEGORY_LABELS[expenseCategory].en} — ${vendor.trim() || "Vendor"}`}
                  className={inputClass}
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Leave blank to use “{EXPENSE_CATEGORY_LABELS[expenseCategory].en} — {vendor.trim() || "Vendor"}”.
                </p>
              </div>

              <div className="sm:col-span-2">
                <p className="block text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5">
                  Status
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={!paid}
                    onClick={() => setPaid(false)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      !paid
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="block text-xs font-semibold">Save as Draft (待批核)</span>
                    <span
                      className={`block text-[11px] mt-0.5 ${
                        !paid ? "text-slate-300" : "text-slate-500"
                      }`}
                    >
                      Needs approval before it counts in the P&amp;L.
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={paid}
                    onClick={() => setPaid(true)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      paid
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="block text-xs font-semibold">Already Paid (已付款收據)</span>
                    <span
                      className={`block text-[11px] mt-0.5 ${
                        paid ? "text-emerald-100" : "text-slate-500"
                      }`}
                    >
                      Saves a verified paid receipt in one action.
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="px-4 sm:px-6 py-4 border-t border-slate-100 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 flex-shrink-0">
            {error ? (
              <p role="alert" className="text-sm text-rose-600 sm:mr-auto break-words">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-200 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={scanning}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
            >
              <Receipt size={14} /> {paid ? "Save Paid Receipt" : "Save Draft Expense"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default QuickExpenseDialog;
