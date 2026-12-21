# Brief for `mcode` — M10B (Version 1): Auto-Generated Template & Drag-and-Drop Block Builder

**Repo:** `KOL-Dashboard`  
**Base Version:** `v0.15` (after `M10A.5` release)  
**Migration:** `supabase/migrations/0008_legionone_m10b_document_templates.sql` (additive, idempotent)  
**Target:** Build a **Document Template Studio** inside **Settings** with TWO core capabilities:
1. **Auto-Generate Template from 1 Uploaded Old Document:** Drop an existing Quotation / Invoice / Receipt PDF or photo → AI (`parse-business-docs`) extracts company/bank details, **brand accent color**, **header layout style**, **verbatim Terms & Conditions**, **detected block order**, and **suggested Custom Fields** (e.g. `Job Description`, `PO No.`, `Remarks`) to automatically generate a matching template in 1 click.
2. **Drag-and-Drop Block Builder (Zero New Packages):** Every template (`Quotation`, `Invoice`, `Receipt`) is an **ordered `blocks: DocumentBlock[]` array** that the founder can **drag & drop to reorder** (plus Move Up/Down buttons for mobile/touch), **toggle Show/Hide**, add **`+ Custom Text Block`** (e.g. Remarks, Scope Notes, Warranty), and add **`+ Custom Field`** (e.g. `BR No.`, `PO No.`, `Project Ref`).

Both the **Live A4 Preview** and **all printed A4 PDFs** (`OrderPreviewModal`, `BrandedDocumentModal`) render the exact block order, styling, and custom fields — **strictly hiding internal Cost & Margin**.

---

## 1. Database Migration (`supabase/migrations/0008_legionone_m10b_document_templates.sql`)

Additive and idempotent (`begin; ... commit;`). No new tables required.

```sql
begin;

alter table public.workspaces
  add column if not exists document_profile jsonb not null default '{}'::jsonb;

commit;
```

- Verify `public.workspaces` existing RLS allows `owner` / `admin` to update workspace columns (the same policy powering `updateWorkspaceSettings` for `brand_name` and `stores`). Flag in your report if any policy gap exists.
- **Zero** deprecated `auth.role()`.

---

## 2. Edge Function Extension (`supabase/functions/parse-business-docs/index.ts`)

**KEEP** all existing auth, validation, redaction, MiniMax waterfall (`MiniMax-M3.1-Flash` → `MiniMax-M4-Highspeed` → `MiniMax-M4`, `thinking: { type: "adaptive" }`, `output_config: { effort: "low" }`, `max_tokens: 4096`), OpenRouter fallback, multi-contact `contacts[]`, `docType`, `lineItems`, and metadata-only `ai_drafts_audit`.

Extend `companyProfile` (backward-compatibly — all new fields optional) so uploading 1 old document can **auto-generate** its template:
- `accentColor?: string` — dominant hex color seen on headers/bars/tables (e.g. `"#0f172a"`, `"#0066cc"`, validated with `/^#[0-9a-fA-F]{6}$/`).
- `headerStyle?: "split" | "centered" | "banner"` — visual layout of the top header (`split` = logo left / title right; `centered` = stacked center; `banner` = full-width colored top bar).
- `terms?: string` — verbatim Terms & Conditions lines extracted from the document (up to 3,000 chars, preserving newlines).
- `detectedBlocks?: ("header" | "bill_to" | "custom_fields" | "line_items" | "totals" | "bank_details" | "terms" | "signature" | "paid_stamp")[]` — top-to-bottom order of sections visible on the uploaded document.
- `suggestedCustomFields?: { label: string; defaultValue?: string }[]` — extra metadata labels seen on the document outside standard fields (e.g. `Job Description`, `Contact Person`, `PO No.`, `Delivery Address`, `Remarks`). Max 12 fields.

Sanitize every new field strictly (`accentColor` hex check, `headerStyle` enum allowlist, `detectedBlocks` allowlist deduped, `suggestedCustomFields` trimmed & clamped). Also mirror these optional types in `src/services/docImportApi.ts`.

---

## 3. Types, Local Fallback & `AuthContext`

### 3.1 `src/types/index.ts`
Add:
```ts
export type BrandedDocKind = "quotation" | "invoice" | "receipt";

export type DocumentHeaderStyle = "split" | "centered" | "banner";

export type DocumentBlockType =
  | "header"
  | "bill_to"
  | "custom_fields"
  | "line_items"
  | "totals"
  | "bank_details"
  | "terms"
  | "signature"
  | "paid_stamp"
  | "custom_text";

export interface DocumentBlock {
  id: string;
  type: DocumentBlockType;
  label: string;
  visible: boolean;
  /** Used when type === "custom_text" (e.g. Remarks / Scope / Payment Note). */
  content?: string;
}

export interface DocumentCustomField {
  id: string;
  label: string;
  defaultValue: string;
}

export interface DocumentTypeTemplateConfig {
  /** Bilingual or EN title shown in header, e.g. "QUOTATION 報價單". */
  title: string;
  /** Default document reference prefix, e.g. "QM25-", "INV-", "REC-". */
  prefix: string;
  /** Optional subtitle/validity line. */
  noteLine?: string;
  /** Terms & Conditions content rendered by the "terms" block. */
  terms: string;
  /** Visual header style (can be auto-detected from old document). */
  headerStyle: DocumentHeaderStyle;
  /** Ordered drag-and-drop blocks driving both live preview and printed PDF. */
  blocks: DocumentBlock[];
  /** Custom metadata fields rendered by the "custom_fields" block. */
  customFields: DocumentCustomField[];
}

export interface WorkspaceDocumentProfile {
  companyName?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  brNo?: string;
  accentColor?: string;
  /** Client-side canvas resized data URL (<= 60 KB). */
  logoDataUrl?: string;
  /** Client-side canvas resized company chop/stamp data URL (<= 60 KB). */
  chopDataUrl?: string;
  bankName?: string;
  accountName?: string;
  accountNumber?: string;
  fpsId?: string;
  templates: Record<BrandedDocKind, DocumentTypeTemplateConfig>;
}
```

### 3.2 `src/utils/documentTemplates.ts` (New)
- Provide `defaultDocumentProfile(brandName?: string): WorkspaceDocumentProfile` and `normalizeDocumentProfile(raw: unknown, brandName?: string): WorkspaceDocumentProfile` (guarantees safe fallback `blocks[]` order if older/partial JSON is loaded).
- Default block orders:
  - **`quotation`:** `header` (on) → `bill_to` (on) → `custom_fields` (on) → `line_items` (on) → `totals` (on) → `terms` (on) → `signature` (on) → `bank_details` (off) → `paid_stamp` (off).
  - **`invoice`:** `header` (on) → `bill_to` (on) → `custom_fields` (on) → `line_items` (on) → `totals` (on) → `bank_details` (on) → `terms` (on) → `signature` (off) → `paid_stamp` (off).
  - **`receipt`:** `header` (on) → `bill_to` (on) → `custom_fields` (on) → `line_items` (on) → `totals` (on) → `paid_stamp` (on) → `terms` (on) → `bank_details` (off) → `signature` (off).
- Provide `applyDetectedTemplate(current: WorkspaceDocumentProfile, kind: BrandedDocKind, detected: ExtractedCompanyProfile): WorkspaceDocumentProfile` that maps `accentColor`, `headerStyle`, `terms`, `companyName`/`address`/`phone`/`email`/`bankName`/`accountName`/`accountNumber`/`fpsId`, reorders `blocks[]` to match `detectedBlocks` (preserving any missing built-in blocks as hidden at the end + keeping user `custom_text` blocks), and merges `suggestedCustomFields`.

### 3.3 `src/lib/localData.ts` & `src/context/AuthContext.tsx`
- Add `DOCUMENT_PROFILE_KEY` in `src/lib/localData.ts`.
- Select `document_profile` in `AuthContext.tsx` `WorkspaceRow`, expose `documentProfile: WorkspaceDocumentProfile` and `updateDocumentProfile(profile: WorkspaceDocumentProfile): Promise<string | null>` (Supabase `workspaces.document_profile` / local `localStorage`; resets cleanly on sign-out).
- Do NOT break existing `updateWorkspaceSettings` (`brand_name`, `stores`).

---

## 4. Shared A4 Block-Driven Renderer (`src/components/shared/BrandedDocumentSheet.tsx` & `BrandedDocumentModal.tsx`)

### 4.1 Print CSS (`src/index.css`)
Clean `@media print` rules:
- Hide dashboard chrome, sidebar, header, modal backdrops, and `.print-hidden` elements.
- Render `.branded-a4-print-root` cleanly at `width: 210mm; min-height: 297mm; padding: 14mm;` with white background, crisp dark typography, HK Traditional Chinese font stack (`"Noto Sans TC", "PingFang HK", "Microsoft JhengHei", system-ui, sans-serif`), `print-color-adjust: exact; -webkit-print-color-adjust: exact;`, zero clipping/shadows.

### 4.2 `BrandedDocumentSheet.tsx`
Pure presentational renderer that **iterates `template.blocks.filter((b) => b.visible)` in exact array order**, styled with `profile.accentColor || "#0f172a"` and `template.headerStyle`:
- **`header`:** Supports `"split"` (logo + company left, title + ref/dates right), `"centered"` (logo + company + title centered above divider), and `"banner"` (full-width `accentColor` bar with white text + crisp ref strip).
- **`bill_to`:** Client Name, Primary Contact Person (phone/email), Address.
- **`custom_fields`:** Clean 2-column hairline grid of all non-empty `{ label, value }` fields.
- **`line_items`:** `Description`, `Qty`, `Unit Price (HKD)`, `Amount (HKD)` (`tabular-nums`, header tinted with `accentColor`). **ZERO Cost / Margin columns ever rendered.**
- **`totals`:** Highlighted `TOTAL HK$` (`tabular-nums`).
- **`bank_details`:** Bank Name, Account Name, Account Number, FPS ID.
- **`paid_stamp`:** Rotated **`PAID / 已付款`** stamp with paid date if present.
- **`terms`:** Verbatim `template.terms` (preserving line breaks) + `noteLine`.
- **`signature`:** Client Acceptance (`Name / Title / Signature / Date`) + optional Company Chop (`chopDataUrl`).
- **`custom_text`:** User-added heading (`block.label`) + body text (`block.content`, preserving line breaks).

### 4.3 `BrandedDocumentModal.tsx`
Opened via **`PDF / Print`** on any Client Invoice / Receipt (`SettlementsPage` or `EntityDetailDrawer`):
- Auto-selects `receipt` when `settlement.status === "paid"`, else `invoice`.
- Allows switching between `Invoice` and `Receipt`, and editing **per-document Custom Field values** inline before printing.
- Actions (`.print-hidden`): `Print / Save A4 PDF` (`window.print()`), `Send via WhatsApp` (`wa.me` with pre-filled HK summary + Bank/FPS), and `Edit Template` → `/settings`.

---

## 5. Settings Studio (`src/components/settings/DocumentTemplateCard.tsx` → `src/pages/SettingsPage.tsx`)

Mount **`DocumentTemplateCard`** (`id="document-templates"`) in `SettingsPage.tsx`.

1. **Auto-Generate from Old Document (Drop Zone):**
   - Drag & drop 1 PDF/JPG/PNG/WebP (max 5 MB) → calls `parseBusinessDocs([file], activeWorkspaceId)` → runs `applyDetectedTemplate(...)` for the currently active template tab (`Quotation` / `Invoice` / `Receipt`) → auto-fills company details, bank/FPS, **`accentColor`**, **`headerStyle`**, **verbatim Terms**, **block order**, and **suggested Custom Fields**!
   - Show a clear banner listing what was auto-generated (e.g. `"Auto-generated from Migather.pdf: accent color, header style, 7 blocks ordered, terms & 2 custom fields — review and click Save Template."`).
2. **Branding, Accent Color & Logo / Chop:**
   - Company Name, BR No., Address, Phone, Email, Website, Bank Name, Account Name, Account Number, FPS ID.
   - **Accent Color** picker (`<input type="color">` + hex text input + 4 quick swatches: Obsidian `#0f172a`, Action Blue `#0066cc`, Forest `#065f46`, Slate `#475569`).
   - **Logo Uploader** & **Company Chop Uploader** (canvas resized to max `420px`, **<= 60 KB** data URL, with Remove button).
3. **3-Tab Template Editor (`Quotation` | `Invoice` | `Receipt`):**
   - Title (bilingual EN + ZH-HK), Ref Prefix (`QM25-`, `INV-`, `REC-`), Note Line, Header Style selector (`Split` / `Centered` / `Banner`), Terms textarea.
   - **Drag-and-Drop Block Builder** (native HTML5 Drag & Drop — **zero new packages**):
     - Each block card is `draggable` with a `GripVertical` handle, drag-over blue drop indicator line, `onDrop` reorder updating `blocks[]` immediately (live preview updates in real time!).
     - **Move Up / Move Down** chevron buttons for touch/mobile accessibility.
     - **Show / Hide** eye/checkbox toggle on every block.
     - Editable `label` and `content` (textarea) for `custom_text` blocks, plus **Delete** button (only on `custom_text` blocks).
     - **`+ Add Custom Text Block`** button.
     - **`+ Add Custom Field`** editor (`Label` + `Default Value` + Delete button) right inside/below the `custom_fields` block.
4. **Live A4 Preview:**
   - Desktop: sticky right-hand scaled `BrandedDocumentSheet` preview reflecting every drag/drop, color, header style, custom field, and toggle immediately.
   - Mobile (`390px`): `Edit / Preview A4` toggle with zero horizontal overflow.
5. **Save Button:** Calls `updateDocumentProfile(...)` (owner/admin writable in Supabase mode; read-only notice for `member`).

---

## 6. Wiring into Commerce, Settlements & Client Drawer

1. **`src/components/commerce/OrderPreviewModal.tsx`:**
   - 2-pill switch: **`Client A4 Document`** (default, renders `BrandedDocumentSheet` with `documentProfile.templates.quotation`, inline editable per-doc Custom Fields, `Print / Save A4 PDF`, `Send via WhatsApp`, `Edit Template` → `/settings`) vs **`Internal Margin View`** (marked `.print-hidden` so printing never leaks Cost/Margin).
2. **`src/components/commerce/NewQuotationDialog.tsx`:**
   - Accept optional `initialClientId?: string` and optional `Reference No.` pre-filled from `documentProfile.templates.quotation.prefix`.
3. **`src/components/crm/EntityDetailDrawer.tsx` (Clients):**
   - Add **`+ New Quotation`** button opening `NewQuotationDialog` with `initialClientId={live.id}`.
   - Add **`PDF / Print`** button on each row in `Invoices & Settlements` opening `BrandedDocumentModal`.
4. **`src/pages/SettlementsPage.tsx`:** Add **`PDF`** action on `client_invoice` rows + **`Templates`** header link → `/settings`.
5. **`src/pages/CommercePage.tsx`:** Add **`Templates`** header link → `/settings`.

---

## 7. Hard Boundaries & Verification Gates

- **DO NOT** touch `supabase/migrations/0001–0007`, existing Edge Functions (`public-*`, `enrich-kol-profile`), `src/pages/public/*`, `src/components/public/*`, `PublicLayout.tsx`, `package.json`, `AGENTS.md`, or `.env.local`.
- **Zero** new npm packages (native HTML5 Drag & Drop only — no `dnd-kit`, `react-beautiful-dnd`, `jspdf`, `html2canvas`).
- **Zero** `service_role` in `src/`; **Zero** `auth.role()` in SQL; **Zero** statutory HK **MPF / 418 / 713 / IR56B**.
- **Zero** Cost or Margin printed on client-facing A4 PDFs.
- **Do NOT commit or push** — leave working tree for Lead verification (`驗收`).
- **Run & report:**
  1. `npm run lint` → Exit `0`
  2. `npm run lint:functions` → Exit `0`
  3. `npm run build` → Exit `0` (`dist/index.html` references `/KOL-Dashboard/`)
  4. `grep -rn "service_role" src/` → `0` hits
  5. `grep -rn "auth.role(" supabase/migrations/` → `0` hits
  6. Public route isolation verified
  7. `390px` mobile overflow check on `/settings`, `BrandedDocumentModal`, `OrderPreviewModal`
  8. Exact modified/created file list + confirmation that `workspaces` RLS allows `owner`/`admin` updates to `document_profile`.
