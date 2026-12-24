import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Save, X } from "lucide-react";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { useSettlements } from "@/context/SettlementsContext";
import { EXPENSE_CATEGORY_LABELS, EXPENSE_CATEGORY_ORDER } from "@/utils/bookkeeping";
import { todayIso } from "@/utils/cashflow";
import { hasNegativeNumber } from "@/utils/inputValidation";
import { expenseEntityId } from "@/utils/settlementRules";
import type {
  CrmEntity,
  CrmEntityType,
  ExpenseCategory,
  SettlementCategory,
  SettlementRecord,
} from "@/types";

interface SettlementDialogProps {
  onClose: () => void;
  /** An existing draft to edit. Omit to raise a new one. */
  settlement?: SettlementRecord;
}

const categoryMeta: Record<
  SettlementCategory,
  { label: string; entityType: CrmEntityType | null }
> = {
  kol_payout: { label: "KOL payout", entityType: "kol" },
  staff_payout: { label: "Staff payout", entityType: "staff" },
  supplier_bill: { label: "Supplier bill", entityType: "supplier" },
  client_invoice: { label: "Client invoice", entityType: "client" },
  general_expense: { label: "General expense", entityType: null },
};

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * Raise a new settlement draft by hand — the manual path for anything that
 * is not a KOL fee or a recurring staff payout. Passing an existing draft
 * edits it instead; the locked fields are frozen by the context.
 */
const SettlementDialog = ({ onClose, settlement }: SettlementDialogProps) => {
  const { createSettlement, updateSettlement } = useSettlements();
  const { getByType } = useCrmEntities();
  const uid = useId();
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<SettlementCategory>(
    settlement?.category ?? "kol_payout",
  );
  const [entityId, setEntityId] = useState<string>(settlement?.entityId ?? "");
  const [entityName, setEntityName] = useState<string>(settlement?.entityName ?? "");
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory>(
    settlement?.expenseCategory ?? "other",
  );
  const [receiptDate, setReceiptDate] = useState<string>(
    settlement?.receiptDate ?? todayIso(),
  );
  const [description, setDescription] = useState<string>(settlement?.description ?? "");
  const [amount, setAmount] = useState<string>(
    settlement ? String(settlement.amountHkd) : "",
  );
  const [dueDate, setDueDate] = useState<string>(settlement?.dueDate ?? "");
  const [referenceId, setReferenceId] = useState<string>(settlement?.referenceId ?? "");
  const [notes, setNotes] = useState<string>(settlement?.notes ?? "");

  const meta = categoryMeta[category];

  // The entity list follows the category — a KOL payout can only point at
  // a KOL, a client invoice only at a client.
  const candidates = useMemo<CrmEntity[]>(
    () => (meta.entityType ? getByType(meta.entityType) : []),
    [getByType, meta.entityType],
  );

  // Keep the selection valid when the category changes.
  useEffect(() => {
    if (!meta.entityType) return;
    if (!candidates.some((c) => c.id === entityId)) {
      setEntityId(candidates[0]?.id ?? "");
    }
  }, [candidates, entityId, meta.entityType]);

  // Escape closes the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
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

    if (category === "general_expense") {
      const merchant = entityName.trim();
      if (!merchant) {
        setError("Enter the merchant or vendor name.");
        return;
      }
      const finalDescription =
        description.trim() ||
        `${EXPENSE_CATEGORY_LABELS[expenseCategory].en} — ${merchant}`;
      const finalDate = receiptDate.trim() || todayIso();
      if (settlement) {
        updateSettlement(settlement.id, {
          category,
          entityType: "expense",
          entityId: settlement.entityId || expenseEntityId(merchant),
          entityName: merchant,
          description: finalDescription,
          amountHkd: value,
          referenceId: referenceId.trim() || undefined,
          notes: notes.trim() || undefined,
          expenseCategory,
          receiptDate: finalDate,
        });
      } else {
        createSettlement({
          category,
          entityType: "expense",
          entityId: expenseEntityId(merchant),
          entityName: merchant,
          description: finalDescription,
          amountHkd: value,
          referenceId: referenceId.trim() || undefined,
          notes: notes.trim() || undefined,
          expenseCategory,
          receiptDate: finalDate,
        });
      }
      onClose();
      return;
    }

    if (!meta.entityType) {
      setError("Pick who this settlement is for.");
      return;
    }
    const entity = candidates.find((c) => c.id === entityId);
    if (!entity) {
      setError("Pick who this settlement is for.");
      return;
    }
    if (settlement) {
      updateSettlement(settlement.id, {
        category,
        entityType: meta.entityType,
        entityId: entity.id,
        entityName: entity.name,
        description: description.trim() || meta.label,
        amountHkd: value,
        referenceId: referenceId.trim() || undefined,
        dueDate: dueDate || undefined,
        notes: notes.trim() || undefined,
      });
    } else {
      createSettlement({
        category,
        entityType: meta.entityType,
        entityId: entity.id,
        entityName: entity.name,
        description: description.trim() || meta.label,
        amountHkd: value,
        referenceId: referenceId.trim() || undefined,
        dueDate: dueDate || undefined,
        notes: notes.trim() || undefined,
      });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <h3 id={`${uid}-title`} className="text-lg font-bold text-slate-800">
            {settlement ? "Edit Settlement Draft" : "New Settlement Draft"}
          </h3>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-auto scrollbar-thin p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SelectField
              id={`${uid}-category`}
              label="Category"
              value={category}
              onChange={(v) => setCategory(v as SettlementCategory)}
              options={(Object.keys(categoryMeta) as SettlementCategory[]).map((c) => ({
                value: c,
                label: categoryMeta[c].label,
              }))}
            />
            {category === "general_expense" ? (
              <>
                <TextField
                  id={`${uid}-vendor`}
                  label="Merchant / Vendor Name"
                  required
                  value={entityName}
                  onChange={setEntityName}
                  placeholder="e.g. Pacific Coffee"
                />
                <SelectField
                  id={`${uid}-expense-category`}
                  label="Expense Category"
                  value={expenseCategory}
                  onChange={(v) => setExpenseCategory(v as ExpenseCategory)}
                  options={EXPENSE_CATEGORY_ORDER.map((id) => ({
                    value: id,
                    label: `${EXPENSE_CATEGORY_LABELS[id].en} ${EXPENSE_CATEGORY_LABELS[id].zh}`,
                  }))}
                />
                <TextField
                  id={`${uid}-receipt-date`}
                  label="Receipt Date"
                  type="date"
                  value={receiptDate}
                  onChange={setReceiptDate}
                />
              </>
            ) : (
              <SelectField
                id={`${uid}-entity`}
                label={meta.entityType === "kol" ? "KOL" : (meta.entityType ?? "Counterparty")}
                value={entityId}
                onChange={setEntityId}
                options={candidates.map((c) => ({ value: c.id, label: c.name }))}
                emptyLabel="Nothing available yet"
              />
            )}
            <div className="sm:col-span-2">
              <TextField
                id={`${uid}-description`}
                label="Description"
                value={description}
                onChange={setDescription}
                placeholder={
                  category === "general_expense"
                    ? `${EXPENSE_CATEGORY_LABELS[expenseCategory].en} — ${entityName.trim() || "Vendor"}`
                    : "What this payment is for"
                }
              />
            </div>
            <TextField
              id={`${uid}-amount`}
              label="Amount (HK$)"
              required
              type="number"
              value={amount}
              onChange={setAmount}
              placeholder="800"
            />
            {category === "general_expense" ? null : (
              <TextField
                id={`${uid}-due`}
                label="Due date"
                type="date"
                value={dueDate}
                onChange={setDueDate}
              />
            )}
            <TextField
              id={`${uid}-reference`}
              label="Reference"
              hint="optional"
              value={referenceId}
              onChange={setReferenceId}
              placeholder="INV-2026-01"
            />
            <TextField
              id={`${uid}-notes`}
              label="Notes"
              value={notes}
              onChange={setNotes}
              placeholder="Anything worth remembering"
            />
          </div>

          <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-2 flex-shrink-0">
            {error ? (
              <p role="alert" className="text-sm text-rose-600 mr-auto">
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
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-800"
            >
              <Save size={14} /> {settlement ? "Save changes" : "Create draft"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const Label = ({
  children,
  htmlFor,
  required,
  hint,
}: {
  children: ReactNode;
  htmlFor: string;
  required?: boolean;
  hint?: string;
}) => (
  <label
    htmlFor={htmlFor}
    className="flex items-baseline justify-between text-xs font-semibold text-slate-600 uppercase tracking-wider mb-1.5"
  >
    <span>
      {children}
      {required ? <span className="text-rose-500 ml-0.5">*</span> : null}
    </span>
    {hint ? (
      <span className="text-[10px] font-normal text-slate-400 normal-case">{hint}</span>
    ) : null}
  </label>
);

const TextField = ({
  id,
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  required?: boolean;
  hint?: string;
}) => (
  <div>
    <Label htmlFor={id} required={required} hint={hint}>
      {label}
    </Label>
    <input
      id={id}
      type={type}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={inputClass}
    />
  </div>
);

const SelectField = ({
  id,
  label,
  value,
  onChange,
  options,
  emptyLabel,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  emptyLabel?: string;
}) => (
  <div>
    <Label htmlFor={id}>
      {label}
    </Label>
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={inputClass}
    >
      {options.length === 0 && emptyLabel ? (
        <option value="">{emptyLabel}</option>
      ) : null}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  </div>
);

export default SettlementDialog;