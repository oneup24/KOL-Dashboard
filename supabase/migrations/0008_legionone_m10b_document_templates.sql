-- M10B: Document Template Studio — workspace document_profile JSONB.
-- Additive and idempotent. No new tables.
begin;

alter table public.workspaces
  add column if not exists document_profile jsonb not null default '{}'::jsonb;

drop policy if exists workspaces_update_admin on public.workspaces;
create policy workspaces_update_admin
  on public.workspaces
  for update
  to authenticated
  using (public.workspace_member_role(id) in ('owner', 'admin'))
  with check (public.workspace_member_role(id) in ('owner', 'admin'));

commit;
