
import { formatHkd } from "@/utils/format";
import type { SettlementRecord } from "@/types";

/**
 * Cashflow and AR/AP ageing.
 *
 * Kept as a pure module: every function takes records in and returns plain
 * values, so the arithmetic can be reasoned about — and checked — without
 * mounting React or touching the database.
 *
 * "Today" is always a plain date string (YYYY-MM-DD) so a browser in any
 * timezone reaches the same bucket for the same ledger.
 */

export type AgeingBucket =
  | "current"
  | "overdue_1_30"
  | "overdue_31_60"
  | "overdue_60_plus"
  | "settled";

/** Today as a plain date string, in UTC. */
export const todayIso = (): string => new Date().toISOString().slice(0, 10);

/**
 * Whole days from `from` to `to`, both plain date strings.
 *
 * Parsed as UTC midnight so a daylight-saving change can never produce a
 * 0.96-day fraction that rounds to the wrong bucket.
 */
const daysBetween = (from: string, to: string): number => {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
};

/** How many days a record is past its due date. 0 when not overdue. */
export const daysOverdue = (
  record: SettlementRecord,
  today: string = todayIso(),
): number => {
  if (!record.dueDate) return 0;
  return Math.max(0, daysBetween(record.dueDate, today));
};

/**
 * Which ageing bucket a record belongs to.
 *
 * A paid record is settled whatever its due date said. A record with no due
 * date is current — the ledger cannot call it overdue without a date to
 * measure against.
 */
export const getAgeingBucket = (
  record: SettlementRecord,
  today: string = todayIso(),
): AgeingBucket => {
  if (record.status === "paid") return "settled";
  if (!record.dueDate) return "current";
  const overdue = daysBetween(record.dueDate, today);
  if (overdue <= 0) return "current";
  if (overdue <= 30) return "overdue_1_30";
  if (overdue <= 60) return "overdue_31_60";
  return "overdue_60_plus";
};

/**
 * True when chasing this invoice would be wrong.
 *
 * A disputed invoice is in question, so the reminder is paused until the
 * dispute is resolved — chasing a client over money that may not be owed
 * does more harm than a late payment.
 */
export const isChasePaused = (record: SettlementRecord): boolean =>
  record.dispute?.isDisputed === true;

/** Display labels for the ageing buckets. */
export const AGEING_LABELS: Record<AgeingBucket, string> = {
  current: "Current",
  overdue_1_30: "Overdue 1–30d",
  overdue_31_60: "Overdue 31–60d",
  overdue_60_plus: "Overdue 60d+",
  settled: "Settled",
};

/** The five ledger categories, in the order the founder reads them. */
export const CATEGORY_ORDER = [
  "client_invoice",
  "kol_payout",
  "supplier_bill",
  "staff_payout",
  "general_expense",
] as const;

export type CashflowCategory = (typeof CATEGORY_ORDER)[number];

export type CategoryTotals = Record<CashflowCategory, number>;

export interface AgeingBucketTotal {
  count: number;
  totalHkd: number;
}

export interface CashflowSummary {
  /** Everything the ledger expects to receive. */
  totalIn: number;
  /** Everything the ledger expects to pay. */
  totalOut: number;
  /** totalIn - totalOut. Positive means the business is owed more than it owes. */
  netCashflow: number;
  byCategory: CategoryTotals;
  /**
   * Only the three overdue buckets. `current` and `settled` are not a risk
   * position, so they are not reported here.
   */
  ageing: {
    overdue_1_30: AgeingBucketTotal;
    overdue_31_60: AgeingBucketTotal;
    overdue_60_plus: AgeingBucketTotal;
  };
  /** Overdue records across all three buckets. */
  overdueCount: number;
  /** Overdue value across all three buckets. */
  overdueTotalHkd: number;
  /** Every record counted into totalIn / totalOut / byCategory. */
  recordCount: number;
}

const emptyBucket = (): AgeingBucketTotal => ({ count: 0, totalHkd: 0 });

/**
 * Rolls the whole ledger up into the numbers the boss dashboard shows.
 *
 * The totals cover EVERY record, paid or not — that is the ledger position.
 * The ageing buckets are the risk view: what is still outstanding and how
 * long it has been outstanding.
 */
export const summarizeCashflow = (
  records: SettlementRecord[],
  today: string = todayIso(),
): CashflowSummary => {
  const byCategory: CategoryTotals = {
    client_invoice: 0,
    kol_payout: 0,
    supplier_bill: 0,
    staff_payout: 0,
    general_expense: 0,
  };
  const ageing = {
    overdue_1_30: emptyBucket(),
    overdue_31_60: emptyBucket(),
    overdue_60_plus: emptyBucket(),
  };

  let totalIn = 0;
  let totalOut = 0;

  for (const record of records) {
    if (record.direction === "in") totalIn += record.amountHkd;
    else totalOut += record.amountHkd;

    byCategory[record.category] += record.amountHkd;

    const bucket = getAgeingBucket(record, today);
    if (bucket === "overdue_1_30" || bucket === "overdue_31_60" || bucket === "overdue_60_plus") {
      ageing[bucket].count += 1;
      ageing[bucket].totalHkd += record.amountHkd;
    }
  }

  const overdueCount =
    ageing.overdue_1_30.count + ageing.overdue_31_60.count + ageing.overdue_60_plus.count;
  const overdueTotalHkd =
    ageing.overdue_1_30.totalHkd +
    ageing.overdue_31_60.totalHkd +
    ageing.overdue_60_plus.totalHkd;

  return {
    totalIn,
    totalOut,
    netCashflow: totalIn - totalOut,
    byCategory,
    ageing,
    overdueCount,
    overdueTotalHkd,
    recordCount: records.length,
  };
};

/** "10 Dec 2026" for a plain date string. Falls back to the raw value. */
const formatDue = (iso: string): string => {
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

/** Who a reminder is signed by when the caller does not name a workspace. */
export const DEFAULT_SENDER_NAME = "LegionOne";

/**
 * A polite bilingual reminder for an overdue invoice.
 *
 * English first, then Cantonese, because the founder's counterparties are
 * often bilingual and a single-language nudge reads either stiff or unclear.
 * The message names the invoice, the amount and how late it is, and gives
 * the recipient a clean way to say they have already paid.
 *
 * `senderName` is whoever is actually chasing the money — the caller passes
 * the active workspace's name, so a partner running their own workspace does
 * not send a reminder signed by someone else. It defaults to LegionOne.
 */
export const buildOverdueReminderMessage = (
  record: SettlementRecord,
  today: string = todayIso(),
  senderName: string = DEFAULT_SENDER_NAME,
): string => {
  const late = daysOverdue(record, today);
  const dueLine = record.dueDate ? formatDue(record.dueDate) : "—";
  const lateLine = late > 0 ? `${late} day${late === 1 ? "" : "s"} overdue` : "due now";

  return [
    `Hi ${record.entityName},`,
    "",
    `Friendly reminder from ${senderName} about the following invoice:`,
    "",
    `Invoice: ${record.id}`,
    `Description: ${record.description}`,
    `Amount: ${formatHkd(record.amountHkd)}`,
    `Due date: ${dueLine} (${lateLine})`,
    "",
    "麻煩你安排一下付款，謝謝你！",
    "If payment has already been made, please ignore this message and send us the receipt — thank you.",
    "",
    senderName,
  ].join("\n");
};

/** Digits only, so a formatted number still works in a wa.me link. */
const digitsOnly = (value: string): string => value.replace(/[^\d]/g, "");

/**
 * A wa.me deep link with the reminder pre-filled, or null when the entity
 * has no usable number — the caller then falls back to copying the text.
 */
export const whatsappReminderLink = (
  record: SettlementRecord,
  whatsapp: string | undefined,
  today: string = todayIso(),
  senderName: string = DEFAULT_SENDER_NAME,
): string | null => {
  const digits = digitsOnly(whatsapp ?? "");
  if (digits.length < 6) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(
    buildOverdueReminderMessage(record, today, senderName),
  )}`;
};
