import type { SettlementRecord, SettlementStatus } from "@/types";

/**
 * The settlement state machine, and the rules that guard it.
 *
 * Kept in a plain module so the rules can be reasoned about — and tested —
 * without mounting React.
 */

/**
 * The fields a draft lets the founder change.
 *
 * The id, the status, the direction and the created timestamp are never
 * editable — the status moves only through the transition functions in the
 * context.
 */
export type EditableSettlementFields = Partial<
  Pick<
    SettlementRecord,
    | "description"
    | "amountHkd"
    | "referenceId"
    | "dueDate"
    | "notes"
    | "category"
    | "entityType"
    | "entityId"
    | "entityName"
    | "expenseCategory"
    | "receiptDate"
  >
>;

/**
 * The fields that freeze once a settlement is locked. The ledger has been
 * pushed to Xero at that point — the numbers must not move underneath it.
 *
 * `applySettlementEdit` enforces this by only writing the fields it is
 * allowed to write, so these three never reach a locked record.
 */

/** True when the record has passed the point where its money can move. */
export const isLockedStatus = (status: SettlementStatus): boolean =>
  status === "locked" || status === "synced_to_xero" || status === "paid";

/**
 * The direction a category implies — a client invoice is money in,
 * everything else (including general expenses) is money out.
 */
export const directionFor = (
  category: SettlementRecord["category"],
): SettlementRecord["direction"] => (category === "client_invoice" ? "in" : "out");

/** Deterministic ledger-only counterparty id for a quick-logged expense vendor. */
export const expenseEntityId = (vendor: string): string => {
  const slug = vendor
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `expense:${slug || "vendor"}`;
};

/**
 * Applies an edit to a settlement, honouring the lock.
 *
 * Only the editable fields are ever written. The id, the status and the
 * created timestamp are never touched — the status moves only through the
 * transition functions in the context.
 *
 * On a locked record the amount, the entity and the category are frozen,
 * so the edit lands on everything else, or on nothing.
 */
export const applySettlementEdit = (
  record: SettlementRecord,
  partial: EditableSettlementFields,
): SettlementRecord => {
  const locked = isLockedStatus(record.status);
  const next: SettlementRecord = { ...record };

  if (partial.description !== undefined) next.description = partial.description;
  if (partial.referenceId !== undefined) next.referenceId = partial.referenceId;
  if (partial.dueDate !== undefined) next.dueDate = partial.dueDate;
  if (partial.notes !== undefined) next.notes = partial.notes;
  if (partial.expenseCategory !== undefined) next.expenseCategory = partial.expenseCategory;
  if (partial.receiptDate !== undefined) next.receiptDate = partial.receiptDate;

  if (!locked) {
    if (partial.amountHkd !== undefined) next.amountHkd = partial.amountHkd;
    if (partial.entityType !== undefined) next.entityType = partial.entityType;
    if (partial.entityId !== undefined) next.entityId = partial.entityId;
    if (partial.entityName !== undefined) next.entityName = partial.entityName;
    if (partial.category !== undefined) {
      next.category = partial.category;
      // The direction follows the category — a record can never say it is
      // money out while carrying a client invoice.
      next.direction = directionFor(partial.category);
    }
  }

  return next;
};

/**
 * The due date for a monthly payout — the payout day, clamped to the last
 * day of that month. A payout day of 31 in February lands on the 28th
 * (or 29th), never on an impossible date.
 */
export const payoutDueDate = (month: string, payoutDay?: number): string => {
  const day = payoutDay && payoutDay > 0 ? payoutDay : 28;
  const [year, monthPart] = month.split("-").map((n) => Number(n));
  if (!year || !monthPart) {
    return `${month}-${String(Math.min(day, 28)).padStart(2, "0")}`;
  }
  const lastDay = new Date(Date.UTC(year, monthPart, 0)).getUTCDate();
  const safeDay = Math.min(day, lastDay);
  return `${month}-${String(safeDay).padStart(2, "0")}`;
};