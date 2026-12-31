-- =====================================================================
-- Everwake Orders · 021 · supermarkets
--
-- A second type of business in the same app (tenants.kind). A supermarket
-- has no AI agent, tables or kitchen; it has products with barcodes and a
-- counted stock. Its products, delivery areas, drivers, offers, customers,
-- online page and orders are the tables and functions a restaurant uses.
--
-- What is new:
--   · menu_items.barcodes / low_at / case_size
--   · stock_levels  how many are left, per product and branch
--   · stock_moves   every change and why; never edited, only added to
--   · stock_docs    a supplier's delivery, a count, damaged goods
--   · till_sales    sales in the shop, from Everwake's own till
--
-- One number everywhere: an online order, a till sale and the cashier
-- program all change the same level, through stock_move(). A product
-- nobody counted has no level, sells freely and still records its sales.
-- Whether it can be bought is read from the level at that moment, so a
-- sale never rebuilds the menu snapshot.
--
-- Two ways to run the shop's own sales (settings.stock.cashier):
--   'everwake'  sold on our till, by scanning
--   'program'   sold on their cashier program: its counts come through a
--               direct connection (020: pos_*), or it calls /api/v1
-- =====================================================================

alter table everwake.tenants add column if not exists kind text not null default 'restaurant';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tenants_kind_check') then
    alter table everwake.tenants add constraint tenants_kind_check check (kind in ('restaurant', 'supermarket'));
  end if;
end $$;

alter table everwake.menu_items add column if not exists barcodes text[] not null default '{}';
alter table everwake.menu_items add column if not exists low_at numeric(10, 3);      -- tell me at this many; null = the shop's own number
alter table everwake.menu_items add column if not exists case_size int;              -- pieces in a carton, as the supplier sells it
create index if not exists menu_items_barcodes_idx on everwake.menu_items using gin (barcodes) with (fastupdate = off);

create table if not exists everwake.stock_levels (
  item_id     uuid not null references everwake.menu_items(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  qty         numeric(12, 3) not null default 0,   -- below zero = more was sold than was counted in
  low_since   timestamptz,                         -- at or under the level to reorder at
  alerted_at  timestamptz,                         -- the branch was told
  counted_at  timestamptz,
  updated_at  timestamptz not null default now(),
  primary key (item_id, branch_id)
);
create index if not exists stock_levels_branch_idx on everwake.stock_levels (tenant_id, branch_id);
create index if not exists stock_levels_low_idx on everwake.stock_levels (tenant_id) where low_since is not null;

create table if not exists everwake.stock_docs (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  kind        text not null check (kind in ('delivery', 'count', 'waste', 'pos')),
  ref         text,                                -- the same request twice is saved once
  supplier    text,
  total_cost  numeric(12, 2),
  note        text,
  by_user     uuid,
  undone_at   timestamptz,
  created_at  timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index if not exists stock_docs_tenant_idx on everwake.stock_docs (tenant_id, created_at desc);

create table if not exists everwake.till_sales (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  ref         text not null,
  subtotal    numeric(12, 2) not null,
  discount    numeric(12, 2) not null default 0,
  vat         numeric(12, 2),
  total       numeric(12, 2) not null,
  offers      jsonb not null default '[]'::jsonb,
  paid_by     text not null check (paid_by in ('cash', 'card')),
  by_user     uuid,
  voided_at   timestamptz,
  void_by     uuid,
  void_reason text,
  created_at  timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index if not exists till_sales_day_idx on everwake.till_sales (tenant_id, created_at);

create table if not exists everwake.till_sale_lines (
  sale_id     bigint not null references everwake.till_sales(id) on delete cascade,
  line_no     int not null,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  item_id     uuid references everwake.menu_items(id) on delete set null,
  code        text,
  name        text not null,
  unit        text,
  quantity    numeric(12, 3) not null,
  unit_price  numeric(12, 2) not null,
  line_total  numeric(12, 2) not null,
  is_gift     boolean not null default false,
  primary key (sale_id, line_no)
);

create table if not exists everwake.stock_moves (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  item_id     uuid not null references everwake.menu_items(id) on delete cascade,
  -- order/order_back: an online order and its cancelling · till/till_back: our till · pos: sold on their cashier
  -- program · pos_in: its count went up · delivery · count · waste
  kind        text not null check (kind in ('order', 'order_back', 'till', 'till_back', 'pos', 'pos_in', 'delivery', 'count', 'waste')),
  qty         numeric(12, 3) not null,             -- + came in, − went out
  left_after  numeric(12, 3),                      -- null = nobody counted it yet
  order_id    bigint references everwake.orders(id) on delete set null,
  sale_id     bigint references everwake.till_sales(id) on delete set null,
  doc_id      bigint references everwake.stock_docs(id) on delete set null,
  by_user     uuid,
  created_at  timestamptz not null default now()
);
create index if not exists stock_moves_time_idx on everwake.stock_moves (tenant_id, created_at);
create index if not exists stock_moves_item_idx on everwake.stock_moves (item_id, created_at desc);
create index if not exists stock_moves_order_idx on everwake.stock_moves (order_id) where order_id is not null;

-- ---------------------------------------------------------------------
-- Settings: tenants.settings.stock over these
-- ---------------------------------------------------------------------
create or replace function everwake.default_stock()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'low_at', 5,              -- tell me when a product drops to this many (a product may have its own)
    'alert', true,            -- … on the branch's WhatsApp too
    'cover_days', 14,         -- what to order lasts this long
    'cashier', 'everwake')    -- who records the sales in the shop: everwake | program
$$;

create or replace function everwake.stock_settings(p_settings jsonb)
returns jsonb language sql immutable as $$
  select everwake.default_stock() || everwake.jobj(everwake.jobj(p_settings) -> 'stock')
$$;

-- what a supermarket starts with, over a restaurant's defaults
create or replace function everwake.shop_settings()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'stock', everwake.default_stock(),
    'network', jsonb_build_object('on', true, 'listed', false, 'assistants', false),
    'templates', jsonb_build_object(
      'status_accepted_ar', 'تمام ✅ طلبك رقم {order_no} اتأكد وبنجهزهولك دلوقتي.{eta}',
      'status_accepted_en', 'Your order {order_no} is confirmed ✅ We are putting it together now.{eta}',
      'status_ready_ar', 'طلبك رقم {order_no} جاهز، تقدر تيجي تستلمه من {branch} 🛍️',
      'status_ready_en', 'Your order {order_no} is ready to collect from {branch} 🛍️',
      'status_delivered_ar', 'طلبك وصل، شكراً إنك اشتريت من عندنا. لو في أي حاجة ناقصة ابعتلنا هنا.',
      'status_delivered_en', 'Your order has arrived. Thank you for shopping with us. If anything is missing, message us here.',
      'status_picked_up_ar', '', 'status_picked_up_en', ''))
$$;

-- ---------------------------------------------------------------------
-- Barcodes: written one way, and one active product each
-- ---------------------------------------------------------------------
-- a 12-digit American code and its 13-digit form are the same code
create or replace function everwake.norm_barcode(t text)
returns text language sql immutable parallel safe as $$
  select case when x ~ '^\d{12}$' then '0' || x else nullif(x, '') end
    from (select upper(regexp_replace(translate(coalesce(t, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9A-Za-z\-]', '', 'g')) as x) n
$$;

create or replace function everwake.menu_items_barcodes()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_name text; v_code text;
begin
  if tg_op = 'UPDATE' and new.barcodes = old.barcodes and new.is_active = old.is_active then return new; end if;
  new.barcodes := coalesce((select array_agg(distinct everwake.norm_barcode(b)) from unnest(new.barcodes) b where everwake.norm_barcode(b) is not null), '{}');
  if cardinality(new.barcodes) = 0 or not new.is_active then return new; end if;
  -- a file has already been checked as a whole (products_import)
  if current_setting('everwake.barcodes_checked', true) = 'on' then return new; end if;
  select i.name_ar, (select b from unnest(i.barcodes) b where b = any (new.barcodes) limit 1) into v_name, v_code
    from everwake.menu_items i
   where i.tenant_id = new.tenant_id and i.id <> new.id and i.is_active and i.barcodes && new.barcodes limit 1;
  if v_name is not null then raise exception 'BARCODE_TAKEN % · %', v_code, v_name using errcode = '23505'; end if;
  return new;
end $$;
drop trigger if exists menu_items_barcodes on everwake.menu_items;
create trigger menu_items_barcodes before insert or update of barcodes, is_active on everwake.menu_items
  for each row execute function everwake.menu_items_barcodes();

-- ---------------------------------------------------------------------
-- The level, and everything that changes it
-- ---------------------------------------------------------------------
-- running low: since when. A new low is a new alert
create or replace function everwake.stock_low_flag()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_low numeric;
begin
  select coalesce(i.low_at, (everwake.stock_settings(t.settings) ->> 'low_at')::numeric) into v_low
    from everwake.menu_items i join everwake.tenants t on t.id = i.tenant_id where i.id = new.item_id;
  if new.qty <= coalesce(v_low, 0) then new.low_since := coalesce(new.low_since, now());
  else new.low_since := null; new.alerted_at := null; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists stock_levels_low on everwake.stock_levels;
create trigger stock_levels_low before insert or update on everwake.stock_levels
  for each row execute function everwake.stock_low_flag();

-- the number to warn at changed, for one product or the whole shop: look again
create or replace function everwake.stock_low_changed()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
begin
  if tg_table_name = 'menu_items' then
    if new.low_at is distinct from old.low_at then
      update everwake.stock_levels set alerted_at = coalesce(alerted_at, now()) where item_id = new.id;
    end if;
  elsif new.settings -> 'stock' -> 'low_at' is distinct from old.settings -> 'stock' -> 'low_at' then
    update everwake.stock_levels set alerted_at = coalesce(alerted_at, now()) where tenant_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists menu_items_low on everwake.menu_items;
create trigger menu_items_low after update of low_at on everwake.menu_items
  for each row execute function everwake.stock_low_changed();
drop trigger if exists tenants_low on everwake.tenants;
create trigger tenants_low after update of settings on everwake.tenants
  for each row execute function everwake.stock_low_changed();

-- p_qty: + came in, − went out; with p_set, what is there now. Answers what is left.
create or replace function everwake.stock_move(p_tenant uuid, p_branch uuid, p_item uuid, p_kind text, p_qty numeric, p_set boolean default false,
                                               p_order bigint default null, p_sale bigint default null, p_doc bigint default null, p_user uuid default null)
returns numeric language plpgsql as $$
declare l everwake.stock_levels%rowtype; v_delta numeric := p_qty; v_kind text := p_kind; v_left numeric; v_user uuid := coalesce(p_user, everwake.current_user_id());
begin
  select * into l from everwake.stock_levels where item_id = p_item and branch_id = p_branch for update;
  if not found and (p_set or p_kind = 'delivery') then
    insert into everwake.stock_levels (item_id, branch_id, tenant_id, alerted_at) values (p_item, p_branch, p_tenant, now()) on conflict do nothing;
    select * into l from everwake.stock_levels where item_id = p_item and branch_id = p_branch for update;
    if p_set then v_kind := 'count'; end if;
  elsif not found then
    -- nobody counted it: the sale is still worth knowing
    insert into everwake.stock_moves (tenant_id, branch_id, item_id, kind, qty, order_id, sale_id, doc_id, by_user)
    values (p_tenant, p_branch, p_item, v_kind, v_delta, p_order, p_sale, p_doc, v_user);
    return null;
  end if;
  if p_set then v_delta := p_qty - l.qty; end if;
  if v_kind = 'pos' and p_set and v_delta > 0 then v_kind := 'pos_in'; end if;
  v_left := l.qty + v_delta;
  update everwake.stock_levels
     set qty = v_left,
         counted_at = case when v_kind = 'count' then now() else counted_at end,
         -- whoever counts, bins or orders in is looking at the shelf: only sales send an alert
         alerted_at = case when v_kind in ('count', 'waste', 'delivery') then now() else alerted_at end
   where item_id = p_item and branch_id = p_branch;
  if v_delta <> 0 then
    insert into everwake.stock_moves (tenant_id, branch_id, item_id, kind, qty, left_after, order_id, sale_id, doc_id, by_user)
    values (p_tenant, p_branch, p_item, v_kind, v_delta, v_left, p_order, p_sale, p_doc, v_user);
  end if;
  return v_left;
end $$;

-- the least that can be sold: one piece, or the smallest weight
create or replace function everwake.stock_least(p_unit text, p_step numeric, p_min numeric)
returns numeric language sql immutable parallel safe as $$
  select case when p_unit = 'kg' then coalesce(p_min, p_step, 0.25) else 1 end
$$;

-- An order takes its products when it is placed, and gives them back when it is refused or cancelled: once each.
-- At commit, when its lines are there.
create or replace function everwake.orders_to_stock()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare o everwake.orders%rowtype; r record;
begin
  if not exists (select 1 from everwake.tenants t where t.id = new.tenant_id and t.kind = 'supermarket') then return null; end if;
  select * into o from everwake.orders where id = new.id for update;
  if not found or o.status = 'draft' or o.branch_id is null then return null; end if;
  if o.status in ('rejected', 'cancelled') then
    for r in select m.item_id, m.branch_id, -sum(m.qty) as q from everwake.stock_moves m where m.order_id = o.id
              group by 1, 2 having sum(m.qty) <> 0 order by 1 loop
      perform everwake.stock_move(o.tenant_id, r.branch_id, r.item_id, 'order_back', r.q, false, o.id);
    end loop;
  elsif not exists (select 1 from everwake.stock_moves m where m.order_id = o.id) then
    for r in select coalesce(oi.item_id, mi.id) as item_id, sum(oi.quantity) as q
               from everwake.order_items oi
               left join everwake.menu_items mi on oi.item_id is null and mi.tenant_id = o.tenant_id and mi.code = oi.item_code
              where oi.order_id = o.id and coalesce(oi.item_id, mi.id) is not null group by 1 order by 1 loop
      perform everwake.stock_move(o.tenant_id, o.branch_id, r.item_id, 'order', -r.q, false, o.id);
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists orders_stock_new on everwake.orders;
create constraint trigger orders_stock_new after insert on everwake.orders
  deferrable initially deferred for each row execute function everwake.orders_to_stock();
drop trigger if exists orders_stock on everwake.orders;
create constraint trigger orders_stock after update of status on everwake.orders
  deferrable initially deferred for each row when (old.status is distinct from new.status) execute function everwake.orders_to_stock();

-- What this cart asks for and the branch doesn't have: [{code, name, left}], or null.
-- The levels stay locked until the order is in, so the last one is sold once.
create or replace function everwake.stock_short(p_tenant uuid, p_branch uuid, p_items jsonb)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform 1 from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id
   where l.branch_id = p_branch and i.tenant_id = p_tenant and i.code in (select x ->> 'code' from jsonb_array_elements(p_items) x)
   order by l.item_id for update of l;
  select jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name_ar, 'name_en', i.name_en, 'unit', i.unit, 'left', greatest(l.qty, 0)) order by i.name_ar) into v
    from (select x ->> 'code' as code, sum((x ->> 'quantity')::numeric) as q from jsonb_array_elements(p_items) x group by 1) a
    join everwake.menu_items i on i.tenant_id = p_tenant and i.code = a.code
    join everwake.stock_levels l on l.item_id = i.id and l.branch_id = p_branch
   where l.qty < a.q;
  return v;
end $$;

-- the team at a branch: what they may see and change there
create or replace function everwake.stock_access(p_tenant uuid, p_branch uuid, p_roles text[] default array['owner', 'manager', 'staff'])
returns void language plpgsql stable as $$
begin
  perform everwake.require_role(p_tenant, p_roles);
  if not exists (select 1 from everwake.branches where id = p_branch and tenant_id = p_tenant) then raise exception 'branch not found'; end if;
  if everwake.current_user_id() is not null and not everwake.can_see_branch(p_tenant, p_branch) then
    raise exception 'not allowed for this branch' using errcode = '42501';
  end if;
end $$;

-- A supplier's delivery, a count of the shelf, or goods taken off it.
-- p: branch_id, kind delivery|count|waste, ref, supplier, total_cost, note, lines [{item_id, qty}]
create or replace function everwake.stock_change(p_tenant uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  v_branch uuid := nullif(p ->> 'branch_id', '')::uuid;
  v_kind   text := p ->> 'kind';
  v_ref    text := left(nullif(btrim(p ->> 'ref'), ''), 80);
  v_doc    bigint;
  v_left   jsonb := '{}'::jsonb;
  r record;
begin
  perform everwake.stock_access(p_tenant, v_branch);
  if coalesce(v_kind, '') not in ('delivery', 'count', 'waste') then raise exception 'unknown change'; end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  if exists (select 1 from jsonb_array_elements(p -> 'lines') x where (x ->> 'qty')::numeric is null or (x ->> 'qty')::numeric < 0
               or v_kind <> 'count' and (x ->> 'qty')::numeric = 0 or (x ->> 'qty')::numeric > 1000000) then
    return jsonb_build_object('ok', false, 'error', 'QUANTITY');
  end if;
  insert into everwake.stock_docs (tenant_id, branch_id, kind, ref, supplier, total_cost, note, by_user)
  values (p_tenant, v_branch, v_kind, v_ref, left(nullif(btrim(p ->> 'supplier'), ''), 120), nullif(p ->> 'total_cost', '')::numeric,
          left(nullif(btrim(p ->> 'note'), ''), 300), everwake.current_user_id())
  on conflict (tenant_id, ref) do nothing returning id into v_doc;
  if v_doc is null then return jsonb_build_object('ok', true, 'already', true); end if;
  for r in select i.id, case when v_kind = 'count' then max((x ->> 'qty')::numeric) else sum((x ->> 'qty')::numeric) end as q
             from jsonb_array_elements(p -> 'lines') x
             join everwake.menu_items i on i.id = (x ->> 'item_id')::uuid and i.tenant_id = p_tenant group by 1 order by 1 loop
    v_left := v_left || jsonb_build_object(r.id::text,
      everwake.stock_move(p_tenant, v_branch, r.id, v_kind, case when v_kind = 'waste' then -r.q else r.q end, v_kind = 'count', p_doc => v_doc));
  end loop;
  return jsonb_build_object('ok', true, 'id', v_doc, 'left', v_left);
end $$;

-- entered by mistake: a delivery or damaged goods, taken back as a whole
create or replace function everwake.stock_undo(p_doc bigint)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare d everwake.stock_docs%rowtype; r record;
begin
  select * into d from everwake.stock_docs where id = p_doc for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.stock_access(d.tenant_id, d.branch_id);
  if d.by_user is distinct from everwake.current_user_id() then perform everwake.require_role(d.tenant_id, array['owner', 'manager']); end if;
  if d.kind not in ('delivery', 'waste') then return jsonb_build_object('ok', false, 'error', 'COUNT_AGAIN'); end if;
  if d.undone_at is not null then return jsonb_build_object('ok', true, 'already', true); end if;
  update everwake.stock_docs set undone_at = now() where id = d.id;
  for r in select m.item_id, -sum(m.qty) as q from everwake.stock_moves m where m.doc_id = d.id group by 1 having sum(m.qty) <> 0 order by 1 loop
    perform everwake.stock_move(d.tenant_id, d.branch_id, r.item_id, d.kind, r.q, p_doc => d.id);
    -- it was the only thing we knew about this product: nobody counted it again, not "sold out"
    delete from everwake.stock_levels l where l.item_id = r.item_id and l.branch_id = d.branch_id
       and not exists (select 1 from everwake.stock_moves m where m.item_id = r.item_id and m.branch_id = d.branch_id
                          and m.left_after is not null and m.kind in ('count', 'delivery', 'pos', 'pos_in') and m.doc_id is distinct from d.id);
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- The till. The dashboard's server prices the basket (the same way as an
-- online cart) and saves it here; a sale is never refused for stock: the
-- customer is holding it.
-- p: tenant_id, branch_id, user_id, ref, paid_by, subtotal, discount, vat, total, offers, lines
-- ---------------------------------------------------------------------
create or replace function everwake.till_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare s everwake.till_sales%rowtype; v_tenant uuid := (p ->> 'tenant_id')::uuid; r record;
begin
  insert into everwake.till_sales (tenant_id, branch_id, ref, subtotal, discount, vat, total, offers, paid_by, by_user)
  select v_tenant, b.id, p ->> 'ref', (p ->> 'subtotal')::numeric, coalesce((p ->> 'discount')::numeric, 0), (p ->> 'vat')::numeric, (p ->> 'total')::numeric,
         coalesce(p -> 'offers', '[]'::jsonb), p ->> 'paid_by', nullif(p ->> 'user_id', '')::uuid
    from everwake.branches b where b.id = (p ->> 'branch_id')::uuid and b.tenant_id = v_tenant
  on conflict (tenant_id, ref) do nothing returning * into s;
  if s.id is null then
    select * into s from everwake.till_sales where tenant_id = v_tenant and ref = p ->> 'ref';
    if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
    return jsonb_build_object('ok', true, 'id', s.id, 'total', s.total, 'at', s.created_at, 'already', true);
  end if;
  insert into everwake.till_sale_lines (sale_id, line_no, tenant_id, item_id, code, name, unit, quantity, unit_price, line_total, is_gift)
  select s.id, x.n::int, v_tenant, i.id, x.l ->> 'code', coalesce(x.l ->> 'display_name', i.name_ar, '?'), x.l ->> 'unit',
         (x.l ->> 'quantity')::numeric, (x.l ->> 'unit_price')::numeric, (x.l ->> 'line_total')::numeric, coalesce((x.l ->> 'gift')::boolean, false)
    from jsonb_array_elements(p -> 'lines') with ordinality as x(l, n)
    left join everwake.menu_items i on i.tenant_id = v_tenant and i.code = x.l ->> 'code';
  for r in select l.item_id, sum(l.quantity) as q from everwake.till_sale_lines l where l.sale_id = s.id and l.item_id is not null group by 1 order by 1 loop
    perform everwake.stock_move(v_tenant, s.branch_id, r.item_id, 'till', -r.q, p_sale => s.id, p_user => s.by_user);
  end loop;
  return jsonb_build_object('ok', true, 'id', s.id, 'total', s.total, 'at', s.created_at);
end $$;

create or replace function everwake.till_void(p_sale bigint, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare s everwake.till_sales%rowtype; r record;
begin
  select * into s from everwake.till_sales where id = p_sale for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.stock_access(s.tenant_id, s.branch_id);
  -- a cashier cancels their own sale; anyone else's, or a day later, is the manager's
  if s.by_user is distinct from everwake.current_user_id() or s.created_at < now() - interval '1 day' then
    perform everwake.require_role(s.tenant_id, array['owner', 'manager']);
  end if;
  if s.voided_at is not null then return jsonb_build_object('ok', true, 'already', true); end if;
  update everwake.till_sales set voided_at = now(), void_by = everwake.current_user_id(), void_reason = left(nullif(btrim(p_reason), ''), 200) where id = s.id;
  for r in select m.item_id, -sum(m.qty) as q from everwake.stock_moves m where m.sale_id = s.id group by 1 having sum(m.qty) <> 0 order by 1 loop
    perform everwake.stock_move(s.tenant_id, s.branch_id, r.item_id, 'till_back', r.q, p_sale => s.id);
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- the products a branch sells, for its till: prices, barcodes and what is left, from its own menu
create or replace function everwake.till_catalog(p_tenant uuid, p_branch uuid, p_codes text[] default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare lk jsonb;
begin
  perform everwake.stock_access(p_tenant, p_branch);
  perform everwake.ensure_snapshot(p_tenant);
  select lookup into lk from everwake.menu_snapshot where tenant_id = p_tenant and scope = p_branch::text;
  return jsonb_build_object(
    'vat_percent', (select vat_percent from everwake.branches where id = p_branch),
    'timezone', (select timezone from everwake.tenants where id = p_tenant),
    -- offers for anyone who walks in: not a gift code, a first order or a delivery
    'offers', coalesce((select jsonb_agg(o) from everwake.menu_snapshot s, jsonb_array_elements(coalesce(s.lookup -> 'offers', '[]'::jsonb)) o
                         where s.tenant_id = p_tenant and s.scope = 'all' and o ->> 'promo_code' is null and not coalesce((o ->> 'first_order_only')::boolean, false)
                           and o ->> 'every_nth_order' is null and o ->> 'kind' <> 'free_delivery'), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'id', i.id, 'code', i.code, 'name', i.name_ar, 'name_en', i.name_en, 'price', (e.value ->> 'price')::numeric, 'unit', i.unit,
               'qty_step', i.qty_step, 'category_id', i.category_id, 'barcodes', case when cardinality(i.barcodes) > 0 then to_jsonb(i.barcodes) end,
               'left', l.qty, 'photo', (select m.url from everwake.item_media m where m.item_id = i.id order by m.is_primary desc, m.sort limit 1)))
               order by i.name_ar)
        from jsonb_each(coalesce(lk -> 'items', '{}'::jsonb)) e
        join everwake.menu_items i on i.id = (e.value ->> 'id')::uuid
        left join everwake.stock_levels l on l.item_id = i.id and l.branch_id = p_branch
       -- pricing one basket needs only its products, and whatever an offer may give with them
       where p_codes is null or i.code = any (p_codes)
          or i.code in (select o ->> 'free_item_code' from everwake.menu_snapshot s, jsonb_array_elements(coalesce(s.lookup -> 'offers', '[]'::jsonb)) o where s.tenant_id = p_tenant and s.scope = 'all')), '[]'::jsonb));
end $$;

-- a day at the till: its totals for whoever closes it, and its sales
create or replace function everwake.till_day(p_tenant uuid, p_branch uuid, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare v_tz text; v_from timestamptz; v_all boolean;
begin
  perform everwake.stock_access(p_tenant, p_branch);
  v_all := everwake.require_role(p_tenant, array['owner', 'manager', 'staff']) in ('owner', 'manager', 'system');
  select timezone into v_tz from everwake.tenants where id = p_tenant;
  v_from := coalesce(p_day, (now() at time zone v_tz)::date)::timestamp at time zone v_tz;
  return (
    with s as (select * from everwake.till_sales where tenant_id = p_tenant and branch_id = p_branch and created_at >= v_from and created_at < v_from + interval '1 day')
    select jsonb_build_object(
      'count', count(*) filter (where voided_at is null), 'total', coalesce(sum(total) filter (where voided_at is null), 0),
      'cash', coalesce(sum(total) filter (where voided_at is null and paid_by = 'cash'), 0),
      'card', coalesce(sum(total) filter (where voided_at is null and paid_by = 'card'), 0),
      'sales', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'total', x.total, 'paid_by', x.paid_by, 'voided', x.voided_at is not null,
                 'by', (select coalesce(m.display_name, m.email) from everwake.tenant_members m where m.tenant_id = p_tenant and m.user_id = x.by_user),
                 'can_void', x.voided_at is null and (v_all or x.by_user = everwake.current_user_id()),
                 'lines', (select jsonb_agg(jsonb_build_object('name', l.name, 'quantity', l.quantity, 'unit', l.unit, 'line_total', l.line_total) order by l.line_no)
                             from everwake.till_sale_lines l where l.sale_id = x.id)) order by x.id desc)
                   from (select * from s order by id desc limit 200) x), '[]'::jsonb))
      from s);
end $$;

-- ---------------------------------------------------------------------
-- The stock page
-- ---------------------------------------------------------------------
-- what to order so the shelf lasts: whole cartons when the size is known
create or replace function everwake.stock_order_qty(p_per_day numeric, p_left numeric, p_low numeric, p_case int, p_cover numeric)
returns numeric language sql immutable as $$
  select case when n <= 0 then 0 when coalesce(p_case, 0) > 1 then ceil(n / p_case) * p_case else ceil(n) end
    from (select greatest(p_per_day * p_cover, p_low * 2) - greatest(p_left, 0) as n) x
$$;

-- what sells per day: over the last 30 days, or since the first sale (a week at least, so a busy first day is not a habit)
create or replace function everwake.stock_days(p_tenant uuid)
returns numeric language sql stable as $$
  select coalesce((select least(30, greatest(7, extract(epoch from now() - m.created_at) / 86400)) from everwake.stock_moves m
                    where m.tenant_id = p_tenant and m.kind in ('order', 'till', 'pos') order by m.created_at limit 1), 30)
$$;

-- p_branch null = every branch the caller sees, added up
-- never one product at a time: a shop that has just come in with thousands is still a guess of 1 to the planner
create or replace function everwake.stock_board(p_tenant uuid, p_branch uuid default null, p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp set enable_nestloop = off as $$
declare v_s jsonb; v_br uuid[]; v_low numeric; v_cover numeric; v_days int := least(greatest(coalesce(p_days, 7), 1), 90); v_age numeric := everwake.stock_days(p_tenant);
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager', 'staff']);
  select everwake.stock_settings(settings) into v_s from everwake.tenants where id = p_tenant;
  v_low := (v_s ->> 'low_at')::numeric; v_cover := (v_s ->> 'cover_days')::numeric;
  select array_agg(b.id) into v_br from everwake.branches b
   where b.tenant_id = p_tenant and b.is_active and (p_branch is null or b.id = p_branch)
     and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, b.id));
  return jsonb_build_object('settings', v_s, 'days', v_days,
    -- their cashier program, when its counts come from there
    'program', (select jsonb_build_object('provider', c.provider, 'name', c.name, 'last_ok_at', c.last_ok_at, 'last_error', c.last_error)
                  from everwake.pos_connections c where c.tenant_id = p_tenant and c.status = 'on' and coalesce((c.options ->> 'stock')::boolean, true) limit 1),
    'items', coalesce((
    with mv as (
      select m.item_id, -sum(m.qty) filter (where m.kind in ('order', 'order_back', 'till', 'till_back', 'pos') and m.created_at >= now() - make_interval(days => v_days)) as sold,
             -sum(m.qty) filter (where m.kind in ('order', 'order_back', 'till', 'till_back', 'pos') and m.created_at >= now() - interval '30 days') as sold30,
             max(m.created_at) filter (where m.kind = 'delivery' and m.qty > 0) as last_in
        from everwake.stock_moves m
       where m.tenant_id = p_tenant and m.branch_id = any (v_br) and m.created_at >= now() - make_interval(days => greatest(v_days, 30))
       group by 1),
    lv as (
      select l.item_id, sum(greatest(l.qty, 0)) as q, bool_or(l.low_since is not null) as low, bool_or(l.qty <= 0) as gone, bool_or(l.qty < 0) as under,
             jsonb_object_agg(l.branch_id, l.qty) as at
        from everwake.stock_levels l where l.tenant_id = p_tenant and l.branch_id = any (v_br) group by 1)
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', i.id, 'code', i.code, 'name_ar', i.name_ar, 'name_en', i.name_en, 'cat', i.category_id, 'unit', i.unit, 'price', i.price,
             'barcodes', case when cardinality(i.barcodes) > 0 then to_jsonb(i.barcodes) end, 'low_at', i.low_at, 'case', i.case_size,
             'photo', (select m.url from everwake.item_media m where m.item_id = i.id order by m.is_primary desc, m.sort limit 1),
             'off', case when not i.is_available or not i.orderable then true end,
             'left', lv.q, 'at', lv.at, 'under', nullif(lv.under, false),
             'state', case when lv.item_id is null then 'new' when lv.gone then 'out' when lv.low then 'low' else 'ok' end,
             'sold', nullif(greatest(mv.sold, 0), 0), 'last_in', mv.last_in,
             'order', case when lv.gone or lv.low then nullif(everwake.stock_order_qty(greatest(coalesce(mv.sold30, 0), 0) / v_age, lv.q, coalesce(i.low_at, v_low), i.case_size, v_cover), 0) end))
             order by i.name_ar)
      from everwake.menu_items i
      left join lv on lv.item_id = i.id
      left join mv on mv.item_id = i.id
     where i.tenant_id = p_tenant and i.is_active), '[]'::jsonb));
end $$;

-- one product: every branch, and its last movements
create or replace function everwake.stock_item(p_item uuid, p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare i everwake.menu_items%rowtype;
begin
  select * into i from everwake.menu_items where id = p_item;
  if not found then raise exception 'item not found'; end if;
  perform everwake.require_role(i.tenant_id, array['owner', 'manager', 'staff']);
  return jsonb_build_object(
    'levels', coalesce((select jsonb_object_agg(l.branch_id, jsonb_build_object('qty', l.qty, 'counted_at', l.counted_at)) from everwake.stock_levels l where l.item_id = i.id
                         and (everwake.current_user_id() is null or everwake.can_see_branch(i.tenant_id, l.branch_id))), '{}'::jsonb),
    'moves', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'at', m.created_at, 'kind', m.kind, 'qty', m.qty, 'left', m.left_after, 'branch_id', m.branch_id,
                 'order_no', (select o.order_no from everwake.orders o where o.id = m.order_id), 'supplier', d.supplier, 'note', d.note, 'undone', d.undone_at is not null,
                 'by', (select coalesce(tm.display_name, tm.email) from everwake.tenant_members tm where tm.tenant_id = i.tenant_id and tm.user_id = m.by_user)) order by m.id desc)
               from (select * from everwake.stock_moves x where x.item_id = i.id and (p_branch is null or x.branch_id = p_branch)
                        and (everwake.current_user_id() is null or everwake.can_see_branch(i.tenant_id, x.branch_id)) order by x.id desc limit 40) m
               left join everwake.stock_docs d on d.id = m.doc_id), '[]'::jsonb));
end $$;

-- the deliveries and damaged goods entered lately
create or replace function everwake.stock_docs_list(p_tenant uuid, p_branch uuid default null, p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare v_money boolean;
begin
  v_money := everwake.require_role(p_tenant, array['owner', 'manager', 'staff']) in ('owner', 'manager', 'system');
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'at', d.created_at, 'branch_id', d.branch_id, 'supplier', d.supplier, 'note', d.note,
             'total_cost', case when v_money then d.total_cost end, 'undone', d.undone_at is not null,
             'can_undo', d.kind in ('delivery', 'waste') and d.undone_at is null and (v_money or d.by_user = everwake.current_user_id()),
             'by', (select coalesce(m.display_name, m.email) from everwake.tenant_members m where m.tenant_id = p_tenant and m.user_id = d.by_user),
             'lines', coalesce((select jsonb_agg(jsonb_build_object('name_ar', i.name_ar, 'name_en', i.name_en, 'unit', i.unit, 'qty', x.q) order by x.first)
                         from (select m.item_id, min(m.id) as first, (array_agg(m.qty order by m.id))[1] as q from everwake.stock_moves m where m.doc_id = d.id group by 1) x
                         join everwake.menu_items i on i.id = x.item_id), '[]'::jsonb)) order by d.id desc)
      from (select * from everwake.stock_docs x where x.tenant_id = p_tenant and x.kind in ('delivery', 'waste') and (p_branch is null or x.branch_id = p_branch)
               and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, x.branch_id))
             order by x.id desc limit least(greatest(p_limit, 1), 200)) d), '[]'::jsonb);
end $$;

-- the number beside "Stock" in the menu
create or replace function everwake.stock_low_count(p_tenant uuid)
returns int language plpgsql stable security definer set search_path = everwake, pg_temp as $$
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager', 'staff']);
  return (select count(distinct l.item_id) from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active
           where l.tenant_id = p_tenant and l.low_since is not null
             and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, l.branch_id)));
end $$;

-- "running low", on the branch's WhatsApp: once per dip, everything that dipped in one message (from the housekeeping)
create or replace function everwake.stock_alerts()
returns int language plpgsql as $$
declare r record; n int := 0;
begin
  for r in
    with due as (
      select l.item_id, l.branch_id from everwake.stock_levels l join everwake.tenants t on t.id = l.tenant_id join everwake.menu_items i on i.id = l.item_id
       where l.low_since is not null and l.alerted_at is null and t.status in ('onboarding', 'live') and i.is_active
         and (everwake.stock_settings(t.settings) ->> 'alert')::boolean limit 2000 for update of l skip locked),
    u as (update everwake.stock_levels l set alerted_at = now() from due where l.item_id = due.item_id and l.branch_id = due.branch_id returning l.*)
    select u.tenant_id, u.branch_id, b.name_ar as branch, (select count(*) from everwake.branches x where x.tenant_id = u.tenant_id and x.is_active) as branches,
           count(*) as n, (array_agg('• ' || i.name_ar || ': ' || case when u.qty <= 0 then 'خلص' else 'فاضل ' || trim_scale(u.qty) || case when i.unit = 'kg' then ' كيلو' else '' end end
                                       || case when o.q > 0 then '، اطلب ' || trim_scale(o.q) || case when i.unit = 'kg' then ' كيلو' else '' end else '' end order by u.qty, i.name_ar))[1:12] as lines
      from u join everwake.menu_items i on i.id = u.item_id join everwake.branches b on b.id = u.branch_id join everwake.tenants t on t.id = u.tenant_id
      cross join lateral (select everwake.stock_settings(t.settings) as s) st
      cross join lateral (select everwake.stock_order_qty(greatest(coalesce(-sum(m.qty), 0), 0) / everwake.stock_days(u.tenant_id), u.qty, coalesce(i.low_at, (st.s ->> 'low_at')::numeric), i.case_size, (st.s ->> 'cover_days')::numeric) as q
                            from everwake.stock_moves m where m.item_id = u.item_id and m.branch_id = u.branch_id and m.created_at >= now() - interval '30 days'
                             and m.kind in ('order', 'order_back', 'till', 'till_back', 'pos')) o
     group by 1, 2, 3 loop
    perform everwake.queue_ops_ticket(r.tenant_id, r.branch_id, '📦 أصناف قربت تخلص' || case when r.branches > 1 then ' في ' || r.branch else '' end || E'\n'
      || array_to_string(r.lines, E'\n') || case when r.n > 12 then E'\n' || 'و' || (r.n - 12) || ' صنف تاني في المخزن' else '' end);
    n := n + r.n;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Products from a file. Matched by barcode, then by name.
-- p_rows: [{name, name_en, barcode, category, price, unit piece|kg, quantity, low_at, case_size}]
-- p_branch: where the quantities are (null = leave the stock alone)
-- ---------------------------------------------------------------------
create or replace function everwake.products_import(p_tenant uuid, p_rows jsonb, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare n_new int; n_upd int; n_cat int; n_counted int := 0; v_seq int; v_sort int; v_doc bigint; r record;
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  if p_branch is not null then perform everwake.stock_access(p_tenant, p_branch); end if;
  if jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 20000 then return jsonb_build_object('ok', false, 'error', 'TOO_MANY'); end if;
  drop table if exists pg_temp.imp;
  create temp table imp on commit drop as
    select x.n::int as n, left(btrim(x.r ->> 'name'), 200) as name, left(nullif(btrim(x.r ->> 'name_en'), ''), 200) as name_en, everwake.norm(x.r ->> 'name') as nkey,
           everwake.norm_barcode(x.r ->> 'barcode') as barcode, left(nullif(btrim(x.r ->> 'category'), ''), 120) as cat, everwake.norm(x.r ->> 'category') as ckey,
           nullif(x.r ->> 'price', '')::numeric as price, case when x.r ->> 'unit' = 'kg' then 'kg' when x.r ->> 'unit' = 'piece' then 'piece' end as unit,
           nullif(x.r ->> 'quantity', '')::numeric as qty, nullif(x.r ->> 'low_at', '')::numeric as low_at, nullif(x.r ->> 'case_size', '')::numeric::int as case_size,
           null::uuid as item_id, false as is_new, null::uuid as cat_id
      from jsonb_array_elements(p_rows) with ordinality as x(r, n) where coalesce(btrim(x.r ->> 'name'), '') <> '';
  -- the same product twice in the file: its last line
  delete from imp where n not in (select distinct on (barcode) n from imp where barcode is not null order by barcode, n desc) and barcode is not null;
  delete from imp where barcode is null and n not in (select distinct on (nkey) n from imp where barcode is null order by nkey, n desc);

  insert into everwake.menu_categories (tenant_id, name_ar, sort)
  select p_tenant, c.cat, 1000 + (row_number() over (order by c.n)) * 10
    from (select distinct on (ckey) ckey, cat, n from imp where ckey <> '' order by ckey, n) c
   where not exists (select 1 from everwake.menu_categories m where m.tenant_id = p_tenant and c.ckey in (everwake.norm(m.name_ar), everwake.norm(m.name_en)));
  get diagnostics n_cat = row_count;
  update imp set cat_id = m.id from everwake.menu_categories m where imp.ckey <> '' and m.tenant_id = p_tenant and imp.ckey in (everwake.norm(m.name_ar), everwake.norm(m.name_en));
  update everwake.menu_categories set is_active = true where tenant_id = p_tenant and not is_active and id in (select cat_id from imp);

  drop table if exists pg_temp.own;
  create temp table own on commit drop as
    select i.id, everwake.norm(i.name_ar) as nkey, everwake.norm(i.name_en) as ekey, i.barcodes, i.is_active from everwake.menu_items i where i.tenant_id = p_tenant;
  create index on own (nkey); analyze own; analyze imp;
  update imp set item_id = x.id from (select distinct on (b.b) b.b, o.id from own o, unnest(o.barcodes) b(b) order by b.b, o.is_active desc) x where imp.barcode = x.b;
  -- by name only when a barcode doesn't say otherwise: two sizes may share a name
  update imp set item_id = x.id
    from (select distinct on (o.id) o.id, i.n from imp i
            join (select distinct on (nkey) nkey, id, barcodes from own order by nkey, is_active desc, id) o on o.nkey = i.nkey
           where i.item_id is null and (i.barcode is null or cardinality(o.barcodes) = 0) and not exists (select 1 from imp y where y.item_id = o.id)
           order by o.id, i.n) x
   where imp.n = x.n;
  -- two lines for one product (it has two barcodes): the last one
  delete from imp where item_id is not null and n not in (select distinct on (item_id) n from imp where item_id is not null order by item_id, n desc);

  perform set_config('everwake.barcodes_checked', 'on', true);
  update everwake.menu_items i
     set name_ar = case when imp.barcode is not null then imp.name else i.name_ar end, name_en = coalesce(imp.name_en, i.name_en), price = coalesce(imp.price, i.price),
         category_id = coalesce(imp.cat_id, i.category_id), unit = coalesce(imp.unit, i.unit), low_at = coalesce(imp.low_at, i.low_at),
         case_size = coalesce(imp.case_size, i.case_size), is_active = true,
         barcodes = case when imp.barcode is null or imp.barcode = any (i.barcodes) then i.barcodes else i.barcodes || imp.barcode end
    from imp where i.id = imp.item_id
     -- only what the file changes
     and (not i.is_active or imp.barcode is not null and (imp.name is distinct from i.name_ar or not imp.barcode = any (i.barcodes)) or imp.name_en is distinct from coalesce(i.name_en, imp.name_en) and imp.name_en is not null
          or coalesce(imp.price, i.price) is distinct from i.price or coalesce(imp.cat_id, i.category_id) is distinct from i.category_id or coalesce(imp.unit, i.unit) <> i.unit
          or coalesce(imp.low_at, i.low_at) is distinct from i.low_at or coalesce(imp.case_size, i.case_size) is distinct from i.case_size);
  select count(*) into n_upd from imp where item_id is not null;

  update imp set item_id = gen_random_uuid(), is_new = true where item_id is null;
  get diagnostics n_new = row_count;
  if n_new > 0 then
    -- after what is there: a big sheet comes in parts, and keeps its order
    select coalesce(max(i.sort), 0) into v_sort from everwake.menu_items i where i.tenant_id = p_tenant;
    update everwake.tenants set item_seq = n_new + greatest(item_seq, (select coalesce(max(substr(i.code, 2)::int), 0) from everwake.menu_items i where i.tenant_id = p_tenant))
     where id = p_tenant returning item_seq - n_new into v_seq;
    insert into everwake.menu_items (id, tenant_id, code, category_id, name_ar, name_en, unit, qty_step, min_qty, price, barcodes, low_at, case_size, sort)
    select imp.item_id, p_tenant, 'M' || to_char(v_seq + row_number() over (order by imp.n), 'FM99000'), imp.cat_id, imp.name, imp.name_en, coalesce(imp.unit, 'piece'),
           case when imp.unit = 'kg' then 0.25 end, case when imp.unit = 'kg' then 0.25 end, imp.price,
           case when imp.barcode is null then '{}'::text[] else array[imp.barcode] end, imp.low_at, imp.case_size, imp.n + v_sort
      from imp where imp.is_new;
  end if;
  perform set_config('everwake.barcodes_checked', '', true);

  if p_branch is not null and exists (select 1 from imp where qty is not null) then
    insert into everwake.stock_docs (tenant_id, branch_id, kind, by_user) values (p_tenant, p_branch, 'count', everwake.current_user_id()) returning id into v_doc;
    for r in select item_id, qty from imp where qty is not null order by item_id loop
      perform everwake.stock_move(p_tenant, p_branch, r.item_id, 'count', greatest(r.qty, 0), true, p_doc => v_doc);
      n_counted := n_counted + 1;
    end loop;
  end if;
  -- thousands at once: the next page opens with what the tables hold now, not in a minute when autovacuum looks
  if n_new + n_counted > 500 then analyze everwake.menu_items; analyze everwake.stock_levels; analyze everwake.stock_moves; end if;
  return jsonb_build_object('ok', true, 'created', n_new, 'updated', n_upd, 'categories', n_cat, 'counted', n_counted);
end $$;

-- ---------------------------------------------------------------------
-- Their cashier program
-- ---------------------------------------------------------------------
-- What our online orders took from the shelf and its count doesn't show yet: still on the way there. (Once there,
-- it counts: in Odoo an open bill doesn't move the stock, so the reader takes open bills off itself.)
create or replace function everwake.pos_pending(p_id uuid)
returns table (branch_id uuid, item_id uuid, qty numeric) language sql stable as $$
  select o.branch_id, m.item_id, -sum(m.qty)
    from everwake.pos_connections c
    join everwake.orders o on o.tenant_id = c.tenant_id and c.branches ? o.branch_id::text and o.status not in ('draft', 'rejected', 'cancelled') and o.placed_at > now() - interval '3 days'
    join everwake.stock_moves m on m.order_id = o.id
    left join everwake.pos_jobs j on j.connection_id = c.id and j.order_id = o.id and j.kind = 'order'
   where c.id = p_id
     and case when o.status in ('delivered', 'picked_up') then j.status in ('queued', 'sending', 'failed') else j.status is distinct from 'sent' end
   group by 1, 2
$$;

-- every product there, for choosing one by hand (pos_view only counts them)
create or replace function everwake.pos_catalog(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return '[]'::jsonb; end if;
  perform everwake.require_role(c.tenant_id, array['owner', 'manager']);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x -> 'id', 'name', x -> 'name', 'name_en', x -> 'name_en', 'price', x -> 'price', 'category', x -> 'category')), '[]'::jsonb)
            from jsonb_array_elements(c.catalog) x);
end $$;

-- the price written there is the price here (the till may add the tax on top of it; the shelf says what is paid)
create or replace function everwake.pos_prices(p_id uuid)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare n int;
begin
  update everwake.menu_items m set price = x.price
    from (select i.tenant_id, i.item_code, round((p ->> 'price')::numeric * (1 + case when (p ->> 'adds_tax')::boolean then coalesce((p ->> 'tax_added')::numeric, 0) else 0 end / 100), 2) as price
            from everwake.pos_connections c cross join lateral jsonb_array_elements(c.catalog) p join everwake.pos_items i on i.connection_id = c.id and i.pos_id = p ->> 'id'
           where c.id = p_id) x
   where m.tenant_id = x.tenant_id and m.code = x.item_code and m.is_active and x.price > 0 and m.price is distinct from x.price;
  get diagnostics n = row_count;
  return n;
end $$;

-- how many are left there, per branch: [{pos_id, place (our branch), quantity}]. Fewer than last time = sold there;
-- more = came in. A first look is only a count.
create or replace function everwake.pos_levels(p_id uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare r record; n int := 0;
begin
  for r in
    with said as (select x ->> 'pos_id' as pos_id, (x ->> 'place')::uuid as branch_id, (x ->> 'quantity')::numeric as qty
                    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x where x ->> 'quantity' is not null and nullif(x ->> 'place', '') is not null),
    pend as materialized (select * from everwake.pos_pending(p_id))
    select distinct on (i.id, b.id) i.tenant_id, i.id as item_id, b.id as branch_id, said.qty - coalesce(pend.qty, 0) as qty
      from said join everwake.pos_items pi on pi.connection_id = p_id and pi.pos_id = said.pos_id
      join everwake.menu_items i on i.tenant_id = pi.tenant_id and i.code = pi.item_code and i.is_active
      join everwake.branches b on b.id = said.branch_id and b.tenant_id = pi.tenant_id
      left join pend on pend.item_id = i.id and pend.branch_id = b.id
      left join everwake.stock_levels l on l.item_id = i.id and l.branch_id = b.id
     where l.qty is distinct from said.qty - coalesce(pend.qty, 0) order by i.id, b.id loop
    perform everwake.stock_move(r.tenant_id, r.branch_id, r.item_id, 'pos', r.qty, true);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Sales on their program, one by one (/api/v1/sales, or Foodics' closed orders). A receipt counts once.
-- p: branch_code or branch_id, ref, lines [{item_code | barcode, quantity}] (a return is a minus)
create or replace function everwake.api_sale(p_tenant uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_branch uuid; v_ref text := left(nullif(btrim(p ->> 'ref'), ''), 80); v_doc bigint; v_missing jsonb; v_left jsonb := '[]'::jsonb; r record;
begin
  if (select kind from everwake.tenants where id = p_tenant) <> 'supermarket' then return jsonb_build_object('ok', false, 'error', 'NOT_A_SUPERMARKET'); end if;
  select b.id into v_branch from everwake.branches b where b.tenant_id = p_tenant and b.is_active
     and case when nullif(p ->> 'branch_id', '') is not null then b.id::text = p ->> 'branch_id'
              when nullif(p ->> 'branch_code', '') is not null then b.code = p ->> 'branch_code'
              else (select count(*) from everwake.branches x where x.tenant_id = p_tenant and x.is_active) = 1 end;
  if v_branch is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
  if v_ref is null then return jsonb_build_object('ok', false, 'error', 'REF_MISSING'); end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  insert into everwake.stock_docs (tenant_id, branch_id, kind, ref) values (p_tenant, v_branch, 'pos', 'pos:' || v_branch || ':' || v_ref)
  on conflict (tenant_id, ref) do nothing returning id into v_doc;
  if v_doc is null then return jsonb_build_object('ok', true, 'already', true); end if;
  for r in select i.id, i.code, sum((x ->> 'quantity')::numeric) as q
             from jsonb_array_elements(p -> 'lines') x
             join everwake.menu_items i on i.tenant_id = p_tenant and i.is_active
              and (i.code = upper(x ->> 'item_code') or x ->> 'item_code' is null and i.barcodes @> array[everwake.norm_barcode(x ->> 'barcode')])
            group by 1, 2 having sum((x ->> 'quantity')::numeric) <> 0 order by 1 loop
    v_left := v_left || jsonb_build_object('item_code', r.code, 'left', everwake.stock_move(p_tenant, v_branch, r.id, 'pos', -r.q, p_doc => v_doc));
  end loop;
  select jsonb_agg(coalesce(x ->> 'item_code', x ->> 'barcode')) into v_missing from jsonb_array_elements(p -> 'lines') x
   where not exists (select 1 from everwake.menu_items i where i.tenant_id = p_tenant and i.is_active
                       and (i.code = upper(x ->> 'item_code') or x ->> 'item_code' is null and i.barcodes @> array[everwake.norm_barcode(x ->> 'barcode')]));
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'items', v_left, 'not_found', v_missing));
end $$;

-- the products Foodics sold since the last look: its product → ours, then as any sale
create or replace function everwake.pos_sales(p_id uuid, p_sales jsonb)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; s jsonb; n int := 0; v jsonb;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return 0; end if;
  for s in select * from jsonb_array_elements(coalesce(p_sales, '[]'::jsonb)) loop
    -- one of ours, sent there: already taken from the shelf
    continue when exists (select 1 from everwake.pos_jobs j where j.connection_id = c.id and j.pos_ref = s ->> 'ref');
    select jsonb_agg(jsonb_build_object('item_code', i.item_code, 'quantity', x -> 'quantity')) into v
      from jsonb_array_elements(s -> 'lines') x join everwake.pos_items i on i.connection_id = c.id and i.pos_id = x ->> 'pos_id';
    continue when v is null;
    if not coalesce((everwake.api_sale(c.tenant_id, jsonb_build_object('branch_id', s ->> 'branch_id', 'ref', s ->> 'ref', 'lines', v)) ->> 'already')::boolean, false) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- A message on the shop's WhatsApp: no agent reads it. The customer gets the link to the ordering page, at most
-- once in twelve hours and never while an order of theirs is on its way; the team answers the rest on the phone.
-- ---------------------------------------------------------------------
create or replace function everwake.shop_reply(t everwake.tenants, p_conversation bigint, p_customer bigint, p_text text)
returns jsonb language plpgsql as $$
declare v_en boolean; v_link text; r jsonb := jsonb_build_object('route', 'paused', 'send_apology', false);
begin
  if not everwake.network_open(t) then return r; end if;
  if exists (select 1 from everwake.orders o where o.tenant_id = t.id and o.customer_id = p_customer and o.placed_at > now() - interval '12 hours') then return r; end if;
  update everwake.conversations set state = state || jsonb_build_object('shop_link_at', now())
   where id = p_conversation and coalesce((state ->> 'shop_link_at')::timestamptz, '-infinity') < now() - interval '12 hours';
  if not found then return r; end if;
  v_en := case when p_text ~ '[ء-ي]' then false when p_text ~ '[A-Za-z]' then true else t.default_language = 'en' end;
  v_link := rtrim(coalesce(nullif(everwake.network_settings(t.settings) ->> 'site_url', ''), 'https://orders.everwake.tech'), '/') || '/eat/' || t.slug;
  return r || jsonb_build_object('send_apology', true, 'apology_text', case when v_en
    then 'Welcome to ' || coalesce(nullif(t.name_en, ''), t.name_ar) || ' 👋' || E'\n' || 'Order here: ' || v_link || E'\n' || 'For anything else, write to us here and we will reply.'
    else 'أهلاً بيك في ' || t.name_ar || ' 👋' || E'\n' || 'اطلب من هنا: ' || v_link || E'\n' || 'ولو محتاج أي حاجة تانية اكتبلنا هنا وهنرد عليك.' end);
end $$;

-- ---------------------------------------------------------------------
-- What the owner looks at
-- ---------------------------------------------------------------------
-- money that came in, online and in the shop, as one list
create or replace function everwake.shop_sales(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns table (src text, id bigint, branch_id uuid, at timestamptz, total numeric) language sql stable as $$
  select 'online', o.id, o.branch_id, o.placed_at, coalesce(o.total, 0) from everwake.orders o
   where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled')
  union all
  select 'till', s.id, s.branch_id, s.created_at, s.total from everwake.till_sales s
   where s.tenant_id = p_tenant and s.created_at >= p_from and s.created_at < p_to and s.voided_at is null
  union all
  -- on their cashier program: it says how many went, not for how much; worth our prices
  select 'program', m.id, m.branch_id, m.created_at, -m.qty * coalesce(i.price, 0) from everwake.stock_moves m join everwake.menu_items i on i.id = m.item_id
   where m.tenant_id = p_tenant and m.kind = 'pos' and m.created_at >= p_from and m.created_at < p_to
$$;
-- … and what was in it
create or replace function everwake.shop_lines(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns table (src text, branch_id uuid, at timestamptz, item_id uuid, name text, unit text, qty numeric, money numeric) language sql stable as $$
  select 'online', o.branch_id, o.placed_at, coalesce(oi.item_id, i.id), oi.name, oi.unit, oi.quantity, coalesce(oi.line_total, 0)
    from everwake.orders o join everwake.order_items oi on oi.order_id = o.id
    left join everwake.menu_items i on oi.item_id is null and i.tenant_id = p_tenant and i.code = oi.item_code
   where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled')
  union all
  select 'till', s.branch_id, s.created_at, l.item_id, l.name, l.unit, l.quantity, l.line_total
    from everwake.till_sales s join everwake.till_sale_lines l on l.sale_id = s.id
   where s.tenant_id = p_tenant and s.created_at >= p_from and s.created_at < p_to and s.voided_at is null
  union all
  select 'program', m.branch_id, m.created_at, m.item_id, i.name_ar, i.unit, -m.qty, -m.qty * coalesce(i.price, 0)
    from everwake.stock_moves m join everwake.menu_items i on i.id = m.item_id
   where m.tenant_id = p_tenant and m.kind = 'pos' and m.created_at >= p_from and m.created_at < p_to
$$;

-- the first screen: today against the same hours yesterday, what waits, what runs low. Money for owners and managers
create or replace function everwake.shop_today(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare t everwake.tenants%rowtype; v_money boolean; v_day timestamptz; v_br uuid[]; v_s jsonb; v_age numeric := everwake.stock_days(p_tenant);
begin
  v_money := everwake.require_role(p_tenant, array['owner', 'manager', 'staff']) in ('owner', 'manager', 'system');
  select * into t from everwake.tenants where id = p_tenant;
  v_s := everwake.stock_settings(t.settings);
  v_day := (now() at time zone t.timezone)::date::timestamp at time zone t.timezone;
  select array_agg(b.id) into v_br from everwake.branches b where b.tenant_id = p_tenant and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, b.id));
  return (
    with s as (select x.*, x.at >= v_day as today from everwake.shop_sales(p_tenant, v_day - interval '1 day', now() + interval '1 minute') x where x.branch_id = any (v_br))
    select jsonb_build_object(
      'online', jsonb_build_object('count', count(*) filter (where today and src = 'online'), 'total', case when v_money then coalesce(sum(total) filter (where today and src = 'online'), 0) end),
      'till', jsonb_build_object('count', count(*) filter (where today and src = 'till'), 'total', case when v_money then coalesce(sum(total) filter (where today and src = 'till'), 0) end),
      'program', case when v_money then coalesce(sum(total) filter (where today and src = 'program'), 0) end,
      'yesterday', case when v_money then coalesce(sum(total) filter (where not today and at < now() - interval '1 day'), 0) end,
      'open', (select jsonb_build_object('placed', count(*) filter (where o.status = 'placed'), 'picking', count(*) filter (where o.status in ('accepted', 'preparing')),
                        'ready', count(*) filter (where o.status = 'ready'), 'out', count(*) filter (where o.status = 'out_for_delivery'))
                 from everwake.orders o where o.tenant_id = p_tenant and o.branch_id = any (v_br) and o.placed_at > now() - interval '2 days'
                  and o.status in ('placed', 'accepted', 'preparing', 'ready', 'out_for_delivery')),
      'low', (select count(distinct l.item_id) from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active where l.tenant_id = p_tenant and l.branch_id = any (v_br) and l.low_since is not null),
      'low_items', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name_ar', x.name_ar, 'name_en', x.name_en, 'unit', x.unit, 'left', x.qty, 'branch_id', x.branch_id, 'order', x.o) order by x.qty <= 0 desc, x.sold desc, x.qty)
          from (select i.id, i.name_ar, i.name_en, i.unit, l.qty, l.branch_id, m.sold,
                       everwake.stock_order_qty(m.sold / v_age, l.qty, coalesce(i.low_at, (v_s ->> 'low_at')::numeric), i.case_size, (v_s ->> 'cover_days')::numeric) as o
                  from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active
                  cross join lateral (select greatest(coalesce(-sum(mv.qty), 0), 0) as sold from everwake.stock_moves mv where mv.item_id = l.item_id and mv.branch_id = l.branch_id
                                        and mv.created_at > now() - interval '30 days' and mv.kind in ('order', 'order_back', 'till', 'till_back', 'pos')) m
                 where l.tenant_id = p_tenant and l.branch_id = any (v_br) and l.low_since is not null order by l.qty <= 0 desc, m.sold desc, l.qty limit 6) x), '[]'::jsonb),
      'top', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'name_en', (select i.name_en from everwake.menu_items i where i.id = x.id), 'unit', x.unit, 'qty', x.q) order by x.q desc)
          from (select max(li.item_id::text)::uuid as id, max(li.name) as name, max(li.unit) as unit, sum(li.qty) as q from everwake.shop_lines(p_tenant, v_day, now() + interval '1 minute') li where li.branch_id = any (v_br)
                 group by coalesce(li.item_id::text, li.name) order by sum(li.qty) desc limit 5) x), '[]'::jsonb),
      'days', case when v_money then (select jsonb_agg(jsonb_build_object('day', g.d::date, 'online', coalesce(x.o, 0), 'shop', coalesce(x.t, 0)) order by g.d)
          from generate_series((v_day at time zone t.timezone) - interval '13 days', v_day at time zone t.timezone, interval '1 day') g(d)
          left join (select (y.at at time zone t.timezone)::date as d, sum(y.total) filter (where y.src = 'online') as o, sum(y.total) filter (where y.src <> 'online') as t
                       from everwake.shop_sales(p_tenant, v_day - interval '13 days', now() + interval '1 minute') y where y.branch_id = any (v_br) group by 1) x on x.d = g.d::date) end)
      from s);
end $$;

-- the reports page
create or replace function everwake.shop_report(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare t everwake.tenants%rowtype; v_prev timestamptz := p_from - (p_to - p_from);
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  select * into t from everwake.tenants where id = p_tenant;
  return (
    with s as (select * from everwake.shop_sales(p_tenant, p_from, p_to)),
    p as (select * from everwake.shop_sales(p_tenant, v_prev, p_from)),
    li as (select coalesce(x.item_id::text, x.name) as k, max(x.item_id::text)::uuid as id, max(x.name) as name, max(x.unit) as unit, sum(x.qty) as q, sum(x.money) as r from everwake.shop_lines(p_tenant, p_from, p_to) x group by 1),
    lp as (select coalesce(x.item_id::text, x.name) as k, max(x.item_id::text)::uuid as id, max(x.name) as name, max(x.unit) as unit, sum(x.qty) as q from everwake.shop_lines(p_tenant, v_prev, p_from) x group by 1),
    ord as (select o.*, exists (select 1 from everwake.orders x where x.customer_id = o.customer_id and x.placed_at < o.placed_at and x.status not in ('draft', 'rejected', 'cancelled')) as came_back
              from everwake.orders o where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled'))
    select jsonb_build_object(
      'online', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where src = 'online'),
      'till', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where src = 'till'),
      'program', (select coalesce(sum(total), 0) from s where src = 'program'),
      'prev', (select jsonb_build_object('count', count(*) filter (where src <> 'program'), 'total', coalesce(sum(total), 0)) from p),
      'cancelled', (select count(*) from everwake.orders o where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status in ('rejected', 'cancelled')),
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'online', o, 'shop', tl, 'count', n) order by d)
                            from (select (at at time zone t.timezone)::date as d, coalesce(sum(total) filter (where src = 'online'), 0) as o, coalesce(sum(total) filter (where src <> 'online'), 0) as tl, count(*) filter (where src <> 'program') as n from s group by 1) x), '[]'::jsonb),
      'by_weekday_hour', coalesce((select jsonb_agg(jsonb_build_object('dow', dw, 'hour', h, 'orders', n) order by dw, h)
                            from (select extract(dow from at at time zone t.timezone)::int as dw, extract(hour from at at time zone t.timezone)::int as h, count(*) as n from s where src <> 'program' group by 1, 2) x), '[]'::jsonb),
      'top_items', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'name_en', (select i.name_en from everwake.menu_items i where i.id = x.id), 'unit', x.unit, 'quantity', x.q, 'revenue', x.r, 'prev_quantity', coalesce(x.pq, 0)) order by x.r desc)
                            from (select li.*, lp.q as pq from li left join lp using (k) order by li.r desc limit 10) x), '[]'::jsonb),
      'falling', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'name_en', (select i.name_en from everwake.menu_items i where i.id = x.id), 'unit', x.unit, 'quantity', x.q, 'prev_quantity', x.pq) order by x.pq - x.q desc)
                            from (select lp.id, lp.name, lp.unit, coalesce(li.q, 0) as q, lp.q as pq from lp left join li using (k) where lp.q >= 3 and coalesce(li.q, 0) < lp.q * 0.7 order by lp.q - coalesce(li.q, 0) desc limit 6) x), '[]'::jsonb),
      -- money asleep on the shelf: in stock since before the period, and hardly sold in it
      'slow', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name_ar, 'name_en', x.name_en, 'unit', x.unit, 'left', x.q, 'sold', x.sold, 'value', x.q * coalesce(x.price, 0)) order by x.q * coalesce(x.price, 0) desc)
                            from (select i.id, i.name_ar, i.name_en, i.unit, i.price, l.q, coalesce(li.q, 0) as sold
                                    from (select item_id, sum(qty) as q from everwake.stock_levels where tenant_id = p_tenant and qty > 0 group by 1) l
                                    join everwake.menu_items i on i.id = l.item_id and i.is_active and i.created_at < p_from
                                    left join li on li.k = i.id::text
                                   where coalesce(li.q, 0) < l.q * 0.1 order by l.q * coalesce(i.price, 0) desc limit 8) x), '[]'::jsonb),
      'stock', (select jsonb_build_object('value', coalesce(sum(greatest(l.qty, 0) * coalesce(i.price, 0)), 0), 'counted', count(distinct l.item_id),
                         'low', count(distinct l.item_id) filter (where l.low_since is not null), 'out', count(distinct l.item_id) filter (where l.qty <= 0))
                  from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active where l.tenant_id = p_tenant),
      'bought', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total_cost), 0)) from everwake.stock_docs where tenant_id = p_tenant and kind = 'delivery' and undone_at is null and created_at >= p_from and created_at < p_to),
      'customers', (select jsonb_build_object('new', count(distinct customer_id) filter (where not came_back), 'returning', count(distinct customer_id) filter (where came_back)) from ord),
      'customers_by_week', coalesce((select jsonb_agg(jsonb_build_object('week', w, 'customers', n) order by w)
                            from (select date_trunc('week', (o.placed_at at time zone t.timezone) + interval '2 days')::date - 2 as w, count(distinct o.customer_id) as n from everwake.orders o
                                   where o.tenant_id = p_tenant and o.placed_at >= least(p_from, p_to - interval '56 days') and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled') and o.customer_id is not null group by 1) x), '[]'::jsonb),
      'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', k, 'orders', n) order by n desc) from (select coalesce(delivery_method, 'pickup') as k, count(*) as n from ord group by 1) x), '[]'::jsonb),
      'by_zone', coalesce((select jsonb_agg(jsonb_build_object('zone', z.name_ar, 'zone_en', z.name_en, 'orders', x.n, 'revenue', x.r) order by x.n desc)
                            from (select zone_id, count(*) as n, sum(total) as r from ord where zone_id is not null group by 1 order by count(*) desc limit 8) x join everwake.delivery_zones z on z.id = x.zone_id), '[]'::jsonb),
      'by_branch', coalesce((select jsonb_agg(jsonb_build_object('branch', b.name_ar, 'branch_en', b.name_en, 'orders', x.n, 'revenue', x.r) order by x.r desc)
                            from (select branch_id, count(*) filter (where src <> 'program') as n, sum(total) as r from s group by 1) x join everwake.branches b on b.id = x.branch_id), '[]'::jsonb)));
end $$;

-- the daily report on the owner's WhatsApp (009), for a supermarket
create or replace function everwake.shop_report_text(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns text language plpgsql stable as $$
declare t everwake.tenants%rowtype; a record; v text; x text; n int; sym text;
begin
  select * into t from everwake.tenants where id = p_tenant;
  sym := ' ' || coalesce(nullif(t.currency_symbol_ar, ''), 'ج');
  select count(*) filter (where src = 'online') as o, coalesce(sum(total) filter (where src = 'online'), 0) as ot, count(*) filter (where src = 'till') as c,
         coalesce(sum(total) filter (where src = 'till'), 0) as ct, coalesce(sum(total) filter (where src = 'program'), 0) as pt into a from everwake.shop_sales(p_tenant, p_from, p_to);
  v := '📊 تقرير ' || coalesce(nullif(t.name_ar, ''), t.name_en) || E'\n'
       || 'من ' || to_char(p_from at time zone t.timezone, 'DD/MM HH24:MI') || ' لـ ' || to_char(p_to at time zone t.timezone, 'DD/MM HH24:MI') || E'\n\n'
       || '💰 المبيعات: ' || everwake.fmt_int(a.ot + a.ct + a.pt) || sym || E'\n' || '🧾 طلبات أونلاين: ' || a.o || ' · ' || everwake.fmt_int(a.ot) || sym;
  if a.c > 0 then v := v || E'\n' || '🛒 الكاشير: ' || a.c || ' فاتورة · ' || everwake.fmt_int(a.ct) || sym; end if;
  if a.pt > 0 then v := v || E'\n' || '🛒 الكاشير: حوالي ' || everwake.fmt_int(a.pt) || sym; end if;
  select string_agg(q.name || ' (' || trim_scale(q.s) || ')', ' · ' order by q.s desc) into x
    from (select max(name) as name, sum(qty) as s from everwake.shop_lines(p_tenant, p_from, p_to) group by coalesce(item_id::text, name) order by sum(qty) desc limit 3) q;
  if x is not null then v := v || E'\n' || '🔥 الأكتر مبيعاً: ' || x; end if;
  select count(*), string_agg(q.name_ar || ' (' || case when q.qty <= 0 then 'خلص' else trim_scale(q.qty)::text end || ')', ' · ' order by q.qty) filter (where q.rn <= 8) into n, x
    from (select i.name_ar, l.qty, row_number() over (order by l.qty, i.name_ar) as rn from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active
           where l.tenant_id = p_tenant and l.low_since is not null) q;
  if n > 0 then v := v || E'\n\n' || '📦 محتاج يتطلب: ' || n || ' صنف' || E'\n' || x; end if;
  return v;
end $$;

-- what still stands between the shop and its first online order (006: onboarding_checklist)
create or replace function everwake.shop_checklist(p_tenant uuid)
returns jsonb language plpgsql stable as $$
declare t everwake.tenants%rowtype; n_items int; n_priced int; n_counted int; n_photos int; n_br int; n_br_ok int; n_deliv int; n_zoned int; n_ch int; n_orders int; items jsonb;
begin
  select * into t from everwake.tenants where id = p_tenant;
  select count(*), count(*) filter (where price is not null), count(*) filter (where exists (select 1 from everwake.stock_levels l where l.item_id = i.id)),
         count(*) filter (where exists (select 1 from everwake.item_media m where m.item_id = i.id))
    into n_items, n_priced, n_counted, n_photos from everwake.menu_items i where i.tenant_id = p_tenant and i.is_active;
  select count(*), count(*) filter (where coalesce(address_ar, '') <> '' and hours <> '{}'::jsonb), count(*) filter (where delivery_enabled),
         count(*) filter (where delivery_enabled and (exists (select 1 from everwake.delivery_zones z where z.branch_id = b.id and z.is_active) or lat is not null and lng is not null))
    into n_br, n_br_ok, n_deliv, n_zoned from everwake.branches b where b.tenant_id = p_tenant and b.is_active;
  select count(*) into n_ch from everwake.whatsapp_channels where tenant_id = p_tenant and is_active and status = 'connected';
  select count(*) into n_orders from everwake.orders where tenant_id = p_tenant and status <> 'draft';
  items := jsonb_build_array(
    jsonb_build_object('key', 'branches', 'label', 'Your shop''s address and opening hours', 'required', true, 'done', n_br > 0 and n_br_ok = n_br,
                       'detail', n_br_ok || ' of ' || n_br || ' branches complete', 'href', 'branches'),
    jsonb_build_object('key', 'products', 'label', 'Products with prices', 'required', true, 'done', n_priced >= 3, 'detail', n_priced || ' of ' || n_items || ' products have a price', 'href', 'products'),
    jsonb_build_object('key', 'stock', 'label', 'How many you have of each', 'required', false, 'done', n_items > 0 and n_counted * 2 >= n_items,
                       'detail', n_counted || ' of ' || n_items || ' products counted', 'href', 'stock'),
    jsonb_build_object('key', 'zones', 'label', 'Delivery zones', 'required', n_deliv > 0, 'done', n_br > 0 and (n_deliv = 0 or n_zoned = n_deliv),
                       'detail', n_zoned || ' of ' || n_deliv || ' delivering branches have a zone or a map pin', 'href', 'zones'),
    jsonb_build_object('key', 'online', 'label', 'Your ordering page', 'required', true, 'done', (everwake.network_settings(t.settings) ->> 'on')::boolean, 'detail', '', 'href', 'settings/online'),
    jsonb_build_object('key', 'photos', 'label', 'Product photos', 'required', false, 'done', n_items > 0 and n_photos * 2 >= n_items, 'detail', n_photos || ' of ' || n_items || ' products have a photo', 'href', 'products'),
    jsonb_build_object('key', 'whatsapp', 'label', 'WhatsApp number connected', 'required', false, 'done', n_ch > 0, 'detail', '', 'href', 'settings/whatsapp'),
    jsonb_build_object('key', 'test_order', 'label', 'A first order from your own phone', 'required', false, 'done', n_orders > 0, 'detail', n_orders || ' orders so far', 'href', 'settings/online'));
  return jsonb_build_object('status', t.status, 'live_at', t.live_at, 'items', items,
    'ready', not exists (select 1 from jsonb_array_elements(items) i where (i ->> 'required')::boolean and not (i ->> 'done')::boolean));
end $$;

-- ---------------------------------------------------------------------
-- Who may see what
-- ---------------------------------------------------------------------
alter table everwake.stock_levels enable row level security;
alter table everwake.stock_docs enable row level security;
alter table everwake.stock_moves enable row level security;
alter table everwake.till_sales enable row level security;
alter table everwake.till_sale_lines enable row level security;
-- levels are read directly (they change live on the page); the rest through the functions above
drop policy if exists member_read on everwake.stock_levels;
create policy member_read on everwake.stock_levels for select to authenticated
  using (tenant_id = any ((select everwake.my_tenant_ids())::uuid[]) and everwake.can_see_branch(tenant_id, branch_id));
grant select on everwake.stock_levels to authenticated;
grant all on everwake.stock_levels, everwake.stock_docs, everwake.stock_moves, everwake.till_sales, everwake.till_sale_lines to service_role;
grant all on all sequences in schema everwake to service_role;

revoke execute on all functions in schema everwake from public, anon;
grant execute on all functions in schema everwake to service_role;
grant execute on function everwake.default_stock(), everwake.stock_settings(jsonb), everwake.norm_barcode(text), everwake.stock_change(uuid, jsonb), everwake.stock_undo(bigint),
  everwake.till_void(bigint, text), everwake.till_catalog(uuid, uuid, text[]), everwake.till_day(uuid, uuid, date), everwake.stock_board(uuid, uuid, int), everwake.stock_item(uuid, uuid),
  everwake.stock_docs_list(uuid, uuid, int), everwake.stock_low_count(uuid), everwake.products_import(uuid, jsonb, uuid), everwake.shop_today(uuid), everwake.pos_catalog(uuid),
  everwake.shop_report(uuid, timestamptz, timestamptz)
  to authenticated;
