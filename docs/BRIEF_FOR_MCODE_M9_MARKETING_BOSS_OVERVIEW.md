# BRIEF FOR MCODE — Milestone M9 (`UI v4 — Portfolio & PR Hub`): Marketing & PR Multi-Type Campaigns, Simple Ad Spend & ROAS, and Boss Overview Portfolio View

- **Role Split:** You (`mcode`) = **Dev** | Antigravity = **Lead + Reviewer** | Founder = **Product Owner**
- **Named UI Iteration:** Bump `UI_VERSION` in `src/data/dashboardMeta.ts` to `{ id: "UI v4", codename: "Portfolio & PR Hub" }` and append a concise row to `docs/UI_ITERATIONS.md`.
- **Mandatory Pre-Read:** Read `AGENTS.md` and `docs/PLAYBOOK.md` before writing any code.
- **Stop Condition:** Implement every section below cleanly, run all verification gates (`npm run lint`, `npm run lint:functions`, `npm run build`), run security greps, and **STOP**. **Do NOT run `git commit` or `git push`.**
- **Zero New Dependencies:** Do NOT modify `package.json` or install npm packages (reuse installed `recharts` and `lucide-react`).

---

## 1. Objective (Usage Report 2026-12-18 — Wave 2)

Complete the final core functional items from the founder's `usage report 20261218` so the product reads as a unified **3+1 Business OS** (not just a KOL tool) and gives the boss immediate money visibility across departments:

1. **Rename & Expand `Marketing & PR`:** Rename sidebar `KOL Campaigns` → **`Marketing & PR`**; support multi-type campaigns (**KOL**, **PR & Press Release**, **Offline Event**, **Media Buy**) with **Actual Spend vs Budget**, **Attributed Revenue**, and **Files / Folder URL**.
2. **Simple `Ad Spend & ROAS` (Row + Sub-Row):** Lightweight, non-bloated ad spend tracker (NOT a Meta Ads Manager clone!) supporting parent rows + expandable child sub-rows, auto-calculated **ROAS**, and **Blended Marketing ROI** combining Campaigns + Ads.
3. **Boss Overview Portfolio View:** Bring cross-department **Current Campaigns (`Marketing` & `Sales`)** + **Campaign Cost / Income** + **Department Portfolio Summary** + **Revenue vs Cost Area Chart** right onto the Boss Overview, with a slide-in **`BossCampaignDrawer`** when clicking `Details`, while preserving ALL existing `Waiting for your approval`, `Overdue AR`, and `Low Stock` workflows.

---

## 2. Exact Implementation Scope

### 2.1 SQL Migration (`supabase/migrations/0006_legionone_m9_marketing_ads.sql`)

Create an idempotent migration:
```sql
create table if not exists public.marketing_ad_rows (
  id            text primary key,
  workspace_id  uuid not null references public.workspaces(id) on delete cascade,
  parent_id     text references public.marketing_ad_rows(id) on delete cascade,
  period        text not null default '',
  channel       text not null default '',
  label         text not null,
  spend_hkd     numeric(12,2) not null default 0,
  revenue_hkd   numeric(12,2) not null default 0,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists marketing_ad_rows_workspace_id_period_idx
  on public.marketing_ad_rows (workspace_id, period desc);

alter table public.marketing_ad_rows enable row level security;

revoke all on table public.marketing_ad_rows from anon;
grant select, insert, update, delete on table public.marketing_ad_rows to authenticated;
```
Add 4 RLS policies using `TO authenticated` + `public.workspace_member_role(workspace_id)` (NEVER `auth.role()`):
- `SELECT`: `public.workspace_member_role(workspace_id) is not null`
- `INSERT`: `public.workspace_member_role(workspace_id) in ('owner','admin','member')`
- `UPDATE`: both `USING` and `WITH CHECK` require `public.workspace_member_role(workspace_id) in ('owner','admin','member')`
- `DELETE`: `public.workspace_member_role(workspace_id) in ('owner','admin','member')`

*(Note: `Campaign.campaignType`, `actualSpendHkd`, `revenueHkd`, `filesUrl` persist cleanly inside `public.campaigns.payload` JSONB — zero alteration needed to `public.campaigns`.)*

---

### 2.2 Domain Types, Repository & `AdSpendContext`

1. **`src/types/index.ts`:**
   - Add:
     ```ts
     export type MarketingCampaignType = "kol" | "pr" | "offline" | "media_buy";

     export interface MarketingAdRow {
       id: string;
       parentId?: string;
       period: string; // e.g. "2026-12"
       channel: string; // e.g. "Meta Ads", "Google Search", "Print"
       label: string;
       spendHkd: number;
       revenueHkd: number;
       notes?: string;
       createdAt: string;
       updatedAt: string;
     }
     ```
   - Extend `Campaign` with optional fields:
     - `campaignType?: MarketingCampaignType` (default treated as `"kol"` for backward compatibility)
     - `actualSpendHkd?: number`
     - `revenueHkd?: number`
     - `filesUrl?: string`

2. **`src/services/supabaseRepo.ts`:**
   - Add `MarketingAdRowDb` + `loadMarketingAdRows()`, `saveMarketingAdRow(row)`, `deleteMarketingAdRow(id)` on `WorkspaceRepo` against `public.marketing_ad_rows` (queued via `enqueue(workspaceId, ...)` and coercing `numeric` via `Number(...)`).

3. **`src/context/AdSpendContext.tsx` (new):**
   - Follow exact `SalesCampaignsContext` dual-mode pattern:
     - In Supabase mode (`isSupabaseConfigured === true`): start as `[]`, hydrate via `repo.loadMarketingAdRows()`, clear to `[]` on sign-out, NEVER load seed data or write tenant data to `localStorage`.
     - In local mode: persist in `localStorage` under `"legionone_marketing_ad_rows_v1"` (starting empty `[]` — clean zero-clutter state!).
   - Actions:
     - `addAdRow(input: { parentId?: string; period: string; channel: string; label: string; spendHkd: number; revenueHkd: number; notes?: string }): MarketingAdRow`
     - `updateAdRow(id: string, patch: Partial<Pick<MarketingAdRow, "period" | "channel" | "label" | "spendHkd" | "revenueHkd" | "notes">>): void`
     - `deleteAdRow(id: string): void` (also removes child rows in memory matching `parentId === id`, matching Postgres `on delete cascade`).
   - Mount `<AdSpendProvider>` inside the dashboard branch of `src/App.tsx` (alongside `<SalesCampaignsProvider>`, **NEVER** around `<PublicLayout>`).

---

### 2.3 Rename & Upgrade `Marketing & PR` (`dashboardMeta.ts`, `UI_ITERATIONS.md`, `CampaignsPage.tsx`, `NewCampaignDialog.tsx`, `CampaignsTable.tsx`, `AdSpendRoasPanel.tsx`)

1. **`src/data/dashboardMeta.ts` & `docs/UI_ITERATIONS.md`:**
   - Update `UI_VERSION` to `{ id: "UI v4", codename: "Portfolio & PR Hub" }`.
   - Rename sidebar nav item `campaigns-kol` label from `"KOL Campaigns"` → **`"Marketing & PR"`** (keep path `"/campaigns/kol"` and legacy redirect `"/campaigns"` untouched so zero links break).
   - Log `UI v4 — Portfolio & PR Hub` in `docs/UI_ITERATIONS.md`.

2. **`src/components/campaigns/NewCampaignDialog.tsx`:**
   - In the **Basics** tab (right at the top), add **Campaign Type** pill selector: `KOL`, `PR / Press`, `Offline`, `Media Buy` (defaults to `"kol"`).
   - In the **Money** tab (and accessible from edit mode), add optional fields:
     - **Actual Spend (HKD)** (`actualSpendHkd`)
     - **Attributed Revenue (HKD)** (`revenueHkd`)
     - **Related Files / Drive Folder URL** (`filesUrl`)
   - Ensure both `create` and `edit` save these fields cleanly through `CampaignsContext`.

3. **`src/components/campaigns/CampaignsTable.tsx`:**
   - Add a crisp **Type** pill (`KOL`, `PR`, `Offline`, `Media Buy`).
   - Update the Budget column to show **Budget / Actual Spend** cleanly (e.g., Actual Spend in `tabular-nums` when `> 0`, with muted Budget below).
   - If `filesUrl` is set, display a compact external-link icon opening `filesUrl` in a new tab (`noopener noreferrer`).

4. **`src/components/campaigns/AdSpendRoasPanel.tsx` (new):**
   - Keep it **intentionally simple** (no ad impressions, CTR, CPM, or Meta Ads Manager bloat!):
   - **Top KPI Strip (4 compact cards):**
     - **Total Ad Spend** (HKD, `tabular-nums`)
     - **Total Ad Revenue** (HKD, `tabular-nums`)
     - **Ad ROAS** (`revenue / spend` formatted e.g. `3.20×`, or `—` if spend is `0`)
     - **Blended Marketing ROI** (combines `Ad Spend + sum(campaign.actualSpendHkd)` vs `Ad Revenue + sum(campaign.revenueHkd)`)
   - **Expandable Row + Sub-Row Table:**
     - **"+ Add Ad Row"** inline form/button (`Period` e.g. `2026-12`, `Channel`, `Label`, `Spend HKD`, `Revenue HKD`, `Notes`).
     - Under every top-level row: show chevron toggle to expand/collapse children + **`+ Sub-row`** button to add a child breakdown row under that parent.
     - **Automatic Rollup:** When a parent row has child sub-rows, its displayed Spend & Revenue equal the sum of its children (with a subtle `"rolled up"` caption) so numbers are never double-counted.
     - Inline edit for Spend/Revenue/Label + Delete button (with confirmation when deleting a parent that has sub-rows).
     - Mobile-friendly horizontal scroll wrapper (`overflow-x-auto`) or stacked cards on `390px`.

5. **`src/pages/CampaignsPage.tsx`:**
   - Update header title to **`Marketing & PR`** (*"Manage KOL, PR, offline and media-buy campaigns alongside ad spend & blended ROAS."*).
   - Add 2 clean tabs: **`Campaigns`** (default) | **`Ad Spend & ROAS`**.
   - On **`Campaigns`** tab: keep **`Templates`** button, `+ New Campaign`, search, status filter chips, and add **Type filter chips** (`All` | `KOL` | `PR` | `Offline` | `Media Buy`).
   - On **`Ad Spend & ROAS`** tab: render `<AdSpendRoasPanel />`.

---

### 2.4 Boss Overview Portfolio View (`src/components/overview/BossActionCenter.tsx`, new `src/components/overview/BossCampaignDrawer.tsx`)

Keep the clean Ramp Clarity light aesthetic (NOT a dark crypto theme — take the *information layout* of the founder's portfolio reference: time-series chart left + department breakdown cards right + current campaigns table below + keep approvals & overdue AR!).

1. **Top Portfolio Grid (`grid-cols-1 xl:grid-cols-3 gap-4`):**
   - **Left (`xl:col-span-2`) — Revenue vs Cost Area Chart (`recharts` `ResponsiveContainer` + `AreaChart`):**
     - Aggregates monthly `Revenue` (client invoices + confirmed sales + attributed marketing revenue + ad revenue) vs `Cost` (supplier bills + KOL/staff payouts + campaign actual spend + ad spend) across recent months (clean empty state if zero data exists yet).
   - **Right (`xl:col-span-1`) — Department Cost / Income Cards (3 stacked compact cards):**
     - **Marketing & PR:** Cost (`campaigns actualSpend + ad spend`) vs Income (`campaigns revenue + ad revenue`) + Blended ROAS badge.
     - **Sales:** Actual Revenue (`Confirmed` pool entries) vs Expected Pipeline (`Quoted` pool entries).
     - **Cashflow:** Total In vs Total Out & Net Cashflow (clickable link to `/settlements`).

2. **Middle Section — `Current Campaigns` (Cross-Department Table):**
   - Combines active/planning **Marketing & PR** campaigns (`Department: Marketing`) and active/planning **Sales** campaigns (`Department: Sales`).
   - Columns: `Campaign`, `Department` (`Marketing` vs `Sales` pill), `Type / Status`, `Cost` (`tabular-nums`), `Income` (`tabular-nums`), **`Details`** button.
   - Clicking **`Details`** opens **`BossCampaignDrawer.tsx`** (new right-side slide-over drawer, `max-w-lg`, Escape-to-close):
     - Shows department badge, status, owner/manager, dates, Cost vs Income (or Expected vs Actual for Sales), ROI/ROAS (when applicable), related folder/pitch deck link (`filesUrl` / `pitchDeckUrl`), summary stats (participant/pool counts), and a primary **"Open Full Campaign"** `<Link>` to `/campaigns/:id` or `/campaigns/sales`.

3. **Bottom Section — Keep Existing Operational Queues Intact:**
   - Keep **`Waiting for your approval`** (all existing `Preview`, `Approve`, `Ask a Question`, `Dispute`, `Resubmit` flows), **`Needs Clarification`**, **`Overdue AR`** (with WhatsApp chase), and **`Low Stock`** completely intact!
   - *(Note: make sure `BossActionCenter` gracefully shows `"Nothing waiting"` etc. without losing any existing M5c functionality.)*

---

## 3. Hard Boundaries & Out of Scope

- **Untouched Files / Directories (MUST NOT MODIFY):**
  - `supabase/migrations/0001*` through `0005*`
  - `supabase/functions/*`
  - `src/pages/public/*`
  - `src/components/shared/SmartImportDialog.tsx`, `src/utils/csvImport.ts`
  - `package.json`, `AGENTS.md`, `.env.local`
- **Security & Compliance Red Lines:**
  - Zero `service_role` in `src/`.
  - Zero `auth.role(` in SQL.
  - Zero statutory MPF / 418 / 713 / IR56B calculation.
  - `AdSpendProvider` must NEVER wrap `<PublicLayout>`.
  - **No `git commit` or `git push`.**

---

## 4. Mandatory Gates & Verification Report

Before stopping, run and report actual exit codes and outputs for:
1. `npm run lint` (`0` errors)
2. `npm run lint:functions` (`0` errors)
3. `npm run build` (`0` errors, `dist/index.html` references `/KOL-Dashboard/`)
4. Security greps:
   - `grep -rn "service_role" src/` → 0 matches
   - `grep -rn "auth.role(" supabase/migrations/` → 0 matches
5. Report exact changed/created files (`git status --short`), diff stats, and open items per `AGENTS.md`.
