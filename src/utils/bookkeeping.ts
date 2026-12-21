import type { ExpenseCategory, SettlementRecord } from "@/types";

/**
 * Operational management bookkeeping helpers.
 *
 * Everything here is pure: records in, plain numbers and rows out. The
 * dashboard positions this as day-to-day operational bookkeeping and a
 * management view — never a statutory audited financial statement.
 */

export type BookkeepingPeriod =
  | "hk_fy_current"
  | "hk_fy_prev"
  | "calendar_current"
  | "all";

export type PnlBasis = "approved_plus" | "paid_only";

export interface ExpenseCategoryMeta {
  en: string;
  zh: string;
  short: string;
  xeroCode: string;
}

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, ExpenseCategoryMeta> = {
  rent: { en: "Rent", zh: "租金", short: "Rent 租金", xeroCode: "469" },
  marketing: { en: "Marketing", zh: "推廣", short: "Marketing 推廣", xeroCode: "400" },
  software: { en: "Software / SaaS", zh: "軟件", short: "Software 軟件", xeroCode: "489" },
  transport: { en: "Transport", zh: "交通", short: "Transport 交通", xeroCode: "493" },
  utilities: { en: "Utilities", zh: "水電網", short: "Utilities 水電網", xeroCode: "445" },
  professional_fees: {
    en: "Professional Fees",
    zh: "專業費",
    short: "Professional Fees 專業費",
    xeroCode: "412",
  },
  office: { en: "Office & Supplies", zh: "辦公文具", short: "Office 辦公文具", xeroCode: "429" },
  other: { en: "Other", zh: "雜項", short: "Other 雜項", xeroCode: "499" },
};

export const EXPENSE_CATEGORY_ORDER: ExpenseCategory[] = [
  "rent",
  "marketing",
  "software",
  "transport",
  "utilities",
  "professional_fees",
  "office",
  "other",
];

export const BOOKKEEPING_PERIODS: BookkeepingPeriod[] = [
  "hk_fy_current",
  "hk_fy_prev",
  "calendar_current",
  "all",
];

export const PNL_BASES: PnlBasis[] = ["approved_plus", "paid_only"];

export interface PeriodMonth {
  /** YYYY-MM */
  key: string;
  /** e.g. "Apr 2026" */
  label: string;
}

export interface PeriodRange {
  period: BookkeepingPeriod;
  /** Inclusive ISO date, or null for "all". */
  start: string | null;
  /** Inclusive ISO date, or null for "all". */
  end: string | null;
  label: string;
  months: PeriodMonth[];
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const isValidIsoDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

const toIsoDate = (value: Date | string | undefined): string | undefined => {
  if (!value) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const head = trimmed.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(head)) {
      return isValidIsoDate(head) ? head : undefined;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return undefined;
    return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
  }
  if (Number.isNaN(value.getTime())) return undefined;
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
};

const monthLabel = (key: string): string => {
  const [year, month] = key.split("-").map(Number);
  const name = MONTH_NAMES[month - 1];
  return name ? `${name} ${year}` : key;
};

const buildMonthRange = (
  startYear: number,
  startMonth: number,
  count: number,
): PeriodMonth[] => {
  const months: PeriodMonth[] = [];
  let year = startYear;
  let month = startMonth;
  for (let index = 0; index < count; index += 1) {
    const key = `${year}-${pad2(month)}`;
    months.push({ key, label: monthLabel(key) });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
};

/**
 * Current/previous HK fiscal year (1 April to 31 March), calendar year, or all.
 *
 * Reference date defaults to today. Strings are read as plain dates first so a
 * test can pass "2026-12-21" without a timezone shifting the fiscal year.
 */
export const getPeriodRange = (
  period: BookkeepingPeriod,
  referenceDate?: Date | string,
): PeriodRange => {
  if (period === "all") {
    return { period, start: null, end: null, label: "All periods", months: [] };
  }
  const ref = toIsoDate(referenceDate ?? new Date()) ??
    `${new Date().getFullYear()}-${pad2(new Date().getMonth() + 1)}-${pad2(new Date().getDate())}`;
  const [year, month] = ref.split("-").map(Number);

  if (period === "calendar_current") {
    return {
      period,
      start: `${year}-01-01`,
      end: `${year}-12-31`,
      label: `Calendar ${year}`,
      months: buildMonthRange(year, 1, 12),
    };
  }

  const currentFyStart = month >= 4 ? year : year - 1;
  const fyStart = period === "hk_fy_prev" ? currentFyStart - 1 : currentFyStart;
  const next = fyStart + 1;
  return {
    period,
    start: `${fyStart}-04-01`,
    end: `${next}-03-31`,
    label: `HK FY ${fyStart}/${String(next).slice(-2)} (Apr ${fyStart} – Mar ${next})`,
    months: buildMonthRange(fyStart, 4, 12),
  };
};

/**
 * The date a record lands in for bookkeeping:
 * receipt date, then paid date, then due date, then created date.
 */
export const settlementDate = (record: SettlementRecord): string => {
  const candidates = [
    record.receiptDate,
    record.paidAt?.slice(0, 10),
    record.dueDate,
    record.createdAt?.slice(0, 10),
  ];
  for (const candidate of candidates) {
    const iso = toIsoDate(candidate);
    if (iso) return iso;
  }
  return "";
};

/** Unapproved drafts and questions never distort the management P&L. */
export const recordMatchesBasis = (record: SettlementRecord, basis: PnlBasis): boolean =>
  basis === "paid_only"
    ? record.status === "paid"
    : record.status !== "draft" && record.status !== "needs_info";

export interface BookkeepingFilterOptions {
  period: BookkeepingPeriod;
  basis: PnlBasis;
  referenceDate?: Date | string;
}

export const filterSettlementRecords = (
  records: SettlementRecord[],
  options: BookkeepingFilterOptions,
): SettlementRecord[] => {
  const range = getPeriodRange(options.period, options.referenceDate);
  return records.filter((record) => {
    if (!recordMatchesBasis(record, options.basis)) return false;
    const date = settlementDate(record);
    if (!date) return false;
    if (options.period === "all") return true;
    if (range.start && date < range.start) return false;
    if (range.end && date > range.end) return false;
    return true;
  });
};

export const resolveExpenseCategory = (record: SettlementRecord): ExpenseCategory => {
  const value = record.expenseCategory;
  if (value && Object.prototype.hasOwnProperty.call(EXPENSE_CATEGORY_LABELS, value)) {
    return value;
  }
  return "other";
};

export interface PnlValues {
  revenue: number;
  supplierCosts: number;
  marketingKol: number;
  staffPayouts: number;
  operatingExpenses: number;
  expenseBreakdown: Record<ExpenseCategory, number>;
  totalOutflows: number;
  netProfit: number;
  netMarginPct: number;
}

export interface PnlMonthBucket extends PnlValues {
  key: string;
  label: string;
}

export interface ManagementPnl {
  period: BookkeepingPeriod;
  basis: PnlBasis;
  periodLabel: string;
  periodStart: string | null;
  periodEnd: string | null;
  months: PnlMonthBucket[];
  total: PnlValues;
  recordCount: number;
}

interface RawPnlValues {
  revenue: number;
  supplierCosts: number;
  marketingKol: number;
  staffPayouts: number;
  operatingExpenses: number;
  expenseBreakdown: Record<ExpenseCategory, number>;
}

const emptyExpenseBreakdown = (): Record<ExpenseCategory, number> => ({
  rent: 0,
  marketing: 0,
  software: 0,
  transport: 0,
  utilities: 0,
  professional_fees: 0,
  office: 0,
  other: 0,
});

const createRawValues = (): RawPnlValues => ({
  revenue: 0,
  supplierCosts: 0,
  marketingKol: 0,
  staffPayouts: 0,
  operatingExpenses: 0,
  expenseBreakdown: emptyExpenseBreakdown(),
});

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const round1 = (value: number): number => Math.round((value + Number.EPSILON) * 10) / 10;

const addRecordToRaw = (raw: RawPnlValues, record: SettlementRecord): void => {
  const amount = Number.isFinite(record.amountHkd) ? Math.max(0, record.amountHkd) : 0;
  if (record.category === "client_invoice") {
    raw.revenue += amount;
    return;
  }
  if (record.category === "supplier_bill") {
    raw.supplierCosts += amount;
    return;
  }
  if (record.category === "kol_payout") {
    raw.marketingKol += amount;
    return;
  }
  if (record.category === "staff_payout") {
    raw.staffPayouts += amount;
    return;
  }
  if (record.category === "general_expense") {
    const sub = resolveExpenseCategory(record);
    raw.expenseBreakdown[sub] += amount;
    raw.operatingExpenses += amount;
  }
};

const finalizePnlValues = (raw: RawPnlValues): PnlValues => {
  const revenue = round2(raw.revenue);
  const supplierCosts = round2(raw.supplierCosts);
  const marketingKol = round2(raw.marketingKol);
  const staffPayouts = round2(raw.staffPayouts);
  const operatingExpenses = round2(raw.operatingExpenses);
  const expenseBreakdown = emptyExpenseBreakdown();
  for (const category of EXPENSE_CATEGORY_ORDER) {
    expenseBreakdown[category] = round2(raw.expenseBreakdown[category]);
  }
  const totalOutflows = round2(
    supplierCosts + marketingKol + staffPayouts + operatingExpenses,
  );
  const netProfit = round2(revenue - totalOutflows);
  const netMarginPct =
    revenue > 0 ? round1((netProfit / revenue) * 100) : 0;
  return {
    revenue,
    supplierCosts,
    marketingKol,
    staffPayouts,
    operatingExpenses,
    expenseBreakdown,
    totalOutflows,
    netProfit,
    netMarginPct,
  };
};

/**
 * Builds the monthly management P&L matrix (months + Total column).
 *
 * Revenue comes from client invoices; outflows are supplier bills, KOL
 * payouts, staff payouts and general expenses. Draft and needs_info records
 * are excluded on the default approved_plus basis.
 */
export const buildManagementPnl = (
  records: SettlementRecord[],
  options: BookkeepingFilterOptions,
): ManagementPnl => {
  const range = getPeriodRange(options.period, options.referenceDate);
  const inScope = filterSettlementRecords(records, options);

  const monthDescriptors: PeriodMonth[] =
    options.period === "all"
      ? Array.from(
          new Set(
            inScope
              .map((record) => settlementDate(record).slice(0, 7))
              .filter((key) => /^\d{4}-\d{2}$/.test(key)),
          ),
        )
          .sort()
          .map((key) => ({ key, label: monthLabel(key) }))
      : range.months;

  const buckets = new Map<string, RawPnlValues>();
  for (const month of monthDescriptors) buckets.set(month.key, createRawValues());
  const totalRaw = createRawValues();

  for (const record of inScope) {
    const date = settlementDate(record);
    const monthKey = date.slice(0, 7);
    const bucket = buckets.get(monthKey);
    if (bucket) addRecordToRaw(bucket, record);
    addRecordToRaw(totalRaw, record);
  }

  const months: PnlMonthBucket[] = monthDescriptors.map((month) => ({
    key: month.key,
    label: month.label,
    ...finalizePnlValues(buckets.get(month.key) ?? createRawValues()),
  }));

  return {
    period: options.period,
    basis: options.basis,
    periodLabel: range.label,
    periodStart: range.start,
    periodEnd: range.end,
    months,
    total: finalizePnlValues(totalRaw),
    recordCount: inScope.length,
  };
};

export type PnlRowKind =
  | "revenue"
  | "cost"
  | "expense"
  | "expense_breakdown"
  | "subtotal"
  | "net"
  | "margin";

export interface PnlMatrixRow {
  id: string;
  label: string;
  kind: PnlRowKind;
  values: Record<string, number>;
  total: number;
}

const rowValues = (
  pnl: ManagementPnl,
  pick: (values: PnlValues) => number,
): Record<string, number> => {
  const values: Record<string, number> = {};
  for (const month of pnl.months) values[month.key] = pick(month);
  return values;
};

/** Shared row definition for both the P&L table and the CPA P&L CSV. */
export const buildPnlMatrix = (
  pnl: ManagementPnl,
  includeExpenseBreakdown = true,
): PnlMatrixRow[] => {
  const rows: PnlMatrixRow[] = [
    {
      id: "revenue",
      label: "Revenue (Income)",
      kind: "revenue",
      values: rowValues(pnl, (v) => v.revenue),
      total: pnl.total.revenue,
    },
    {
      id: "supplier_costs",
      label: "Supplier / Direct Costs",
      kind: "cost",
      values: rowValues(pnl, (v) => v.supplierCosts),
      total: pnl.total.supplierCosts,
    },
    {
      id: "marketing_kol",
      label: "Marketing & KOL",
      kind: "cost",
      values: rowValues(pnl, (v) => v.marketingKol),
      total: pnl.total.marketingKol,
    },
    {
      id: "staff_payouts",
      label: "Staff Payouts (定期出數)",
      kind: "cost",
      values: rowValues(pnl, (v) => v.staffPayouts),
      total: pnl.total.staffPayouts,
    },
    {
      id: "operating_expenses",
      label: "Operating Expenses",
      kind: "expense",
      values: rowValues(pnl, (v) => v.operatingExpenses),
      total: pnl.total.operatingExpenses,
    },
  ];

  if (includeExpenseBreakdown) {
    for (const category of EXPENSE_CATEGORY_ORDER) {
      rows.push({
        id: `expense_${category}`,
        label: `  ${EXPENSE_CATEGORY_LABELS[category].short}`,
        kind: "expense_breakdown",
        values: rowValues(pnl, (v) => v.expenseBreakdown[category]),
        total: pnl.total.expenseBreakdown[category],
      });
    }
  }

  rows.push(
    {
      id: "total_outflows",
      label: "Total Outflows / Expenses",
      kind: "subtotal",
      values: rowValues(pnl, (v) => v.totalOutflows),
      total: pnl.total.totalOutflows,
    },
    {
      id: "net_profit",
      label: "Net Operating Profit",
      kind: "net",
      values: rowValues(pnl, (v) => v.netProfit),
      total: pnl.total.netProfit,
    },
    {
      id: "net_margin_pct",
      label: "Net Margin %",
      kind: "margin",
      values: rowValues(pnl, (v) => v.netMarginPct),
      total: pnl.total.netMarginPct,
    },
  );

  return rows;
};
