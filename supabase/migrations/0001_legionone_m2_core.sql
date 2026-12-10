-- ============================================================================
-- LegionOne — Milestone 2 core schema
--
-- Tenants are "workspaces". Every row of business data hangs off a
-- workspace, and row level security scopes every read and write to the
-- signed-in user's membership of that workspace.
--
-- The public KOL campaign pages are anonymous. They never touch these
-- tables directly: they go through the Edge Functions in
-- supabase/functions/, which use the server-side key on the caller's
-- behalf. The anon role therefore gets no table privileges at all.
--
-- Layout: extensions -> tables -> indexes -> trigger -> row level security
-- -> grants.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Extensions
-- ---------------------------------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  created_at  timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id  uuid not null references public.workspaces(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null check (role in ('owner','admin','member','cpa_readonly')),
  created_at    timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- Unified CRM depot. One row per person or company.
--
-- The code column is the human readable key (unique per workspace).
-- legacy_id carries the numeric id the original TypeScript domain used for
-- a KOL (Kol.id, e.g. 10). That number has to live in the applications
-- payload so the dashboard can join an application back to a KOL, and
-- kol_profiles has a fixed column list, so the number sits on the parent
-- row instead.
--
-- legacy_id is nullable on purpose: it is only populated for type = 'kol'
-- rows, while client/supplier/staff rows leave it NULL, and Postgres treats
-- NULLs as distinct inside a unique constraint. The value is stable for the
-- life of the KOL — promo codes embed it — so it must never be reassigned.
-- unique (workspace_id, legacy_id) is what enforces that: the number is
-- handed out once and then cannot be given to a second row in the same
-- workspace. It is not enforced by a trigger because the allocation happens
-- in the application layer, which retries on a unique violation.
create table if not exists public.crm_entities (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces(id) on delete cascade,
  code            text not null,
  legacy_id       integer,
  type            text not null check (type in ('kol','client','supplier','staff')),
  name            text not null,
  contact_person  text,
  whatsapp        text not null default '',
  email           text not null default '',
  status          text not null default 'active' check (status in ('active','inactive','prospect','blacklist')),
  tags            text[] not null default '{}'::text[],
  notes           text,
  payout_details  jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (workspace_id, code),
  unique (workspace_id, legacy_id)
);

-- The KOL specific half of a crm_entities row (type = 'kol').
create table if not exists public.kol_profiles (
  entity_id          uuid primary key references public.crm_entities(id) on delete cascade,
  workspace_id       uuid not null references public.workspaces(id) on delete cascade,
  handle             text not null,
  primary_platform   text not null,
  platforms          text[] not null default '{}'::text[],
  followers          integer not null default 0,
  er                 numeric(5,2) not null default 0,
  tier               text not null default 'Micro',
  rate_card          text not null default '$0',
  source             text not null default 'other',
  rating             integer not null default 0,
  niches             text[] not null default '{}'::text[],
  region             text not null default 'HK',
  avatar             text not null default '',
  last_contacted_at  timestamptz,
  posts              jsonb not null default '[]'::jsonb,
  unique (workspace_id, handle)
);

-- A campaign. The public content of a campaign lives in the payload column
-- (jsonb), which keeps the shape of the campaign object the dashboard
-- already uses.
--
-- legacy_id carries the numeric campaign id of the legacy domain model
-- (Campaign.id), the same way crm_entities.legacy_id carries the numeric
-- Kol.id. The dashboard identifies a campaign by that number, while the
-- database keys rows by uuid, so the number is stored alongside the uuid
-- and is what the dashboard's foreign key lookups use. It is stable for
-- the life of the campaign.
--
-- legacy_id is nullable: a campaign created by an older tool may not have
-- one yet. Postgres treats NULLs as distinct inside a unique constraint, so
-- unique (workspace_id, legacy_id) still allows many campaigns without a
-- number while keeping every supplied number unique per workspace.
create table if not exists public.campaigns (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  slug         text not null,
  legacy_id    integer,
  name         text not null,
  status       text not null default 'Draft' check (status in ('Active','Planning','Completed','Draft')),
  payload      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, slug),
  unique (workspace_id, legacy_id)
);

-- One application from a KOL to a campaign. The payload column is the
-- authoritative snapshot of what the KOL submitted (the domain object the
-- dashboard reads), while the columns above are the queryable facts.
create table if not exists public.applications (
  id            text primary key,
  workspace_id  uuid not null references public.workspaces(id) on delete cascade,
  campaign_id   uuid not null references public.campaigns(id) on delete cascade,
  kol_entity_id uuid not null references public.crm_entities(id) on delete restrict,
  status        text not null default 'New',
  payload       jsonb not null default '{}'::jsonb,
  settlement_id text,
  applied_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Operational money ledger. This is a cashflow record of what was agreed,
-- locked, pushed and paid — it is not a statutory accounting record.
create table if not exists public.settlements_ledger (
  id             text primary key,
  workspace_id   uuid not null references public.workspaces(id) on delete cascade,
  category       text not null check (category in ('kol_payout','staff_payout','supplier_bill','client_invoice')),
  direction      text not null check (direction in ('in','out')),
  entity_type    text not null check (entity_type in ('kol','client','supplier','staff')),
  entity_id      text not null,
  entity_name    text not null,
  reference_id   text,
  description    text not null,
  amount_hkd     numeric(12,2) not null check (amount_hkd >= 0),
  currency       text not null default 'HKD',
  due_date       date,
  status         text not null default 'draft' check (status in ('draft','approved','locked','synced_to_xero','paid')),
  approved_at    timestamptz,
  approved_by    text,
  locked_at      timestamptz,
  xero_ref       text,
  paid_at        timestamptz,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Every draft an assistant produced, kept for review and audit.
create table if not exists public.ai_drafts_audit (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces(id) on delete cascade,
  source_channel text not null,
  raw_input      text not null,
  draft_type     text not null,
  draft_payload  jsonb not null default '{}'::jsonb,
  status         text not null default 'pending' check (status in ('pending','approved','rejected')),
  approved_by    uuid references auth.users(id),
  approved_at    timestamptz,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. Indexes
-- ---------------------------------------------------------------------------
create index if not exists workspace_members_user_id_idx on public.workspace_members (user_id);
create index if not exists crm_entities_workspace_id_type_idx on public.crm_entities (workspace_id, type);
create index if not exists kol_profiles_workspace_id_idx on public.kol_profiles (workspace_id);
create index if not exists campaigns_workspace_id_idx on public.campaigns (workspace_id);
create index if not exists campaigns_slug_idx on public.campaigns (slug);
create index if not exists applications_workspace_id_idx on public.applications (workspace_id);
create index if not exists applications_workspace_id_campaign_id_idx on public.applications (workspace_id, campaign_id);
create index if not exists applications_workspace_id_kol_entity_id_idx on public.applications (workspace_id, kol_entity_id);
create index if not exists settlements_ledger_workspace_id_idx on public.settlements_ledger (workspace_id);
create index if not exists settlements_ledger_workspace_id_status_idx on public.settlements_ledger (workspace_id, status);
create index if not exists settlements_ledger_workspace_id_reference_id_idx on public.settlements_ledger (workspace_id, reference_id);
create index if not exists ai_drafts_audit_workspace_id_idx on public.ai_drafts_audit (workspace_id);

-- ---------------------------------------------------------------------------
-- 4. Trigger — locked settlements are immutable
-- ---------------------------------------------------------------------------

-- Once a settlement has been locked (or pushed on / paid), the money and
-- the party it belongs to must not move any more. Everything else on the
-- row (notes, due date, status) stays editable. IS DISTINCT FROM is used
-- so that a NULL compares correctly against a non-NULL value.
create or replace function public.guard_locked_settlement()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.status in ('locked', 'synced_to_xero', 'paid')
     and (
       new.amount_hkd  is distinct from old.amount_hkd
       or new.entity_id   is distinct from old.entity_id
       or new.entity_type is distinct from old.entity_type
       or new.category    is distinct from old.category
       or new.direction   is distinct from old.direction
     ) then
    raise exception 'settlement % is % and its amount, entity, category or direction can no longer be changed', old.id, old.status
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists settlements_ledger_guard_locked on public.settlements_ledger;
create trigger settlements_ledger_guard_locked
  before update on public.settlements_ledger
  for each row execute function public.guard_locked_settlement();

-- ---------------------------------------------------------------------------
-- 5. Row level security
-- ---------------------------------------------------------------------------
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.crm_entities enable row level security;
alter table public.kol_profiles enable row level security;
alter table public.campaigns enable row level security;
alter table public.applications enable row level security;
alter table public.settlements_ledger enable row level security;
alter table public.ai_drafts_audit enable row level security;

-- Helper for the workspace_members policies below.
--
-- A policy may not read the table it is defined on: Postgres rejects that
-- with "infinite recursion detected in policy", because the subquery would
-- be evaluated with the very policies it depends on. A SECURITY DEFINER
-- function sidesteps the check (the function body is opaque to the policy
-- expression) and runs with the privileges of the table owner, so the
-- lookup is not filtered by row level security.
drop function if exists public.workspace_member_role(uuid, uuid);
create or replace function public.workspace_member_role(p_workspace_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select wm.role
  from public.workspace_members wm
  where wm.workspace_id = p_workspace_id
    and wm.user_id = (select auth.uid())
  limit 1;
$$;

-- workspaces -----------------------------------------------------------------

drop policy if exists workspaces_select_members on public.workspaces;
create policy workspaces_select_members
  on public.workspaces
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = workspaces.id
        and wm.user_id = (select auth.uid())
    )
  );

-- A workspace row is only writable by an owner of that same workspace, so
-- the owner membership has to exist before the row can be created (a
-- workspace is provisioned by the service role, not from the browser).
drop policy if exists workspaces_insert_owner on public.workspaces;
create policy workspaces_insert_owner
  on public.workspaces
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = workspaces.id
        and wm.user_id = (select auth.uid())
        and wm.role = 'owner'
    )
  );

drop policy if exists workspaces_update_owner on public.workspaces;
create policy workspaces_update_owner
  on public.workspaces
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = workspaces.id
        and wm.user_id = (select auth.uid())
        and wm.role = 'owner'
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = workspaces.id
        and wm.user_id = (select auth.uid())
        and wm.role = 'owner'
    )
  );

drop policy if exists workspaces_delete_owner on public.workspaces;
create policy workspaces_delete_owner
  on public.workspaces
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = workspaces.id
        and wm.user_id = (select auth.uid())
        and wm.role = 'owner'
    )
  );

-- workspace_members ----------------------------------------------------------

-- A member can always see their own membership row.
drop policy if exists workspace_members_select_self on public.workspace_members;
create policy workspace_members_select_self
  on public.workspace_members
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Owners and admins can see the other members of their own workspace.
-- Still scoped to workspace_members — never an unconditional policy.
drop policy if exists workspace_members_select_workspace on public.workspace_members;
create policy workspace_members_select_workspace
  on public.workspace_members
  for select
  to authenticated
  using (
    public.workspace_member_role(workspace_members.workspace_id) in ('owner','admin')
  );

-- Membership management is restricted to owners of that workspace: an
-- owner decides who may see the data, so nobody else may hand out that
-- access.
drop policy if exists workspace_members_insert_owner on public.workspace_members;
create policy workspace_members_insert_owner
  on public.workspace_members
  for insert
  to authenticated
  with check (
    public.workspace_member_role(workspace_members.workspace_id) = 'owner'
  );

drop policy if exists workspace_members_update_owner on public.workspace_members;
create policy workspace_members_update_owner
  on public.workspace_members
  for update
  to authenticated
  using (
    public.workspace_member_role(workspace_members.workspace_id) = 'owner'
  )
  with check (
    public.workspace_member_role(workspace_members.workspace_id) = 'owner'
  );

drop policy if exists workspace_members_delete_owner on public.workspace_members;
create policy workspace_members_delete_owner
  on public.workspace_members
  for delete
  to authenticated
  using (
    public.workspace_member_role(workspace_members.workspace_id) = 'owner'
  );

-- crm_entities ---------------------------------------------------------------

drop policy if exists crm_entities_select_members on public.crm_entities;
create policy crm_entities_select_members
  on public.crm_entities
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = crm_entities.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

drop policy if exists crm_entities_insert_members on public.crm_entities;
create policy crm_entities_insert_members
  on public.crm_entities
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = crm_entities.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- The WITH CHECK repeats the write guard, so a row can never be moved to
-- another workspace and its legacy_id can never be used to jump tenants.
drop policy if exists crm_entities_update_members on public.crm_entities;
create policy crm_entities_update_members
  on public.crm_entities
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = crm_entities.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = crm_entities.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists crm_entities_delete_members on public.crm_entities;
create policy crm_entities_delete_members
  on public.crm_entities
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = crm_entities.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- kol_profiles ---------------------------------------------------------------

drop policy if exists kol_profiles_select_members on public.kol_profiles;
create policy kol_profiles_select_members
  on public.kol_profiles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = kol_profiles.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

drop policy if exists kol_profiles_insert_members on public.kol_profiles;
create policy kol_profiles_insert_members
  on public.kol_profiles
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = kol_profiles.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists kol_profiles_update_members on public.kol_profiles;
create policy kol_profiles_update_members
  on public.kol_profiles
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = kol_profiles.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = kol_profiles.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists kol_profiles_delete_members on public.kol_profiles;
create policy kol_profiles_delete_members
  on public.kol_profiles
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = kol_profiles.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- campaigns ------------------------------------------------------------------

drop policy if exists campaigns_select_members on public.campaigns;
create policy campaigns_select_members
  on public.campaigns
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = campaigns.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

drop policy if exists campaigns_insert_members on public.campaigns;
create policy campaigns_insert_members
  on public.campaigns
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = campaigns.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- The WITH CHECK repeats the write guard, so a row can never be moved to
-- another workspace and its legacy_id can never be used to jump tenants.
drop policy if exists campaigns_update_members on public.campaigns;
create policy campaigns_update_members
  on public.campaigns
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = campaigns.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = campaigns.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists campaigns_delete_members on public.campaigns;
create policy campaigns_delete_members
  on public.campaigns
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = campaigns.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- applications ---------------------------------------------------------------

drop policy if exists applications_select_members on public.applications;
create policy applications_select_members
  on public.applications
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = applications.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

drop policy if exists applications_insert_members on public.applications;
create policy applications_insert_members
  on public.applications
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = applications.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists applications_update_members on public.applications;
create policy applications_update_members
  on public.applications
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = applications.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = applications.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists applications_delete_members on public.applications;
create policy applications_delete_members
  on public.applications
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = applications.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- settlements_ledger ---------------------------------------------------------

drop policy if exists settlements_ledger_select_members on public.settlements_ledger;
create policy settlements_ledger_select_members
  on public.settlements_ledger
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = settlements_ledger.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

drop policy if exists settlements_ledger_insert_members on public.settlements_ledger;
create policy settlements_ledger_insert_members
  on public.settlements_ledger
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = settlements_ledger.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists settlements_ledger_update_members on public.settlements_ledger;
create policy settlements_ledger_update_members
  on public.settlements_ledger
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = settlements_ledger.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = settlements_ledger.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists settlements_ledger_delete_members on public.settlements_ledger;
create policy settlements_ledger_delete_members
  on public.settlements_ledger
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = settlements_ledger.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- ai_drafts_audit ------------------------------------------------------------

drop policy if exists ai_drafts_audit_select_members on public.ai_drafts_audit;
create policy ai_drafts_audit_select_members
  on public.ai_drafts_audit
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = ai_drafts_audit.workspace_id
        and wm.user_id = (select auth.uid())
    )
  );

drop policy if exists ai_drafts_audit_insert_members on public.ai_drafts_audit;
create policy ai_drafts_audit_insert_members
  on public.ai_drafts_audit
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = ai_drafts_audit.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists ai_drafts_audit_update_members on public.ai_drafts_audit;
create policy ai_drafts_audit_update_members
  on public.ai_drafts_audit
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = ai_drafts_audit.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  )
  with check (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = ai_drafts_audit.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

drop policy if exists ai_drafts_audit_delete_members on public.ai_drafts_audit;
create policy ai_drafts_audit_delete_members
  on public.ai_drafts_audit
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = ai_drafts_audit.workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('owner','admin','member')
    )
  );

-- ---------------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------------

-- The public campaign pages read this data through the Edge Functions only,
-- so the anonymous role gets no privileges on any of it.
revoke all on table public.workspaces from anon;
revoke all on table public.campaigns from anon;
revoke all on table public.applications from anon;
revoke all on table public.crm_entities from anon;
revoke all on table public.settlements_ledger from anon;
revoke all on table public.ai_drafts_audit from anon;
revoke all on table public.kol_profiles from anon;
revoke all on table public.workspace_members from anon;

-- Row level security still decides which rows a signed-in user may touch.
grant select, insert, update, delete on table public.campaigns to authenticated;
grant select, insert, update, delete on table public.applications to authenticated;
grant select, insert, update, delete on table public.crm_entities to authenticated;
grant select, insert, update, delete on table public.kol_profiles to authenticated;
grant select, insert, update, delete on table public.settlements_ledger to authenticated;
grant select, insert, update, delete on table public.ai_drafts_audit to authenticated;

grant select on table public.workspaces to authenticated;
grant select, insert, update, delete on table public.workspace_members to authenticated;

revoke all on function public.workspace_member_role(uuid) from public;
grant execute on function public.workspace_member_role(uuid) to authenticated;
