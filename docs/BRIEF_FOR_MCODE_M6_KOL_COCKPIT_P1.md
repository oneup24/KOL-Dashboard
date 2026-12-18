# BRIEF FOR MCODE — Milestone M6: KOL Cockpit Phase 1 (`Outreach & Ops Add-on`)

- **Role Split:** You (`mcode`) = **Dev** | Antigravity = **Lead + Reviewer** | Founder = **Product Owner**
- **Mandatory Pre-Read:** Read `AGENTS.md` and `docs/PLAYBOOK.md` before writing a single line of code.
- **Stop Condition:** Implement everything cleanly, run all 3 gates (`npm run lint`, `npm run lint:functions`, `npm run build`), verify the checks listed in Section 4, and **STOP**. **Do NOT run `git commit` or `git push`.**
- **Zero New Dependencies:** Do NOT modify `package.json` or install npm packages.

---

## 1. Objective & Real-World Pilot #0 Context

The founder will immediately use **M6 (KOL Cockpit Phase 1)** on live **retainer KOL campaigns (Pilot #0)** without any external scraping or paid API (`$0` external API cost).

Add a **KOL Cockpit** strictly as an add-on inside the existing **KOL CRM (`/crm/kols`)** and **KOL Campaigns (`/campaigns/kol`, `/campaigns/:id`)** modules — never cluttering non-KOL modules (`Clients`, `Suppliers`, `Staff`, `Commerce`, `Settlements`).

**Core UX Goal:** Keep ~70% of KOL management inside LegionOne by:
1. **Eliminating Notepad copy-paste:** Auto-generating campaign outreach templates (`Paid KOL` vs `Seeding KOC`), confirmation + logistics templates, and user-customizable templates with 1-click Copy / WhatsApp / Social DM launch.
2. **Eliminating DM address transcription:** Generating a per-participant `Campaign × KOL` Magic Link (`#/confirm/:token`) so confirmed KOLs choose **Courier Delivery** or **Store Pickup** once, syncing straight into campaign ops and CRM pre-fill.
3. **URL / `@handle` Quick-Add + Private CRM Ops:** Pasting any IG/Facebook/Threads/YouTube link or `@handle` into `/crm/kols` with Cache-First duplicate protection, Custom Lists, and internal Reliability tracking.

**Reuse Rule:** Evolve the existing `MessageTemplatesProvider`, `src/data/messageTemplates.ts`, `MessageTemplatesDialog.tsx`, `ApplicationMessagePanel.tsx`, `AddKolDialog.tsx`, and `PublicLayout` — **do NOT build a second template system or a second public layout**.

---

## 2. Exact Implementation Scope

### 2.1 Domain Types & Helpers (`src/types/index.ts`, `src/components/shared/workflow.ts`, `src/components/shared/PlatformBadge.tsx`, `src/components/kols/KolFilters.tsx`)

1. **`Platform` Expansion (`src/types/index.ts`):**
   - Update `Platform`:
     ```ts
     export type Platform =
       | "Instagram"
       | "Facebook"
       | "Threads"
       | "YouTube"
       | "TikTok"
       | "Xiaohongshu";
     ```
   - Update every `Record<Platform, ...>` and switch/array across the codebase so `strict` TypeScript compiles cleanly:
     - `src/components/shared/PlatformBadge.tsx` (`Facebook` blue style, `Threads` neutral zinc/slate style).
     - `src/components/kols/KolFilters.tsx` (`ALL_PLATFORMS` to include `"Facebook"` and `"Threads"`).
     - `src/components/kols/AddKolDialog.tsx` (`platformOptions` to include `"Facebook"` and `"Threads"`).
     - `src/components/shared/workflow.ts` (`platformFromUrl` — detect `facebook.com` / `fb.com` → `"Facebook"` and `threads.net` / `threads.com` → `"Threads"`).
   - Check `src/components/public/CampaignBrief.tsx`, `src/components/reports/ReportCampaignTable.tsx`, and any other `Platform` consumers so none break.

2. **Optional CRM Extensions on `Kol` (`src/types/index.ts`):**
   ```ts
   export interface KolReliability {
     onTimeCount: number;
     lateCount: number;
     avgRevisions: number;
   }
   ```
   Add optional fields to `Kol` (and matching `NewKolInput` in `src/context/KolContext.tsx`):
   - `profileUrl?: string`
   - `shippingAddress?: string`
   - `lists?: string[]` (e.g. `["Retainer", "Paid KOL"]`)
   - `lastSyncedAt?: string` (ISO timestamp, used later for Cache-First Phase 2)
   - `reliability?: KolReliability`

3. **Outreach Scopes & Magic Confirmation Fields (`src/types/index.ts`):**
   - Extend `MessageScope`:
     ```ts
     export type MessageScope =
       | "sales_prepare"
       | "kol_invite_paid"
       | "kol_invite_seeding"
       | "kol_confirm_logistics"
       | "kol_approved"
       | "kol_pickup"
       | "kol_brief"
       | "kol_denied"
       | "kol_reminder";
     ```
   - Extend `Application` with optional fields:
     - `confirmToken?: string`
     - `outreachTier?: "paid" | "seeding"`
     - `fulfillmentMethod?: "courier" | "store_pickup"`
     - `shippingRecipient?: string`
     - `shippingPhone?: string`
     - `shippingAddress?: string`
     - `pickupPreferredDate?: string` (ISO date)
     - `confirmedAt?: string` (ISO timestamp)
     - `termsAcceptedAt?: string` (ISO timestamp)

---

### 2.2 Pillar A — URL / `@handle` Quick-Add KOL & Private CRM Ops

Target files: `src/utils/kolUrl.ts` (new pure helper), `src/components/kols/AddKolDialog.tsx`, `src/pages/KolsPage.tsx`, `src/components/kols/KolFilters.tsx`, `src/components/kols/KolCard.tsx`, `src/components/kols/KolProfileDialog.tsx`, `src/context/KolContext.tsx`.

1. **URL / `@handle` Parser Helper (`src/utils/kolUrl.ts`):**
   - Create `parseKolSourceInput(raw: string): { platform: Platform | null; handle: string; profileUrl?: string }`:
     - Handles full URLs (`https://www.instagram.com/nataliepang720/`, `https://www.threads.net/@alan`, `https://www.youtube.com/@ewcouple`, `https://www.facebook.com/page.name`, `https://tiktok.com/@user`, `https://www.xiaohongshu.com/user/profile/...`) as well as bare `@handle` or `handle`.
     - Strips query strings (`?igsh=...`), trailing slashes, and leading `@`, returning lowercase normalized `handle` via `normaliseHandle` from `@/data/seedKols` when appropriate.
     - Export `socialProfileUrl(platform: Platform, handle: string, explicitUrl?: string): string` so the UI always has a valid external link to open.

2. **Upgrade `AddKolDialog.tsx` into Cache-First Quick-Add + Optional Campaign Assign:**
   - Top input: **"Paste Profile URL or `@handle`"** — `onChange` auto-populates `platform`, `handle`, and `profileUrl` immediately.
   - **Cache-First Duplicate Guard:** As soon as the parsed `handle` matches an existing `kol` via `findByHandle(handle)` (case-insensitive), display a clear amber banner inside the dialog (*"Already in CRM: <Name> (@<handle>)"*) with an **"Open Existing Profile"** button (`onOpenExisting(existingKol)`) and disable duplicate creation unless handle is changed.
   - Include clean optional inputs for: `lists` (quick chips for `"Retainer"`, `"Paid KOL"`, `"Seeding KOC"` + custom comma-separated/input tag), `rateCard`, `whatsapp`, `email`, `shippingAddress`, and an **"Also invite to Campaign"** `<select>` dropdown (`None` or any active/planning campaign from `useCampaigns()`, plus `outreachTier`: `"paid" | "seeding"` when a campaign is selected).
   - If a campaign is chosen on submit, call `inviteKolToCampaign` (Section 2.3) immediately after `addKol` succeeds.

3. **Custom Lists, Filter Chips & Reliability Ops (`/crm/kols`):**
   - In `KolsPage.tsx` & `KolFilters.tsx`: add a horizontal row of **List Filter Chips** (`All` + distinct sorted values from `kol.lists ?? []`) alongside existing Platform / Niche / Tier filters.
   - In `KolCard.tsx`:
     - If `kol.lists?.length`, render subtle slate/blue pills for up to 2–3 lists.
     - If `kol.reliability` has `(onTimeCount + lateCount) > 0`, show a compact indicator (e.g. `92% on-time · 0.5 rev`) right next to rating/stats; add a 1-click external profile link icon (`socialProfileUrl`) on the card.
   - In `KolProfileDialog.tsx`:
     - Allow viewing & editing `lists`, `profileUrl`, `shippingAddress`, and manual `reliability` counters (`+1 On-Time`, `+1 Late`, `avgRevisions`) using `updateKol` so founder can score retainer KOL performance after every campaign.

---

### 2.3 Pillar B — Campaign "No-More-Notepad" Template Engine & CRM Invite

Target files: `src/data/messageTemplates.ts`, `src/components/shared/MessageTemplatesProvider.tsx`, `src/components/applications/MessageTemplatesDialog.tsx`, `src/components/applications/ApplicationMessagePanel.tsx`, `src/components/shared/workflow.ts`, `src/context/ApplicationsContext.tsx`, `src/pages/CampaignDetailPage.tsx`, `src/components/campaigns/InviteKolDialog.tsx` (new).

1. **Neutralize Legacy Branding & Add Cockpit Scopes (`src/data/messageTemplates.ts`, `src/components/shared/workflow.ts`):**
   - Replace hardcoded `"FX Creations"` strings in `seedMessageTemplates` and `stageNote` with neutral wording (`{{manager_name}}` / `"our brand"`).
   - Add 3 new default templates in `seedMessageTemplates`:
     - `TPL-KOL-INVITE-PAID` (`scope: "kol_invite_paid"`, `isDefault: true`): Paid KOL invitation mentioning `{{kol_name}}`, `{{campaign_name}}`, `{{product_name}}`, `{{deliverables}}`, `{{fee}}`, `{{post_start}}` → `{{post_end}}`.
     - `TPL-KOL-INVITE-SEEDING` (`scope: "kol_invite_seeding"`, `isDefault: true`): Free KOC / Seeding invitation (product gifting/exchange, no fee wording).
     - `TPL-KOL-CONFIRM-LOGISTICS` (`scope: "kol_confirm_logistics"`, `isDefault: true`): Confirmation message containing `{{confirm_link}}` asking the KOL to submit Courier Delivery address or Store Pickup selection in 30 seconds.
   - Add `{ key: "confirm_link", label: "KOL Magic Confirm Link", group: "Ops" }` to `MESSAGE_VARIABLES` and populate `confirm_link` in `buildMessageVars`:
     - Build from `application.confirmToken` using `${window.location.origin}${window.location.pathname}#/confirm/${application.confirmToken}` (fallback `""` if missing).
   - Update `scopeForStatus` in `workflow.ts` so:
     - When `status === "New"`, default to `"kol_invite_seeding"` if `application.outreachTier === "seeding"`, else `"kol_invite_paid"` (or keep optional 2nd arg `outreachTier?: "paid" | "seeding"` with backward-compatible signature!).
     - When `status === "Approved"` and `!application.confirmedAt`, map to `"kol_confirm_logistics"`.

2. **Persistent & User-Customizable Templates (`MessageTemplatesProvider.tsx`, `MessageTemplatesDialog.tsx`):**
   - Persist `templates` in `localStorage` under `"legionone_message_templates_v1"` (merge any missing new `seedMessageTemplates` IDs on load so upgraded defaults appear even if user edited old templates).
   - Add `addTemplate: (input: { name: string; scope: MessageScope; channel: MessageChannel; body: string }) => MessageTemplate` and `deleteTemplate: (id: string) => void` (only delete non-default templates).
   - Update `MessageTemplatesDialog.tsx`:
     - Update `scopeLabels` `Record<MessageScope, string>` for all 9 scopes.
     - Add `confirm_link` to `SAMPLE_VARS`.
     - Remove the stale `"no backend"` subtitle; replace with `"Templates auto-fill campaign & KOL variables and persist locally."`.
     - Add a **"+ New Template"** button & inline creation form (Name, Scope selector, Body with clickable `{{variable}}` insertion chips!) plus a delete icon on custom (`!t.isDefault`) templates.
   - In `CampaignDetailPage.tsx`: add a **"Templates"** button in `PageHeader` `actions` that opens `MessageTemplatesDialog` right from any campaign workspace.

3. **Direct CRM → Campaign Outreach (`ApplicationsContext.tsx`, `CampaignDetailPage.tsx`, `InviteKolDialog.tsx`):**
   - Add `inviteKolToCampaign({ campaignId, kolId, outreachTier, variantId? }): Application` to `ApplicationsContext`:
     - Generates unique `confirmToken` (e.g. `cfm-${...}`) and sets `outreachTier`, `status: "New"`, `pickupStoreId: campaign?.storeIds[0] ?? "fx-cwb"`, `promoCode` if configured.
     - Prevents duplicate active invite for the same `(campaignId, kolId)` — if already present (and not `"Rejected"`), returns the existing `Application` instead of duplicating.
   - Ensure `confirmToken` generation helper (`makeConfirmToken`) runs for ALL newly created applications AND lazily backfills missing `confirmToken` on initial state hydration so existing seed records also have working Magic Links.
   - Add **"Invite KOLs"** primary button in `CampaignDetailPage.tsx` `actions` opening `InviteKolDialog.tsx`: search/filter CRM KOLs (including List filter), choose `Paid KOL` vs `Free KOC / Seeding`, and add selected KOL(s) onto the campaign pipeline.

4. **"Copy & Open IG/Social" Outreach Panel (`ApplicationMessagePanel.tsx`):**
   - Add a **Stage/Scope Selector** above or beside the Template dropdown (allowing quick switching between `Invite (Paid)`, `Invite (Seeding)`, `Confirm + Magic Link`, `Pickup Ready`, `Brief`, `Reminder`, `Declined`) defaulting to `scopeForStatus(application.status, application.outreachTier)`.
   - Add **"Copy & Open Social"** button (`ExternalLink` / `Send` icon): copies rendered text to clipboard, opens `socialProfileUrl(kol.primaryPlatform, kol.handle, kol.profileUrl)` in `_blank` (`noopener`), logs channel `"copy"`, and automatically advances `status` from `"New"` → `"Reviewing"` when sending an invite (or keep existing `logMessage` + `touchLastContacted(kol.id)`).
   - Keep **"WhatsApp"** (`wa.me` with pre-filled message) and add **"Copy Magic Link"** quick button if `application.confirmToken` exists.

---

### 2.4 Pillar C — `Campaign × KOL` Participant Magic Link (`#/confirm/:token`)

Target files: `src/pages/public/PublicConfirmPage.tsx` (new), `src/App.tsx`, `src/context/ApplicationsContext.tsx`, `src/components/applications/ApplicationDetailPanel.tsx`, `src/components/campaigns/CampaignBoard.tsx`.

1. **Context Mutation (`ApplicationsContext.tsx`):**
   - Add `getByConfirmToken: (token: string) => Application | undefined`.
   - Add:
     ```ts
     export interface MagicConfirmInput {
       fulfillmentMethod: "courier" | "store_pickup";
       variantId?: string;
       shippingRecipient?: string;
       shippingPhone?: string;
       shippingAddress?: string;
       pickupStoreId?: string;
       pickupPreferredDate?: string;
     }
     ```
     and `submitMagicConfirmation: (token: string, input: MagicConfirmInput) => { ok: boolean; application?: Application; error?: string }` to `ApplicationsContextValue`:
     - Validates token exists and `termsAccepted` flow completed.
     - For `"courier"`: requires non-empty `shippingRecipient`, `shippingPhone`, `shippingAddress`; stores them on `Application` and writes back `shippingAddress` + `whatsapp` (if empty) onto the matching `Kol` via `updateKol` so future Magic Links auto-prefill.
     - For `"store_pickup"`: requires `pickupStoreId`; stores `pickupStoreId` & `pickupPreferredDate`.
     - Stamps `confirmedAt` & `termsAcceptedAt` (ISO now). If `application.status` is `"New"` or `"Reviewing"`, advances to `"Approved"` (setting `approvedAt`) — never regresses later stages (`"Product Ready"`, `"Picked Up"`, etc.).

2. **Public Confirmation Page (`src/pages/public/PublicConfirmPage.tsx` & `src/App.tsx`):**
   - Mount `<Route path="/confirm/:token" element={<PublicConfirmPage />} />` inside `<Route element={<PublicLayout />}>` in `src/App.tsx`.
   - **STRICT SECURITY & ISOLATION BOUNDARY:**
     - `PublicConfirmPage.tsx` must **NEVER** import `AuthContext`, `CrmEntitiesContext`, `SettlementsContext`, `CommerceContext`, `DashboardLayout`, or any dashboard-only state/components.
     - Public-safe data only: read `campaign` fields explicitly needed for the KOL (product name/image/description/variants, deliverables, posting dates, disclosure, allowed stores from `campaign.storeIds`, and `feeDisplayText` **ONLY** when `campaign.feeDisplayEnabled` is `true` — NEVER expose `totalBudget`, `feePerKol`, or `internalNotes`).
   - **Mobile-First UI (`390px` zero horizontal overflow):**
     - **Invalid token state:** Clean friendly error card (*"Link not found or expired — please contact your campaign coordinator"*).
     - **Active / Re-editable confirmation state:**
       - Greeting header: `Hi {kol.name}` + Campaign & Product badge.
       - Campaign Deliverables & Posting Window summary + Variant picker (when `campaign.variants.length > 0`).
       - 2-card **Fulfillment Toggle**:
         1. **Courier Delivery (`速遞寄貨`)** — pre-filled with `application.shippingRecipient ?? kol.name`, `application.shippingPhone ?? kol.whatsapp`, `application.shippingAddress ?? kol.shippingAddress`.
         2. **Store Pickup (`門市自取`)** — lists branches from `campaign.storeIds` (resolved via `findStore` / `STORES` from `@/data/stores`) showing full address & hours + optional Preferred Pickup Date.
       - 1 required checkbox: HK collaboration confirmation (deliverables commitment, posting window, HK Trade Descriptions Ordinance disclosure compliance, and anti-fraud clause).
       - Submit button → Confirmation Receipt screen (with summary & "Edit delivery details" toggle in case KOL made a typo).

3. **Ops Visibility (`ApplicationDetailPanel.tsx` & `CampaignBoard.tsx`):**
   - In `ApplicationDetailPanel.tsx`:
     - Display a **Magic Link** bar with the full `#/confirm/<token>` URL + 1-click **"Copy Link"** button + open-preview link.
     - Display a clean **"Confirmed Fulfillment"** card when `application.confirmedAt` is set (showing Courier recipient/phone/address OR Store Pickup branch/date, plus timestamp).
   - In `CampaignBoard.tsx`: show a small status pill on cards when confirmed (`Courier ✓` or `Pickup ✓`).

---

## 3. Hard Boundaries & Out of Scope

- **Untouched Directories / Files (MUST NOT MODIFY):**
  - `supabase/` (all SQL migrations and Edge Functions)
  - `src/pages/public/PublicCampaignPage.tsx` and `src/components/public/ApplicationForm.tsx`
  - `src/pages/OverviewPage.tsx`, `src/pages/SettlementsPage.tsx`, `src/pages/CommercePage.tsx`, `src/pages/CrmSectionPage.tsx`, `src/pages/SettingsPage.tsx`
  - `src/components/crm/StaffProfileDrawer.tsx`, `src/components/crm/PayslipPrintModal.tsx`, `src/components/reports/BusinessGrowthTimeline.tsx`
  - `package.json`, `AGENTS.md`
- **Out of Scope for M6 (Phase 2 — Do NOT Build Here):**
  - No Apify, YouTube Data API, or automated external scraping calls.
  - No statutory MPF / 418 / 713 / IR56B calculations.
  - No `git commit`, `git tag`, or `git push`.

---

## 4. Mandatory Gates & Verification Report

Before stopping, run and report actual exit codes and outputs for:
1. `npm run lint` (Exit Code `0`)
2. `npm run lint:functions` (Exit Code `0`)
3. `npm run build` (Exit Code `0`, verify `dist/index.html` references `/KOL-Dashboard/`)
4. **Isolation Check:** `grep -rn "AuthContext\|CrmEntitiesContext\|SettlementsContext\|CommerceContext" src/pages/public/PublicConfirmPage.tsx` → 0 matches.
5. **Browser / 390px Check (Playwright or dev preview if available):** Verify `/crm/kols` Quick Add + Lists, `/campaigns/:id` Invite KOL + Template Copy, and `#/confirm/<token>` mobile `390px` zero overflow + submission round-trip.

Report following `AGENTS.md`: **What changed (`+lines/-lines`)**, **Commands run & outputs**, **Verification results**, and **Open items / recommendations**.
