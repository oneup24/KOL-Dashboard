-- 0005 — M8A: CRM depth columns and real sales campaigns.
--
-- Additive and idempotent: every statement can run twice without error, and
-- nothing here drops or rewrites a row that migrations 0001–0004 created.
--
-- The migration carries two things:
--   1. the depth columns the CRM Clients & Suppliers screens now read and
--      write (category, external folder link and a historical baseline),
--   2. a real public.sales_campaigns table with workspace-scoped RLS, so the
--      Sales Campaigns screen stops showing seed data in Supabase mode.

begin;

-- ---------------------------------------------------------------------------
-- 1. CRM entity depth — category, folder link and the historical baseline
-- ---------------------------------------------------------------------------

alter table public.crm_entities
  add column if not exists category text,
  add column if not exists folder_url text,
  add column if not exists historical_amount_hkd numeric(12,2) not null default 0;

-- ---------------------------------------------------------------------------
-- 2. Sales campaigns — one row per campaign, the pool travels as jsonb
-- ---------------------------------------------------------------------------

create table if not exists public.sales_campaigns (
  id              text primary key,
  workspace_id    uuid not null references public.workspaces(id) on delete cascade,
  name            text not null,
  product_focus   text not null default '',
  pitch_deck_url  text,
  owner           text not null default '',
  status          text not null default 'Active' check (status in ('Active','Planning','Completed')),
  pool            jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists sales_campaigns_workspace_id_updated_at_idx
  on public.sales_campaigns (workspace_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- 3. RLS & grants — same membership guard as every other workspace table
-- ---------------------------------------------------------------------------

alter table public.sales_campaigns enable row level security;

revoke all on table public.sales_campaigns from anon;
grant select, insert, update, delete on table public.sales_campaigns to authenticated;

drop policy if exists sales_campaigns_select_members on public.sales_campaigns;
create policy sales_campaigns_select_members
  on public.sales_campaigns
  for select
  to authenticated
  using (
    public.workspace_member_role(workspace_id) is not null
  );

drop policy if exists sales_campaigns_insert_members on public.sales_campaigns;
create policy sales_campaigns_insert_members
  on public.sales_campaigns
  for insert
  to authenticated
  with check (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  );

drop policy if exists sales_campaigns_update_members on public.sales_campaigns;
create policy sales_campaigns_update_members
  on public.sales_campaigns
  for update
  to authenticated
  using (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  )
  with check (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  );

drop policy if exists sales_campaigns_delete_members on public.sales_campaigns;
create policy sales_campaigns_delete_members
  on public.sales_campaigns
  for delete
  to authenticated
  using (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  );

commit;
