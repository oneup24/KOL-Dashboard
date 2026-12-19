-- 0006 — M9: Marketing ad spend rows for the Ad Spend & ROAS tracker.
--
-- Additive and idempotent: every statement can run twice without error, and
-- nothing here alters a row that migrations 0001–0005 created.
--
-- One table carries the lightweight ad spend tracker: a row with no parent_id
-- is a top-level period/channel entry, and a row pointing at parent_id is a
-- sub-row breakdown. Postgres cascades a parent delete to its children, which
-- matches the in-memory cascade in AdSpendContext.

begin;

create table if not exists public.marketing_ad_rows (
  id            text primary key,
  workspace_id  uuid not null references public.workspaces(id) on delete cascade,
  parent_id     text references public.marketing_ad_rows(id) on delete cascade,
  period        text not null default '',
  channel       text not null default '',
  label         text not null,
  spend_hkd     numeric(12,2) not null default 0,
  revenue_hkd   numeric(12,2) not null default 0,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists marketing_ad_rows_workspace_id_period_idx
  on public.marketing_ad_rows (workspace_id, period desc);

alter table public.marketing_ad_rows enable row level security;

revoke all on table public.marketing_ad_rows from anon;
grant select, insert, update, delete on table public.marketing_ad_rows to authenticated;

drop policy if exists marketing_ad_rows_select_members on public.marketing_ad_rows;
create policy marketing_ad_rows_select_members
  on public.marketing_ad_rows
  for select
  to authenticated
  using (
    public.workspace_member_role(workspace_id) is not null
  );

drop policy if exists marketing_ad_rows_insert_members on public.marketing_ad_rows;
create policy marketing_ad_rows_insert_members
  on public.marketing_ad_rows
  for insert
  to authenticated
  with check (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  );

drop policy if exists marketing_ad_rows_update_members on public.marketing_ad_rows;
create policy marketing_ad_rows_update_members
  on public.marketing_ad_rows
  for update
  to authenticated
  using (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  )
  with check (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  );

drop policy if exists marketing_ad_rows_delete_members on public.marketing_ad_rows;
create policy marketing_ad_rows_delete_members
  on public.marketing_ad_rows
  for delete
  to authenticated
  using (
    public.workspace_member_role(workspace_id) in ('owner','admin','member')
  );

commit;
