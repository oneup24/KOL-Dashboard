# Engineering Brief for `mcode` — Milestone 4 (Commerce Pillar + Ultimate PA Cross-Pillar AI Drawer)

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**Stop Condition:** Run `npm run lint`, `npm run lint:functions`, and `npm run build`, verify all exit with code **0**, and stop. **Do NOT run `git commit` or `git push` on M4.**

---

## 1. Objective

Complete the final two pieces of LegionOne's **3+1 Dashboard** on top of the M1–M3 foundation:
- **M4A — Commerce Pillar:** Products & Multi-Warehouse Inventory + Quotations → Sales Orders → Stock Deduction → **1-Way Locked Invoice** pushed into `SettlementsContext` (`settlements_ledger`).
- **M4B — Ultimate PA (`+1` Overarching AI Executive Drawer):** Cross-pillar AI assistant accessible across the dashboard that parses unstructured boss prompts / WhatsApp order messages, reads CRM + Commerce + Finance state, writes a **`pending` draft** to `ai_drafts_audit`, and executes **only after 1-click Boss Approval** (*"AI drafts. You approve."*).

---

## 2. Mandatory Repo & Security Rules

- **Repo Conventions (`AGENTS.md`):** `@/` imports only, reuse shared components (`StatCard`, `SectionCard`, `StatusBadge`, `SettlementStatusBadge`, `EmptyState`, `PageHeader`), Tailwind `slate` palette, `lucide-react` icons only, `strict` + `noUnusedLocals` + `noUnusedParameters` clean, zero new npm dependencies (use native `fetch` in Deno for Gemini API).
- **Public Route Isolation (CRITICAL):** `src/pages/public/`, `src/components/public/`, and `PublicLayout.tsx` must have **zero** imports from `AuthContext`, `CrmEntitiesContext`, `SettlementsContext`, `CommerceContext`, `ultimatePaApi`, or `xeroApi`.
- **AI & Secret Security:**
  - Never put `GEMINI_API_KEY` or `service_role` in `src/` or any `VITE_*` env var.
  - The `ultimate-pa` Edge Function **must NEVER directly mutate** CRM, Commerce orders/stock, or Settlements — it may only insert a `status = 'pending'` row into `ai_drafts_audit` and return the structured draft for human 1-click approval in the browser.
- **SQL Security:** `ENABLE ROW LEVEL SECURITY` on all new `public.*` tables, `revoke all from anon`, `TO authenticated` workspace-scoped policies via `workspace_member_role(workspace_id)`, `USING` + `WITH CHECK` on `UPDATE`, zero `auth.role()`.
- **Compliance Red Line:** Zero MPF / 418 / 713 / IR56B statutory payroll calculation.

---

## 3. Exact Implementation Scope

### Part A — M4A: Commerce Schema, Logic & UI

1. **SQL Migration (`supabase/migrations/0003_legionone_m4_commerce.sql`):**
   - `public.commerce_products`:
     - `id uuid primary key default gen_random_uuid()`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `sku text not null`, `name text not null`, `unit_price_hkd numeric(12,2) not null check (unit_price_hkd >= 0)`, `unit_cost_hkd numeric(12,2) not null default 0 check (unit_cost_hkd >= 0)`, `stock_by_warehouse jsonb not null default '{}'::jsonb`, `reorder_threshold integer not null default 10 check (reorder_threshold >= 0)`, `status text not null default 'active' check (status in ('active','archived'))`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`, `unique (workspace_id, sku)`.
   - `public.commerce_orders`:
     - `id text primary key`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `order_type text not null check (order_type in ('quotation','sales_order'))`, `status text not null default 'draft' check (status in ('draft','sent','confirmed','fulfilled','invoiced','cancelled'))`, `client_entity_id text not null`, `client_name text not null`, `warehouse_id text not null`, `line_items jsonb not null default '[]'::jsonb`, `total_hkd numeric(12,2) not null check (total_hkd >= 0)`, `cost_hkd numeric(12,2) not null default 0`, `stock_deducted boolean not null default false`, `settlement_id text`, `notes text`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`.
   - Indexes on `(workspace_id, sku)` and `(workspace_id, status)`.
   - RLS enabled on both tables; `revoke all from anon`; `SELECT` for all workspace members (`workspace_member_role(workspace_id) is not null`); `INSERT` / `UPDATE` / `DELETE` for `'owner' | 'admin' | 'member'` (with both `USING` and `WITH CHECK` on `UPDATE`).

2. **Types & Pure Commerce Rules (`src/types/index.ts` & `src/utils/commerceRules.ts`):**
   - Extend `TabId` with `"commerce"`.
   - Add `CommerceProduct`, `CommerceLineItem`, `CommerceOrderType`, `CommerceOrderStatus`, `CommerceOrder`, `UltimatePaDraftType`, `UltimatePaDraft` to `src/types/index.ts`.
   - `src/utils/commerceRules.ts` (pure module):
     - `totalStock(product)` & `isLowStock(product)`
     - `computeOrderTotals(items)` → `{ totalHkd, costHkd, marginPct }`
     - `canDeductStock(products, warehouseId, items)` → checks sufficient stock before confirming SO (returns `{ ok: true }` or `{ ok: false, shortages }`)
     - `applyStockDeduction(products, warehouseId, items)` → pure immutable stock update
     - `buildClientInvoiceFromOrder(order)` → maps to `NewSettlementInput` (`category: "client_invoice"`, `entityType: "client"`, `referenceId: order.id`).

3. **Seed Data & Context (`src/data/seedCommerce.ts` & `src/context/CommerceContext.tsx`):**
   - Seed realistic HK SME SKUs (e.g., `SKU-A102`, `SKU-B205` across `HK-KwaiChung` and `HK-TsimShaTsui` warehouses, including at least one below `reorder_threshold`) + 3 sample quotations/orders.
   - Dual-mode persistence: Supabase (`commerce_products`, `commerce_orders`) when configured & workspace active, falling back to `localStorage` (`legionone_commerce_products_v1`, `legionone_commerce_orders_v1`) otherwise.
   - Mount `<CommerceProvider>` inside `DashboardLayout` branch in `src/App.tsx` (NEVER wrapping `PublicLayout`).
   - Expose `createOrder`, `convertQuotationToOrder` (checks stock & deducts once when `stockDeducted === false`), `issueLockedInvoiceFromOrder` (creates settlement via `SettlementsContext`, approves + locks it one-way, links `settlementId`, sets order `status = "invoiced"`), `adjustStock`, `addProduct`.

4. **Commerce UI (`src/pages/CommercePage.tsx` + `src/components/commerce/` + `Sidebar.tsx`):**
   - Add `{ id: "commerce", name: "Commerce", icon: Package }` to `Sidebar.tsx` and `<Route path="/commerce" element={<CommercePage />} />` in `src/App.tsx`.
   - `CommercePage.tsx`: `PageHeader` + 4 `StatCard`s (`Active Quotations`, `Confirmed Orders`, `Low-Stock SKUs`, `Invoiced Value`) + 2 tabs:
     - **Quotations & Orders:** Filterable table, **"+ New Quotation"** dialog (picks `client` from `CrmEntitiesContext`, warehouse, and SKU line items with live margin preview), 1-click **"Confirm SO (Deduct Stock)"**, and 1-click **"Issue Locked Invoice"** (pushes 1-way to `SettlementsPage`).
     - **Inventory & Warehouses:** SKU table showing per-warehouse stock, cost/price/margin, reorder threshold, low-stock `StatusBadge`, and quick restock adjustment.

---

### Part B — M4B: Ultimate PA (`+1` Cross-Pillar AI Drawer)

1. **Edge Function (`supabase/functions/ultimate-pa/index.ts`):**
   - `POST { workspaceId, prompt, sourceChannel? }` (+ `OPTIONS` CORS).
   - Verifies caller JWT and requires `workspace_members.role IN ('owner', 'admin', 'member')`.
   - Reads workspace context via `service_role` (up to 15 active clients/KOLs, 15 `commerce_products`, 15 open/overdue `settlements_ledger` rows).
   - If `Deno.env.get("GEMINI_API_KEY")` is present: calls Gemini (`gemini-2.5-flash` via REST `generateContent`) requesting strict JSON matching one of 4 structured draft types:
     1. `"quotation_draft"` (client match + SKU + qty + warehouse + margin)
     2. `"overdue_reminder"` (largest/matching overdue `client_invoice` + WhatsApp reminder body)
     3. `"reorder_po"` (low-stock SKUs + suggested `supplier_bill` PO draft)
     4. `"boss_brief"` (summary of cashflow, overdue AR, low-stock SKUs, and pending payouts)
   - If `GEMINI_API_KEY` is absent (dry-run mode): runs a deterministic keyword/entity parser over the workspace snapshot so the full UX works reliably without an API key.
   - Inserts a `status = 'pending'` row into `public.ai_drafts_audit` (`source_channel`, `raw_input`, `draft_type`, `draft_payload`) and returns `{ ok: true, draftId, dryRun, draft }`. **Never mutates any business table directly.**

2. **Frontend Service (`src/services/ultimatePaApi.ts`):**
   - Calls `supabase.functions.invoke("ultimate-pa", ...)` when `isSupabaseConfigured`, OR runs the same deterministic local cross-pillar parser over `allEntities`, `products`, `orders`, and `settlements` when in local mode.
   - Provides `resolveAiDraft(draftId, status: "approved" | "rejected", userId?)` updating `ai_drafts_audit` when in Supabase mode.

3. **Ultimate PA Drawer UI (`src/components/pa/UltimatePADrawer.tsx` + `src/components/layout/Header.tsx`):**
   - Add an **"Ultimate PA"** trigger button (`Sparkles` icon, `bg-slate-900 text-white`) in `Header.tsx` (inside `DashboardLayout` only).
   - Slide-over drawer featuring:
     - **3 One-Click Boss Presets:**
       1. *"Which overdue invoice is largest & do we have stock?"* (Cross-Pillar Check)
       2. *"Draft quote: 立信設計 200 units SKU-B205"* (or paste WhatsApp order message)
       3. *"End-of-Day Boss Cashflow & Payroll Brief"*
     - Free-text / paste WhatsApp order textarea + **"Ask Ultimate PA"** button.
     - Structured Draft Preview Card displaying cross-pillar findings (`[CRM]`, `[Commerce]`, `[Finance]`) and explicit **"AI drafts. You approve."** action buttons:
       - **[Approve & Execute]**: executes the concrete local/Supabase action (e.g., `createOrder(...)` for `quotation_draft`, `createSettlement(...)` for `reorder_po`, or opens `wa.me` / copies reminder for `overdue_reminder`), marks draft `approved`, and displays clear confirmation link to `/commerce` or `/settlements`.
       - **[Reject]**: marks draft `rejected` without touching any ledger/stock.
     - Recent Drafts Audit History list.

4. **Env Documentation (`.env.example`):**
   - Add `GEMINI_API_KEY` under the **Server-Side Supabase Edge Function Secrets (NEVER prefix with `VITE_`)** section.

---

## 4. Verification Checklist

Before reporting completion to `lead`, verify all of the following:
1. `npm run lint`, `npm run lint:functions`, and `npm run build` all exit with code **0**.
2. `grep` confirms:
   - Zero occurrences of `GEMINI_API_KEY` or `service_role` in `src/`.
   - Zero occurrences of `auth.role()` in `supabase/migrations/`.
   - `src/pages/public/`, `src/components/public/`, and `PublicLayout.tsx` have zero imports from `CommerceContext`, `UltimatePADrawer`, `ultimatePaApi`, `AuthContext`, `CrmEntitiesContext`, or `SettlementsContext`.
   - Zero MPF / 418 / IR56B statutory calculation.
3. Report back with changed/created files, exact `lint` / `lint:functions` / `build` outputs, and security check results.
