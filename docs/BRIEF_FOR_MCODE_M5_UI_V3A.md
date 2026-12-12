# Engineering Brief for `mcode` — Milestone 5c / `UI v3A — Boss Control`

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**UI Iteration Name:** **`UI v3A — Boss Control`**  
**Stop Condition:** Run `npm run lint`, `npm run lint:functions`, and `npm run build`, verify all exit with code **0**, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective & Approved Scope (`UI v3A`)

Implement Phase 1 of the approved Boss POV upgrade (**Slides 1, 2, 4, 5**):
1. **Slide 1 — Approval Preview & "Ask a Question":** Boss can preview the underlying invoice/contract before approving, or send a settlement back to a colleague/department (`needs_info`) with a reason (*Renegotiate final price* / *Extra supporting document required*).
2. **Slide 2 — Overdue Disputes & AI Payment-Term Penalty Alerts:** Boss can flag an overdue/locked invoice as **`Disputed`** with an assigned follow-up owner (pausing WhatsApp chase), and see AI payment-term penalty warnings with a 1-click **"Draft Penalty Adjustment"** action (AI drafts only — Boss approves; never auto-mutates ledger).
3. **Slide 4 — Commerce Preview, Consequence Dialog, 2-Tier Undo & Multi-SKU Display:**
   - Preview quotation/invoice modal.
   - Mandatory **Consequence Confirmation Dialog** before `Confirm SO` or `Issue Locked Invoice` (showing exact warehouse + SKU stock changes and undo rules).
   - **2-Tier Undo:** Before Xero push → 1-click **Revert to Draft** (automatically restores deducted warehouse stock); After Xero push (`synced_to_xero`/`paid`) → cannot delete/revert, offer 1-click **Issue Credit Note** counter-entry instead.
   - Replace confusing bare `Units` count with **`X SKUs · Y pcs`** and expandable/inline SKU breakdown.
4. **Slide 5 — Settlements Long-List Sorting, Compact Table & Grouping:**
   - Add `Sort by` dropdown, `Cards | Compact Table` view toggle, and `Group by` selector to `SettlementsPage.tsx`.

**CRITICAL BOUNDARY:** Keep `supabase/`, Edge Functions, and `#/c/:slug` (`PublicLayout` / `PublicCampaignPage`) completely untouched and isolated. Zero MPF / 418 / 713 / IR56B payroll calculation. Zero new npm dependencies.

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
     export const UI_VERSION = { id: "UI v3A", codename: "Boss Control" } as const;
     ```
2. **`docs/UI_ITERATIONS.md`:**
   - Record founder's Boss POV feedback on `UI v2 — Ramp Clarity`.
   - Add a new row for **`UI v3A — Boss Control`** with `Founder notes: _(pending review)_`.

---

### B. Part 1 — Types, Rules, Seed Data & Contexts

1. **`src/types/index.ts`:**
   - Extend `SettlementStatus`:
     ```ts
     export type SettlementStatus =
       | "draft"
       | "needs_info"
       | "approved"
       | "locked"
       | "synced_to_xero"
       | "paid";
     ```
   - Add supporting interfaces and optional fields on `SettlementRecord`:
     ```ts
     export type ReviewQuestionReason =
       | "renegotiate_price"
       | "supporting_doc"
       | "other";

     export interface SettlementReviewQuestion {
       assignee: string;
       reason: ReviewQuestionReason;
       note: string;
       askedAt: string; // ISO
       resolvedAt?: string; // ISO
     }

     export interface SettlementDispute {
       isDisputed: boolean;
       reason: string;
       owner: string;
       flaggedAt: string; // ISO
       resolvedAt?: string; // ISO
     }

     export interface SettlementPenaltyRisk {
       detected: boolean;
       suggestedFeeHkd: number;
       summary: string;
     }

     export interface SettlementDocumentPreview {
       refCode: string;
       title: string;
       lineSummary: string;
       terms?: string;
       externalUrl?: string;
     }
     ```
   - Add optional properties to `SettlementRecord`:
     - `reviewQuestion?: SettlementReviewQuestion;`
     - `dispute?: SettlementDispute;`
     - `paymentTerms?: string;`
     - `penaltyRisk?: SettlementPenaltyRisk;`
     - `documentPreview?: SettlementDocumentPreview;`
     - `creditNoteOf?: string;`

2. **`src/components/shared/SettlementStatusBadge.tsx`:**
   - Add `"needs_info"` style (`"bg-orange-100 text-orange-700 border-orange-200"`) and label (`"Needs Info"`).

3. **`src/utils/settlementRules.ts` & `src/utils/cashflow.ts`:**
   - Update `isLockedStatus(status)` to stay `true` only for `"locked" | "synced_to_xero" | "paid"` (`"needs_info"` remains editable like `"draft"`).
   - In `cashflow.ts`, add helper `isChasePaused(record)` returning `record.dispute?.isDisputed === true` so disputed items are clearly flagged and excluded from default WhatsApp chase prompts.

4. **`src/data/seedSettlements.ts`:**
   - Enrich existing seed records with realistic `paymentTerms`, `documentPreview`, and at least one overdue/locked record carrying `penaltyRisk: { detected: true, suggestedFeeHkd: ..., summary: ... }` (plus one overdue `client_invoice` or `supplier_bill` example) so the Boss can test Preview, Ask a Question, Dispute, and Penalty Draft immediately on day one.

5. **`src/context/SettlementsContext.tsx`:**
   - Expose new actions:
     - `requestSettlementReview(id, input: { assignee: string; reason: ReviewQuestionReason; note: string })`: transitions `"draft" → "needs_info"`, sets `reviewQuestion`.
     - `resubmitSettlementForApproval(id)`: transitions `"needs_info" → "draft"`, stamps `reviewQuestion.resolvedAt`.
     - `flagDispute(id, input: { reason: string; owner: string })` & `resolveDispute(id)`: sets/clears `dispute` on active settlements.
     - `draftPenaltyAdjustment(sourceId)`: reads `source.penaltyRisk` (only if `detected && suggestedFeeHkd > 0`), creates a new `"draft"` settlement linked via `referenceId: source.id` describing the late-fee adjustment (Boss must approve it — never auto-mutates `source.amountHkd`).
     - `revertSettlementDraftBeforeXero(id)`: ONLY when `status === "approved" || status === "locked"` (NEVER `"synced_to_xero"` or `"paid"`), resets back to `"draft"` and clears `approvedAt`/`approvedBy`/`lockedAt` (used by Commerce revert before Xero).
     - `createCreditNoteFromSettlement(sourceId)`: for `"synced_to_xero"` / `"paid"` records, creates a new `"draft"` counter-entry (`direction` inverted from source, `creditNoteOf: source.id`, `description: "Credit Note for " + source.id`).

---

### C. Part 2 — Slides 1 & 2 UI (`BossActionCenter`, Preview, Ask a Question, Dispute)

1. **`[NEW] src/components/settlements/DocumentPreviewDrawer.tsx`:**
   - Slide-over drawer showing:
     - Settlement ID, counterparty, category, status badge, amount (`tabular-nums`), due date, `paymentTerms`.
     - `documentPreview` details (`refCode`, `title`, `lineSummary`, external link if provided) + fallback summary from `description` / `notes` if no `documentPreview` is attached.
     - If `penaltyRisk?.detected`: amber warning card explaining the payment-term penalty risk + 1-click **"Draft Penalty Adjustment"** button (calls `draftPenaltyAdjustment` and closes/confirms).
     - If `dispute?.isDisputed`: rose dispute card showing reason, owner, and **"Resolve Dispute"** button.
     - If `reviewQuestion`: orange callout showing who was asked, reason, and **"Mark Resolved → Back to Draft"** button.

2. **`[NEW] src/components/settlements/AskQuestionDialog.tsx`:**
   - Modal triggered by **"Ask a Question"** on any `draft` settlement.
   - Fields: Assignee / Department (select or quick chips from active CRM Staff + `"Sales"`, `"Procurement"`, `"Marketing"`, `"Finance"`), Reason (`"renegotiate_price"` → *"Renegotiate final price"*, `"supporting_doc"` → *"Extra supporting document required"*, `"other"` → *"Other clarification"*), and Note textarea.
   - Calls `requestSettlementReview`.

3. **`[NEW] src/components/settlements/DisputeDialog.tsx`:**
   - Modal triggered by **"Flag Dispute"** on overdue or locked/synced settlements.
   - Fields: Follow-up Owner (select from CRM Staff or text) + Dispute Reason (e.g., damaged goods, quantity mismatch, price disagreement).
   - Calls `flagDispute`.

4. **`src/components/overview/BossActionCenter.tsx`:**
   - **Waiting for your approval:**
     - Add **`Preview`** button (opens `DocumentPreviewDrawer`) and **`Ask a Question`** button (opens `AskQuestionDialog`) next to **`Approve`**.
     - Also display a compact **`Needs Info (Waiting Reply)`** sub-list/pill when any records are in `needs_info`, showing assignee + reason + **"Mark Resolved"** action.
   - **Overdue AR / AP:**
     - Show `Disputed` badge + follow-up owner if disputed (hiding/disabling `WhatsApp Chase` with `"Paused (Disputed)"` label).
     - Show AI penalty-risk badge (`Penalty Risk`) if `penaltyRisk?.detected`, opening `DocumentPreviewDrawer` on click.
     - Add **`Flag Dispute`** action alongside `WhatsApp Chase`.

---

### D. Part 3 — Slide 4 Commerce Preview, Consequence Dialog, 2-Tier Undo & Multi-SKU

1. **`src/utils/commerceRules.ts` & `src/context/CommerceContext.tsx`:**
   - Add pure helper `restoreStockDeduction(products, warehouseId, items)` (symmetric inverse of `applyStockDeduction`, adding deducted quantities back per SKU).
   - Add `revertOrderToDraft(orderId): { ok: true } | { ok: false; reason: string }` to `CommerceContext`:
     - Look up linked settlement if `order.settlementId` exists.
     - If linked settlement is `"synced_to_xero"` or `"paid"`, return `{ ok: false, reason: "Already synced to Xero — issue a Credit Note instead." }`.
     - Otherwise: if `order.stockDeducted`, call `restoreStockDeduction` and persist `products`; if linked settlement is `"approved"` or `"locked"`, call `revertSettlementDraftBeforeXero(order.settlementId)` (or keep reference clean); set order `status: "draft"`, `stockDeducted: false`, and persist.
   - Add `issueCreditNoteForOrder(orderId): SettlementRecord | null` to `CommerceContext`:
     - Calls `createCreditNoteFromSettlement(order.settlementId)` when the order's invoice is `"synced_to_xero"` or `"paid"`.

2. **`[NEW] src/components/commerce/OrderPreviewModal.tsx`:**
   - Clean commercial Quotation / Invoice preview modal displaying Order ID, type (`Quotation` / `Sales Order`), client name, fulfillment warehouse, itemized SKU table (SKU, Item Name, Qty, Unit Price `tabular-nums`, Line Total, Margin %), total HK\$, and linked Settlement / Xero reference if invoiced. Includes a clean `Print / Save PDF` button (`window.print()`).

3. **`[NEW] src/components/commerce/ConfirmConsequenceDialog.tsx`:**
   - Reusable confirmation modal shown **before** executing `Confirm SO (Deduct Stock)` or `Issue Locked Invoice`:
     - Clearly lists:
       - Action being taken (`Confirm Sales Order` or `Issue Locked Invoice → Finance`)
       - Exact warehouse & per-SKU stock impact (e.g., `HK-KwaiChung: SKU-A102 (-3 pcs)`)
       - Undo policy notice (*"Before pushing to Xero, you can revert to Draft and restore stock. Once synced to Xero, changes require a Credit Note."*)
     - Requires explicit click on **"Confirm & Execute"** (or Cancel).

4. **`src/pages/CommercePage.tsx`:**
   - **Multi-SKU Display:** Replace the single `Units` numeric cell with **`${order.lineItems.length} SKU${order.lineItems.length === 1 ? "" : "s"} · ${totalUnits} pcs`** plus a small expandable/toggleable inline SKU list (`SKU-A102 × 3`, `SKU-B205 × 2`) so multi-SKU orders are unmistakable.
   - Wire `Preview` (`OrderPreviewModal`), `Confirm SO` (via `ConfirmConsequenceDialog`), `Issue Locked Invoice` (via `ConfirmConsequenceDialog`), and contextual **`Revert to Draft`** (when `confirmed` / `invoiced` before Xero) or **`Credit Note`** (when `synced_to_xero` / `paid`).

---

### E. Part 4 — Slide 5 Settlements Long-List Sorting, Compact Table & Grouping (`src/pages/SettlementsPage.tsx`)

1. Add toolbar controls cleanly in `SettlementsPage.tsx`:
   - **`Sort by`:** `"due_asc"` (*Due Date: Earliest*), `"amount_desc"` (*Amount: High → Low*), `"created_desc"` (*Newest First*), `"overdue_desc"` (*Most Overdue*), `"entity_asc"` (*Counterparty A–Z*).
   - **`View` toggle:** `"cards"` (`Cards`) | `"table"` (`Compact Table` — clean scannable columns: ID/Due, Counterparty, Category, Amount `tabular-nums`, Status/Flags, Actions, wrapped in `overflow-x-auto`).
   - **`Group by`:** `"none"` | `"status"` | `"category"` | `"entity"`.
2. Include `needs_info` in status filter pills, and expose **`Preview`**, **`Ask a Question`** (on `draft`), and **`Flag Dispute` / `Resolve Dispute`** cleanly in both Card and Compact Table views.

---

## 4. Verification & Handoff

Before reporting completion to `lead`, verify:
1. `npm run lint`, `npm run lint:functions`, and `npm run build` all exit with code **0**.
2. `git status --short -- supabase src/pages/public src/components/public src/components/layout/PublicLayout.tsx` is empty.
3. Zero MPF / 418 / 713 / IR56B statutory payroll calculation anywhere in `src/`.
4. `UI_VERSION` reads `UI v3A · Boss Control` and `docs/UI_ITERATIONS.md` is updated.
5. `390px` mobile layout has zero horizontal page overflow across Boss Overview, Commerce, and Settlements.
6. Report changed/created files and exact lint/build outputs.
