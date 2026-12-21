-- M10A.5 — Document Staging Inbox & CRM Depth
-- Additive and idempotent. No existing migration is modified.

begin;

-- 1. public.crm_entities
alter table public.crm_entities
  add column if not exists client_stage text not null default 'active'
    check (client_stage in ('lead', 'quoted', 'active', 'dormant', 'lost')),
  add column if not exists contacts jsonb not null default '[]'::jsonb;

-- 2. public.commerce_orders
alter table public.commerce_orders
  add column if not exists reference_no text,
  add column if not exists issue_date text,
  add column if not exists verified boolean not null default false,
  add column if not exists imported_from_inbox boolean not null default false;

-- 3. public.settlements_ledger
alter table public.settlements_ledger
  add column if not exists verified boolean not null default false,
  add column if not exists imported_from_inbox boolean not null default false;

-- 4. public.document_inbox
create table if not exists public.document_inbox (
  id                 text primary key,
  workspace_id       uuid not null references public.workspaces(id) on delete cascade,
  file_name          text not null,
  mime_type          text not null,
  provider           text not null default 'minimax',
  doc_type           text not null default 'quotation'
                       check (doc_type in ('quotation', 'invoice', 'receipt')),
  status             text not null default 'pending'
                       check (status in ('pending', 'imported', 'dismissed')),
  verified           boolean not null default false,
  imported           boolean not null default false,
  extracted_payload  jsonb not null default '{}'::jsonb,
  linked_client_id   text,
  linked_record_type text check (linked_record_type in ('quotation', 'invoice', 'receipt') or linked_record_type is null),
  linked_record_id   text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists document_inbox_workspace_status_created_idx
  on public.document_inbox (workspace_id, status, created_at desc);

alter table public.document_inbox enable row level security;
revoke all on table public.document_inbox from anon;
grant select, insert, update, delete on table public.document_inbox to authenticated;

drop policy if exists document_inbox_select_member on public.document_inbox;
create policy document_inbox_select_member on public.document_inbox
  for select
  to authenticated
  using (public.workspace_member_role(workspace_id) is not null);

drop policy if exists document_inbox_insert_member on public.document_inbox;
create policy document_inbox_insert_member on public.document_inbox
  for insert
  to authenticated
  with check (public.workspace_member_role(workspace_id) in ('owner', 'admin', 'member'));

drop policy if exists document_inbox_update_member on public.document_inbox;
create policy document_inbox_update_member on public.document_inbox
  for update
  to authenticated
  using (public.workspace_member_role(workspace_id) in ('owner', 'admin', 'member'))
  with check (public.workspace_member_role(workspace_id) in ('owner', 'admin', 'member'));

drop policy if exists document_inbox_delete_member on public.document_inbox;
create policy document_inbox_delete_member on public.document_inbox
  for delete
  to authenticated
  using (public.workspace_member_role(workspace_id) in ('owner', 'admin', 'member'));

commit;
