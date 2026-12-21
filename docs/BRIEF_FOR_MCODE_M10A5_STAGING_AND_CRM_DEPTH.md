# Brief for `mcode` — M10A.5: Document Staging Inbox & CRM Depth

**Repo:** `KOL-Dashboard`  
**Base Version:** `v0.14` (`537ab72`) — **NOTE:** Two local hotfix edits are already in the working tree (`supabase/functions/parse-business-docs/index.ts` and `src/services/docImportApi.ts`). **KEEP THEM** and build on top of them — do NOT revert them.  
**Migration:** `supabase/migrations/0007_legionone_m10a5_staging_crm_depth.sql` (additive, idempotent)  
**Target:** Pure upgrade of Drop-In AI Onboarding into a persistent **Document Staging Inbox (`/inbox`)** + **CRM Client Depth** (`Quoted Value` vs `Invoiced Value`, 5-stage Client Lifecycle, Multi-Contacts, and linked Quotations/Invoices with **`已核對` / `已導入`** tick-boxes in Client Drawer).

---

## 0. Why We Are Building This (Founder Live Test Findings)

Testing a real `Migather → Rondish` Quotation PDF (`QM25-016`, HK$4,000) exposed 5 gaps:
1. Imported documents went straight into `settlements_ledger` as `draft` invoices, so **quotations vanished** from Commerce and never showed up in the Client Drawer.
2. Client Drawer only summed non-draft `settlements`, so **Quoted Value** and **Invoiced Value** were indistinguishable (`HK$0` shown after importing a quotation).
3. Real B2B documents carry **multiple contacts** on one page (e.g. `ATTN: Sherlaine` AND `Contact Person: Carson Tang`).
4. Client status was binary (`active` / `inactive`), missing real commercial stages (`lead` → `quoted` → `active` → `dormant` / `lost`).
5. AI parsing can guess wrong (amounts, doc type, client match), so founders need a **persistent middle-ground (`Document Inbox`)** to review, verify, and tick off **`已核對` (Verified)** before **`正式導入` (Confirm & Import)** — and keep **`已核對` / `已導入`** visible on the linked records inside the Client Drawer.

---

## 1. Existing Hotfix Edits Already in Working Tree (MUST KEEP)

1. `supabase/functions/parse-business-docs/index.ts`:
   - `AI_TIMEOUT_MS = 30000`
   - Default model waterfall: `["MiniMax-M3.1-Flash", "MiniMax-M4-Highspeed", "MiniMax-M4"]` (when `MINIMAX_MODEL` unset)
   - Request body includes `thinking: { type: "adaptive" }`, `output_config: { effort: "low" }`, `max_tokens: 4096`
   - Sends both `"x-api-key": apiKey` and `"Authorization": "Bearer " + apiKey`
   - Logs `{ model, status, body: safeMessage(errBody) }` on non-OK responses for both MiniMax and OpenRouter
   - **Note:** `parse-business-docs` `v5` is already deployed `ACTIVE` on `legionone`; keep all of the above intact when extending the prompt/sanitizer below.
2. `src/services/docImportApi.ts`:
   - `PARSE_TIMEOUT_MS = 65000` — keep this!

---

## 2. Database Migration (`supabase/migrations/0007_legionone_m10a5_staging_crm_depth.sql`)

Additive and idempotent (`begin; ... commit;`, `if not exists`, `drop policy if exists`). Use `public.workspace_member_role(workspace_id)` for RLS, `WITH CHECK` on all `UPDATE` policies, `revoke all ... from anon`, **zero** deprecated `auth.role()`.

```sql
-- 1. public.crm_entities
alter table public.crm_entities
  add column if not exists client_stage text not null default 'active'
    check (client_stage in ('lead', 'quoted', 'active', 'dormant', 'lost')),
  add column if not exists contacts jsonb not null default '[]'::jsonb;

-- 2. public.commerce_orders
alter table public.commerce_orders
  add column if not exists reference_no text,
  add column if not exists issue_date text,
  add column if not exists verified boolean not null default false,
  add column if not exists imported_from_inbox boolean not null default false;

-- 3. public.settlements_ledger
alter table public.settlements_ledger
  add column if not exists verified boolean not null default false,
  add column if not exists imported_from_inbox boolean not null default false;

-- 4. public.document_inbox
create table if not exists public.document_inbox (
  id                 text primary key,
  workspace_id       uuid not null references public.workspaces(id) on delete cascade,
  file_name          text not null,
  mime_type          text not null,
  provider           text not null default 'minimax',
  doc_type           text not null default 'quotation'
                       check (doc_type in ('quotation', 'invoice', 'receipt')),
  status             text not null default 'pending'
                       check (status in ('pending', 'imported', 'dismissed')),
  verified           boolean not null default false,
  imported           boolean not null default false,
  extracted_payload  jsonb not null default '{}'::jsonb,
  linked_client_id   text,
  linked_record_type text check (linked_record_type in ('quotation', 'invoice', 'receipt') or linked_record_type is null),
  linked_record_id   text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists document_inbox_workspace_status_created_idx
  on public.document_inbox (workspace_id, status, created_at desc);

alter table public.document_inbox enable row level security;
revoke all on table public.document_inbox from anon;
grant select, insert, update, delete on table public.document_inbox to authenticated;

-- RLS policies:
--   select: public.workspace_member_role(workspace_id) is not null
--   insert/update/delete: public.workspace_member_role(workspace_id) in ('owner', 'admin', 'member')
--   (with check on both insert and update)
```

---

## 3. Edge Function Enhancement (`supabase/functions/parse-business-docs/index.ts`)

Keep all existing auth, validation, redaction, MiniMax waterfall + `effort: "low"`, OpenRouter fallback, and metadata-only `ai_drafts_audit` logic. Extend the schema **backward-compatibly**:

1. **Multi-contact extraction on `clients[]`**:
   - Add optional `contacts?: { name: string; role?: string; whatsapp?: string; email?: string }[]`.
   - Prompt rule: capture ALL distinct people mentioned on the buyer side (e.g. `ATTN`, `Contact Person`, billing/AP contact) with their role if visible. Keep top-level `contactPerson` / `whatsapp` / `email` populated from the primary contact for backward compatibility.
2. **Document classification & line items on `invoices[]` (kept under the same key for backward compatibility, plus optional alias fields)**:
   - Add `docType: "quotation" | "invoice" | "receipt"` (classify `QUOTATION` / `報價單` / `QT` / `QM` → `"quotation"`; `RECEIPT` / `收據` / marked `PAID` / `已付款` → `"receipt"`; otherwise `"invoice"`).
   - Add optional `sourceFileName?: string`.
   - Add optional `lineItems?: { name: string; qty?: number; unitPriceHkd?: number; amountHkd?: number }[]`.
   - Sanitize `docType` strictly to `"quotation" | "invoice" | "receipt"`, clamp `lineItems` (max 50 per document), sanitize numeric fields cleanly with `sanitizeMoney`.
3. Update `src/services/docImportApi.ts` types (`ExtractedContact`, `ExtractedLineItem`, `docType`, `sourceFileName`, `lineItems`, `contacts`) while tolerating older responses where those fields are absent.

---

## 4. Types, Repository & Contexts

### 4.1 `src/types/index.ts`
- Add:
  - `export type ClientStage = "lead" | "quoted" | "active" | "dormant" | "lost";`
  - `export interface CrmContact { id: string; name: string; role?: string; whatsapp?: string; email?: string; isPrimary?: boolean; }`
  - `export type DocumentInboxType = "quotation" | "invoice" | "receipt";`
  - `export type DocumentInboxStatus = "pending" | "imported" | "dismissed";`
  - `export interface DocumentLineItem { name: string; qty?: number; unitPriceHkd?: number; amountHkd?: number; }`
  - `export interface DocumentInboxPayload { referenceNo?: string; issueDate?: string; dueDate?: string; amountHkd: number; likelyStatus?: "paid" | "open_ar"; description: string; clientName: string; clientAddress?: string; clientContacts: CrmContact[]; lineItems: DocumentLineItem[]; products?: { sku?: string; name: string; unitPriceHkd: number; unitCostHkd?: number }[]; companyProfile?: ExtractedCompanyProfile; notes?: string; }`
  - `export interface DocumentInboxItem { id: string; fileName: string; mimeType: string; provider: "minimax" | "openrouter" | "manual"; docType: DocumentInboxType; status: DocumentInboxStatus; verified: boolean; imported: boolean; payload: DocumentInboxPayload; linkedClientId?: string; linkedRecordType?: DocumentInboxType; linkedRecordId?: string; createdAt: string; updatedAt: string; }`
- Extend:
  - `CrmEntity`: add `clientStage?: ClientStage; contacts?: CrmContact[];`
  - `CommerceOrder`: add `referenceNo?: string; issueDate?: string; verified?: boolean; importedFromInbox?: boolean;` (also allow optional `description` / `customName` / `lineItems` supporting ad-hoc imported service lines when no catalog SKU exists — e.g. `sku: "IMPORTED"` or optional `label?: string` on `OrderLineItem`!)
  - `SettlementRecord`: add `verified?: boolean; importedFromInbox?: boolean;`

### 4.2 `src/lib/supabaseRepo.ts`
- Persist & map the new columns on `crm_entities` (`client_stage`, `contacts`), `commerce_orders` (`reference_no`, `issue_date`, `verified`, `imported_from_inbox`), and `settlements_ledger` (`verified`, `imported_from_inbox`).
- Add `listDocumentInbox()`, `saveDocumentInboxItem(item)`, `deleteDocumentInboxItem(id)` scoped to `workspaceId` via the existing per-workspace write queue.

### 4.3 `src/context/DocumentInboxContext.tsx` (New)
- Dual-mode (Supabase when configured & signed in; `localStorage` demo fallback otherwise; clears state when `repo` becomes `null` on sign-out).
- Maintain a **session-only** `previewUrlsRef = useRef<Map<string, string>>(new Map())` using `URL.createObjectURL(file)` — **zero** bytes uploaded to Storage or Postgres! Expose `getPreviewUrl(id)` and `attachPreviewFile(id, file)` (revoke object URLs on unmount/delete).
- Expose `items`, `pendingCount`, `addItems(entries)`, `updateItem(id, partial)`, `toggleVerified(id, next)`, `dismissItem(id)`, `markImported(id, links)`, `getPreviewUrl(id)`.
- Wrap `<DocumentInboxProvider>` inside `<DashboardGate>` in `src/App.tsx` (sibling/inside `<SettlementsProvider>` & `<CommerceProvider>` — strictly NOT around public routes!).

### 4.4 `src/context/CommerceContext.tsx` & `src/context/SettlementsContext.tsx`
- Add `createImportedQuotation(input)` on `CommerceContext`:
  - Creates a `CommerceOrder` with `orderType: "quotation"`, `status: "sent"`, `stockDeducted: false`, `referenceNo`, `issueDate`, `lineItems` (preserving exact description, qty, unit price, and total even when SKU is not in product catalog!), `totalHkd`, `costHkd: 0`, `notes`, `verified: true`, `importedFromInbox: true`.
  - **MUST NOT** deduct stock and **MUST NOT** create an AR settlement.
- Add `toggleOrderVerified(id, verified)` on `CommerceContext` and `toggleSettlementVerified(id, verified)` on `SettlementsContext` (note: allow updating `verified` even on non-draft settlements only if allowed by DB trigger, OR handle `locked` trigger safely — check `guard_locked_settlement()` in `0001_legionone_m2_core.sql` before updating locked rows; if locked, show a clear inline note rather than failing silently!).

---

## 5. Sidebar & New Page: `Document Inbox` (`/inbox`)

1. **`src/data/dashboardMeta.ts` & `src/components/layout/Sidebar.tsx`**:
   - Add nav item **`Document Inbox`** (`path: "/inbox"`, `Inbox` icon from `lucide-react`) under **`01 · CRM`**, showing a live numeric badge (`pendingCount`) when `pendingCount > 0`.
2. **`src/App.tsx`**:
   - Register `<Route path="/inbox" element={<DocumentInboxPage />} />` inside the authenticated dashboard tree.
3. **`src/components/shared/DropInOnboardingDialog.tsx`**:
   - Keep existing entry points (`BossActionCenter`, `EntityDirectory` Clients, `CommercePage`).
   - Change the post-parse action so instead of immediately blasting unreviewed records straight into `settlements_ledger`, it **saves parsed items into `DocumentInboxContext`** (`status: "pending"`, `verified: false`, `imported: false`), attaches the local `File` object for session preview (`attachPreviewFile`), closes the dialog, and **navigates to `/inbox`** showing a clear toast/banner (e.g. "Sent to Document Inbox — verify amounts before importing").
4. **`src/pages/DocumentInboxPage.tsx` (New)**:
   - Filter tabs: **`Pending` (`pendingCount`)** / **`Imported`** / **`Dismissed`**.
   - Also includes a `+ Upload PDF / Photo` button directly on the page (reusing `DropInOnboardingDialog`).
   - When an item is selected (auto-select first item in tab):
     - **Desktop:** 2-column split (Left: preview + line items; Right: editable verification form). **Mobile (`390px`):** stacked vertically with **zero horizontal overflow**.
     - **Left column:**
       - If `getPreviewUrl(item.id)` exists: render `<img>` for images or `<iframe className="w-full h-[460px] rounded-lg border" />` for PDFs.
       - If reopened in a later browser session (no session URL): show a clean muted placeholder (`"Original file preview is only kept during the upload session to save storage costs. Re-attach the file locally if you want to compare side-by-side."`) with an optional local `"Preview file"` `<input type="file">` button.
       - Below preview: extracted **Line Items** summary table.
     - **Right column (Editable Verification Form):**
       - **Document Type selector (3-pill toggle):** `Quotation 報價單` | `Invoice 發票` | `Receipt 收據`.
       - **Client Match / Create:** dropdown defaulting to an exact/fuzzy match in existing `clients` (or `"+ Create new client: <name>"`), plus editable Client Name & Address.
       - **Multi-Contacts list:** show all extracted buyer contacts (`name`, `role`, `whatsapp`, `email`, `isPrimary` radio) with `+ Add Contact` / delete button.
       - **Highlighted Money Verification Box** (amber border while unverified, emerald border once verified):
         - `Reference No.` (e.g. `QM25-016`)
         - `Issue Date` / `Due Date`
         - **`Total Amount (HKD)`** (large `tabular-nums` editable numeric input)
         - `Description / Job Title` & `Notes`
       - **Optional Products toggle** (off by default for service quotations so service lines don't pollute SKU inventory; check to also add line items into `commerce_products`).
       - **Mandatory Tick-box Gate:**
         - `☐ 已核對銀碼、單號與文件類型 (Verified amount, reference & document type)` — **MUST be ticked** to enable the **`確認正式導入 (Confirm & Import)`** button.
       - **Actions:** `Save / Review Later`, `Dismiss`, **`Confirm & Import`**.
     - **Confirm & Import routing (atomic UX):**
       1. Match existing client or create new client (merging `contacts[]` without duplicates by lowercased name/email; for a **new** client, set `clientStage: "quoted"` if `docType === "quotation"`, else `"active"`; for an existing `"lead"` client, advance to `"quoted"` or `"active"` accordingly — never downgrade `"active"` to `"quoted"`).
       2. If `docType === "quotation"` → call `createImportedQuotation(...)` (`CommerceOrder`, `orderType: "quotation"`, `status: "sent"`, `verified: true`, `importedFromInbox: true`).
       3. If `docType === "invoice"` or `"receipt"` → call `createSettlement(...)` (`category: "client_invoice"`, `status: "draft"`, `verified: true`, `importedFromInbox: true`, `notes` noting `"AI read: Receipt / Paid"` when `docType === "receipt"`).
       4. Mark `document_inbox` row: `status: "imported"`, `verified: true`, `imported: true`, `linkedClientId`, `linkedRecordType`, `linkedRecordId`.
       5. Show a confirmation banner with a direct button to open the linked Client or view the document.

---

## 6. CRM Depth Upgrades (Clients Table, Dialog & Drawer)

### 6.1 5-Stage Client Lifecycle
- Stages & labels/colors:
  - `lead` — **Lead** (slate)
  - `quoted` — **Quoted** (amber/blue)
  - `active` — **Active** (emerald)
  - `dormant` — **Dormant** (orange/slate)
  - `lost` — **Lost** (rose/muted)
- Add a stage filter bar/dropdown on `/crm/clients` (`All` + 5 stages).
- Add a **Client Stage** selector in `EntityDialog.tsx` (clients only).
- Show stage badge in both `EntityDirectory.tsx` and `EntityDetailDrawer.tsx`.

### 6.2 Multi-Contact Support
- In `EntityDialog.tsx` (clients & suppliers): add a **Contacts** section supporting `+ Add Contact`, role/title (e.g. `ATTN / Marketing`, `Contact Person`, `AP / Accounting`), WhatsApp, Email, `Primary` toggle, and remove. Always sync the primary contact back to `contactPerson` / `whatsapp` / `email` for backward compatibility with existing views & CSV export.
- In `EntityDetailDrawer.tsx`: list ALL contacts (`live.contacts` falling back to legacy single contact if empty) with 1-click WhatsApp & Email chips per contact and role badge.

### 6.3 Client Money & Linked Quotations / Invoices (with `已核對` & `已導入` Tick-boxes!)
- **In `EntityDirectory.tsx` (`/crm/clients`):**
  - Show **`Stage`**, **`Quoted Value`** (sum of `commerce_orders` for this client where `orderType === "quotation"` and `status !== "cancelled"` and `status !== "invoiced"`), **`Invoiced / Total`** (baseline + billed settlements), and **`Open AR`**.
- **In `EntityDetailDrawer.tsx` (Clients):**
  - Replace the single Revenue strip with **3 clear KPI boxes**:
    1. **`Quoted Value`** (HKD + count of open quotations; zero overlap with AR)
    2. **`Invoiced Value`** (baseline + non-draft `client_invoice` settlements, plus small caption if `draft` invoices exist, e.g. `+ HK$X draft pending`)
    3. **`Open AR`** (unpaid non-draft invoices + overdue warning)
  - Add **`Quotations & Orders`** section listing ALL `commerce_orders` where `clientEntityId === live.id` (newest first), showing:
    - Reference No (`order.referenceNo || order.id`), Issue Date, Order Type & Status badge, Line items summary, **`totalHkd` (`tabular-nums`)**
    - **Interactive `已核對` (Verified) checkbox** + **`已導入` (Imported) badge/checkbox indicator** (read-only checked when `importedFromInbox === true`)
    - Click row → opens `OrderPreviewModal` to inspect full line items & notes
  - Upgrade **`Invoices & Settlements`** section listing ALL `settlements` where `entityId === live.id` (including `draft`s!), showing:
    - Reference No / ID, Description, Due Date, Status badge, **`amountHkd` (`tabular-nums`)**
    - **Interactive `已核對` (Verified) checkbox** + **`已導入` (Imported) badge/checkbox indicator**
  - Ensure **no quotation ever vanishes**: importing `QM25-016` (HK$4,000) for `Rondish` immediately shows `Quoted Value: HK$4,000` on `Rondish` AND displays `QM25-016` with `☑ 已核對` and `☑ 已導入` inside `Rondish`'s drawer!

---

## 7. Hard Boundaries & Constraints

- **KEEP** all existing `parse-business-docs` MiniMax hotfix logic + `docImportApi.ts` `PARSE_TIMEOUT_MS = 65000`.
- **DO NOT** touch `supabase/migrations/0001–0006`, existing Edge Functions (`public-*`, `enrich-kol-profile`), `src/pages/public/*`, `src/components/public/*`, `PublicLayout.tsx`, `package.json`, `AGENTS.md`, or `.env.local`.
- **Zero** new npm packages.
- **Zero** `service_role` in `src/`.
- **Zero** deprecated `auth.role()` in SQL.
- **Zero** statutory HK **MPF / 418 / 713 / IR56B** calculation engines.
- **Zero** raw PDF/image bytes written to Postgres or Supabase Storage in M10A.5.
- **Do NOT commit or push** — leave working tree for Lead verification (`驗收`).

---

## 8. Verification Gates (Run & Report Before Handback)

1. `npm run lint` → Exit `0`
2. `npm run lint:functions` → Exit `0`
3. `npm run build` → Exit `0` (`dist/index.html` references `/KOL-Dashboard/`)
4. `grep -rn "service_role" src/` → `0` hits
5. `grep -rn "auth.role(" supabase/migrations/` → `0` hits
6. Confirm public route isolation (`src/pages/public/`, `src/components/public/`, `PublicLayout.tsx` untouched)
7. Check mobile `390px` layout on `/inbox` and `/crm/clients` drawer (zero horizontal overflow)
8. Report exact modified/created file list and any edge cases (especially `guard_locked_settlement()` behavior when toggling `verified` on locked settlements).
