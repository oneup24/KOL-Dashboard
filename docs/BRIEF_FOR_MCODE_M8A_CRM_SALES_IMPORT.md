# BRIEF FOR MCODE — Milestone M8A: Sales Campaigns Real Fix, Client/Supplier Depth & Universal Excel/CSV Smart Column Mapper

- **Role Split:** You (`mcode`) = **Dev** | Antigravity = **Lead + Reviewer** | Founder = **Product Owner**
- **Mandatory Pre-Read:** Read `AGENTS.md` and `docs/PLAYBOOK.md` before writing a single line of code.
- **Stop Condition:** Implement every section below cleanly, run all verification gates (`npm run lint`, `npm run lint:functions`, `npm run build`), verify the security greps, and **STOP**. **Do NOT run `git commit` or `git push`.**
- **Zero New Dependencies:** Do NOT modify `package.json` or install npm packages (build the CSV/TSV parser and Smart Column Mapper with pure TypeScript, zero SheetJS/XLSX dependency).

---

## 1. Objective (Usage Report 2026-12-18 — Wave 1)

Fix the immediate functional blockers uncovered during the founder's live Customer #1 usage test (`usage report 20261218`) before expanding Marketing & Boss Overview in subsequent waves:

1. **Sales Campaigns Real Fix:** Remove dummy `seedSalesCampaigns` when running in Supabase mode, persist to a real `public.sales_campaigns` table, make pooled client rows clickable to open a **Client Detail Drawer** (to call/email/check status), allow **`+ New Client`** inline inside Sales Campaigns, and add **`Confirmed`** stage with **Expected Revenue (`Quoted`) vs Actual Revenue (`Confirmed`)**.
2. **Clients & Suppliers Depth:**
   - **Clients:** Clicking `Sales Pool` on a client row must let the user **pick WHICH Sales Campaign** to add the client to (never auto-dump into a fixed campaign); display **Total Revenue** (`historicalAmountHkd` + invoiced settlements) alongside **Open AR**.
   - **Suppliers:** Add `category` (Packaging, Logistics, Manufacturing, Services, etc.), external `folderUrl` (Google Drive / Excel link), `historicalAmountHkd` (historical spend baseline), **Total Spend**, **Open AP**, **Next Due Date**, and clickable **Supplier Detail Drawer**.
3. **Universal Excel / CSV Smart Column Mapper:** Build one reusable, zero-dependency Smart Importer (`Download Demo CSV`, `Upload .csv/.tsv` OR `Direct Paste from Excel / Google Sheets`, Auto-Match + Manual Override Dropdowns with highlighted **Required** & **Money/Boss Metric** fields, 5-row preview, Skip/Update duplicate handling) and wire it into **Clients, Suppliers, Staff, and KOLs**.

---

## 2. Exact Implementation Scope

### 2.1 SQL Migration (`supabase/migrations/0005_legionone_m8a_sales_crm.sql`)

Create an idempotent migration:
1. **CRM Entity Depth Columns (`public.crm_entities`):**
   ```sql
   alter table public.crm_entities
     add column if not exists category text,
     add column if not exists folder_url text,
     add column if not exists historical_amount_hkd numeric(12,2) not null default 0;
   ```
2. **Sales Campaigns Table (`public.sales_campaigns`):**
   ```sql
   create table if not exists public.sales_campaigns (
     id              text primary key,
     workspace_id    uuid not null references public.workspaces(id) on delete cascade,
     name            text not null,
     product_focus   text not null default '',
     pitch_deck_url  text,
     owner           text not null default '',
     status          text not null default 'Active' check (status in ('Active','Planning','Completed')),
     pool            jsonb not null default '[]'::jsonb,
     created_at      timestamptz not null default now(),
     updated_at      timestamptz not null default now()
   );

   create index if not exists sales_campaigns_workspace_id_updated_at_idx
     on public.sales_campaigns (workspace_id, updated_at desc);
   ```
3. **RLS & Grants (`public.sales_campaigns`):**
   - `alter table public.sales_campaigns enable row level security;`
   - `revoke all on table public.sales_campaigns from anon;`
   - `grant select, insert, update, delete on table public.sales_campaigns to authenticated;`
   - Policies using `TO authenticated` + `public.workspace_member_role(workspace_id)` (NEVER deprecated `auth.role()`):
     - `SELECT`: `public.workspace_member_role(workspace_id) is not null`
     - `INSERT`: `public.workspace_member_role(workspace_id) in ('owner','admin','member')`
     - `UPDATE`: both `USING` and `WITH CHECK` require `public.workspace_member_role(workspace_id) in ('owner','admin','member')`
     - `DELETE`: `public.workspace_member_role(workspace_id) in ('owner','admin','member')`

---

### 2.2 Domain Types, Repository & Contexts (`src/types/index.ts`, `src/services/supabaseRepo.ts`, `src/context/CrmEntitiesContext.tsx`, `src/context/SalesCampaignsContext.tsx`)

1. **`src/types/index.ts`:**
   - Extend `CrmEntity` with optional fields:
     - `category?: string` (Supplier category or Client vertical)
     - `folderUrl?: string` (external Google Drive / Excel / Sheet folder link)
     - `historicalAmountHkd?: number` (historical revenue for `client` / historical spend for `supplier`)
   - Update `SalesCampaignStage`:
     ```ts
     export type SalesCampaignStage =
       | "Target"
       | "Pitch Sent"
       | "Interested"
       | "Quoted"
       | "Confirmed";
     ```
   - Extend `SalesPoolEntry` with:
     - `quotedAmountHkd?: number` (expected deal value in HKD when `Quoted`; actual revenue in HKD when `Confirmed`)

2. **`src/services/supabaseRepo.ts`:**
   - Extend `CrmEntityRow`, `entityFromRow`, and `saveEntity` to read & write `category`, `folder_url`, and `historical_amount_hkd` (numeric coerced via `Number(...)`).
   - Add `SalesCampaignRow` + `loadSalesCampaigns()`, `saveSalesCampaign(campaign)`, `deleteSalesCampaign(id)` on `WorkspaceRepo` reading/writing `public.sales_campaigns` (queued with `enqueue(workspaceId, ...)`).

3. **`src/context/CrmEntitiesContext.tsx`:**
   - Verify `addEntity` accepts & returns the created `CrmEntity` (or update signature if needed — check callers like `SalesCampaignsPage` so `+ New Client` can immediately pull the created entity into the campaign pool in the same click!). Also verify `NewCrmEntityInput` passes `category`, `folderUrl`, and `historicalAmountHkd`.

4. **`src/context/SalesCampaignsContext.tsx`:**
   - **CRITICAL DUMMY DATA FIX:**
     - When `isSupabaseConfigured` is `true`, NEVER fall back to `seedSalesCampaigns` or `localStorage`: initialize `salesCampaigns` as `[]`, load via `repo.loadSalesCampaigns()` when `activeWorkspaceId` becomes available, and clear to `[]` when signed out (`!repo && isSupabaseConfigured`).
     - When `isSupabaseConfigured` is `false`, preserve existing `localStorage` + `seedSalesCampaigns` behavior.
   - Extend `STAGE_ORDER` to `["Target", "Pitch Sent", "Interested", "Quoted", "Confirmed"]`.
   - Persist `createSalesCampaign`, `addClientToPool`, `advanceClientStage`, and two new actions:
     - `updatePoolEntry(campaignId: string, clientEntityId: string, patch: Partial<Pick<SalesPoolEntry, "stage" | "quotedAmountHkd" | "notes">>): void`
     - `removeClientFromPool(campaignId: string, clientEntityId: string): void`
     via `repo.saveSalesCampaign(updated)` in Supabase mode (reporting sync errors with `reportSyncIssue("sales_campaigns", ...)`).

---

### 2.3 Sales Campaigns Functional Revamp (`src/pages/SalesCampaignsPage.tsx`)

1. **Inline `+ New Client` beside `+ Pull CRM Client into Pool`:**
   - Add a **"+ New Client"** button right next to the Pool picker.
   - Clicking it opens `EntityDialog` (`type="client"`, supporting an optional `onCreated?: (entity: CrmEntity) => void` callback on `EntityDialog`).
   - When the new client is saved, automatically call `addClientToPool(selected.id, created)` and show confirmation notice (`"<Name> created and added to <Campaign>."`).
2. **Clickable Pooled Clients → `EntityDetailDrawer`:**
   - Clicking any client's name/row in the pool opens `EntityDetailDrawer` (`entity` + `type="client"`), showing contact person, 1-click WhatsApp (`wa.me`), `mailto:` email, tags, Total Revenue, Open AR, folder link, notes, and Edit button.
3. **Expected Revenue vs Actual Revenue:**
   - Show two KPI cards inside the selected campaign header:
     - **Expected Revenue (`Quoted`)**: sum of `quotedAmountHkd ?? 0` across pool entries where `stage === "Quoted"`.
     - **Actual Revenue (`Confirmed`)**: sum of `quotedAmountHkd ?? 0` across pool entries where `stage === "Confirmed"`.
   - On each pool row:
     - Stage `<select>` (all 5 stages `Target` → `Confirmed`) plus quick **Advance** button (`Target → Pitch Sent → Interested → Quoted → Confirmed`).
     - Clean **HKD Value** input (`quotedAmountHkd`) visible & editable inline for every entry (highlighted when `Quoted` or `Confirmed`) so founder can enter quote / confirmed value on the spot.
   - Style `Confirmed` badge distinctly (emerald green) vs `Quoted` (Action Blue `#0066cc`).

---

### 2.4 Clients & Suppliers Depth (`src/components/crm/EntityDetailDrawer.tsx`, `src/components/crm/EntityDirectory.tsx`, `src/components/crm/EntityDialog.tsx`)

1. **New `src/components/crm/EntityDetailDrawer.tsx`:**
   - Right-side slide-over drawer (`max-w-lg`, `390px` mobile friendly, Escape-to-close) used by both `EntityDirectory` (Clients & Suppliers) and `SalesCampaignsPage`:
     - Header: Name, Entity Code (`#C-001`), Category / Industry pill, Status badge, **Edit** button.
     - Contact Info: Contact person, **1-click WhatsApp (`wa.me`)** button, **`mailto:` Email** link.
     - Financial Summary cards:
       - If `client`: **Total Revenue** (Baseline historical + non-draft `client_invoice` sum), **Open AR**, **Overdue AR**.
       - If `supplier`: **Total Spend** (Baseline historical + non-draft `supplier_bill` sum), **Open AP**, **Next Due Date**.
     - External Folder / Purchase Sheet link button (`Open Folder / Sheet` if `folderUrl` is set).
     - Payout / Bank details & Notes + recent matching `settlements` rows for this `entityId`.

2. **Fix `Sales Pool` Picker + Show Revenue & Supplier Depth (`src/components/crm/EntityDirectory.tsx`):**
   - **Remove auto-dump bug:** When clicking `Sales Pool` on a Client row (or top-right), NEVER silently dump into `salesCampaigns[0]`. Instead open a clean compact **Select Sales Campaign** modal/popover listing all available `salesCampaigns` (showing campaign name, status, and whether this client is already in the pool) so the user explicitly chooses which campaign to add the client to (and shows `"Create a Sales Campaign first"` link to `/campaigns/sales` when empty).
   - **Clients List Columns / Cards:**
     - Add **Total Revenue** KPI card at the top alongside `Active Clients`, `Open AR`, `Overdue AR`.
     - Display **Total Revenue** (`historicalAmountHkd` + sum of `client_invoice` where `status !== "draft"`) and **Open AR** on each client row, and make rows clickable to open `EntityDetailDrawer`.
   - **Suppliers List Columns / Cards:**
     - Add **Total Spend** KPI card + show **Category** filter chips (`All` + distinct supplier categories).
     - Display **Category** pill, **Total Spend** (`historicalAmountHkd` + sum of `supplier_bill` where `status !== "draft"`), **Open AP**, **Next Due Date** (earliest unpaid `dueDate` on non-paid/non-draft `supplier_bill`), optional external folder link icon (`folderUrl`), and make rows clickable to open `EntityDetailDrawer`.
   - Keep `Staff` directory cleanly intact (with the new `Import Excel / CSV` button added beside `+ Add Staff member`).

3. **`EntityDialog.tsx` Updates:**
   - Support optional `onCreated?: (entity: CrmEntity) => void` prop.
   - Add form inputs cleanly grouped:
     - For `supplier`: **Category** (preset `<datalist>` or quick chips: `Packaging`, `Logistics`, `Manufacturing`, `Services`, `Raw Materials`, `General`) and **Folder / Sheet URL** (`https://drive.google.com/...`).
     - For `client`: **Industry / Category** and **Folder / Sheet URL** (`folderUrl`).
     - For `client` and `supplier`: **Historical Revenue (HKD)** (`client`) / **Historical Spend (HKD)** (`supplier`) mapping to `historicalAmountHkd` (with helper text: *"Baseline from Excel before LegionOne invoices/bills; added to Total Revenue/Spend automatically."*).

---

### 2.5 Universal Excel / CSV Smart Column Mapper (`src/utils/csvImport.ts`, `src/components/shared/SmartImportDialog.tsx`, `src/pages/KolsPage.tsx`)

1. **Zero-Dependency Parser & Auto-Mapper (`src/utils/csvImport.ts`):**
   - `parseTabularText(raw: string): { headers: string[]; rows: string[][] }`:
     - Strips UTF-8 BOM (`\uFEFF`).
     - Detects delimiter automatically per sheet: if first non-empty line contains tabs (`\t`) and no quoted-comma structure (typical copy-paste directly from Excel / Google Sheets), parse as TSV; otherwise run a proper RFC-4180 stateful CSV parser supporting `"quoted, values"`, escaped `""`, and `\r\n` / `\n`.
     - Ignores trailing blank lines.
   - `buildDemoCsv(headers: string[], sampleRows: string[][]): string`:
     - Prepends `\uFEFF` UTF-8 BOM so HK Traditional Chinese opens cleanly in Excel, and triggers browser download cleanly.
   - `ImportFieldSpec` & `autoMatchColumns(sourceHeaders: string[], fields: ImportFieldSpec[])`:
     - Each target field defines `{ key, label, required?: boolean, bossMetric?: boolean, aliases: string[], helper?: string }`.
     - Auto-matches case-insensitively across normalized headers (stripping spaces/underscores/punctuation) and English + Traditional Chinese aliases:
       - `name`: `name`, `client name`, `company`, `supplier`, `staff name`, `kol name`, `名稱`, `客戶名稱`, `公司名稱`, `供應商`, `員工姓名`, `姓名`
       - `contactPerson`: `contact`, `contact person`, `聯絡人`, `負責人`
       - `whatsapp`: `whatsapp`, `phone`, `tel`, `mobile`, `電話`, `手機`, `聯絡電話`
       - `email`: `email`, `e-mail`, `mail`, `電郵`, `郵箱`
       - `category`: `category`, `industry`, `type`, `類別`, `分類`, `行業`
       - `historicalAmountHkd`: `revenue`, `total revenue`, `sales`, `turnover`, `spend`, `total spend`, `cost`, `historical`, `營業額`, `收入`, `總收入`, `營收`, `支出`, `採購額`
       - `folderUrl`: `folder`, `folder url`, `link`, `sheet`, `drive`, `連結`, `資料夾`
       - `monthlyBaseAmount`: `salary`, `base salary`, `monthly`, `payout`, `月薪`, `底薪`, `薪金`
       - `payoutDayOfMonth`: `payday`, `payout day`, `發薪日`, `出糧日`
       - `roleTitle`: `role`, `title`, `position`, `職位`
       - `handle` / `profileUrl`: `handle`, `ig`, `url`, `link`, `profile`, `instagram`, `帳號`, `連結`
       - `followers`: `followers`, `fans`, `subs`, `粉絲數`, `追蹤人數`
       - `rateCard`: `rate`, `rate card`, `fee`, `price`, `報價`, `收費`
       - `lists`: `list`, `lists`, `group`, `名單`, `分組`
       - `tags`: `tags`, `tag`, `標籤`
       - `notes`: `notes`, `remark`, `remarks`, `備註`

2. **Reusable 3-Step Import Modal (`src/components/shared/SmartImportDialog.tsx`):**
   - **Step 1 — Upload or Paste Data:**
     - **Download Demo CSV** button (generates clean sample sheet tailored to `client` / `supplier` / `staff` / `kol`).
     - **Upload `.csv` / `.tsv` File** dropzone/input OR **Paste Directly from Excel / Google Sheets** textarea (super fast for HK SME workflows!).
   - **Step 2 — Map Your Columns (EDM-style Auto + Manual):**
     - Clear badge explanation at the top: **"`Required` fields must be mapped to create records. `Boss Metric` fields (e.g. Revenue / Spend / Salary) power Boss Overview & rankings — consider aligning a column in your Excel if missing."**
     - Displays every target field alongside a `<select>` populated with `Skip (leave blank)` + detected source columns (`autoMatchColumns` pre-filled) + sample value preview from row 1!
     - Blocks continuing until all `required` fields are mapped.
   - **Step 3 — Preview & Duplicate Policy:**
     - Shows first 5 mapped rows in a clean table + total row count.
     - Duplicate toggle (`Skip existing` vs `Update existing` matching by lowercase `name` for CRM entities, or normalized `handle` via `parseKolSourceInput` for KOLs).
     - Click **Import X Rows** → executes batch `addEntity`/`updateEntity` (or `addKol`/`updateKol`) and shows clear result summary (`Imported X, Updated Y, Skipped Z`).

3. **Wire Importer Button into All 4 CRM Pages:**
   - `src/components/crm/EntityDirectory.tsx`: **"Import Excel / CSV"** button beside `+ Add Client / Supplier / Staff member`.
   - `src/pages/KolsPage.tsx`: **"Import Excel / CSV"** button beside the Quick Add / Add KOL actions.
   - For `staff`, display a 1-line reminder inside `SmartImportDialog` that imported salary fields track operational payouts only (zero MPF/418 calculation).

---

## 3. Hard Boundaries & Out of Scope

- **Untouched Directories / Files (MUST NOT MODIFY):**
  - `supabase/migrations/0001*` through `0004*`
  - `supabase/functions/*`
  - `src/pages/public/*`
  - `src/pages/OverviewPage.tsx`, `src/pages/CampaignsPage.tsx`, `src/pages/CampaignDetailPage.tsx`
  - `package.json`, `AGENTS.md`, `.env.local`
- **Out of Scope for M8A (Coming in M8B / M9):**
  - KOL Quick-Add external `Fetch` Edge Function (`M8B`)
  - Marketing & PR 3-Tab revamp / Ad Spend ROAS sub-rows / Boss Overview Finance Portfolio revamp (`M9`)
  - No `git commit`, `git tag`, or `git push`.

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
