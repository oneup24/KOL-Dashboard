# BRIEF FOR MCODE — Milestone M10A: Drop-In AI Onboarding (`parse-business-docs` + Batch PDF/Photo Import)

- **Role Split:** You (`mcode`) = **Dev** | Antigravity = **Lead + Reviewer** | Founder = **Product Owner**
- **Mandatory Pre-Read:** Read `AGENTS.md` and `docs/PLAYBOOK.md` before writing any code.
- **Stop Condition:** Implement every section below cleanly, run all verification gates (`npm run lint`, `npm run lint:functions`, `npm run build`), run the security grep, and **STOP**. **Do NOT run `git commit` or `git push`.**
- **Zero New Dependencies:** Do NOT modify `package.json` or install npm packages (no pdf.js, no OCR packages — MiniMax/OpenRouter multimodal models read native PDF & image base64 directly!).

---

## 1. Objective (Zero-Friction Onboarding for Sole Entrepreneurs)

Most HK sole entrepreneurs have **no Excel or Google Sheet** — only a folder of old PDF/photo quotations and invoices.

Build **M10A — Drop-In AI Onboarding**: let a user drag-and-drop **1–10 existing PDF / JPG / PNG / WebP quotations or invoices**, extract structured **Clients**, **Products / SKUs**, **Invoice Drafts**, and **Company Header / Bank / FPS Profile** via multimodal AI (parsed strictly **in memory — raw PDFs are never persisted**), and import approved items with **Boss 1-Click Approval**.

---

## 2. Exact Implementation Scope

### 2.1 New Authenticated Edge Function (`supabase/functions/parse-business-docs/index.ts`)

Zero dependencies (`Deno.serve`, plain `fetch`, `AbortController` 25s timeout). Follow the exact patterns of `enrich-kol-profile/index.ts` and `ultimate-pa/index.ts`.

1. **CORS Headers:**
   ```ts
   const CORS_HEADERS: Record<string, string> = {
     "Access-Control-Allow-Origin": "*",
     "Access-Control-Allow-Methods": "POST, OPTIONS",
     "Access-Control-Allow-Headers": "authorization, content-type, apikey",
     "Access-Control-Max-Age": "86400",
   };
   ```

2. **Mandatory JWT Auth Check:**
   - Require `Authorization: Bearer <jwt>`.
   - Verify via `GET ${SUPABASE_URL}/auth/v1/user` (using `SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY`). Return `401 { ok: false, reason: "unauthorized" }` if missing or invalid.
   - Extract `userId` from `/auth/v1/user` response for optional `ai_drafts_audit` logging.

3. **Request Body Validation (`POST` JSON):**
   ```ts
   {
     workspaceId?: string;
     files: { name: string; mimeType: string; base64: string }[];
   }
   ```
   - `files` must be an array of **1–10** items.
   - Allowed `mimeType`: `"application/pdf"`, `"image/jpeg"`, `"image/png"`, `"image/webp"`.
   - Reject missing/empty `base64` or decoded size `> 5 * 1024 * 1024` bytes (`Math.floor(base64.length * 0.75) > 5242880`) with `400`.
   - Strip any `data:...;base64,` prefix if present before validating/forwarding.

4. **Dual-Provider Multimodal AI Adapter:**
   - **Primary (`MINIMAX_API_KEY`):**
     - Endpoint: `${(Deno.env.get("MINIMAX_BASE_URL") || "https://api.minimax.io/anthropic").replace(/\/+$/, "")}/v1/messages`
     - Headers: `x-api-key: <MINIMAX_API_KEY>`, `anthropic-version: 2023-06-01`, `Content-Type: application/json`
     - Model: `Deno.env.get("MINIMAX_MODEL") || "MiniMax-M2.5"`
     - Build `content` blocks using native Anthropic-compatible multimodal blocks:
       - For `application/pdf`: `{ type: "document", source: { type: "base64", media_type: "application/pdf", data: cleanBase64 } }`
       - For images (`image/jpeg` | `image/png` | `image/webp`): `{ type: "image", source: { type: "base64", media_type: mimeType, data: cleanBase64 } }`
       - Plus a `{ type: "text", text: prompt }` block instructing strict JSON output only.
     - Note: MiniMax Anthropic-compatible responses may include `thinking` blocks alongside `text` blocks — extract and join `content.filter(b => b.type === "text").map(b => b.text)`.
   - **Fallback (`OPENROUTER_API_KEY`):**
     - Endpoint: `https://openrouter.ai/api/v1/chat/completions`
     - Headers: `Authorization: Bearer <OPENROUTER_API_KEY>`, `Content-Type: application/json`
     - Model: `Deno.env.get("AI_MODEL") || "google/gemini-2.5-flash"`
     - Use OpenAI-compatible `image_url` (`data:${mimeType};base64,${cleanBase64}`) and `file` (`{ filename, file_data: dataUri }`) content parts.
   - **Neither Key Configured:**
     - Return `503 { ok: false, reason: "ai_not_configured", message: "Configure MINIMAX_API_KEY (or OPENROUTER_API_KEY) in Supabase Edge Function Secrets to enable AI document parsing." }`.

5. **Strict Extraction Schema & Server-Side Validation:**
   Prompt the model to read **Hong Kong Traditional Chinese / English** quotations & invoices accurately, distinguish the **issuer (seller / our company)** from the **customer (buyer / client)**, deduplicate repeated clients & products across all uploaded documents, normalize monetary values to numeric HKD (`0` if unreadable), and return ONLY valid JSON:
   ```ts
   {
     clients: {
       name: string;
       contactPerson?: string;
       whatsapp?: string;
       email?: string;
       totalAmountHkd?: number;
       notes?: string;
     }[];
     products: {
       sku?: string;
       name: string;
       unitPriceHkd: number;
       unitCostHkd?: number;
     }[];
     invoices: {
       referenceNo?: string;
       clientName: string;
       issueDate?: string;   // YYYY-MM-DD
       dueDate?: string;     // YYYY-MM-DD
       amountHkd: number;
       likelyStatus: "paid" | "open_ar";
       description: string;
     }[];
     companyProfile?: {
       brandName?: string;
       address?: string;
       phone?: string;
       email?: string;
       bankName?: string;
       accountName?: string;
       accountRef?: string;
       paymentTerms?: string;
     };
   }
   ```
   - Strip markdown code fences (```` ```json ... ``` ````) and extract the JSON object safely with a `try/catch` + field-by-field sanitization (never trust raw model output!).
   - Return `200 { ok: true, provider: "minimax" | "openrouter", fileCount, data: { clients, products, invoices, companyProfile } }`.

6. **Metadata-Only Audit Log (Zero Raw PDF Storage!):**
   - If `workspaceId` is a valid UUID and `SUPABASE_SERVICE_ROLE_KEY` is present, verify the caller is an `owner` / `admin` / `member` of `workspaceId` (via `workspace_members`), then best-effort `POST` a metadata-only row to `public.ai_drafts_audit` (`source_channel: "drop_in_onboarding"`, `raw_input: "filenames: ..."`, `draft_type: "doc_onboarding"`, `draft_payload: counts only + extracted summary`, `status: "pending"`). **NEVER store base64 file content!**
   - Failures in audit logging must not fail the main parse response.

7. **Security Hygiene:**
   - Redact `MINIMAX_API_KEY`, `OPENROUTER_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `Bearer ...`, `eyJ...` inside `safeMessage(...)`.

---

### 2.2 Frontend API Service (`src/services/docImportApi.ts`)

Create a clean typed module:
- Export constants: `MAX_DROP_IN_FILES = 10`, `MAX_DROP_IN_BYTES = 5 * 1024 * 1024`, `ALLOWED_DOC_MIME_TYPES`.
- Export `ExtractedClient`, `ExtractedProduct`, `ExtractedInvoice`, `ExtractedCompanyProfile`, `ExtractedOnboardingData`, `ParseBusinessDocsResult`.
- Export `parseBusinessDocs(files: File[], workspaceId?: string | null): Promise<ParseBusinessDocsResult>`:
  - Checks `!isSupabaseConfigured || !supabase` → returns clean error (`"Connect Supabase to enable AI document parsing."`).
  - Validates file count, MIME types (with extension fallback for `.pdf`/`.jpg`/`.jpeg`/`.png`/`.webp` when browser reports empty `file.type`), and size ≤ 5 MB.
  - Encodes files to base64 via `FileReader` (strip `data:...;base64,`).
  - Gets caller JWT from `supabase.auth.getSession()`.
  - `POST ${supabaseUrl}/functions/v1/parse-business-docs` with `Authorization: Bearer ${token}`, `Content-Type: application/json`, 35s `AbortController` timeout.
  - Sanitizes & returns typed `ParseBusinessDocsResult` (clean message for `ai_not_configured`, `unauthorized`, `timeout`, etc.).

---

### 2.3 Frontend 3-Step Approval Modal (`src/components/shared/DropInOnboardingDialog.tsx`)

Follow house modal conventions (`role="dialog"`, `aria-modal="true"`, Escape-to-close, `lucide-react` icons, clean Tailwind `slate` + `#0066cc` Action Blue palette, mobile-safe at `390px`):

- **Step 1 — Drop PDFs / Photos:**
  - Drag-and-drop zone + hidden `<input type="file" multiple accept=".pdf,image/jpeg,image/png,image/webp">` button.
  - Selected files list with size pills & remove button (up to 10 files, max 5 MB each).
  - Clear privacy banner: *"Parsed in memory only — raw PDFs and photos are never stored in LegionOne."*
  - Primary button: **"Extract with AI"** (`Sparkles` icon).
- **Step 2 — Reading Progress:**
  - Clean spinner state: `"AI is reading X document(s) — usually takes 5–15 seconds…"`.
  - On error (`ai_not_configured`, invalid JSON, etc.): crisp inline error card with **"Back to Files"** button.
- **Step 3 — Boss 1-Click Approval Review:**
  - Summary header: `"Found X clients · Y products · Z invoice drafts"` (+ small subtle banner if `companyProfile.brandName` or bank/FPS was spotted: *"Issuer profile detected — ready for M10B PDF templates"*).
  - 3 clean tabs: **`Clients`** | **`Products / SKUs`** | **`Invoice Drafts`**.
  - Duplicate policy toggle (`Skip existing` vs `Update existing`) matching Clients by lowercase `name`, Products by lowercase `sku` or `name`, and Invoices by `referenceNo` / `description`.
  - Per-row **checkbox** (all new items pre-checked; existing duplicates clearly badged **`Existing`**), plus inline edit for `name` / `unitPriceHkd` / `amountHkd` / `likelyStatus`.
  - Primary **"Confirm & Import Selected"** button executing:
    - Selected **Clients** → `addEntity` / `updateEntity` (`useCrmEntities`, setting `historicalAmountHkd` ONLY if user chose to import baseline without duplicate double-counting — clearly label checkbox or only use invoice drafts when creating `SettlementRecord`s!).
    - Selected **Products** → `addProduct` / `updateProduct` (`useCommerce`, default `unitCostHkd: 0`, `reorderThreshold: 5`, `warehouseId: "HK-Main"` or existing warehouse if known).
    - Selected **Invoice Drafts** → `createSettlementDraft` (or `addSettlement` in `useSettlements` — check exact `SettlementsContext` method name!) strictly as **`status: "draft"`**, `category: "client_invoice"`, `direction: "in"` so **nothing bypasses Boss Approval or pushes straight to Xero**.
  - Shows final summary toast/card (`"Imported X clients, Y products, Z invoice drafts."`) with a **Done** button.

*(Double-check `SettlementsContext.tsx` and `CommerceContext.tsx` exact action signatures before wiring so TypeScript `strict` passes cleanly!)*

---

### 2.4 Wire Entry Buttons

1. **`src/components/overview/BossActionCenter.tsx`:**
   - Add a sleek secondary CTA button **`Drop PDF / Photo to Onboard`** (visible in the `Current Campaigns` header OR subtle onboarding bar when workspace has few clients/settlements) opening `<DropInOnboardingDialog />`.
2. **`src/components/crm/EntityDirectory.tsx`:**
   - When `type === "client"`, add **`Import PDF / Photo`** button beside `Import Excel / CSV` opening `<DropInOnboardingDialog />`.
3. **`src/pages/CommercePage.tsx`:**
   - Add **`Import PDF / Photo`** button in header `actions` opening `<DropInOnboardingDialog />`.

---

## 3. Hard Boundaries & Out of Scope

- **Untouched Files / Directories (MUST NOT MODIFY):**
  - `supabase/migrations/*` (zero schema changes in M10A!)
  - All existing `supabase/functions/*` (`public-*`, `xero-*`, `ultimate-pa`, `enrich-kol-profile`)
  - `src/pages/public/*`
  - `src/components/shared/SmartImportDialog.tsx`, `src/utils/csvImport.ts`
  - `package.json`, `AGENTS.md`, `.env.local`
- **Out of Scope for M10A:**
  - `M10B` branded quotation/invoice A4 PDF generator & `workspaces.document_profile` (`0007`).
  - Phonebook `.vcf` import / WhatsApp / WeChat chat intake.
  - Google Drive / OneDrive OAuth sync.
  - No `git commit`, `git tag`, or `git push`.

---

## 4. Mandatory Gates & Verification Report

Before stopping, run and report actual exit codes and outputs for:
1. `npm run lint` (`0` errors)
2. `npm run lint:functions` (`0` errors — verifies `parse-business-docs/index.ts`!)
3. `npm run build` (`0` errors, `dist/index.html` references `/KOL-Dashboard/`)
4. Security grep: `grep -rn "service_role" src/` → 0 matches.
5. Report exact changed/created files (`git status --short`), diff stats, and open items per `AGENTS.md`.
