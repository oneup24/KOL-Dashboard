# Engineering Brief for `mcode` — Milestone 2 (Multi-Tenant Supabase Backend, Auth & Server-Side Public KOL Intake)

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**Stop Condition:** Pin `@supabase/supabase-js` in `package.json`, verify `npm run lint` and `npm run build` exit with code **0**, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective

Turn `KOL-Dashboard` (now carrying Milestone 1's unified `CrmEntity` + `SettlementRecord`) into a **sellable multi-tenant SaaS backend** powered by **Supabase (Postgres + Auth + RLS + Edge Functions)**—so PR channel partners and HK SMEs can each log into their own isolated workspace, and public KOL applications land in the database server-side without needing a marketer's browser open.

**Dual-Mode Requirement (Graceful Fallback):**
- When `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are configured → run in **Supabase Multi-Tenant Mode**.
- When env vars are absent (local dev / static GitHub Pages preview) → fall back cleanly to the existing `localStorage`/seed + `VITE_DASHBOARD_CODE` mode so offline dev and CI builds never break.

---

## 2. Mandatory Repo & Supabase Security Rules

### Repo Rules (`AGENTS.md`)
- Imports: `@/` alias only. Reuse existing shared components (`StatCard`, `SectionCard`, `StatusBadge`, `EmptyState`, `PageHeader`) and Tailwind `slate` styling.
- Icons: `lucide-react` only. No inline SVGs or emoji icons.
- TypeScript: `strict`, `noUnusedLocals`, `noUnusedParameters` all enabled — zero warnings/errors.
- Allowed new dependency: `@supabase/supabase-js` ONLY (pin exact version in `package.json` and update `package-lock.json`).
- **Public Route Isolation (CRITICAL):** `#/c/:slug` (`PublicLayout` / `PublicCampaignPage`) must **never** import or depend on `AuthContext`, `CrmEntitiesContext`, or `SettlementsContext`.

### Supabase Security Checklist (NON-NEGOTIABLE)
1. **RLS on EVERY table in `public`:** Run `ALTER TABLE public.<name> ENABLE ROW LEVEL SECURITY;` on every single table.
2. **Never use deprecated `auth.role()`:** Always specify `TO authenticated` (or `TO anon`) on policies.
3. **No BOLA / IDOR:** Never write a bare `TO authenticated USING (true)` policy. Every policy MUST scope rows by workspace membership via `workspace_members` using `(select auth.uid())` (wrapped in `select` for Postgres initPlan performance).
4. **Both `USING` and `WITH CHECK` on `UPDATE`:** Every `UPDATE` policy MUST include both `USING` and `WITH CHECK` so a user cannot reassign `workspace_id` to another tenant.
5. **Role-based write guard:** `workspace_members.role IN ('owner', 'admin', 'member')` can read/write; `'cpa_readonly'` gets `SELECT`-only access.
6. **Never use `user_metadata` for authorization** and **never expose `service_role` key** anywhere in `src/` or `VITE_*` env vars.
7. **Views (if any):** Must use `WITH (security_invoker = true)`.
8. **Compliance Red Line:** Strictly **NO** MPF, 418, 713, or IR56B statutory payroll calculation anywhere in SQL, Edge Functions, or UI.

---

## 3. Exact Implementation Scope

### Part A — SQL Migration (`supabase/migrations/0001_legionone_m2_core.sql`)

Create a clean, idempotent-friendly SQL migration defining:

1. **Core Tables:**
   - `public.workspaces`: `id uuid primary key default gen_random_uuid()`, `name text not null`, `slug text not null unique`, `created_at timestamptz not null default now()`.
   - `public.workspace_members`: `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `user_id uuid not null references auth.users(id) on delete cascade`, `role text not null check (role in ('owner', 'admin', 'member', 'cpa_readonly'))`, `created_at timestamptz not null default now()`, `primary key (workspace_id, user_id)`.
   - `public.crm_entities`: `id uuid primary key default gen_random_uuid()`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `code text not null`, `type text not null check (type in ('kol', 'client', 'supplier', 'staff'))`, `name text not null`, `contact_person text`, `whatsapp text not null default ''`, `email text not null default ''`, `status text not null default 'active' check (status in ('active', 'inactive', 'prospect', 'blacklist'))`, `tags text[] not null default '{}'`, `notes text`, `payout_details jsonb`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`, `unique (workspace_id, code)`.
   - `public.kol_profiles`: `entity_id uuid primary key references public.crm_entities(id) on delete cascade`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `handle text not null`, `primary_platform text not null`, `platforms text[] not null default '{}'`, `followers integer not null default 0`, `er numeric(5,2) not null default 0`, `tier text not null default 'Micro'`, `rate_card text not null default '$0'`, `source text not null default 'other'`, `rating integer not null default 0`, `niches text[] not null default '{}'`, `region text not null default 'HK'`, `avatar text not null default ''`, `last_contacted_at timestamptz`, `posts jsonb not null default '[]'::jsonb`, `unique (workspace_id, handle)`.
   - `public.campaigns`: `id uuid primary key default gen_random_uuid()`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `slug text not null`, `name text not null`, `status text not null default 'Draft' check (status in ('Active', 'Planning', 'Completed', 'Draft'))`, `payload jsonb not null default '{}'::jsonb`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`, `unique (workspace_id, slug)`.
   - `public.applications`: `id text primary key`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `campaign_id uuid not null references public.campaigns(id) on delete cascade`, `kol_entity_id uuid not null references public.crm_entities(id) on delete restrict`, `status text not null default 'New'`, `payload jsonb not null default '{}'::jsonb`, `settlement_id text`, `applied_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`.
   - `public.settlements_ledger`: `id text primary key`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `category text not null check (category in ('kol_payout', 'staff_payout', 'supplier_bill', 'client_invoice'))`, `direction text not null check (direction in ('in', 'out'))`, `entity_type text not null check (entity_type in ('kol', 'client', 'supplier', 'staff'))`, `entity_id text not null`, `entity_name text not null`, `reference_id text`, `description text not null`, `amount_hkd numeric(12,2) not null check (amount_hkd >= 0)`, `currency text not null default 'HKD'`, `due_date date`, `status text not null default 'draft' check (status in ('draft', 'approved', 'locked', 'synced_to_xero', 'paid'))`, `approved_at timestamptz`, `approved_by text`, `locked_at timestamptz`, `xero_ref text`, `paid_at timestamptz`, `notes text`, `created_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`.
   - `public.ai_drafts_audit`: `id uuid primary key default gen_random_uuid()`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `source_channel text not null`, `raw_input text not null`, `draft_type text not null`, `draft_payload jsonb not null default '{}'::jsonb`, `status text not null default 'pending' check (status in ('pending', 'approved', 'rejected'))`, `approved_by uuid references auth.users(id)`, `approved_at timestamptz`, `created_at timestamptz not null default now()`.

2. **Indexes:**
   - Index `workspace_members(user_id)`.
   - Index `(workspace_id, type)` on `crm_entities`.
   - Index `workspace_id` on `kol_profiles`, `campaigns`, `applications`, `settlements_ledger`, `ai_drafts_audit`.
   - Index `campaigns(slug)` for fast public campaign lookup.
   - Index `(workspace_id, campaign_id)` and `(workspace_id, kol_entity_id)` on `applications`.
   - Index `(workspace_id, status)` and `(workspace_id, reference_id)` on `settlements_ledger`.

3. **Server-Side Lock Immutability Trigger (`settlements_ledger`):**
   - Create a `BEFORE UPDATE` trigger function `public.guard_locked_settlement()` that raises an exception if `OLD.status IN ('locked', 'synced_to_xero', 'paid')` AND any of `NEW.amount_hkd`, `NEW.entity_id`, `NEW.entity_type`, `NEW.category`, or `NEW.direction` differs from `OLD`.

4. **RLS Policies:**
   - Helper expression using `EXISTS (SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id = <table>.workspace_id AND wm.user_id = (select auth.uid()))` for `SELECT`.
   - For `INSERT` / `UPDATE` / `DELETE`, require `wm.role IN ('owner', 'admin', 'member')`.
   - Every `UPDATE` policy MUST declare both `USING (...)` and `WITH CHECK (...)`.
   - Do **not** grant `anon` read/write directly on `campaigns`, `applications`, `crm_entities`, or `settlements_ledger` (public KOL pages go strictly through the Edge Functions in Part B).

---

### Part B — Server-Side Public KOL Endpoints (Supabase Edge Functions)

1. **`supabase/functions/public-campaign/index.ts`:**
   - Handles `GET /public-campaign?slug=<slug>` (+ `OPTIONS` CORS preflight).
   - Uses server-side `Deno.env.get("SUPABASE_URL")` + `Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")` to look up the campaign where `slug = <slug>` and `status = 'Active'`.
   - **Sanitized Response Only:** Returns ONLY public campaign fields (`id`, `slug`, `name`, `productName`, `productUrl`, `productImage`, `productDescription`, `campaignBrief`, `requirements`, `deliverables`, `platforms`, `variants`, `mandatoryTags`, `mandatoryMentions`, `disclosureText`, `feeDisplayEnabled`, `feeDisplayText` [only when `feeDisplayEnabled` is true], `applicationDeadline`, `postStartDate`, `postEndDate`, `storeIds`, `customQuestions`).
   - **NEVER** returns `totalBudget`, `feePerKol` (when hidden), `manager`, internal notes, or any KOL/application records.

2. **`supabase/functions/public-apply/index.ts`:**
   - Handles `POST /public-apply` (+ `OPTIONS` CORS preflight).
   - Validates required fields (`slug`, `name`, `handle`, `platform`, `followers`, `whatsapp`, `email`, `pickupStoreId`), rejects non-empty honeypot field (`website` / `_hp`).
   - Looks up the campaign by `slug`, verifies `status === 'Active'`, deadline not passed, and current application count `< maxApplications`.
   - Normalises `handle`, checks `crm_entities` + `kol_profiles` in that `workspace_id`:
     - If existing KOL is `status === 'blacklist'`, reject cleanly (`403 { ok: false, reason: "blacklisted" }`).
     - Otherwise upsert `crm_entities` (`type: 'kol'`) + `kol_profiles` and insert a new `applications` row (`APP-YYYYMMDD-XXXX`).
   - Returns `201 { ok: true, applicationId }`.

---

### Part C — Frontend Integration

1. **Supabase Client & Env Template:**
   - Create `src/lib/supabase.ts` exporting `supabase: SupabaseClient | null` and `isSupabaseConfigured: boolean` (reads `import.meta.env.VITE_SUPABASE_URL` and `import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY`).
   - Create `.env.example` documenting `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_DASHBOARD_CODE`.

2. **Auth & Workspace Context (`src/context/AuthContext.tsx`):**
   - Mounted inside the dashboard branch only (wrapping `DashboardGate` or inside `DashboardGate` — NEVER wrapping `PublicLayout`).
   - Manages Supabase `session`, `user`, `workspaces` (loaded from `workspace_members` joined with `workspaces`), `activeWorkspaceId`, `activeRole`, `signInWithPassword(email, password)`, `signOut()`, and `setActiveWorkspaceId(id)`.
   - When `isSupabaseConfigured === false`, exposes a clean no-op local mode (`mode: "local"`).

3. **Upgrade `src/components/layout/DashboardGate.tsx`:**
   - When `isSupabaseConfigured === true`: render a clean email/password Sign-In card (matching existing `slate` UI) until authenticated and a workspace is loaded; show workspace name + Sign Out button in `Header.tsx` or `Sidebar.tsx`.
   - When `isSupabaseConfigured === false`: preserve existing `VITE_DASHBOARD_CODE` gate verbatim.

4. **Context Persistence Adapters (`src/services/supabaseRepo.ts` + Contexts):**
   - Create `src/services/supabaseRepo.ts` mapping between TypeScript domain types (`CrmEntity`, `SettlementRecord`, `Kol`, `Campaign`, `Application`) and the Postgres snake_case columns cleanly.
   - Wire `CrmEntitiesContext`, `SettlementsContext`, `KolContext`, `CampaignsContext`, and `ApplicationsContext` so that when `isSupabaseConfigured && activeWorkspaceId`:
     - Initial hydration loads from Supabase scoped to `activeWorkspaceId`.
     - Mutations perform optimistic local state updates + async Supabase writes (surfacing any error clearly rather than swallowing silently).
   - Keep `localStorage` / Google Sheets fallback intact when unconfigured.

5. **Public Campaign Page (`src/pages/public/PublicCampaignPage.tsx` & `ApplicationForm.tsx`):**
   - When `isSupabaseConfigured === true`, fetch sanitized campaign details from `${VITE_SUPABASE_URL}/functions/v1/public-campaign?slug=...` and submit applications via `POST ${VITE_SUPABASE_URL}/functions/v1/public-apply` (including an invisible honeypot field).
   - Keep zero imports from `AuthContext`, `CrmEntitiesContext`, or `SettlementsContext`.

---

## 4. Out of Scope for Milestone 2 (Do NOT Build)

- Do **not** implement live Xero OAuth2 API sync (reserved for M3).
- Do **not** build the Ultimate PA LLM chat UI (reserved for M3).
- Do **not** implement MPF / 418 / 713 / IR56B payroll calculations.

---

## 5. Acceptance Criteria & Verification

Before reporting completion to `lead`, verify all of the following:
1. `npm run lint` (`tsc --noEmit` on both tsconfigs) exits with code **0**.
2. `npm run build` (`tsc -b && vite build`) exits with code **0**.
3. `grep` confirms:
   - Zero occurrences of `service_role` in `src/`.
   - Zero occurrences of deprecated `auth.role()` in `supabase/migrations/`.
   - Every `public.*` table in `0001_legionone_m2_core.sql` has `ENABLE ROW LEVEL SECURITY` and every `UPDATE` policy has both `USING` and `WITH CHECK`.
   - `src/pages/public/` and `src/components/layout/PublicLayout.tsx` have zero imports from `AuthContext`, `CrmEntitiesContext`, or `SettlementsContext`.
4. Report back with:
   - List of created/modified files
   - Exact output of `npm run lint` and `npm run build`
   - Confirmation of all 4 security/isolation checks above.
