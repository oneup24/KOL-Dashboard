# Brief for `mcode` — M11A: Lite Bookkeeping, HK Fiscal Year P&L & Multi-Platform CPA Export

**Repo:** `KOL-Dashboard`  
**Base Version:** `v0.16.1` (after the service-quotation & KOLs cleanup release)  
**Migration:** `supabase/migrations/0009_legionone_m11a_lite_bookkeeping.sql` (additive, idempotent)  
**Target:** Let 1–5 person HK micro-SMEs (who do not pay for Xero) complete everyday operational bookkeeping inside **`03 · Finance` (`/settlements`)**:
1. **Quick Expense Logging + 1-Click AI Receipt Scan** (`general_expense` with HK expense taxonomy)
2. **HK Fiscal Year (`Apr–Mar`) Monthly Management P&L** (Income vs. COGS/Suppliers vs. Marketing/KOL vs. Staff Payouts vs. Operating Expenses)
3. **Multi-Format CPA & Accounting Export** (UTF-8 BOM CSVs ready for **HK CPA Year-End Pack**, **Xero Import CSV**, **QuickBooks Online CSV**, and **ABSS / MYOB CSV** — zero new npm packages).

---

## 0. Hard Compliance & Positioning Guardrail

- Position strictly as **Operational Management Bookkeeping** (日常營運記帳與管理損益表).
- **NEVER** claim statutory double-entry GL, audit certification, tax filing, or HK statutory **MPF / 418 / 713 / IR56B** calculations.
- Include the clear disclaimer footer on `ManagementPnlPanel`: *"Management P&L — operational view only, not a statutory audited financial statement."*
- Leave existing **1-way Xero Sync** (`xero-auth`, `xero-push-settlement`, `xero-webhook`) completely intact.

---

## 1. Database Migration (`supabase/migrations/0009_legionone_m11a_lite_bookkeeping.sql`)

Additive and idempotent (`begin; ... commit;`). Safely widen the `CHECK` constraints on `public.settlements_ledger` and add `expense_category` and `receipt_date`:

```sql
begin;

-- Widen category check to include general_expense
alter table public.settlements_ledger
  drop constraint if exists settlements_ledger_category_check;
alter table public.settlements_ledger
  add constraint settlements_ledger_category_check
  check (category in ('kol_payout', 'staff_payout', 'supplier_bill', 'client_invoice', 'general_expense'));

-- Widen entity_type check to include expense
alter table public.settlements_ledger
  drop constraint if exists settlements_ledger_entity_type_check;
alter table public.settlements_ledger
  add constraint settlements_ledger_entity_type_check
  check (entity_type in ('kol', 'client', 'supplier', 'staff', 'expense'));

-- Add operational expense taxonomy + receipt date
alter table public.settlements_ledger
  add column if not exists expense_category text
    check (
      expense_category in (
        'rent',
        'marketing',
        'software',
        'transport',
        'utilities',
        'professional_fees',
        'office',
        'other'
      )
      or expense_category is null
    ),
  add column if not exists receipt_date date;

commit;
```

- **Note:** Verify `0001_legionone_m2_core.sql` constraint names (`settlements_ledger_category_check`, `settlements_ledger_entity_type_check`). Postgres names inline column checks `<table>_<column>_check` by default, so these match; wrap a fallback `do $$` loop only if needed.
- **Zero** deprecated `auth.role()`.

---

## 2. Types, Repo & Context

### 2.1 `src/types/index.ts`
- Extend `SettlementCategory`:
  ```ts
  export type SettlementCategory =
    | "kol_payout"
    | "staff_payout"
    | "supplier_bill"
    | "client_invoice"
    | "general_expense";
  ```
- Add `ExpenseCategory`:
  ```ts
  export type ExpenseCategory =
    | "rent"
    | "marketing"
    | "software"
    | "transport"
    | "utilities"
    | "professional_fees"
    | "office"
    | "other";
  ```
- Check `SettlementRecord["entityType"]`: allow `"expense"` alongside `"kol" | "client" | "supplier" | "staff"` (keep `CrmEntity["type"]` untouched so `"expense"` never pollutes CRM directory!).
- Add optional fields to `SettlementRecord`:
  ```ts
  expenseCategory?: ExpenseCategory;
  receiptDate?: string; // ISO YYYY-MM-DD
  ```

### 2.2 `src/context/SettlementsContext.tsx`
- Update `directionFor(category)` so `"general_expense"` returns `"out"`.
- Add `expenseCategory?: ExpenseCategory` and `receiptDate?: string` to `NewSettlementInput` and `EditableSettlementFields`.
- Ensure `createSettlement` maps both fields cleanly (and if a caller passes `initialStatus?: "draft" | "paid"`, support saving a logged paid receipt cleanly in 1 action without requiring 3 separate clicks — or call `createSettlement` + `approveSettlement` + `markPaid` safely via ref/state so nothing drops!). Prefer supporting optional `createPaidExpense(input)` helper that writes a `paid` `general_expense` record cleanly in a single `setSettlements` + `repo.saveSettlement` call!

### 2.3 `src/services/supabaseRepo.ts`
- Map `expense_category` ↔ `expenseCategory` and `receipt_date` ↔ `receiptDate` in `loadSettlements` and `saveSettlement` (preserving existing `verified` and `imported_from_inbox` mappings).

### 2.4 Check All Exhaustive `Record<SettlementCategory, ...>` Maps
- Search for `SettlementCategory` and `client_invoice` across `src/` and add `"general_expense"` cleanly to labels, badges, filters, CSV exports, and `BossActionCenter` / `cashflow.ts` helpers (it counts as `"out"` cashflow naturally!).

---

## 3. Quick Expense Logging + AI Receipt Scan (`src/components/settlements/QuickExpenseDialog.tsx`)

Accessible via a prominent **`+ Log Expense`** button in `SettlementsPage` header.

1. **Optional 1-Click AI Receipt Scan Zone (at top of dialog):**
   - Accepts 1 JPG/PNG/WebP/PDF (max 5 MB) → calls existing `parseBusinessDocs([file], activeWorkspaceId)`.
   - Auto-fills `Vendor / Merchant` (prefer `companyProfile.brandName` or `invoices[0].clientName` fallback), `Amount (HKD)`, `Receipt Date`, `Reference No.`, and `Description`.
   - Zero file bytes stored (parsed strictly in memory).
2. **Manual Fields:**
   - **Merchant / Vendor Name** (required)
   - **Expense Category** (bilingual EN + ZH-HK):
     - `rent` — `Rent 租金`
     - `marketing` — `Marketing 推廣`
     - `software` — `Software / SaaS 軟件`
     - `transport` — `Transport 交通`
     - `utilities` — `Utilities 水電網`
     - `professional_fees` — `Professional Fees 專業費`
     - `office` — `Office & Supplies 辦公文具`
     - `other` — `Other 雜項`
   - **Amount (HKD)** (`tabular-nums`, required, `> 0`)
   - **Receipt Date** (`YYYY-MM-DD`, defaults to today)
   - **Reference / Receipt No.** (optional)
   - **Description / Memo** (defaults to `<Category> — <Vendor>`)
   - **Status Toggle:** `Save as Draft (待批核)` (default) vs `Already Paid (已付款收據)` (`createPaidExpense` — sets `status: "paid"`, `verified: true`).

---

## 4. HK Fiscal Year (`Apr–Mar`) Monthly Management P&L (`src/utils/bookkeeping.ts` + `src/components/settlements/ManagementPnlPanel.tsx`)

### 4.1 Pure Calculation Helper (`src/utils/bookkeeping.ts`)
- Export `EXPENSE_CATEGORY_LABELS` (`Record<ExpenseCategory, { en: string; zh: string; short: string; xeroCode: string }>`):
  - `rent`: `{ en: "Rent", zh: "租金", short: "Rent 租金", xeroCode: "469" }`
  - `marketing`: `{ en: "Marketing", zh: "推廣", short: "Marketing 推廣", xeroCode: "400" }`
  - `software`: `{ en: "Software / SaaS", zh: "軟件", short: "Software 軟件", xeroCode: "489" }`
  - `transport`: `{ en: "Transport", zh: "交通", short: "Transport 交通", xeroCode: "493" }`
  - `utilities`: `{ en: "Utilities", zh: "水電網", short: "Utilities 水電網", xeroCode: "445" }`
  - `professional_fees`: `{ en: "Professional Fees", zh: "專業費", short: "Professional Fees 專業費", xeroCode: "412" }`
  - `office`: `{ en: "Office & Supplies", zh: "辦公文具", short: "Office 辦公文具", xeroCode: "429" }`
  - `other`: `{ en: "Other", zh: "雜項", short: "Other 雜項", xeroCode: "499" }`
- Period helper `getPeriodRange(period, referenceDate)`:
  - `"hk_fy_current"`: Current HK Fiscal Year (`Apr 1` → `Mar 31`, e.g. `2026-04-01` → `2027-03-31`)
  - `"hk_fy_prev"`: Previous HK Fiscal Year
  - `"calendar_current"`: Jan 1 → Dec 31 of current year
  - `"all"`: All dated records
- Date resolver for a record: `record.receiptDate || record.paidAt?.slice(0, 10) || record.dueDate || record.createdAt.slice(0, 10)`.
- Basis filter:
  - `"approved_plus"` (default — **excludes** `draft` and `needs_info` so unapproved drafts never distort profit)
  - `"paid_only"` (`status === "paid"` only — Cash Basis)
- Build monthly buckets (`Apr` … `Mar` for HK FY, `Jan` … `Dec` for calendar year) + Total column:
  - **Revenue (`Income`)**: `client_invoice`
  - **Supplier / Direct Costs**: `supplier_bill`
  - **Marketing & KOL**: `kol_payout`
  - **Staff Payouts (`定期出數`)**: `staff_payout`
  - **Operating Expenses** (`general_expense` with expandable breakdown rows per `ExpenseCategory`)
  - **Total Outflows / Expenses**
  - **Net Operating Profit** (`Revenue − Total Outflows`) + **Net Margin %**

### 4.2 `ManagementPnlPanel.tsx`
- Top controls: Period selector + Basis toggle (`Approved & Paid` / `Paid Only`).
- 4 crisp KPI summary cards (`tabular-nums`): `Total Revenue`, `Total Expenses`, `Net Operating Profit`, `Operating Margin`.
- Horizontally scrollable monthly matrix table (`overflow-x-auto` so `390px` mobile never overflows the page!) with sticky first label column.
- Honest disclaimer footer: *"Management P&L — operational view only, not a statutory audited financial statement."*

---

## 5. Multi-Format CPA & Accounting Export (`src/utils/accountingExport.ts` + `src/components/settlements/AccountingExportPanel.tsx`)

Pure client-side CSV generator (RFC 4180 escaped, **UTF-8 with BOM `\uFEFF`** so Traditional Chinese opens cleanly in Excel on macOS/Windows; **zero new npm packages**).

### 5.1 Supported Formats (4 Selector Cards)
1. **`cpa_standard` — HK CPA Year-End Pack (香港會計師通用包)**  
   Provides 4 individual 1-click download buttons:
   - `Income_Register.csv` (all `client_invoice` rows: Date, Ref, Client, Description, Amount HKD, Status, Verified, Due Date)
   - `Expense_Register.csv` (all `supplier_bill` / `kol_payout` / `staff_payout` / `general_expense` rows: Date, Ref, Payee, Category, Expense Sub-Category, Description, Amount HKD, Status, Verified)
   - `Monthly_PnL_Summary.csv` (exact matrix from `ManagementPnlPanel`)
   - `Open_AR_AP_Balances.csv` (all unpaid non-draft items as of export date with ageing days)
2. **`xero_csv` — Xero Import CSV**  
   Standard Xero Sales Invoices / Bills columns:
   `*ContactName`, `*InvoiceNumber`, `*InvoiceDate`, `*DueDate`, `*Description`, `*Quantity`, `*UnitAmount`, `*AccountCode`, `*TaxType`, `Currency`
   (Defaults: `*AccountCode` = `200` for `client_invoice`, `310` for `supplier_bill`, `400` for `kol_payout`, `477` for `staff_payout`, mapped `xeroCode` for `general_expense`; `*TaxType` = `No Tax`; `Currency` = `HKD`). Separate download buttons for **Xero Sales Invoices CSV** and **Xero Bills / Expenses CSV**.
3. **`qbo_csv` — QuickBooks Online CSV**  
   Columns: `Date`, `Transaction Type`, `No.`, `Name`, `Memo/Description`, `Category`, `Amount` (positive for income, negative for expenses).
4. **`abss_myob_csv` — ABSS / MYOB CSV**  
   Columns: `Date`, `Reference`, `Card Name`, `Account Category`, `Memo`, `Debit (HKD)`, `Credit (HKD)`.

### 5.2 UX in `AccountingExportPanel.tsx`
- Reuses Period selector & Basis toggle (`Approved & Paid` default / `Paid Only`).
- Shows live **Export Preview summary** (row count, Total Income HK$, Total Expenses HK$, Net HK$) before download.
- Note at bottom mentioning: *"Need live 2-way or automated sync? Use Xero Sync in Settings (QBO API & bank CSV matching coming in M11B / future roadmap)."*

---

## 6. Tabbed Layout in `src/pages/SettlementsPage.tsx`

- Add a clean 3-tab switcher directly below `<PageHeader>`:
  - **`Ledger (明細)`** (existing full settlements ledger + new **`General Expense`** category filter chip)
  - **`Monthly P&L (損益表)`** (`ManagementPnlPanel`)
  - **`CPA & Export (會計匯出)`** (`AccountingExportPanel`)
- Add **`+ Log Expense`** button in `<PageHeader>` actions (opens `QuickExpenseDialog`).
- Preserve ALL existing `SettlementsPage` features (`BrandedDocumentModal` PDF/Receipt, `DocumentPreviewDrawer`, `AskQuestionDialog`, `DisputeDialog`, Xero Push, Ageing filters, Sorting, Grouping, Compact Table view).

---

## 7. Hard Boundaries & Verification Gates

- **DO NOT** touch `supabase/migrations/0001–0008`, `supabase/functions/*`, `src/pages/public/*`, `src/components/public/*`, `PublicLayout.tsx`, `package.json`, `AGENTS.md`, or `.env.local`.
- **Zero** new npm packages (pure TypeScript CSV + UTF-8 BOM).
- **Zero** `service_role` in `src/`; **Zero** `auth.role()` in SQL; **Zero** statutory HK **MPF / 418 / 713 / IR56B**.
- **Do NOT commit or push** — leave working tree for Lead verification (`驗收`).
- **Run & report:**
  1. `npm run lint` → Exit `0`
  2. `npm run lint:functions` → Exit `0`
  3. `npm run build` → Exit `0` (`dist/index.html` references `/KOL-Dashboard/`)
  4. `grep -rn "service_role" src/` → `0` hits
  5. `grep -rn "auth.role(" supabase/migrations/` → `0` hits
  6. Public route isolation & untouched `0001–0008` / `supabase/functions/*`
  7. Check `390px` mobile layout across `/settlements` (all 3 tabs) and `QuickExpenseDialog` (zero page-level horizontal overflow)
  8. Exact modified/created file list.
