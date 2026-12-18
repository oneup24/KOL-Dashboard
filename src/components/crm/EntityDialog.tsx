import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Building2, Package, Save, UserCog, X } from "lucide-react";
import { useCrmEntities, type StoredEntityType } from "@/context/CrmEntitiesContext";
import type { CrmEntity, PayoutMethod } from "@/types";

interface EntityDialogProps {
  type: StoredEntityType;
  entity: CrmEntity | null;
  onClose: () => void;
  /** Called with the freshly created record, e.g. to pull it into a pool. */
  onCreated?: (entity: CrmEntity) => void;
}

const typeMeta: Record<
  StoredEntityType,
  { singular: string; icon: typeof Building2 }
> = {
  client: { singular: "Client", icon: Building2 },
  supplier: { singular: "Supplier", icon: Package },
  staff: { singular: "Staff member", icon: UserCog },
};

const methodOptions: { value: PayoutMethod; label: string }[] = [
  { value: "fps", label: "FPS" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" },
];

const SUPPLIER_CATEGORIES = [
  "Packaging",
  "Logistics",
  "Manufacturing",
  "Services",
  "Raw Materials",
  "General",
];

const CLIENT_CATEGORY_HINTS = [
  "F&B",
  "Beauty",
  "Retail",
  "Trading",
  "Wholesale",
  "Services",
];

const inputClass =
  "w-full px-3 py-2.5 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * Add or edit a client, supplier or staff member.
 *
 * Clients and suppliers carry the business depth — category, an external
 * folder link and a historical baseline from the founder's Excel. Staff carry
 * the recurring payout fields; that is cashflow tracking only.
 */
const EntityDialog = ({ type, entity, onClose, onCreated }: EntityDialogProps) => {
  const { addEntity, updateEntity } = useCrmEntities();
  const uid = useId();
  const meta = typeMeta[type];
  const Icon = meta.icon;
  const isBusiness = type === "client" || type === "supplier";
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: entity?.name ?? "",
    contactPerson: entity?.contactPerson ?? "",
    whatsapp: entity?.whatsapp ?? "",
    email: entity?.email ?? "",
    status: entity?.status ?? ("active" as "active" | "inactive"),
    tags: entity?.tags.join(", ") ?? "",
    notes: entity?.notes ?? "",
    category: entity?.category ?? "",
    folderUrl: entity?.folderUrl ?? "",
    historicalAmount: entity?.historicalAmountHkd?.toString() ?? "",
    method: entity?.payoutDetails?.method ?? ("bank_transfer" as PayoutMethod),
    accountName: entity?.payoutDetails?.accountName ?? "",
    accountRef: entity?.payoutDetails?.accountRef ?? "",
    bankName: entity?.payoutDetails?.bankName ?? "",
    monthlyBaseAmount:
      entity?.payoutDetails?.monthlyBaseAmount?.toString() ?? "",
    payoutDayOfMonth: entity?.payoutDetails?.payoutDayOfMonth?.toString() ?? "",
  });

  const update = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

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
    if (!form.name.trim()) {
      setError("Name is required.");
      return;
    }

    const amount = Number(form.monthlyBaseAmount);
    const day = Number(form.payoutDayOfMonth);
    const validAmount = Number.isFinite(amount) && amount > 0;
    const validDay = Number.isFinite(day) && day > 0 && day <= 31;
    const hasPayout =
      form.accountName.trim().length > 0 ||
      form.accountRef.trim().length > 0 ||
      form.bankName.trim().length > 0 ||
      validAmount ||
      validDay;

    const payoutDetails = hasPayout
      ? {
          method: form.method,
          accountName: form.accountName.trim(),
          accountRef: form.accountRef.trim(),
          bankName: form.bankName.trim() || undefined,
          monthlyBaseAmount: validAmount ? amount : undefined,
          payoutDayOfMonth: validDay ? day : undefined,
        }
      : undefined;

    const historical = Number(form.historicalAmount.replace(/,/g, "").trim());
    const validHistorical =
      form.historicalAmount.trim().length > 0 &&
      Number.isFinite(historical) &&
      historical >= 0;

    const payload = {
      name: form.name.trim(),
      contactPerson: form.contactPerson.trim() || undefined,
      whatsapp: form.whatsapp.trim(),
      email: form.email.trim(),
      status: form.status,
      tags: form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      notes: form.notes.trim() || undefined,
      payoutDetails,
      category: isBusiness ? form.category.trim() || undefined : undefined,
      folderUrl: isBusiness ? form.folderUrl.trim() || undefined : undefined,
      historicalAmountHkd: isBusiness && validHistorical ? historical : undefined,
    };

    if (entity) {
      updateEntity(entity.id, payload);
    } else {
      const created = addEntity({ ...payload, type });
      onCreated?.(created);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <h3
            id={uid + "-title"}
            className="text-lg font-bold text-slate-800 flex items-center gap-2"
          >
            <Icon size={18} /> {entity ? "Edit " + meta.singular : "Add " + meta.singular}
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

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-auto scrollbar-thin p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field
              id={uid + "-name"}
              label="Name"
              required
              value={form.name}
              onChange={(v) => update("name", v)}
              placeholder="Lam & Co. Trading Ltd"
            />
            <Field
              id={uid + "-contact"}
              label="Contact person"
              value={form.contactPerson}
              onChange={(v) => update("contactPerson", v)}
              placeholder="Nancy Lam"
            />
            <Field
              id={uid + "-whatsapp"}
              label="WhatsApp"
              value={form.whatsapp}
              onChange={(v) => update("whatsapp", v)}
              placeholder="+852 9234 5678"
            />
            <Field
              id={uid + "-email"}
              label="Email"
              type="email"
              value={form.email}
              onChange={(v) => update("email", v)}
              placeholder="name@example.com"
            />
            <div>
              <Label htmlFor={uid + "-status"}>Status</Label>
              <select
                id={uid + "-status"}
                value={form.status}
                onChange={(e) =>
                  update("status", e.target.value as "active" | "inactive")
                }
                className={inputClass}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            <Field
              id={uid + "-tags"}
              label="Tags"
              hint="comma separated"
              value={form.tags}
              onChange={(v) => update("tags", v)}
              placeholder="Beauty, Brand"
            />

            {isBusiness ? (
              <>
                <div>
                  <Label htmlFor={uid + "-category"}>
                    {type === "supplier" ? "Category" : "Industry / Category"}
                  </Label>
                  <input
                    id={uid + "-category"}
                    type="text"
                    list={uid + "-category-list"}
                    value={form.category}
                    onChange={(e) => update("category", e.target.value)}
                    placeholder={type === "supplier" ? "Packaging" : "F&B"}
                    className={inputClass}
                  />
                  <datalist id={uid + "-category-list"}>
                    {(type === "supplier"
                      ? SUPPLIER_CATEGORIES
                      : CLIENT_CATEGORY_HINTS
                    ).map((option) => (
                      <option key={option} value={option} />
                    ))}
                  </datalist>
                  {type === "supplier" ? (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {SUPPLIER_CATEGORIES.map((option) => {
                        const active = form.category.trim() === option;
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => update("category", option)}
                            className={
                              "px-2 py-0.5 text-[11px] font-medium rounded-full border transition-colors " +
                              (active
                                ? "bg-[#0066cc] text-white border-[#0066cc]"
                                : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300")
                            }
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
                <Field
                  id={uid + "-folder"}
                  label="Folder / Sheet URL"
                  type="url"
                  value={form.folderUrl}
                  onChange={(v) => update("folderUrl", v)}
                  placeholder="https://drive.google.com/..."
                />
                <div className="sm:col-span-2">
                  <Label htmlFor={uid + "-historical"}>
                    {type === "client"
                      ? "Historical Revenue (HKD)"
                      : "Historical Spend (HKD)"}
                  </Label>
                  <input
                    id={uid + "-historical"}
                    type="number"
                    min={0}
                    step={100}
                    value={form.historicalAmount}
                    onChange={(e) => update("historicalAmount", e.target.value)}
                    placeholder="0"
                    className={inputClass + " tabular-nums"}
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Baseline from Excel before LegionOne invoices/bills; added to Total{" "}
                    {type === "client" ? "Revenue" : "Spend"} automatically.
                  </p>
                </div>
              </>
            ) : null}

            <div className="sm:col-span-2">
              <Field
                id={uid + "-notes"}
                label="Notes"
                value={form.notes}
                onChange={(v) => update("notes", v)}
                placeholder="How we work with them"
              />
            </div>

            <div className="sm:col-span-2 border-t border-slate-100 pt-4">
              <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider mb-3">
                Payout details
              </p>
              <p className="text-[11px] text-slate-400 -mt-2 mb-3">
                Where money reaches them. Optional — leave blank if not on the books
                yet.
              </p>
            </div>

            <div>
              <Label htmlFor={uid + "-method"}>Method</Label>
              <select
                id={uid + "-method"}
                value={form.method}
                onChange={(e) => update("method", e.target.value as PayoutMethod)}
                className={inputClass}
              >
                {methodOptions.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <Field
              id={uid + "-account-name"}
              label="Account name"
              value={form.accountName}
              onChange={(v) => update("accountName", v)}
              placeholder="Chloe Ng"
            />
            <Field
              id={uid + "-account-ref"}
              label="FPS / account no."
              value={form.accountRef}
              onChange={(v) => update("accountRef", v)}
              placeholder="99887766"
            />
            <Field
              id={uid + "-bank"}
              label="Bank"
              value={form.bankName}
              onChange={(v) => update("bankName", v)}
              placeholder="HSBC"
            />

            {type === "staff" ? (
              <>
                <Field
                  id={uid + "-monthly"}
                  label="Monthly amount (HK$)"
                  value={form.monthlyBaseAmount}
                  onChange={(v) => update("monthlyBaseAmount", v)}
                  placeholder="28000"
                />
                <Field
                  id={uid + "-payout-day"}
                  label="Payout day"
                  hint="day of month"
                  value={form.payoutDayOfMonth}
                  onChange={(v) => update("payoutDayOfMonth", v)}
                  placeholder="28"
                />
              </>
            ) : null}
          </div>

          <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-2 flex-shrink-0">
            {error ? (
              <p className="text-sm text-rose-600 mr-auto">{error}</p>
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
              <Save size={14} /> {entity ? "Save changes" : "Add " + meta.singular}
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

const Field = ({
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

export default EntityDialog;
