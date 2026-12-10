# Engineering Brief for `mcode` — Milestone 1 (Unified CRM Entity Depot & Operational Settlements)

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**Stop Condition:** When done, run `npm run lint` and `npm run build`, verify both pass with 0 errors, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective ("One Engine, Two Skins")

Evolve `KOL-Dashboard` into LegionOne's unified **CRM Entity Depot + Operational Settlements** foundation while preserving **100% backwards compatibility** with existing KOL, Campaign, Application, and Google Sheets flows.

Specifically, Milestone 1 adds:
1. **Unified CRM Entity Depot** supporting **`kol`**, **`client`**, **`supplier`**, and **`staff`** entities alongside the existing KOL directory.
2. **Operational Settlements Ledger** replacing the single `Application.paid?: boolean` flag with a structured state machine (`draft → approved → locked → synced_to_xero → paid`), supporting **KOL payouts**, **Staff monthly recurring payouts (`定期出數`)**, **Supplier bills**, and **Client invoices**.
3. **Zero compliance creep:** Staff records are treated like suppliers (*Staff Directory & Recurring Payouts*). **Strictly NO MPF, 418, 713, or IR56B statutory payroll calculation** anywhere in code or UI copy.

---

## 2. Mandatory Repo Rules (from `AGENTS.md`)

- **Imports:** Always use `@/` alias (e.g., `@/components/shared/StatCard`). Never use relative paths.
- **UI & Styling:** Reuse existing shared components (`StatCard`, `SectionCard`, `StatusBadge`, `PlatformBadge`, `ProgressBar`, `EmptyState`, `PageHeader`). Use Tailwind `slate` palette matching existing `rounded-lg` / `rounded-xl` and border patterns.
- **Icons:** `lucide-react` only. No inline SVGs, no emoji icons.
- **Types:** All domain types belong in `src/types/index.ts`. Do not declare duplicate local domain shapes.
- **Contexts:** Follow existing pattern (`createContext` with `null` default + custom hook throwing if missing provider; `useCallback` / `useMemo`). Components must not import `src/data/*` directly (read/write via contexts only).
- **TypeScript Strictness:** `strict`, `noUnusedLocals`, and `noUnusedParameters` are all enabled. Zero unused variables, imports, or parameters.
- **No New Dependencies:** Do not install any new npm packages in M1.
- **Public Route Isolation (CRITICAL):** `#/c/:slug` (`PublicLayout` / `PublicCampaignPage`) must **never** depend on or render `CrmEntitiesContext`, `SettlementsContext`, or any dashboard-only state.

---

## 3. Exact Implementation Scope

### Part A — Domain Types (`src/types/index.ts`)

Add the following types (without breaking any existing exported types):

```ts
export type CrmEntityType = "kol" | "client" | "supplier" | "staff";

export type PayoutMethod = "fps" | "bank_transfer" | "cheque" | "other";

export interface PayoutDetails {
  method: PayoutMethod;
  accountName: string;
  accountRef: string; // FPS ID / phone / bank account number
  bankName?: string;
  monthlyBaseAmount?: number; // HKD recurring base payout for staff
  payoutDayOfMonth?: number; // e.g. 28
}

export interface CrmEntity {
  id: string; // e.g. "ENT-CLI-001", "ENT-SUP-001", "ENT-STF-001"
  type: CrmEntityType;
  name: string;
  contactPerson?: string;
  whatsapp: string;
  email: string;
  status: "active" | "inactive";
  tags: string[];
  notes?: string;
  payoutDetails?: PayoutDetails;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

export type SettlementCategory =
  | "kol_payout"
  | "staff_payout"
  | "supplier_bill"
  | "client_invoice";

export type SettlementStatus =
  | "draft"
  | "approved"
  | "locked"
  | "synced_to_xero"
  | "paid";

export interface SettlementRecord {
  id: string; // e.g. "SET-20261210-A1B2"
  category: SettlementCategory;
  direction: "in" | "out"; // "in" for client_invoice, "out" for payouts/bills
  entityType: CrmEntityType;
  entityId: string; // Kol.id as string OR CrmEntity.id
  entityName: string;
  referenceId?: string; // e.g. Application.id or "2026-12" for monthly staff payout
  description: string;
  amountHkd: number;
  currency: "HKD";
  dueDate?: string; // ISO date
  status: SettlementStatus;
  createdAt: string; // ISO
  approvedAt?: string;
  approvedBy?: string;
  lockedAt?: string;
  xeroRef?: string;
  paidAt?: string;
  notes?: string;
}
```

Also:
- Add optional `payoutDetails?: PayoutDetails;` to `Kol`.
- Add optional `settlementId?: string;` to `Application`.
- Extend `TabId` union with `"settlements"`:
  ```ts
  export type TabId =
    | "overview"
    | "campaigns"
    | "kols"
    | "settlements"
    | "reports"
    | "applications"
    | "settings";
  ```

---

### Part B — Seed Data & Contexts

1. **Seed Data:**
   - Create `src/data/seedEntities.ts` with realistic Hong Kong SME sample records across `client` (e.g., 2 trading/brand clients), `supplier` (e.g., 2 packaging/logistics vendors), and `staff` (e.g., 2 staff members with `monthlyBaseAmount` and `payoutDetails`, zero MPF fields).
   - Create `src/data/seedSettlements.ts` with 4–6 sample `SettlementRecord` entries spanning `draft`, `approved`, `locked`, and `paid` across `kol_payout`, `staff_payout`, `supplier_bill`, and `client_invoice`.

2. **`src/context/CrmEntitiesContext.tsx`:**
   - Manages `entities: CrmEntity[]` (`client`, `supplier`, `staff`) persisted in `localStorage` under `"legionone_crm_entities_v1"` (hydrated from `seedEntities` if empty/invalid).
   - Consumes `useKol()` to expose a `useMemo` `allEntities` view that maps each `Kol` into a read-only `CrmEntity` projection (`type: "kol"`, `id: String(kol.id)`) merged with `entities`—**without duplicating `Kol` state**.
   - Exposes `addEntity`, `updateEntity`, `removeEntity`, `getByType`, `getEntityById`.

3. **`src/context/SettlementsContext.tsx`:**
   - Manages `settlements: SettlementRecord[]` persisted in `localStorage` under `"legionone_settlements_v1"` (hydrated from `seedSettlements` if empty/invalid).
   - Enforces strict state transitions:
     - `createSettlement(input)` → creates with `status: "draft"`.
     - `approveSettlement(id, approvedBy = "Boss")` → only transitions `"draft" → "approved"`, sets `approvedAt` + `approvedBy`.
     - `lockSettlement(id)` → only transitions `"approved" → "locked"`, sets `lockedAt`. **Once `"locked"` (or `"synced_to_xero"` / `"paid"`), `amountHkd`, `entityId`, and `category` are immutable.**
     - `markPaid(id)` → transitions `"locked" | "synced_to_xero" → "paid"`, sets `paidAt`.
     - `createKolSettlementFromApplication({ application, campaign, kol })` → creates a `"draft"` `kol_payout` record linked via `referenceId: application.id` (deduplicated: if an open/existing settlement already exists for `application.id`, return the existing one instead of duplicating) and updates the application's `settlementId` if applicable.
     - `generateMonthlyStaffPayouts(month: string)` (e.g., `"2026-12"`) → creates `"draft"` `staff_payout` records for every active `staff` entity with `payoutDetails?.monthlyBaseAmount > 0`, deduplicated by `entityId + referenceId (month)`.

---

### Part C — UI Surfaces & Routing

1. **Provider Wiring (`src/components/layout/DashboardLayout.tsx` or `src/App.tsx`):**
   - Wrap the dashboard routes (inside `DashboardLayout` or between `DashboardGate` and `DashboardLayout` in `src/App.tsx`) with `<CrmEntitiesProvider>` and `<SettlementsProvider>`.
   - **Verify `PublicLayout` (`/c/:slug`) is NOT wrapped by these providers.**
   - Add `<Route path="/settlements" element={<SettlementsPage />} />` in `src/App.tsx`.

2. **Sidebar Navigation (`src/components/layout/Sidebar.tsx`):**
   - Add `{ id: "settlements", name: "Settlements", icon: Wallet }` (from `lucide-react`) pointing to `/settlements`.
   - Keep `"kols"` label clear (e.g. `"CRM"` or `"CRM / KOLs"`).

3. **Unified CRM Page (`src/pages/KolsPage.tsx` + new feature component(s) in `src/components/kols/` or `src/components/crm/`):**
   - Add top entity-type tabs: **`KOLs`** (default) | **`Clients`** | **`Suppliers`** | **`Staff`**.
   - **Default `KOLs` tab:** Keep 100% of existing KOL directory search, filters, stats, and detail/edit behavior intact.
   - **`Clients` / `Suppliers` / `Staff` tabs:** Searchable list/table using existing `SectionCard` / `StatCard` / `EmptyState` patterns + an **"Add Entity"** dialog/drawer to create or edit records (including `PayoutDetails` and `monthlyBaseAmount` for Staff).
   - Include a clear helper note on the `Staff` tab: *"Staff Directory & Recurring Payouts — operational cashflow tracking only (statutory payroll/MPF handled in Xero/CPA)."*

4. **Settlements Page (`src/pages/SettlementsPage.tsx`):**
   - `PageHeader` + 4 `StatCard` summaries: `Drafts Pending Approval`, `Approved (Ready to Lock)`, `Locked for Xero`, `Paid`.
   - Filter controls by `category` (`all` / `kol_payout` / `staff_payout` / `supplier_bill` / `client_invoice`) and `status`.
   - Primary actions:
     - **"+ New Settlement Draft"** modal/drawer.
     - **"Generate Monthly Staff Payouts"** button (picks month, generates drafts, shows toast/feedback count).
     - Per-row 1-click transition buttons matching state machine: `Approve` (on `draft`) → `Lock for Xero` (on `approved`) → `Mark Paid` (on `locked`/`synced_to_xero`).
   - Clear banner/footer note: *"Operational payout ledger only. Approved & locked records push one-way to Xero for statutory accounting & CPA audit."*

5. **Application → Settlement Handoff (`src/pages/ApplicationsPage.tsx` and/or `src/pages/CampaignDetailPage.tsx`):**
   - On `Approved` / `Content Live` / `Completed` applications where the campaign has a cash fee (`campaign.feePerKol > 0` or `campaign.feeModel !== "gift"`), add a clean **"Create Settlement Draft"** action button (or **"View Settlement"** badge if `settlementId` / matching `referenceId` already exists).

---

## 4. Out of Scope for Milestone 1 (Do NOT Build)

- Do **not** integrate Supabase client or PostgreSQL yet (reserved for M2).
- Do **not** call Xero OAuth2 or external APIs yet (M2/M3).
- Do **not** add server-side Netlify/Vercel functions for public KOL forms yet.
- Do **not** build Ultimate PA AI chat drawer yet.
- Do **not** build any MPF / 418 / 713 / IR56B calculation logic.

---

## 5. Acceptance Criteria & Verification

Before reporting completion to `lead`, verify all of the following:
1. `npm run lint` (`tsc --noEmit` on both tsconfigs) exits with code **0**.
2. `npm run build` (`tsc -b && vite build`) exits with code **0**.
3. `src/pages/public/PublicCampaignPage.tsx` and `PublicLayout.tsx` have zero imports from `CrmEntitiesContext` or `SettlementsContext`.
4. Existing `#/kols`, `#/campaigns`, `#/applications`, and `#/c/<slug>` behavior works without regression.
5. Report back with:
   - List of created/modified files
   - Exact output of `npm run lint` and `npm run build`
   - Confirmation of `PublicLayout` isolation and zero unused vars/imports.
