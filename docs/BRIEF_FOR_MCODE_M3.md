# Engineering Brief for `mcode` — Milestone 3 (Operational Finance, Boss Cashflow, AR/AP Ageing & Strict 1-Way Xero Sync)

**Repo:** `/Users/oneup24/Documents/LegionOne/CRM Dashboard/KOL-Dashboard`  
**Role:** You are **`dev`**. Antigravity is **`lead` + `reviewer`**.  
**Stop Condition:** Verify `npm run lint`, `npm run lint:functions`, and `npm run build` exit with code **0**, and stop. **Do NOT run `git commit` or `git push`.**

---

## 1. Objective

Deliver **Milestone 3** of LegionOne's 3+1 core on top of the M1/M2 foundation:
1. **Boss Cashflow & AR/AP Ageing:** Real-time visibility across money in (`client_invoice`) and money out (`kol_payout`, `supplier_bill`, `staff_payout`), overdue ageing buckets, and 1-click WhatsApp overdue reminder drafts.
2. **Strict 1-Way Xero Official API Sync:** OAuth2 connection per workspace, **1-way push of `locked` settlements only** (never `draft` or `approved`), and HMAC-SHA256 verified Xero webhook to mark reconciled records `paid`—with a clean **dry-run / local fallback** when Xero env credentials are not yet provisioned.

---

## 2. Mandatory Repo & Security Rules

- **Repo Conventions (`AGENTS.md`):** `@/` imports only, reuse shared components (`StatCard`, `SectionCard`, `StatusBadge`, `SettlementStatusBadge`, `EmptyState`, `PageHeader`), Tailwind `slate` palette, `lucide-react` icons only, `strict` + `noUnusedLocals` + `noUnusedParameters` all clean, zero new npm dependencies unless strictly required (prefer standard `fetch` + Web Crypto in Deno Edge Functions).
- **Public Route Isolation:** `src/pages/public/`, `src/components/public/`, and `PublicLayout.tsx` must have **zero** imports from `AuthContext`, `CrmEntitiesContext`, `SettlementsContext`, or `xeroApi`.
- **Xero Token Security (NON-NEGOTIABLE):**
  - Never store or expose `access_token`, `refresh_token`, `XERO_CLIENT_SECRET`, or `XERO_WEBHOOK_KEY` in `src/` or any `VITE_*` variable.
  - `public.xero_connections` must have RLS enabled with **ZERO `authenticated` or `anon` policies** (accessed strictly server-side via `service_role` inside Edge Functions).
  - Never use deprecated `auth.role()` in SQL; all policies must use `TO authenticated`, `(select auth.uid())`, and `WITH (security_invoker = true)` on any view.
- **Compliance Red Lines:**
  - Never build MPF / 418 / 713 / IR56B statutory payroll calculation.
  - Enforce **1-way Xero push** strictly on `status = 'locked'` records; never push `draft` or `approved` records, and never overwrite accountant adjustments in Xero.

---

## 3. Exact Implementation Scope

### Part A — SQL Migration (`supabase/migrations/0002_legionone_m3_xero.sql`)

1. **`public.xero_connections`:**
   - Columns: `workspace_id uuid primary key references public.workspaces(id) on delete cascade`, `xero_tenant_id text not null`, `xero_tenant_name text not null`, `access_token text not null`, `refresh_token text not null`, `token_expires_at timestamptz not null`, `connected_by uuid references auth.users(id)`, `connected_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`.
   - `ALTER TABLE public.xero_connections ENABLE ROW LEVEL SECURITY;`
   - `REVOKE ALL ON TABLE public.xero_connections FROM anon, authenticated;` — **zero browser RLS policies** (Edge Functions read/write via `service_role` only).

2. **`public.xero_sync_logs`:**
   - Columns: `id uuid primary key default gen_random_uuid()`, `workspace_id uuid not null references public.workspaces(id) on delete cascade`, `settlement_id text not null`, `direction text not null check (direction in ('push_to_xero', 'webhook_paid'))`, `status text not null check (status in ('success', 'error', 'dry_run'))`, `xero_invoice_id text`, `error_message text`, `created_at timestamptz not null default now()`.
   - Indexes: `(workspace_id, created_at desc)` and `(workspace_id, settlement_id)`.
   - `ALTER TABLE public.xero_sync_logs ENABLE ROW LEVEL SECURITY;`
   - `REVOKE ALL ON TABLE public.xero_sync_logs FROM anon;`
   - `SELECT` policy `TO authenticated` scoped via `public.workspace_member_role(workspace_id) IS NOT NULL` (using `(select auth.uid())` inside `workspace_member_role`).

---

### Part B — Supabase Edge Functions (`supabase/functions/`)

1. **`supabase/functions/xero-status/index.ts`:**
   - `GET ?workspaceId=<uuid>` (+ `OPTIONS` CORS).
   - Verifies caller JWT (`auth.getUser`) and checks `workspace_members` membership (`workspaceId` + `user.id`).
   - Checks if `XERO_CLIENT_ID` / `XERO_CLIENT_SECRET` are set and queries `xero_connections` via `service_role`.
   - Returns `{ connected: boolean, tenantName: string | null, connectedAt: string | null, dryRun: boolean }` — **never** returns tokens.

2. **`supabase/functions/xero-auth/index.ts`:**
   - Supports:
     - `POST` `{ action: "authorize", workspaceId }` (requires `owner` or `admin` role): builds Xero OAuth2 consent URL with an HMAC-SHA256 signed `state` payload (`workspaceId`, `userId`, `exp`, `nonce`). If `XERO_CLIENT_ID` is missing, returns `503` or clear `{ dryRun: true, message }` so UI explains Xero env vars are pending.
     - `GET ?code=...&state=...` (`callback`): verifies HMAC `state`, exchanges `code` for tokens at `https://identity.xero.com/connect/token`, fetches `/connections` to pick `tenantId`/`tenantName`, upserts `xero_connections` server-side, and redirects back to `${APP_ORIGIN}/#/settings?xero=connected`.
     - `POST` `{ action: "disconnect", workspaceId }` (requires `owner` or `admin`): deletes `xero_connections` row for `workspaceId`.

3. **`supabase/functions/xero-push-settlement/index.ts`:**
   - `POST` `{ workspaceId, settlementId }` (+ `OPTIONS` CORS).
   - Verifies caller JWT and requires `workspace_members.role IN ('owner', 'admin', 'member')`.
   - Fetches `settlements_ledger` row scoped by `id = settlementId AND workspace_id = workspaceId`.
   - **Hard Status Guard:** If `settlement.status !== 'locked'`, reject with `409 Conflict` (`{ ok: false, error: "Only locked settlements can be pushed to Xero." }`).
   - **Dry-Run Mode:** If `XERO_CLIENT_ID`/`XERO_CLIENT_SECRET` or `xero_connections` row is missing, mark `dry_run` ref (`DRY-XERO-${settlement.id}`), update `settlements_ledger` (`status = 'synced_to_xero'`, `xero_ref`), insert `xero_sync_logs` (`status = 'dry_run'`), and return `{ ok: true, dryRun: true, xeroRef }`.
   - **Live Mode:** Refresh token if expiring, push 1-way to Xero Invoices/Bills API (`Type: ACCREC` for `client_invoice`, `Type: ACCPAY` for payouts/bills, including LegionOne reference/URL), update `settlements_ledger` (`status = 'synced_to_xero'`, `xero_ref`), insert `xero_sync_logs` (`status = 'success'`), and return `{ ok: true, dryRun: false, xeroRef }`. On error, log `status = 'error'` without changing settlement status.

4. **`supabase/functions/xero-webhook/index.ts`:**
   - Reads raw request body and verifies `x-xero-signature` (HMAC-SHA256 base64 using `XERO_WEBHOOK_KEY` with constant-time comparison).
   - Invalid signature returns `401` (supports Xero's Intent-to-Receive verification handshake).
   - Valid `INVOICE` payment events look up matching `settlements_ledger` rows by `xero_ref`, transition `status = 'paid'` + `paid_at = now()` (only when currently `'synced_to_xero'` or `'locked'`), and log `direction = 'webhook_paid'` to `xero_sync_logs`.

5. **Env Documentation (`.env.example`):**
   - Document `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`, `XERO_WEBHOOK_KEY`, `XERO_STATE_SECRET`, `APP_ORIGIN` explicitly under a **Server-Side Supabase Edge Function Secrets (NEVER prefix with `VITE_`)** section.

---

### Part C — Frontend Utilities, Services & UI

1. **`src/utils/cashflow.ts` (Pure Module):**
   - `AgeingBucket = "current" | "overdue_1_30" | "overdue_31_60" | "overdue_60_plus" | "settled"`
   - `getAgeingBucket(record: SettlementRecord, todayIso?: string): AgeingBucket` (settled if `status === "paid"`, current if no `dueDate` or `dueDate >= today`, else bucket by overdue days).
   - `summarizeCashflow(records: SettlementRecord[], todayIso?: string)` returning: `totalIn`, `totalOut`, `netCashflow`, `byCategory` (`client_invoice`, `kol_payout`, `supplier_bill`, `staff_payout`), and `ageing` counts + HKD totals (`overdue_1_30`, `overdue_31_60`, `overdue_60_plus`).
   - `buildOverdueReminderMessage(record: SettlementRecord): string` generating a polite HK Cantonese / bilingual WhatsApp reminder message + `wa.me` deep link helper using entity's WhatsApp number when available.

2. **`src/services/xeroApi.ts`:**
   - Typed frontend client for `xero-status`, `xero-auth` (`authorize` / `disconnect`), `xero-push-settlement`, and reading `xero_sync_logs` via `supabase`.
   - When `!isSupabaseConfigured`: cleanly simulates local dry-run (`markSyncedToXero(id, "DRY-XERO-LOCAL-...")`) so local testing works end-to-end.

3. **Upgrade `src/pages/OverviewPage.tsx`:**
   - Add a **Boss Cashflow & AR/AP Ageing** summary section (`SectionCard` + `StatCard`s) powered by `summarizeCashflow(settlements)`: Net Cashflow, Money In vs. Money Out (noting Staff recurring payouts + KOL payouts + Supplier bills), and Overdue AR/AP alert count linking to `/settlements`.

4. **Upgrade `src/pages/SettlementsPage.tsx`:**
   - Add Ageing filter pills (`All`, `Overdue 1–30d`, `Overdue 31–60d`, `Overdue 60d+`) + ageing badge on overdue rows.
   - Add **1-click "Push to Xero"** button on `status === "locked"` rows (calls `xeroApi.pushSettlement` and updates state / shows `dryRun` vs live confirmation banner).
   - Add **1-click "WhatsApp Reminder"** button on overdue `client_invoice` rows (opens pre-filled `https://wa.me/...` link when entity has a WhatsApp number, or copies reminder text cleanly).

5. **Upgrade `src/pages/SettingsPage.tsx`:**
   - Add a **"Xero One-Way Sync"** `SectionCard` showing:
     - Connection status (Connected tenant name / Not connected / Dry-run local mode)
     - Connect / Disconnect buttons (for `owner`/`admin` when Supabase is configured)
     - Recent `xero_sync_logs` table (last 10 sync events)
     - Explicit guarantee text: *"One-way push only: LegionOne sends locked invoices and bills to Xero and never overwrites accountant adjustments."*

---

## 4. Out of Scope for Milestone 3 (Do NOT Build)

- Do **not** build the Ultimate PA LLM chat drawer yet (reserved for M4).
- Do **not** build multi-warehouse Commerce SKU inventory / Quotation builder yet (reserved for M4).
- Do **not** calculate MPF / 418 / 713 / IR56B statutory payroll.

---

## 5. Acceptance Criteria & Verification

Before reporting completion to `lead`, verify all of the following:
1. `npm run lint`, `npm run lint:functions`, and `npm run build` all exit with code **0**.
2. `grep` confirms zero Xero secrets/tokens (`access_token`, `refresh_token`, `XERO_CLIENT_SECRET`, `XERO_WEBHOOK_KEY`) in `src/` or `VITE_*` env vars.
3. `0002_legionone_m3_xero.sql` has RLS enabled on both tables, zero `authenticated`/`anon` policies on `xero_connections`, and zero deprecated `auth.role()`.
4. `src/pages/public/`, `src/components/public/`, and `PublicLayout.tsx` remain 100% isolated.
5. Report back with changed/created files, exact `lint` / `lint:functions` / `build` outputs, and security check results.
