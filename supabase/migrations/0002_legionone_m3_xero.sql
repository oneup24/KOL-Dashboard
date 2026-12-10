-- ============================================================================
-- LegionOne - Milestone 3 Xero integration state
--
-- Two tables: the OAuth token pair a workspace authorised with Xero, and an
-- append-only log of every settlement push and every paid webhook. Both are
-- written from the Edge Functions in supabase/functions/ with the
-- server-side key, never from the browser.
--
-- This migration is re-runnable: every object is created only if missing and
-- every policy is dropped before it is created.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- One row per connected workspace. The tokens in here are the workspace's
-- own Xero credentials, so the row is invisible to the browser entirely: no
-- policy is defined on this table on purpose (row level security is switched
-- on below and left without policies, which denies every request that is not
-- made with the server-side key). The Edge Functions are the only readers and
-- writers, and they reach it through the REST API with that key.
create table if not exists public.xero_connections (
  workspace_id      uuid primary key references public.workspaces(id) on delete cascade,
  xero_tenant_id    text not null,
  xero_tenant_name  text not null,
  access_token      text not null,
  refresh_token     text not null,
  token_expires_at  timestamptz not null,
  connected_by      uuid references auth.users(id),
  connected_at      timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Deliberately policy-free: the only caller is the server-side key inside the
-- Edge Functions, and a table with row level security switched on and no
-- policies denies anon and authenticated outright.
alter table public.xero_connections enable row level security;

revoke all on table public.xero_connections from anon, authenticated;

-- Audit trail of every settlement push towards Xero and every paid event
-- Xero reports back. It is append-only from the server-side key, and readable
-- by any member of the workspace it belongs to.
create table if not exists public.xero_sync_logs (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces(id) on delete cascade,
  settlement_id    text not null,
  direction        text not null check (direction in ('push_to_xero','webhook_paid')),
  status           text not null check (status in ('success','error','dry_run')),
  xero_invoice_id  text,
  error_message    text,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------
create index if not exists xero_sync_logs_workspace_id_created_at_idx
  on public.xero_sync_logs (workspace_id, created_at desc);
create index if not exists xero_sync_logs_workspace_id_settlement_id_idx
  on public.xero_sync_logs (workspace_id, settlement_id);

-- ---------------------------------------------------------------------------
-- 3. Row level security for the sync log
-- ---------------------------------------------------------------------------
alter table public.xero_sync_logs enable row level security;

revoke all on table public.xero_sync_logs from anon;

-- Read only. Rows are inserted by the Edge Functions with the server-side key,
-- so no insert, update or delete policy exists: a signed-in user cannot
-- fabricate or erase an audit entry.
drop policy if exists xero_sync_logs_select_members on public.xero_sync_logs;
create policy xero_sync_logs_select_members on public.xero_sync_logs
  for select to authenticated
  using (public.workspace_member_role(workspace_id) is not null);

grant select on table public.xero_sync_logs to authenticated;
