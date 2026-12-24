# Brief for `mcode` — M12A (Wave 1): Trust, Data Integrity & Brand Cleanup

**Repo:** `KOL-Dashboard`  
**Base Version:** `v0.17.1` (`e174b84`)  
**Migration:** None (pure frontend + repo delete helper — zero SQL changes, zero new npm packages)  
**Target:** Eliminate every P0 and P1 trust-breaking bug exposed by the **100-Use-Case Blind QA Audit** (Boss, HR, Sales, Marketing, Finance) so every number shown in the product is 100% real, consistent, and free of legacy demo branding.

---

## 1. P0 — Eliminate All Hardcoded Demo Data in `ReportsPage` (`B11`, `B6`, `F19`)

Audit and update:
- `src/pages/ReportsPage.tsx`
- `src/components/reports/BusinessGrowthTimeline.tsx`
- `src/components/reports/ReportCampaignTable.tsx`
- `src/components/reports/ReportChannelChart.tsx`
- `src/components/reports/ReportSummaryCards.tsx`

Requirements:
1. **ZERO hardcoded demo campaigns or baseline months** (`"Summer Glow Launch ROI 288%"`, Jul–Dec static baselines, mock channel percentages) in live mode (and prefer real empty states over fake numbers everywhere so a fresh workspace never shows invented ROI!).
2. Wire all 4 report components strictly to live contexts: `useCampaigns()`, `useApplications()`, `useSettlements()`, `useAdSpend()`, and `useKol()`.
3. When a workspace has no real records yet, render an honest, clean empty state: `"No report data yet — add campaigns, ad spend rows or settlements to populate reports."`
4. Remove confusing duplicate **Export** buttons on `ReportsPage` — keep **one** clear `Export` menu exporting the **real** live rows (`B6`).

---

## 2. P0 — Fix Campaign Counts, Progress %, Budget vs Actual & ER Sync (`B12`, `M15`, `F2`, `B7`, `S7`, Top Bug #6)

1. **Consistent Campaign Counts & Progress % (`CampaignsPage.tsx`, `CampaignDetailPage.tsx`):**
   - Compute `kolCount` (`applications.filter(a => a.campaignId === c.id).length`), `completedCount` (`status === "Completed" || status === "Content Live"`), and `progressPct` directly from `applications` — never stale/zero fields on the campaign record.
   - Ensure the header percentage on `CampaignDetailPage` matches the funnel percentage on the same screen (`M15`).
2. **Real Budget vs Actual Spend (`CampaignsPage.tsx`, `CampaignDetailPage.tsx`):**
   - Calculate campaign `actualSpend` from real `useAdSpend()` rows linked to that campaign + non-draft `kol_payout` settlements referencing that campaign (matching `campaignId` or campaign ref), so `Budget vs Actual` reflects real spend (e.g. `HK$9,000 / HK$10,000`) instead of `0%`.
3. **Boss Overview `Current Campaigns` (`BossActionCenter.tsx`, `B7`):**
   - Include `Draft` campaigns that already have **>= 1 application** (with their `Draft` status badge clearly visible), so a newly created campaign with 3 applications never falsely says `"No active or planned campaigns"`.
4. **KOL Card Engagement Rate Sync (`KolContext.tsx`, `KolCard.tsx`, `KolProfileDialog.tsx`, `S7`):**
   - Whenever a KOL has logged posts with `metrics.er`, derive and display the live average post ER on the KOL card (instead of stale `0%`).
5. **Add-KOL `"Also invite to campaign"` Dropdown (`AddKolDialog.tsx`, Top Bug #6):**
   - Include `Draft`, `Planning`, and `Active` campaigns (not only `Active`), so newly created Draft campaigns appear immediately.

---

## 3. P1 — Remove ALL Hardcoded `FX Creations` / `FX-` / `Causeway Bay` & Legacy Google Sheets Warning (`B16`, `S2`, `M12`)

Update every occurrence found in `src/`:
1. `src/components/applications/ShareCampaignDialog.tsx:80` — use `brandName` from `useAuth()` (`Hi! ${brandName || "Our team"} here — ...`), never `"FX Creations"`.
2. `src/components/campaigns/NewCampaignDialog.tsx`:
   - Hide the `"No Google Sheet is connected"` warning banner (`line 507`) completely when `isSupabaseConfigured` is `true`!
   - Replace `FX-` placeholders (`lines 680, 807, 1330`) with neutral placeholders (`BRAND-{CAMPAIGN_CODE}-{KOL}`).
3. `src/data/promoCode.ts:15` — change `DEFAULT_PROMO_CODE_TEMPLATE` from `"FX-{campaign}-{kol}"` to `"{campaign}-{kol}"` (no hardcoded `"FX-"`!).
4. `src/components/applications/MessageTemplatesDialog.tsx:13,36,37` — replace `"FX Creations"` and `"Flagship — Causeway Bay"` / Hysan Place fallbacks with workspace `brandName` and `workspaceStores[0]` (or neutral `"Your Brand"` / `"Main Store"`).
5. `src/pages/SettingsPage.tsx` — replace `"e.g. FX Creations"` placeholder with `"e.g. Your Brand Name"`.
6. **Public Pages (KEEP strict isolation — ZERO dashboard context imports!):**
   - `src/components/public/PublicHeader.tsx`
   - `src/components/public/PublicFooter.tsx`
   - `src/components/public/useCampaignMeta.ts`
   - `src/components/public/ApplicationForm.tsx`
   - `src/pages/public/PublicCampaignPage.tsx`
   - Replace hardcoded `"FX Creations"` with `campaign?.brandName` when available, falling back to neutral `"LegionOne"` (never import `AuthContext` or any dashboard context into `public/`).

---

## 4. P1 — KOL Edit & Delete + Negative Value Validation + Initials Avatars (`M19`, `M6`, `F17`, Top Bug #9)

1. **KOL Edit & Delete (`KolProfileDialog.tsx`, `KolCard.tsx`, `KolContext.tsx`, `supabaseRepo.ts`):**
   - Ensure clicking any `KolCard` opens `KolProfileDialog`.
   - Inside `KolProfileDialog`, add an **Edit Core Profile** mode (Name, Handle, Platform, Followers, Rate Card, WhatsApp, Email, Niches, Tier, Notes) AND a **Delete KOL** button with an explicit confirmation prompt (`"Delete <name>? This cannot be undone."`).
   - Add `deleteKol(id: number)` in `KolContext.tsx` (persisting deletion via `supabaseRepo.ts` in Supabase mode; updating `localStorage` in local mode).
2. **Strict Non-Negative Validation (`AddKolDialog.tsx`, `KolProfileDialog.tsx`, `NewCampaignDialog.tsx`, `SettlementDialog.tsx`, `QuickExpenseDialog.tsx`):**
   - Reject negative numbers (`< 0`) with clear inline error messages on `followers`, `rateCard` numeric value, `budget`, and `amountHkd` — never silently clamp `-5000` or accept `-100`!
3. **Initials Avatars Instead of Stock Photos (`KolContext.tsx`, `KolCard.tsx`, `KolProfileDialog.tsx`):**
   - Change `DEFAULT_AVATAR` in `KolContext.tsx` from `"https://i.pravatar.cc/150?img=45"` to `""`.
   - Render a clean deterministic **Initials Avatar** (1–2 uppercase initials on a soft slate/blue circle) whenever `kol.avatar` is empty (or fails to load). No random real-person stock photos on newly created KOLs!

---

## 5. P1 — Unified `HK$` Currency, Clean `ROAS` vs `Net ROI%` & Auth UX (`F11`, `F12`, Top Bug #8)

1. **Unified `HK$` Currency (`F11`):**
   - Use `formatHkd` (or explicit `HK$` prefix) consistently across Overview, Reports, Ad Spend, Campaigns, KOL Rate Cards, and Settlements. (Check `src/utils/format.ts` — if `formatHkd` outputs `$`, update it or add clear `HK$` display without breaking compact mobile widths.)
2. **Single Clear `ROAS` vs `Net ROI` Definition (`AdSpendRoasPanel.tsx`, `Reports`, `F12`):**
   - **`ROAS`** = `Revenue ÷ Spend`, formatted as **`5.00×`** (when Spend > 0).
   - **`Net ROI`** = `((Revenue − Spend) ÷ Spend) × 100`, formatted as **`+400%`** (NOT `500%`!).
   - Never label `500%` as `"ROI"`. Keep both definitions consistent across `AdSpendRoasPanel`, `BossActionCenter`, and `ReportsPage`.
3. **Auth Screen UX (`DashboardGate.tsx`, Top Bug #8):**
   - Validate empty email / password client-side before calling Supabase Auth (show `"Please enter your email and password."` instead of raw `"missing email or phone"`).
   - Add a clean **`Forgot password?`** link calling `supabase.auth.resetPasswordForEmail(email)` with an inline confirmation message (`"If an account exists for that email, a reset link has been sent."`).

---

## 6. Hard Boundaries & Verification Gates

- **DO NOT** touch `supabase/migrations/*`, `supabase/functions/*`, `package.json`, `AGENTS.md`, or `.env.local`.
- **Zero** new npm packages.
- **Zero** `service_role` in `src/`; **Zero** `auth.role()` in SQL; **Zero** statutory HK **MPF / 418 / 713 / IR56B**.
- **Zero** dashboard context imports in `src/pages/public/*`, `src/components/public/*`, or `PublicLayout.tsx`.
- **Do NOT commit or push** — leave working tree for Lead verification (`驗收`).
- **Run & report:**
  1. `npm run lint` → Exit `0`
  2. `npm run lint:functions` → Exit `0`
  3. `npm run build` → Exit `0` (`dist/index.html` references `/KOL-Dashboard/`)
  4. `grep -rn "FX Creations" src/` → `0` hits
  5. `grep -rn "service_role" src/` → `0` hits
  6. `grep -rn "pravatar" src/context/` → `0` hits
  7. Confirm public route isolation (zero forbidden imports in `src/pages/public/` & `src/components/public/`)
  8. Exact modified/created file list.
