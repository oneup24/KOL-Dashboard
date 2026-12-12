# Engineering Brief for `mcode` — Milestone 5d / `UI v3B — Executive Suite`

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**UI Iteration Name:** **`UI v3B — Executive Suite`**  
**Stop Condition:** Run `npm run lint`, `npm run lint:functions`, and `npm run build`, verify all exit with code **0**, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective & Approved Scope (`UI v3B`)

Implement Phase 2 of the approved Boss POV upgrade (**Slides 3 & 6**):
1. **Slide 3 — Staff Itemised Payouts, Printable Payslip PDF & People Profile Drawer:**
   - Replace the single opaque monthly lump-sum with itemised compensation records (**Base Salary + Commission + Travel Allowance + Petty Cash + Employer/Employee MPF manual records**).
   - Provide a clean, formal **Printable Payslip PDF** (`window.print()` with `@media print` styling) for Hong Kong SMEs with no HR department (taxation reference).
   - Provide a **Staff Profile Drawer** displaying **Insurance Plan**, **Medical Plan**, **Hire Date + Tenure**, **Job Description (JD)**, **Appraisal Summary**, and an optional collapsed **AI Role / Workload Note** (good-to-have, non-intrusive).
2. **Slide 6 — Executive Growth Timeline Report (`ReportsPage.tsx`):**
   - Add a new default Boss tab **`Growth Timeline`** on `/reports` comparing **Business Revenue / Net Cashflow** against **Marketing & Campaign Spend** + Sales Pool activity **chronologically by month**, while keeping the existing KOL Platform ROI tab intact.

**CRITICAL COMPLIANCE & ARCHITECTURE BOUNDARIES:**
- **Zero Statutory Payroll Calculation Engine:** All MPF amounts (`mpfEmployerHkd`, `mpfEmployeeHkd`) are **manual/fixed operational values** entered by the Boss or CPA. Do **NOT** implement automatic 5% MPF caps, 418 continuous contract rules, 713 average daily wage formulas, or IR56B statutory tax form generators. Keep clear CPA/Xero disclaimers on Staff views and Payslips.
- Keep `supabase/`, Edge Functions, and `#/c/:slug` (`PublicLayout` / `PublicCampaignPage`) completely untouched and isolated.
- Zero new npm dependencies (`recharts` is already installed).

---

## 2. Mandatory Repo Rules (`AGENTS.md`)

- Imports: `@/` alias only.
- Reuse shared primitives (`StatCard`, `SectionCard`, `StatusBadge`, `SettlementStatusBadge`, `EmptyState`, `PageHeader`).
- Icons: `lucide-react` only. No inline SVG or emoji icons.
- TypeScript: `strict`, `noUnusedLocals`, `noUnusedParameters` clean.

---

## 3. Exact Implementation Scope

### A. Version Bump & Iteration Log
1. **`src/data/dashboardMeta.ts`:**
   - Update `UI_VERSION` to:
     ```ts
     export const UI_VERSION = { id: "UI v3B", codename: "Executive Suite" } as const;
     ```
2. **`docs/UI_ITERATIONS.md`:**
   - Add a new row for **`UI v3B — Executive Suite`** with `Founder notes: _(pending review)_`.

---

### B. Part 1 — Slide 3: Staff Itemised Payouts, Printable Payslip PDF & People Profile

1. **`src/types/index.ts`:**
   - Add optional staff itemised payout & profile types:
     ```ts
     /**
      * Manual operational breakdown entered by the founder or CPA —
      * never auto-computed via statutory MPF/418/713 formulas.
      */
     export interface StaffPayoutBreakdown {
       baseSalaryHkd: number;
       commissionHkd?: number;
       travelAllowanceHkd?: number;
       pettyCashHkd?: number;
       mpfEmployerHkd?: number;
       mpfEmployeeHkd?: number;
     }

     export interface StaffProfileDetails {
       roleTitle?: string;
       hireDate?: string; // ISO date e.g. "2024-06-01"
       jobDescription?: string;
       insurancePlan?: string; // e.g. "Group Life + Work Injury · AIA #GL-8821"
       medicalPlan?: string; // e.g. "Outpatient + Dental Tier A"
       appraisalSummary?: string;
       aiRoleNote?: string;
     }
     ```
   - Add optional properties on `CrmEntity`:
     - `staffPayoutBreakdown?: StaffPayoutBreakdown;`
     - `staffProfile?: StaffProfileDetails;`
   - Add optional property on `SettlementRecord`:
     - `itemisedBreakdown?: StaffPayoutBreakdown;`

2. **`src/data/seedEntities.ts`:**
   - Populate realistic HK SME `staffPayoutBreakdown` and `staffProfile` records for existing seed staff (`Chloe Ng` and `Marco Leung`) — e.g., `baseSalaryHkd`, `travelAllowanceHkd`, `pettyCashHkd`, `mpfEmployerHkd`, `mpfEmployeeHkd`, `hireDate`, `insurancePlan`, `medicalPlan`, `jobDescription`, `appraisalSummary`, and a short `aiRoleNote`.

3. **`src/context/SettlementsContext.tsx`:**
   - Upgrade `generateMonthlyStaffPayouts(month)` (preserving backwards compatibility when `staffPayoutBreakdown` is absent):
     - If `entity.staffPayoutBreakdown` exists, compute:
       - `gross = baseSalaryHkd + (commissionHkd ?? 0) + (travelAllowanceHkd ?? 0) + (pettyCashHkd ?? 0)`
       - `netPayout = Math.max(0, gross - (mpfEmployeeHkd ?? 0))`
     - Else fall back to `entity.payoutDetails?.monthlyBaseAmount ?? 0`.
     - Attach `itemisedBreakdown` to the generated `SettlementRecord`, include a readable summary in `description` / `documentPreview.lineSummary` (e.g., `"Base HK$24,000 + Travel HK$1,500 + Petty Cash HK$2,500 − Emp MPF HK$1,200"`), and keep `amountHkd: netPayout`.

4. **`[NEW] src/components/crm/StaffProfileDrawer.tsx`:**
   - Slide-over drawer opened from any staff row in `/crm/staff` (`EntityDirectory.tsx`).
   - Allows viewing **and editing** (persisted via `CrmEntitiesContext.updateEntity`):
     - **Compensation & Itemised Breakdown** (Base Salary, Commission, Travel Allowance, Petty Cash, Employer MPF record, Employee MPF record — showing live Net Payout & Total Company Cost in `tabular-nums`, with a clear note: *"Operational records entered manually; statutory MPF/418 verified by CPA/Xero"*).
     - **Benefits & People Profile** (Role Title, Hire Date with auto-formatted Tenure e.g. `"2y 6m"`, Insurance Plan, Medical Plan, Job Description, Appraisal Summary).
     - **Optional Collapsed Accordion:** *"AI Role & Workload Note (Reference Only)"* displaying `aiRoleNote` without cluttering the main view.
   - Includes a direct **"Print Payslip PDF"** button opening `PayslipPrintModal`.

5. **`[NEW] src/components/crm/PayslipPrintModal.tsx`:**
   - Formal, taxation-friendly **Operational Payslip Preview** modal with clean `@media print` styling (`print:shadow-none`, hiding modal chrome buttons during print) and a **`Print / Save PDF`** button calling `window.print()`.
   - Displays:
     - Workspace / Company header + Pay Period selector (month)
     - Employee Name, Role Title, Hire Date, Payout Method & masked/last-4 account reference
     - Itemised Earnings table (`Base Salary`, `Commission`, `Travel Allowance`, `Petty Cash Reimbursement`)
     - MPF Contribution Records table (`Employee MPF Record` deducted, `Employer MPF Record` informational)
     - **Net Payable (HK\$)** in bold `tabular-nums`
     - Mandatory disclaimer footer: *"Operational payslip record for taxation reference — statutory MPF & IR56B filing verified by your CPA / Xero."*

6. **`src/components/crm/EntityDirectory.tsx` & `src/components/settlements/DocumentPreviewDrawer.tsx`:**
   - On `/crm/staff` (`EntityDirectory.tsx`), show compact itemised breakdown chips (`Base · Travel · Petty Cash · MPF`), calculated Tenure badge from `hireDate`, Insurance/Medical indicator badge, and quick buttons **`Profile`** (opens `StaffProfileDrawer`) and **`Payslip PDF`** (opens `PayslipPrintModal`).
   - In `DocumentPreviewDrawer.tsx`, if `settlement.itemisedBreakdown` exists, render the clean itemized table (`Base`, `Commission`, `Travel`, `Petty Cash`, `MPF`) inside the drawer so Boss Approval shows every line item clearly.

---

### C. Part 2 — Slide 6: Executive Growth Timeline Report

1. **`[NEW] src/components/reports/BusinessGrowthTimeline.tsx`:**
   - Pure + `recharts`-powered executive report comparing **Business / Financial Growth** against **Marketing & Sales Campaign Activity** on a **monthly chronological timeline**.
   - Data aggregation:
     - Derives monthly buckets (`YYYY-MM`, e.g., last 6 months) from `SettlementsContext` (`client_invoice` revenue in vs. `kol_payout` / marketing spend vs. net cashflow), `CommerceContext` (`commerce_orders`), `CampaignsContext` (KOL campaigns active/launched per month), and `SalesCampaignsContext` (Sales pools & quoted conversions).
     - If live records span fewer than 4 distinct months, prepends deterministic historical baseline months (clearly labelled) so the 6-month executive timeline chart always renders a meaningful comparative trendline without flat empty graphs.
   - Chart & Controls:
     - Mode toggle: **`Business Revenue vs. Marketing Spend`** | **`Net Cashflow vs. Total Outflow`**.
     - Uses existing `recharts` (`ResponsiveContainer`, `ComposedChart`, `Bar`, `Line`, `XAxis`, `YAxis`, `CartesianGrid`, `Tooltip`, `Legend`) with `#0066cc` Action Blue for Business Revenue / Net Cashflow and `#0f172a` / `slate` for Marketing Spend.
     - Below the chart: a **Monthly Timeline Breakdown Table** (`overflow-x-auto`, `tabular-nums`) listing `Month`, `Revenue In`, `Marketing Spend`, `Net Cashflow`, `MoM Growth %`, and `Campaigns Running (KOL / Sales)`.

2. **`src/pages/ReportsPage.tsx`:**
   - Add a crisp 2-tab switcher at the top:
     - **`Growth Timeline`** (Default Boss Tab — renders `BusinessGrowthTimeline`)
     - **`Marketing & KOL ROI`** (Preserves existing `ReportSummaryCards`, `ReportChannelChart`, and `ReportCampaignTable` intact, plus keeps `ExportMenu` working cleanly).

---

## 4. Verification & Handoff

Before reporting completion to `lead`, verify:
1. `npm run lint`, `npm run lint:functions`, and `npm run build` all exit with code **0**.
2. `git status --short -- supabase src/pages/public src/components/public src/components/layout/PublicLayout.tsx` is empty.
3. Zero automatic MPF 5% cap / 418 / 713 / IR56B statutory calculation formulas anywhere in `src/`.
4. `UI_VERSION` reads `UI v3B · Executive Suite` and `docs/UI_ITERATIONS.md` is updated.
5. `390px` mobile layout has zero horizontal overflow across `/crm/staff`, `StaffProfileDrawer`, `PayslipPrintModal`, and `/reports`.
6. Report changed/created files and exact lint/build outputs.
