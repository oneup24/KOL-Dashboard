# Engineering Brief for `mcode` — Milestone 5 / `UI v2 — Ramp Clarity`

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**UI Iteration Name:** **`UI v2 — Ramp Clarity`**  
**Stop Condition:** Run `npm run lint`, `npm run lint:functions`, and `npm run build`, verify all exit with code **0**, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective & Founder Feedback (`UI v1` → `UI v2`)

Implement **`UI v2 — Ramp Clarity`**, directly addressing all 6 founder review points from `UI v1`:
1. **Tab Title & Favicon:** Fix `index.html` still showing `"FX Creations — KOL Dashboard"` and missing LegionOne favicon.
2. **Boss Overview (2 Tabs, Zero Vanity KPIs):** Remove `Total Reach 2.4M` / `Engagement Rate` / `Campaign ROI` / `Total Spend` cards; split Overview into **`Boss Action Center`** (real decisions & approvals) and **`Business Pulse`** (cashflow & campaign trends).
3. **CRM Sidebar Split + Tailor-Made Views:** Move `Clients`, `Suppliers`, `KOLs`, and `Staff` out of the in-page tab bar into **4 separate sidebar sub-sections** under `01 · CRM` (enabling per-staff RBAC toggles and custom per-section layouts).
4. **Archive `Applications` out of Sidebar:** Remove `Applications` from the top-level sidebar (keep `/applications` route and campaign-level access alive so existing links work).
5. **Cross-Department `Campaigns` Group (Live KOL + New Sales Campaigns):** Move Campaigns into its own sidebar group (`KOL Campaigns`, `Sales Campaigns`, `Supplier Seasonal` [Coming Soon], `HR Hiring` [Coming Soon]), and implement `Sales Campaigns` (attach Pitch Deck URL + pull CRM Clients into the campaign pool & advance stages).
6. **Ramp / Apple Minimal Light Aesthetic:** High-whitespace light canvas, crisp white hairline cards (`border-slate-200/80`), single **Action Blue (`#0066cc`)** accent for active states/primary CTAs, and **Obsidian (`#0f172a`)** strictly for `+1 Ultimate PA`.

**CRITICAL BOUNDARY:** Keep `supabase/`, existing Edge Functions, and `#/c/:slug` (`PublicLayout` / `PublicCampaignPage`) completely untouched and isolated. Zero MPF / 418 / 713 / IR56B payroll calculation.

---

## 2. Mandatory Repo Rules (`AGENTS.md`)

- Imports: `@/` alias only (or relative `./favicon.svg` in `index.html` for GitHub Pages base-path compatibility).
- Reuse shared primitives (`StatCard`, `SectionCard`, `StatusBadge`, `SettlementStatusBadge`, `EmptyState`, `PageHeader`).
- Icons: `lucide-react` only. No emoji icons or extra inline SVGs (except `public/favicon.svg`).
- TypeScript: `strict`, `noUnusedLocals`, `noUnusedParameters` clean.
- Zero new npm dependencies.

---

## 3. Exact Implementation Scope

### A. Version Bump & Iteration Log
1. **`src/data/dashboardMeta.ts`:**
   - Update `UI_VERSION` to:
     ```ts
     export const UI_VERSION = { id: "UI v2", codename: "Ramp Clarity" } as const;
     ```
2. **`docs/UI_ITERATIONS.md`:**
   - Record founder notes on `UI v1 — Executive Slate` (6-slide review: tab title/favicon, 2-tab Boss Overview without vanity KPIs, CRM 4-way sidebar split, cross-dept Campaigns, archive Applications).
   - Add a new row for **`UI v2 — Ramp Clarity`** with `Founder notes: _(pending review)_`.

### B. Slide 1 — Fix Tab `<title>`, Meta Description & Favicon
1. Create `public/favicon.svg` — a clean 32×32 rounded-square (`#0066cc`) SVG mark with white `L1` monogram.
2. Update `index.html`:
   - `<title>LegionOne — 3+1 Business OS</title>`
   - `<meta name="description" content="LegionOne — 3+1 Business OS for CRM, Commerce, Finance (Xero Sync) and Ultimate PA." />`
   - `<link rel="icon" type="image/svg+xml" href="./favicon.svg" />`

### C. Slides 3, 4 & 6 — Sidebar Structure, Routes & CRM Sub-Pages
1. **Update `TabId` / `NavItem` / `NavSection` in `src/types/index.ts` & `src/data/dashboardMeta.ts`:**
   - Group `Sidebar.tsx` cleanly into:
     - **Overview:** `overview` (`"Boss Overview"`)
     - **01 · CRM:**
       - `crm-clients` → `/crm/clients` (`"Clients"`)
       - `crm-suppliers` → `/crm/suppliers` (`"Suppliers"`)
       - `crm-kols` → `/crm/kols` (`"KOLs"`)
       - `crm-staff` → `/crm/staff` (`"Staff"`)
     - **Campaigns:**
       - `campaigns-kol` → `/campaigns/kol` (`"KOL Campaigns"`)
       - `campaigns-sales` → `/campaigns/sales` (`"Sales Campaigns"`)
       - `campaigns-supplier` → `/campaigns/supplier` (`"Supplier Seasonal"`, optional badge `"Soon"`)
       - `campaigns-hr` → `/campaigns/hr` (`"HR Hiring"`, optional badge `"Soon"`)
     - **02 · Commerce:** `commerce` (`/commerce`)
     - **03 · Finance:** `settlements` (`/settlements`), `reports` (`/reports`)
     - **System:** `settings` (`/settings`)
   - **Archive `Applications` out of the sidebar:** Do NOT include `/applications` in `Sidebar` navigation (keep `<Route path="/applications" element={<ApplicationsPage />} />` in `App.tsx` and links from `CampaignDetailPage` working).
2. **Update `src/App.tsx` & `Header.tsx`:**
   - Mount `<SalesCampaignsProvider>` inside the dashboard wrapper ONLY (never `PublicLayout`).
   - Add routes `/crm/clients`, `/crm/suppliers`, `/crm/kols`, `/crm/staff`, `/campaigns/kol`, `/campaigns/sales`, `/campaigns/supplier`, `/campaigns/hr`.
   - Keep backwards-compatible redirects: `/kols` → `<Navigate to="/crm/kols" replace />` and `/campaigns` → `<Navigate to="/campaigns/kol" replace />`. Keep `/campaigns/:id` pointing to `CampaignDetailPage`.
   - Update `Header.tsx` `titleMap` for every new route.
3. **Tailor-Made CRM Views (`src/pages/KolsPage.tsx` or `src/pages/CrmSectionPage.tsx` + `src/components/crm/EntityDirectory.tsx`):**
   - Remove the in-page `[KOLs | Clients | Suppliers | Staff]` tab bar from the content area.
   - Render the specific entity view matching the active sidebar route (`/crm/kols`, `/crm/clients`, `/crm/suppliers`, `/crm/staff`), each with tailor-made columns and copy:
     - **Clients (`/crm/clients`):** Name, contact/WhatsApp, pricing tier/tags, **Open AR** (`tabular-nums` summed from open `client_invoice` settlements), quick `"+ Sales Pool"` link to `/campaigns/sales`.
     - **Suppliers (`/crm/suppliers`):** Vendor name, contact, payout method (`FPS` / `Bank`), **Open AP** (`tabular-nums` summed from open `supplier_bill` settlements).
     - **KOLs (`/crm/kols`):** Existing rich KOL directory (`KolGrid`, filters, rate cards).
     - **Staff (`/crm/staff`):** Staff name, role/tags, monthly base payout (`tabular-nums`), payout day & method, plus compliance notice (*"Operational cashflow only — statutory payroll/MPF handled in Xero/CPA"*).

### D. Slide 2 — Boss Overview 2-Tab Redesign (`src/pages/OverviewPage.tsx`)
1. **Remove** the legacy vanity KPI cards (`Total Reach`, `Engagement Rate`, `Campaign ROI`, `Total Spend`).
2. Add a clean 2-tab switcher at the top of `OverviewPage`:
   - **Tab 1 — `Boss Action Center` (Default):**
     - Top 4-metric `StatCard` strip (`tabular-nums`):
       1. `Net Cashflow` (`In / Out` breakdown)
       2. `Pending Your Approval` (count of `draft` settlements)
       3. `Overdue AR` (HK\$ + count of overdue `client_invoice` rows)
       4. `Low-Stock SKUs` (count below reorder threshold from `CommerceContext`)
     - **Waiting for Boss Approval** `SectionCard`: lists `status === "draft"` settlements (Staff recurring payouts, KOL payouts, Supplier bills) with 1-click **Approve** button wired directly to `SettlementsContext.approveSettlement`.
     - **Overdue AR & Low-Stock Alerts** 2-column grid: overdue `client_invoice` rows with 1-click **WhatsApp Chase** (`whatsappReminderLink` / copy fallback) + low-stock SKUs from `CommerceContext` linking to `/commerce`.
   - **Tab 2 — `Business Pulse`:**
     - Cashflow In vs. Out & category breakdown (`CashflowSection` / clean hairline bars) + Active Campaigns progress across both **KOL Campaigns** (`CampaignsContext`) and **Sales Campaigns** (`SalesCampaignsContext`).

### E. Slide 5 — Cross-Department Campaigns (`SalesCampaignsContext.tsx` & `SalesCampaignsPage.tsx`)
1. **`src/types/index.ts`:**
   - Add `SalesCampaignStage = "Target" | "Pitch Sent" | "Interested" | "Quoted"`
   - Add `SalesPoolEntry { clientEntityId: string; clientName: string; stage: SalesCampaignStage; addedAt: string; notes?: string }`
   - Add `SalesCampaign { id: string; name: string; productFocus: string; pitchDeckUrl?: string; owner: string; status: "Active" | "Planning" | "Completed"; pool: SalesPoolEntry[]; createdAt: string; updatedAt: string }`
2. **`src/context/SalesCampaignsContext.tsx` + `src/data/seedSalesCampaigns.ts`:**
   - Persists to `localStorage` (`"legionone_sales_campaigns_v1"`) with 1–2 realistic HK SME seed campaigns (e.g., *"Q1 2027 Smart Packaging Push"*) pre-linked to seed CRM clients.
   - Exposes `createSalesCampaign`, `addClientToPool(campaignId, client)`, `advanceClientStage(campaignId, clientEntityId)`.
3. **`src/pages/SalesCampaignsPage.tsx`:**
   - List/select Sales Campaigns, **"+ New Sales Campaign"** modal (with `pitchDeckUrl` input), clickable **"Open Pitch Deck"** link, **"+ Pull CRM Client into Pool"** selector (pulls `type === "client"` from `CrmEntitiesContext`), and 1-click **"Advance Stage →"** (`Target → Pitch Sent → Interested → Quoted`).
4. **Placeholder Slots (`/campaigns/supplier` & `/campaigns/hr`):**
   - Clean `SectionCard` / `EmptyState` view explaining the upcoming Supplier Seasonal Purchase & HR Hiring campaign pools.

### F. Visual Polish (`UI v2 — Ramp Clarity`)
- Apply **Action Blue (`#0066cc`)** consistently for active sidebar items, primary CTA buttons, and active Overview tabs (`#0066cc` active pill, `hover:bg-[#0052a3]`).
- Reserve **Obsidian (`bg-slate-900 text-white`)** strictly for the **`Ultimate PA`** header button and slide-over drawer.
- Pure white cards with `border border-slate-200/80`, calm `bg-slate-50/60` canvas, zero heavy shadows, `tabular-nums` on every numeric/currency value, and clean `390px` mobile responsiveness.

---

## 4. Verification Checklist

Before reporting completion to `lead`, verify:
1. `npm run lint`, `npm run lint:functions`, and `npm run build` all exit with code **0**.
2. `index.html` and `public/favicon.svg` show **LegionOne** (zero `"FX Creations"` anywhere in `index.html`, `Sidebar.tsx`, or `Header.tsx`).
3. `UI v2 · Ramp Clarity` renders in the sidebar footer and `docs/UI_ITERATIONS.md` is updated.
4. `supabase/`, Edge Functions, and `PublicLayout` / `src/pages/public/` remain untouched and isolated.
5. Report changed/created files and exact lint/build outputs.
