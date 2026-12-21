import type { SettlementCategory, SettlementRecord } from "@/types";
import {
  EXPENSE_CATEGORY_LABELS,
  buildManagementPnl,
  buildPnlMatrix,
  filterSettlementRecords,
  resolveExpenseCategory,
  settlementDate,
  type BookkeepingFilterOptions,
  type ManagementPnl,
} from "@/utils/bookkeeping";
import { daysOverdue, todayIso } from "@/utils/cashflow";

/**
 * Multi-format operational accounting exports.
 *
 * Pure client-side CSV generation, RFC 4180 escaped, UTF-8 with BOM so
 * Traditional Chinese opens cleanly in Excel on macOS and Windows. These are
 * operational bookkeeping files for a CPA or accounting package — not a
 * statutory audited financial statement.
 */

export type AccountingFormat =
  | "cpa_standard"
  | "xero_csv"
  | "qbo_csv"
  | "abss_myob_csv";

export interface AccountingFormatMeta {
  id: AccountingFormat;
  name: string;
  zh: string;
  description: string;
}

export const ACCOUNTING_FORMATS: AccountingFormatMeta[] = [
  {
    id: "cpa_standard",
    name: "HK CPA Year-End Pack",
    zh: "香港會計師通用包",
    description: "Income register, expense register, monthly P&L summary and open AR/AP balances.",
  },
  {
    id: "xero_csv",
    name: "Xero Import CSV",
    zh: "Xero 匯入 CSV",
    description: "Xero Sales Invoices and Bills / Expenses CSVs with mapped account codes.",
  },
  {
    id: "qbo_csv",
    name: "QuickBooks Online CSV",
    zh: "QuickBooks Online",
    description: "One transaction list with signed amounts — income positive, expenses negative.",
  },
  {
    id: "abss_myob_csv",
    name: "ABSS / MYOB CSV",
    zh: "ABSS / MYOB",
    description: "Journal-style rows with separate Debit (HKD) and Credit (HKD) columns.",
  },
];

export const UTF8_BOM = "\uFEFF";

export type CsvValue = string | number | boolean | null | undefined;

/** RFC 4180 escaping: quote fields containing commas, quotes or line breaks. */
export const escapeCsvValue = (value: CsvValue): string => {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /["\r\n,]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsvWithBom = (headers: string[], rows: CsvValue[][]): string => {
  const lines = [
    headers.map(escapeCsvValue).join(","),
    ...rows.map((row) => row.map(escapeCsvValue).join(",")),
  ];
  return UTF8_BOM + lines.join("\r\n");
};

const money = (value: number): string =>
  (Math.round((value + Number.EPSILON) * 100) / 100).toFixed(2);

const refFor = (record: SettlementRecord): string =>
  record.referenceId?.trim() || record.id;

const orderedByDate = (records: SettlementRecord[]): SettlementRecord[] =>
  [...records].sort((left, right) => {
    const byDate = settlementDate(left).localeCompare(settlementDate(right));
    return byDate !== 0 ? byDate : left.id.localeCompare(right.id);
  });

const statusLabel = (record: SettlementRecord): string =>
  record.status.replace(/_/g, " ");

const verifiedLabel = (record: SettlementRecord): string =>
  record.verified ? "Yes" : "No";

const EXPENSE_REGISTER_CATEGORY: Record<
  Exclude<SettlementCategory, "client_invoice">,
  string
> = {
  kol_payout: "KOL Payout",
  staff_payout: "Staff Payout",
  supplier_bill: "Supplier Bill",
  general_expense: "General Expense",
};

const formatPct = (value: number): string => `${value.toFixed(1)}%`;

const expenseRegisterCategoryLabel = (category: SettlementCategory): string =>
  category === "client_invoice" ? "Client Invoice" : EXPENSE_REGISTER_CATEGORY[category];

/* ------------------------------------------------------------------------- */
/* HK CPA Year-End Pack                                                      */
/* ------------------------------------------------------------------------- */

export const buildCpaIncomeRegisterCsv = (records: SettlementRecord[]): string => {
  const rows = orderedByDate(records)
    .filter((record) => record.category === "client_invoice")
    .map((record) => [
      settlementDate(record),
      refFor(record),
      record.entityName,
      record.description,
      money(record.amountHkd),
      record.status,
      verifiedLabel(record),
      record.dueDate ?? "",
    ]);
  return toCsvWithBom(
    [
      "Date",
      "Ref",
      "Client",
      "Description",
      "Amount HKD",
      "Status",
      "Verified",
      "Due Date",
    ],
    rows,
  );
};

export const buildCpaExpenseRegisterCsv = (records: SettlementRecord[]): string => {
  const rows = orderedByDate(records)
    .filter((record) => record.category !== "client_invoice")
    .map((record) => [
      settlementDate(record),
      refFor(record),
      record.entityName,
      expenseRegisterCategoryLabel(record.category),
      record.category === "general_expense"
        ? EXPENSE_CATEGORY_LABELS[resolveExpenseCategory(record)].short
        : "",
      record.description,
      money(record.amountHkd),
      record.status,
      verifiedLabel(record),
    ]);
  return toCsvWithBom(
    [
      "Date",
      "Ref",
      "Payee",
      "Category",
      "Expense Sub-Category",
      "Description",
      "Amount HKD",
      "Status",
      "Verified",
    ],
    rows,
  );
};

export const buildCpaMonthlyPnlCsv = (pnl: ManagementPnl): string => {
  const matrix = buildPnlMatrix(pnl, true);
  const headers = ["Line Item", ...pnl.months.map((month) => month.label), "Total"];
  const rows = matrix.map((row) => [
    row.label,
    ...pnl.months.map((month) =>
      row.kind === "margin"
        ? formatPct(row.values[month.key] ?? 0)
        : money(row.values[month.key] ?? 0),
    ),
    row.kind === "margin" ? formatPct(row.total) : money(row.total),
  ]);
  return toCsvWithBom(headers, rows);
};

export const buildCpaOpenBalancesCsv = (
  records: SettlementRecord[],
  asOfDate?: string,
): string => {
  const today = asOfDate ?? todayIso();
  const rows = orderedByDate(records)
    .filter((record) => record.status !== "paid" && record.status !== "draft")
    .map((record) => [
      record.direction === "in" ? "AR" : "AP",
      expenseRegisterCategoryLabel(record.category),
      refFor(record),
      record.entityName,
      record.description,
      money(record.amountHkd),
      statusLabel(record),
      record.dueDate ?? "",
      String(daysOverdue(record, today)),
    ]);
  return toCsvWithBom(
    [
      "Type",
      "Category",
      "Ref",
      "Counterparty",
      "Description",
      "Amount HKD",
      "Status",
      "Due Date",
      "Ageing Days",
    ],
    rows,
  );
};

/* ------------------------------------------------------------------------- */
/* Xero Import CSV                                                           */
/* ------------------------------------------------------------------------- */

const XERO_HEADERS = [
  "*ContactName",
  "*InvoiceNumber",
  "*InvoiceDate",
  "*DueDate",
  "*Description",
  "*Quantity",
  "*UnitAmount",
  "*AccountCode",
  "*TaxType",
  "Currency",
];

export const xeroAccountCodeFor = (record: SettlementRecord): string => {
  if (record.category === "client_invoice") return "200";
  if (record.category === "supplier_bill") return "310";
  if (record.category === "kol_payout") return "400";
  if (record.category === "staff_payout") return "477";
  if (record.category === "general_expense") {
    return EXPENSE_CATEGORY_LABELS[resolveExpenseCategory(record)].xeroCode;
  }
  return "499";
};

const xeroRow = (record: SettlementRecord): CsvValue[] => {
  const date = settlementDate(record);
  return [
    record.entityName,
    refFor(record),
    date,
    record.dueDate || date,
    record.description,
    "1",
    money(record.amountHkd),
    xeroAccountCodeFor(record),
    "No Tax",
    "HKD",
  ];
};

export const buildXeroSalesInvoicesCsv = (records: SettlementRecord[]): string => {
  const rows = orderedByDate(records)
    .filter((record) => record.category === "client_invoice")
    .map(xeroRow);
  return toCsvWithBom(XERO_HEADERS, rows);
};

export const buildXeroBillsExpensesCsv = (records: SettlementRecord[]): string => {
  const rows = orderedByDate(records)
    .filter((record) => record.category !== "client_invoice")
    .map(xeroRow);
  return toCsvWithBom(XERO_HEADERS, rows);
};

/* ------------------------------------------------------------------------- */
/* QuickBooks Online CSV                                                     */
/* ------------------------------------------------------------------------- */

const qboCategoryFor = (record: SettlementRecord): string => {
  if (record.category === "client_invoice") return "Sales";
  if (record.category === "supplier_bill") return "Cost of Goods Sold";
  if (record.category === "kol_payout") return "Marketing";
  if (record.category === "staff_payout") return "Staff Payouts";
  if (record.category === "general_expense") {
    return EXPENSE_CATEGORY_LABELS[resolveExpenseCategory(record)].en;
  }
  return "Other";
};

const qboTypeFor = (record: SettlementRecord): string => {
  if (record.category === "client_invoice") return "Invoice";
  if (record.category === "general_expense") return "Expense";
  return "Bill";
};

export const buildQboCsv = (records: SettlementRecord[]): string => {
  const rows = orderedByDate(records).map((record) => {
    const amount = record.category === "client_invoice" ? record.amountHkd : -record.amountHkd;
    return [
      settlementDate(record),
      qboTypeFor(record),
      refFor(record),
      record.entityName,
      record.description,
      qboCategoryFor(record),
      money(amount),
    ];
  });
  return toCsvWithBom(
    ["Date", "Transaction Type", "No.", "Name", "Memo/Description", "Category", "Amount"],
    rows,
  );
};

/* ------------------------------------------------------------------------- */
/* ABSS / MYOB CSV                                                           */
/* ------------------------------------------------------------------------- */

const abssAccountCategoryFor = (record: SettlementRecord): string => {
  if (record.category === "client_invoice") return "Sales";
  if (record.category === "supplier_bill") return "Cost of Goods Sold";
  if (record.category === "kol_payout") return "Marketing";
  if (record.category === "staff_payout") return "Staff Payouts";
  if (record.category === "general_expense") {
    return EXPENSE_CATEGORY_LABELS[resolveExpenseCategory(record)].en;
  }
  return "Other";
};

export const buildAbssMyobCsv = (records: SettlementRecord[]): string => {
  const rows = orderedByDate(records).map((record) => {
    const isIncome = record.category === "client_invoice";
    return [
      settlementDate(record),
      refFor(record),
      record.entityName,
      abssAccountCategoryFor(record),
      record.description,
      isIncome ? "" : money(record.amountHkd),
      isIncome ? money(record.amountHkd) : "",
    ];
  });
  return toCsvWithBom(
    ["Date", "Reference", "Card Name", "Account Category", "Memo", "Debit (HKD)", "Credit (HKD)"],
    rows,
  );
};

/* ------------------------------------------------------------------------- */
/* Bundle + download                                                         */
/* ------------------------------------------------------------------------- */

export interface AccountingFile {
  id: string;
  filename: string;
  label: string;
  description: string;
  csv: string;
  rowCount: number;
}

export interface AccountingExportBundle {
  period: BookkeepingFilterOptions["period"];
  basis: BookkeepingFilterOptions["basis"];
  periodLabel: string;
  filesByFormat: Record<AccountingFormat, AccountingFile[]>;
  filteredCount: number;
  totalIncomeHkd: number;
  totalExpensesHkd: number;
  netHkd: number;
}

const round2 = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export const buildAccountingFiles = (
  records: SettlementRecord[],
  options: BookkeepingFilterOptions,
): AccountingExportBundle => {
  const pnl = buildManagementPnl(records, options);
  const filtered = filterSettlementRecords(records, options);
  const incomeRecords = filtered.filter((record) => record.category === "client_invoice");
  const expenseRecords = filtered.filter((record) => record.category !== "client_invoice");
  const matrix = buildPnlMatrix(pnl, true);

  let totalIncomeHkd = 0;
  let totalExpensesHkd = 0;
  for (const record of filtered) {
    if (record.category === "client_invoice") totalIncomeHkd += record.amountHkd;
    else totalExpensesHkd += record.amountHkd;
  }
  totalIncomeHkd = round2(totalIncomeHkd);
  totalExpensesHkd = round2(totalExpensesHkd);

  const filesByFormat: Record<AccountingFormat, AccountingFile[]> = {
    cpa_standard: [
      {
        id: "income_register",
        filename: "Income_Register.csv",
        label: "Income_Register.csv",
        description: "All client invoice rows in scope",
        csv: buildCpaIncomeRegisterCsv(filtered),
        rowCount: incomeRecords.length,
      },
      {
        id: "expense_register",
        filename: "Expense_Register.csv",
        label: "Expense_Register.csv",
        description: "Supplier bills, KOL / staff payouts and general expenses",
        csv: buildCpaExpenseRegisterCsv(filtered),
        rowCount: expenseRecords.length,
      },
      {
        id: "monthly_pnl_summary",
        filename: "Monthly_PnL_Summary.csv",
        label: "Monthly_PnL_Summary.csv",
        description: "The exact management P&L matrix with Total column",
        csv: buildCpaMonthlyPnlCsv(pnl),
        rowCount: matrix.length,
      },
      {
        id: "open_balances",
        filename: "Open_AR_AP_Balances.csv",
        label: "Open_AR_AP_Balances.csv",
        description: "Unpaid, non-draft AR/AP items with ageing days",
        csv: buildCpaOpenBalancesCsv(filtered),
        rowCount: filtered.filter(
          (record) => record.status !== "paid" && record.status !== "draft",
        ).length,
      },
    ],
    xero_csv: [
      {
        id: "xero_sales_invoices",
        filename: "Xero_Sales_Invoices.csv",
        label: "Xero Sales Invoices CSV",
        description: "Client invoices for Xero import (account code 200, No Tax)",
        csv: buildXeroSalesInvoicesCsv(filtered),
        rowCount: incomeRecords.length,
      },
      {
        id: "xero_bills_expenses",
        filename: "Xero_Bills_Expenses.csv",
        label: "Xero Bills / Expenses CSV",
        description: "Supplier bills, payouts and general expenses with mapped Xero codes",
        csv: buildXeroBillsExpensesCsv(filtered),
        rowCount: expenseRecords.length,
      },
    ],
    qbo_csv: [
      {
        id: "qbo_transactions",
        filename: "QuickBooks_Online_Transactions.csv",
        label: "QuickBooks Online CSV",
        description: "All in-scope transactions with signed amounts",
        csv: buildQboCsv(filtered),
        rowCount: filtered.length,
      },
    ],
    abss_myob_csv: [
      {
        id: "abss_myob_transactions",
        filename: "ABSS_MYOB_Transactions.csv",
        label: "ABSS / MYOB CSV",
        description: "All in-scope transactions with Debit / Credit columns",
        csv: buildAbssMyobCsv(filtered),
        rowCount: filtered.length,
      },
    ],
  };

  return {
    period: options.period,
    basis: options.basis,
    periodLabel: pnl.periodLabel,
    filesByFormat,
    filteredCount: filtered.length,
    totalIncomeHkd,
    totalExpensesHkd,
    netHkd: round2(totalIncomeHkd - totalExpensesHkd),
  };
};

/** Triggers a browser download; the CSV payload already carries the UTF-8 BOM. */
export const downloadAccountingCsv = (filename: string, csv: string): void => {
  const payload = csv.startsWith(UTF8_BOM) ? csv : UTF8_BOM + csv;
  const blob = new Blob([payload], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
