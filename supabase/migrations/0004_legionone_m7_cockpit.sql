-- 0004 — M7 "Real MVP": Step 0 workspace settings, KOL cockpit columns and
-- participant magic links.
--
-- Additive and idempotent: every statement can run twice without error, and
-- nothing here drops or rewrites a row that migrations 0001–0003 created.
--
-- The migration carries three things:
--   1. the columns the dashboard already sends but the schema did not hold
--      (brand + pickup branches on the workspace, cockpit fields on a KOL
--      profile, delivery fields on an application),
--   2. a lookup key for the public magic link,
--   3. a SECURITY DEFINER RPC so a brand-new sign-up can create its own
--      workspace from the UI instead of waiting for a manual SQL bootstrap.

begin;

-- ---------------------------------------------------------------------------
-- 1. Step 0 — brand name and pickup branches on the workspace
--
-- The seed build hardcodes the FX Creations store list. A real workspace
-- carries its own branches, so the settings screen can stop showing another
-- company's shops.
-- ---------------------------------------------------------------------------

alter table public.workspaces
  add column if not exists brand_name text,
  add column if not exists stores jsonb not null default '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- 2. KOL profile — the M6/M7 cockpit fields
-- ---------------------------------------------------------------------------

alter table public.kol_profiles
  add column if not exists profile_url text,
  add column if not exists shipping_address text,
  add column if not exists lists text[] not null default '{}'::text[],
  add column if not exists last_synced_at timestamptz,
  add column if not exists reliability jsonb;

-- ---------------------------------------------------------------------------
-- 3. Application — magic link and fulfilment
--
-- The token is the only thing a public caller sends, so it needs its own
-- indexed column rather than a scan of the payload jsonb. Unique where it is
-- present: two participants must never share a link, and a record without a
-- token yet (an older row) is not a conflict.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- 4. Step 0 — self-service workspace creation
--
-- Why this cannot be a plain browser insert: workspaces_insert_owner checks
-- that an owner membership row already exists, so the very first workspace
-- can never be inserted through PostgREST. This function runs as its owner
-- (SECURITY DEFINER), so it bypasses RLS, and it binds the caller inside the
-- function — it never accepts a user id from the outside. The search_path is
-- pinned so a caller cannot shadow the tables it touches.
-- ---------------------------------------------------------------------------

create or replace function public.create_my_workspace(
  p_name text,
  p_brand_name text default null
)
returns table (id uuid, name text, slug text, role text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_name   text := trim(coalesce(p_name, ''));
  v_brand  text;
  v_slug   text;
  v_ws_id  uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if v_name = '' then
    raise exception 'A workspace name is required' using errcode = '22023';
  end if;

  v_brand := coalesce(nullif(trim(coalesce(p_brand_name, '')), ''), v_name);

  -- Human part of the slug, then a short random tail so two companies with
  -- the same name still get distinct workspaces.
  v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  if v_slug = '' then
    v_slug := 'workspace';
  end if;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  -- Aliased on purpose: the OUT parameters are named id/name/slug/role, and
  -- an unqualified column here would be ambiguous against them.
  insert into public.workspaces as w (name, slug, brand_name, stores)
  values (v_name, v_slug, v_brand, '[]'::jsonb)
  returning w.id into v_ws_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_ws_id, v_uid, 'owner')
  on conflict (workspace_id, user_id) do update set role = 'owner';

  return query select v_ws_id, v_name, v_slug, 'owner'::text;
end;
$$;

-- Only a signed-in user may call it: an anonymous caller has no auth.uid()
-- and must not be able to probe the function at all.
revoke all on function public.create_my_workspace(text, text) from public;
revoke all on function public.create_my_workspace(text, text) from anon;
grant execute on function public.create_my_workspace(text, text) to authenticated;

-- Close the M2 advisor warning: the role helper is a policy dependency, not
-- a public lookup service.
revoke execute on function public.workspace_member_role(uuid) from anon;

-- Step 0 settings are written straight through to the workspace row. RLS
-- policy workspaces_update_owner already restricts the update to the owner,
-- so the grant only widens the verb, not the reach.
grant update on table public.workspaces to authenticated;

commit;
