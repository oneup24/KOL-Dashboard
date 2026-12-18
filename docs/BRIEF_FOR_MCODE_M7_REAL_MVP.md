# BRIEF FOR MCODE — Milestone M7: Real MVP Wiring & Single-Screen KOL Cockpit UX

- **Role Split:** You (`mcode`) = **Dev** | Antigravity = **Lead + Reviewer** | Founder = **Product Owner**
- **Mandatory Pre-Read:** Read `AGENTS.md` and `docs/PLAYBOOK.md` before writing any code.
- **Stop Condition:** Implement every section below cleanly, run all verification gates (`npm run lint`, `npm run lint:functions`, `npm run build`), verify the isolation & build checks, and **STOP**. **Do NOT run `git commit` or `git push`.**
- **Zero New Dependencies:** Do NOT modify `package.json` or install any npm packages.

---

## 1. Objective & Context

`legionone` now has a dedicated live **Supabase** project (`ap-southeast-1`) with migrations `0001`–`0003` applied and `.env.local` configured.

Until now, the founder only saw local/demo mode and felt the M6 KOL Cockpit was buried inside 3-level drawers without Step 0 new-customer onboarding or server-backed mobile Magic Links.

**M7 turns this into a genuine Real MVP** for a real brand team onboarding from scratch AND running real retainer KOLs on mobile:
1. **True Step 0 New-Customer Onboarding (`Sign up` → `Create Workspace` → `Brand & Pickup Stores`):** First-time users can register and create their own workspace directly in the UI (no manual SQL bootstrap), configure their `brandName` + custom pickup `stores[]` in `Settings` (replacing hardcoded FX Creations stores for real workspaces), and use `{{brand_name}}` cleanly in templates.
2. **Database + Mobile Magic Link Wiring (`0004` SQL + `public-confirm-read` & `public-confirm-submit`):** Extend Postgres & `supabaseRepo.ts` for M6/M7 fields and build zero-dependency Edge Functions so real KOLs on mobile phones can submit Courier Delivery or Store Pickup via `#/confirm/:token` and sync live into the brand's Postgres workspace.
3. **Flat Single-Screen KOL Cockpit UX:** Fix discoverability at the front door so there is zero 3-click hunting:
   - `/campaigns/kol`: **Templates** button directly in header `actions`.
   - `/crm/kols`: prominent **inline Quick-Add URL / `@handle` bar** right above the list (paste IG/FB/Threads/YouTube link → open Quick-Add prefilled OR jump straight to existing profile).
   - `/campaigns/:id`: **`Cockpit Table` | `Pipeline Board`** switcher defaulting to **`Cockpit Table`** where every KOL row lets the marketer click **Copy & Open Social**, **WhatsApp**, **Copy Magic Link**, inspect confirmed Courier/Pickup details, paste/edit Post URL, or open Details — all inline in one screen.
4. **GitHub Pages Build Wiring:** Update `.github/workflows/deploy.yml` to inject `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from GitHub Actions repository `vars` so GitHub Pages runs in live Supabase mode when configured.

---

## 2. Exact Implementation Scope

### 2.1 SQL Migration (`supabase/migrations/0004_legionone_m7_cockpit.sql`)

Create an idempotent migration:
1. **Workspace Step 0 columns:**
   ```sql
   alter table public.workspaces
     add column if not exists brand_name text,
     add column if not exists stores jsonb not null default '[]'::jsonb;
   ```
2. **KOL Profile M6/M7 columns:**
   ```sql
   alter table public.kol_profiles
     add column if not exists profile_url text,
     add column if not exists shipping_address text,
     add column if not exists lists text[] not null default '{}'::text[],
     add column if not exists last_synced_at timestamptz,
     add column if not exists reliability jsonb;
   ```
3. **Application M6/M7 Magic Link columns:**
   ```sql
   alter table public.applications
     add column if not exists confirm_token text,
     add column if not exists outreach_tier text,
     add column if not exists fulfillment_method text,
     add column if not exists shipping_recipient text,
     add column if not exists shipping_phone text,
     add column if not exists shipping_address text,
     add column if not exists pickup_preferred_date text,
     add column if not exists confirmed_at timestamptz,
     add column if not exists terms_accepted_at timestamptz;

   create unique index if not exists applications_confirm_token_uidx
     on public.applications (confirm_token)
     where confirm_token is not null;
   ```
4. **Self-Service Step 0 Workspace Creation RPC (`create_my_workspace`):**
   - `dashboardGate` currently says `"No workspace yet"` if a signed-in user has no workspace, because `workspaces` has no browser `INSERT` privilege and `workspaces_insert_owner` requires an existing `owner` row.
   - Add `public.create_my_workspace(p_name text, p_brand_name text default null) returns table (id uuid, name text, slug text, role text)` as `SECURITY DEFINER` with `set search_path = public, pg_temp`:
     - Verify `v_uid := (select auth.uid());` is non-null (raise `'Not authenticated'` otherwise).
     - Validate `trim(coalesce(p_name, '')) <> ''`.
     - Slugify `p_name` + append short random suffix (`substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)`) so slugs never collide.
     - Insert into `public.workspaces (name, slug, brand_name, stores)` (default `brand_name = coalesce(nullif(trim(p_brand_name), ''), trim(p_name))`).
     - Insert `(v_ws_id, v_uid, 'owner')` into `public.workspace_members`.
     - Return `(v_ws_id, v_name, v_slug, 'owner'::text)`.
   - Grants & security hygiene:
     - `revoke all on function public.create_my_workspace(text, text) from public, anon;`
     - `grant execute on function public.create_my_workspace(text, text) to authenticated;`
     - Also harden advisor warning from M2: `revoke execute on function public.workspace_member_role(uuid) from anon;`
     - Grant `update` on `public.workspaces` to `authenticated` (RLS policy `workspaces_update_owner` already restricts updates to workspace `owner`s!).

---

### 2.2 Step 0 Auth Onboarding & Workspace Settings (`AuthContext.tsx`, `DashboardGate.tsx`, `WorkspaceSettingsContext.tsx` / `supabaseRepo.ts`, `SettingsPage.tsx`, `src/types/index.ts`, `src/data/stores.ts`, `src/data/messageTemplates.ts`)

1. **Types (`src/types/index.ts`):**
   - Add `brandName?: string` and `stores?: Store[]` to `WorkspaceSummary` (or define `WorkspaceSettings { brandName: string; stores: Store[] }`).

2. **Sign Up + Create Workspace in `AuthContext.tsx` & `DashboardGate.tsx`:**
   - In `AuthContext.tsx`:
     - Add `signUpWithPassword: (email: string, password: string) => Promise<string | null>` using `supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: window.location.origin + window.location.pathname } })` (handle email confirmation message cleanly if `data.session === null`).
     - Add `createWorkspace: (name: string, brandName?: string) => Promise<{ ok: boolean; error?: string }>` calling `supabase.rpc("create_my_workspace", { p_name: name, p_brand_name: brandName ?? null })`, reloading workspaces, and setting `writeActiveWorkspaceId(newId)`.
     - Load `brand_name, stores` alongside `id, name, slug` in `loadWorkspaces`.
     - Expose `updateWorkspaceSettings: (settings: { brandName: string; stores: Store[] }) => Promise<string | null>` (persists to `public.workspaces` when `supabase` & `activeWorkspaceId` exist, updates `workspaces` state cleanly; in local mode persists to `localStorage` under `"legionone_workspace_settings_v1"`).
   - In `DashboardGate.tsx`:
     - Add a clean **Sign In / Create Account** mode toggle inside `AuthGate` so a brand-new user can register without external SQL/Dashboard intervention.
     - When signed in and `workspaces.length === 0` (or `!activeWorkspaceId`): replace the dead-end `"No workspace yet"` screen with a crisp **Step 0 — Create Your Company Workspace** card (inputs: **Company / Workspace Name**, optional **Brand Display Name**; button **"Create Workspace & Enter"**) while keeping `Sign out`.

3. **Workspace Settings & Neutral Default Stores (`SettingsPage.tsx`, `src/data/stores.ts`, `src/data/messageTemplates.ts`):**
   - Create a lightweight helper/hook or read from `useAuth()` (`brandName`, `workspaceStores`, `updateWorkspaceSettings`) — note: in `local` mode (`isSupabaseConfigured === false`), fall back to `localStorage` (`"legionone_workspace_settings_v1"`) with `stores` from `@/data/stores` so existing demo campaigns work unchanged; in `supabase` mode start `brandName` from `workspace.name` and `stores` from `workspace.stores ?? []`.
   - At the TOP of `SettingsPage.tsx`, add a **"Step 0 · Brand & Pickup Stores"** `SectionCard`:
     - Editable **Brand Name** (used as `{{brand_name}}` in message templates).
     - Editable **Pickup Branches (`Store[]`)** list: view existing branches + **"+ Add Branch"** (name, district, address, hours, phone) + **Remove** button, plus **Save Brand & Stores** button with clear saved confirmation.
   - Inject `brand_name` into `MESSAGE_VARIABLES` and `buildMessageVars` in `src/data/messageTemplates.ts` (and accept optional `brandName` / `stores` so `Campaigns` / `ApplicationMessagePanel` use workspace stores when present, falling back to `findStore` when needed).

---

### 2.3 Syncing M6 Fields in `supabaseRepo.ts` & Edge Functions (`public-confirm-read`, `public-confirm-submit`, `publicApi.ts`, `PublicConfirmPage.tsx`)

1. **`src/services/supabaseRepo.ts`:**
   - Extend `KolProfileRow` and `loadKols` / `saveKol` to map `profile_url`, `shipping_address`, `lists`, `last_synced_at`, and `reliability` (plus read/write `kol.profileUrl`, `kol.shippingAddress`, `kol.lists`, `kol.lastSyncedAt`, `kol.reliability`).
   - Extend `ApplicationRow` and `loadApplications` / `saveApplication` to map `confirm_token`, `outreach_tier`, `fulfillment_method`, `shipping_recipient`, `shipping_phone`, `shipping_address`, `pickup_preferred_date`, `confirmed_at`, `terms_accepted_at` onto BOTH dedicated columns AND `payload` so queries by `confirm_token` and UI hydration stay in lockstep.

2. **Edge Functions (`supabase/functions/public-confirm-read/index.ts` & `supabase/functions/public-confirm-submit/index.ts`):**
   - Strictly follow `public-campaign/index.ts` and `public-apply/index.ts`:
     - Zero third-party imports (plain `fetch` to PostgREST with `Deno.env.get("SUPABASE_URL")` and `Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")`).
     - CORS headers: `Allow-Origin: *`, `GET, OPTIONS` for read, `POST, OPTIONS` for submit.
     - Keep key & URL out of error strings.
   - **`public-confirm-read/index.ts` (`GET ?token=<token>`):**
     - Validate non-empty `token`.
     - Look up `applications` by `confirm_token=eq.<token>` (select `id,workspace_id,campaign_id,kol_entity_id,status,payload,confirm_token,outreach_tier,fulfillment_method,shipping_recipient,shipping_phone,shipping_address,pickup_preferred_date,confirmed_at,terms_accepted_at`). Return `404 { error: "not_found" }` if absent.
     - Fetch `campaigns` (sanitized fields ONLY: `id, slug, name, status, payload`), `crm_entities` + `kol_profiles` (name, whatsapp, shipping_address only), and `workspaces` (`brand_name, name, stores`).
     - Return sanitized JSON:
       - `application`: `{ id, status, outreachTier, variantId, pickupStoreId, fulfillmentMethod, shippingRecipient, shippingPhone, shippingAddress, pickupPreferredDate, confirmedAt, termsAcceptedAt }`
       - `kol`: `{ name, handle, whatsapp, shippingAddress }`
       - `campaign`: `{ id, slug, name, productName, productUrl, productImage, deliverables, variants, disclosureText, feeDisplayEnabled, feeDisplayText (empty unless feeDisplayEnabled), postStartDate, postEndDate, storeIds }` — **NEVER include `totalBudget`, `feePerKol`, `internalNotes`, or `commissionPct`**.
       - `workspace`: `{ brandName, stores }`.
   - **`public-confirm-submit/index.ts` (`POST` JSON):**
     - Parse body: `{ token, fulfillmentMethod, variantId?, shippingRecipient?, shippingPhone?, shippingAddress?, pickupStoreId?, pickupPreferredDate?, termsAccepted }`.
     - Reject missing `token` (`400`), `termsAccepted !== true` (`400`), invalid `fulfillmentMethod` (`400`), missing courier fields when `courier` (`400`), missing `pickupStoreId` when `store_pickup` (`400`).
     - Load existing `applications` row by `confirm_token=eq.<token>`. `404` if missing.
     - Compute updated `payload` and columns: set `fulfillment_method`, `shipping_recipient`/`phone`/`address` (if courier) or `pickup_preferred_date` + `payload.pickupStoreId` (if store_pickup), `confirmed_at = now` (preserve original or update `updated_at`), `terms_accepted_at = now`, and advance `status` from `New`/`Reviewing` → `Approved` (with `payload.approvedAt = existing ?? now`) without regressing later statuses.
     - `PATCH` `public.applications?id=eq.<id>`.
     - Write back `shipping_address` to `public.kol_profiles?entity_id=eq.<kol_entity_id>` (if courier & non-empty) and `whatsapp` to `public.crm_entities?id=eq.<kol_entity_id>` (only if currently empty).
     - Return `200 { ok: true, application: sanitizedApplication }`.

3. **Frontend Magic Link API (`src/services/publicApi.ts` & `src/pages/public/PublicConfirmPage.tsx`):**
   - In `publicApi.ts`: add `PublicConfirmData`, `fetchPublicConfirmation(token)`, and `submitPublicConfirmation(payload)` calling `/public-confirm-read` and `/public-confirm-submit` (mirroring `fetchPublicCampaign` / `submitPublicApplication`).
   - In `PublicConfirmPage.tsx`:
     - **Keep zero forbidden context imports** (`AuthContext`, `CrmEntitiesContext`, `SettlementsContext`, `CommerceContext`, `DashboardLayout`).
     - When `isSupabaseConfigured` is `true`, read via `fetchPublicConfirmation(token)` and submit via `submitPublicConfirmation(...)` (rendering `workspace.stores` filtered by `campaign.storeIds`, falling back to `findStores(campaign.storeIds)` if `workspace.stores` is empty).
     - When `isSupabaseConfigured` is `false`, preserve existing local `ApplicationsContext` + `CampaignsContext` + `KolContext` path so local/demo mode stays 100% functional.

---

### 2.4 Flat Single-Screen KOL Cockpit UX (Discoverability Fix)

1. **`/campaigns/kol` (`src/pages/CampaignsPage.tsx`):**
   - Add a **"Templates"** button directly in `<PageHeader actions={...} />` that opens `MessageTemplatesDialog` right from the Campaigns landing page so the founder sees outreach templates immediately without drilling down 3 levels.

2. **`/crm/kols` (`src/pages/KolsPage.tsx` & `src/components/kols/AddKolDialog.tsx`):**
   - Add a clean **inline Quick-Add Bar** at the top of the KOL tab:
     - Input: `"Paste IG / Facebook / Threads / YouTube link or @handle to quick-add..."` + **"Quick Add"** button.
     - If the pasted handle already exists in `kols`, open `KolProfileDialog` directly for that KOL (zero duplicate step); otherwise open `AddKolDialog` prefilled with that `initialSource` string (`initialSource?: string` prop on `AddKolDialog`).

3. **`/campaigns/:id` (`src/pages/CampaignDetailPage.tsx` & new `src/components/campaigns/CampaignCockpitTable.tsx`):**
   - Add a **`Cockpit Table` | `Pipeline Board`** view toggle defaulting to **`Cockpit Table`** (zero buried drawers for daily workflow!).
   - Build `src/components/campaigns/CampaignCockpitTable.tsx`:
     - Clean, scannable table/cards (`390px` mobile-safe) listing every participant in the campaign with **direct inline actions** on every row:
       - **Creator:** Name, `@handle`, Platform badge, `Paid` / `Seeding` pill.
       - **Status:** Inline status pill (`New`, `Reviewing`, `Approved`, `Product Ready`, etc.) + quick next-stage advance button (`nextPipelineStage`).
       - **1-Click Outreach (No Notepad):**
         - **Copy & Open Social** button (uses `kol_invite_paid` / `kol_invite_seeding` when `New`/`Reviewing`, `kol_confirm_logistics` when `Approved && !confirmedAt`, or `scopeForStatus` — copies rendered message + opens social profile + advances `New` → `Reviewing` + logs message + touches `lastContactedAt`).
         - **WhatsApp** button (opens `wa.me` with rendered message + logs message).
       - **Magic Link / Logistics:**
         - When `!application.confirmedAt`: **"Copy Magic Link"** button (`#/confirm/<token>`).
         - When `application.confirmedAt`: green badge + summary (**Courier:** `recipient · phone · address` OR **Pickup:** `storeName · date`) + copy link icon.
       - **Post / Details:** Show Post Link (if captured) or `"Open"` button to launch existing `ApplicationDetailPanel` drawer for deep edits / post capture / settlement draft creation.

4. **`.github/workflows/deploy.yml`:**
   - Add `env:` to the `Build` step (`run: npm run build`):
     ```yaml
     - name: Build
       env:
         VITE_SUPABASE_URL: ${{ vars.VITE_SUPABASE_URL }}
         VITE_SUPABASE_PUBLISHABLE_KEY: ${{ vars.VITE_SUPABASE_PUBLISHABLE_KEY }}
       run: npm run build
     ```

---

## 3. Hard Boundaries & Out of Scope

- **Do NOT touch:**
  - `supabase/migrations/0001_legionone_m2_core.sql`, `0002_legionone_m3_xero.sql`, `0003_legionone_m4_commerce.sql`
  - `supabase/functions/public-campaign/index.ts`, `public-apply/index.ts`, `xero-*`, `ultimate-pa`
  - `src/pages/OverviewPage.tsx`, `src/pages/SettlementsPage.tsx`, `src/pages/CommercePage.tsx`, `src/pages/CrmSectionPage.tsx`, `src/components/crm/StaffProfileDrawer.tsx`, `src/components/crm/PayslipPrintModal.tsx`, `src/components/reports/BusinessGrowthTimeline.tsx`
  - `package.json`, `AGENTS.md`, `.env.local`
- **Security & Compliance Red Lines:**
  - Zero `service_role` in `src/`.
  - Zero deprecated `auth.role()` in SQL; all policies use `TO authenticated` + `USING` + `WITH CHECK`.
  - Zero statutory MPF / 418 / 713 / IR56B math.
  - `PublicConfirmPage.tsx` must have ZERO imports from `AuthContext`, `CrmEntitiesContext`, `SettlementsContext`, `CommerceContext`, or `DashboardLayout`.
  - **No `git commit` or `git push`.**

---

## 4. Mandatory Gates & Verification Report

Before stopping, run and report actual exit codes and outputs for:
1. `npm run lint` (`0` errors)
2. `npm run lint:functions` (`0` errors — confirms `public-confirm-read` and `public-confirm-submit` type-check cleanly!)
3. `npm run build` (`0` errors, `dist/index.html` references `/KOL-Dashboard/`)
4. Security / isolation greps:
   - `grep -rn "service_role" src/` → 0 matches
   - `grep -rn "auth.role(" supabase/migrations/` → 0 matches
   - `grep -rn "AuthContext\|CrmEntitiesContext\|SettlementsContext\|CommerceContext\|DashboardLayout" src/pages/public/PublicConfirmPage.tsx` → 0 matches
5. `git status --short` + diff summary per `AGENTS.md` (`What changed`, `What you ran`, `Verification results`, `Open items`).
