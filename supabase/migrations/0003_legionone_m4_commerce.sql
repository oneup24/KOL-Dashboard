-- ============================================================================
-- LegionOne - Milestone 4 commerce
--
-- Two tables: the catalogue (commerce_products) and the order book that the
-- quotation drafts and purchase orders turn into (commerce_orders). Both hang
-- off a workspace and are scoped by row level security to that workspace's
-- owner, admin or member, the same way every other business table is.
--
-- Re-runnable: objects are created only if missing and every policy is
-- dropped before it is created.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- One row per sellable item, keyed by SKU inside a workspace. Stock lives in
-- stock_by_warehouse ({ "<warehouse id>": <units> }) so the assistant can pick
-- the location that actually holds the goods.
create table if not exists public.commerce_products (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces(id) on delete cascade,
  sku                text not null,
  name               text not null,
  unit_price_hkd     numeric(12,2) not null check (unit_price_hkd >= 0),
  unit_cost_hkd      numeric(12,2) not null default 0 check (unit_cost_hkd >= 0),
  stock_by_warehouse jsonb not null default '{}'::jsonb,
  reorder_threshold  integer not null default 10 check (reorder_threshold >= 0),
  status             text not null default 'active' check (status in ('active','archived')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (workspace_id, sku)
);

-- One row per quotation or sales order. The line items keep the shape the
-- dashboard writes ({ sku, quantity, unitPriceHkd }), while total_hkd and
-- cost_hkd are the queryable money facts. The id is supplied by the caller
-- because the dashboard's order numbers are its own.
create table if not exists public.commerce_orders (
  id             text primary key,
  workspace_id   uuid not null references public.workspaces(id) on delete cascade,
  order_type     text not null check (order_type in ('quotation','sales_order')),
  status         text not null default 'draft' check (status in ('draft','sent','confirmed','fulfilled','invoiced','cancelled')),
  client_entity_id text not null,
  client_name    text not null,
  warehouse_id   text not null,
  line_items     jsonb not null default '[]'::jsonb,
  total_hkd      numeric(12,2) not null check (total_hkd >= 0),
  cost_hkd       numeric(12,2) not null default 0,
  stock_deducted boolean not null default false,
  settlement_id  text,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------
create index if not exists commerce_products_workspace_id_sku_idx
  on public.commerce_products (workspace_id, sku);
create index if not exists commerce_orders_workspace_id_status_idx
  on public.commerce_orders (workspace_id, status);

-- ---------------------------------------------------------------------------
-- 3. Row level security
-- ---------------------------------------------------------------------------
alter table public.commerce_products enable row level security;
alter table public.commerce_orders enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Policies
--
-- Reads are open to any member of the workspace; writes are restricted to
-- owner, admin and member (a cpa_readonly membership may read but not write).
-- The role lookup goes through public.workspace_member_role(), which is
-- SECURITY DEFINER and binds the signed-in user itself, so no policy can be
-- talked into checking somebody else's membership.
-- ---------------------------------------------------------------------------

-- commerce_products ---------------------------------------------------------

drop policy if exists commerce_products_select_members on public.commerce_products;
create policy commerce_products_select_members on public.commerce_products
  for select to authenticated
  using (public.workspace_member_role(workspace_id) is not null);

drop policy if exists commerce_products_insert_members on public.commerce_products;
create policy commerce_products_insert_members on public.commerce_products
  for insert to authenticated
  with check (public.workspace_member_role(workspace_id) in ('owner','admin','member'));

-- WITH CHECK repeats the write guard, so a product can never be moved into a
-- workspace the caller is not a member of.
drop policy if exists commerce_products_update_members on public.commerce_products;
create policy commerce_products_update_members on public.commerce_products
  for update to authenticated
  using (public.workspace_member_role(workspace_id) in ('owner','admin','member'))
  with check (public.workspace_member_role(workspace_id) in ('owner','admin','member'));

drop policy if exists commerce_products_delete_members on public.commerce_products;
create policy commerce_products_delete_members on public.commerce_products
  for delete to authenticated
  using (public.workspace_member_role(workspace_id) in ('owner','admin','member'));

-- commerce_orders -----------------------------------------------------------

drop policy if exists commerce_orders_select_members on public.commerce_orders;
create policy commerce_orders_select_members on public.commerce_orders
  for select to authenticated
  using (public.workspace_member_role(workspace_id) is not null);

drop policy if exists commerce_orders_insert_members on public.commerce_orders;
create policy commerce_orders_insert_members on public.commerce_orders
  for insert to authenticated
  with check (public.workspace_member_role(workspace_id) in ('owner','admin','member'));

drop policy if exists commerce_orders_update_members on public.commerce_orders;
create policy commerce_orders_update_members on public.commerce_orders
  for update to authenticated
  using (public.workspace_member_role(workspace_id) in ('owner','admin','member'))
  with check (public.workspace_member_role(workspace_id) in ('owner','admin','member'));

drop policy if exists commerce_orders_delete_members on public.commerce_orders;
create policy commerce_orders_delete_members on public.commerce_orders
  for delete to authenticated
  using (public.workspace_member_role(workspace_id) in ('owner','admin','member'));

-- ---------------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------------

-- The anonymous role gets nothing: the public campaign pages never read the
-- commerce tables, and the assistant reaches them with the server-side key.
revoke all on table public.commerce_products from anon;
revoke all on table public.commerce_orders from anon;

grant select, insert, update, delete on table public.commerce_products to authenticated;
grant select, insert, update, delete on table public.commerce_orders to authenticated;
