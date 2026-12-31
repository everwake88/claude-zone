-- =====================================================================
-- Everwake Orders · 020 · the network: ordering online and from AI
-- assistants, and cashier (POS) systems connected directly
--
-- Online ordering, for the restaurants that switch it on (never without it):
--   · a page per restaurant (/eat/<slug>): its menu, delivery or pickup
--   · the directory (/eat): every restaurant that chose to be listed
--   · AI assistants (ChatGPT, Claude… → /mcp): search, menus, and a cart
--     the person opens on our page to confirm and pay (web_carts). The
--     assistant never sees a name, a number, an address or a card
-- One engine for all of it: an "online" code per branch opens the same
-- menu, the same server-side prices and the same checkouts as a QR code
-- (016). What differs:
--   · delivery: the zone sets the branch, the fee and the minimum
--   · card: paid on Paymob → the kitchen gets the order
--   · cash: the customer confirms from their own WhatsApp first (one
--     tap: the message carries the order's code), so no fake orders and
--     the status messages have somewhere to go. The restaurant may
--     choose to take cash orders without it
--
-- POS systems (Foodics, Odoo, Loyverse):
--   · pos_connections  how to reach it (the keys are in Vault), which of
--     its branches is which of ours
--   · pos_items        its product for each of our dishes
--   · pos_jobs         every order to send, retried until it arrives
--   · pos_stock / pos_order_status   what it tells us back
-- The dashboard's server talks to them (lib/pos); n8n only wakes it.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Settings: tenants.settings.network over these
-- ---------------------------------------------------------------------
create or replace function everwake.default_network()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'on', false,                -- the restaurant's own ordering page
    'listed', false,            -- … and in the Everwake directory
    'assistants', false,        -- … and in ChatGPT and the other AI assistants
    'about_ar', '', 'about_en', '', 'cuisines', jsonb_build_array(), 'cover_url', '',
    'delivery', true, 'pickup', true, 'card', true, 'cash', true,
    'cash_confirm', 'whatsapp') -- whatsapp = confirmed from their number first · direct = straight to the kitchen
$$;

create or replace function everwake.network_settings(p_settings jsonb)
returns jsonb language sql immutable as $$
  select everwake.default_network() || everwake.jobj(everwake.jobj(p_settings) -> 'network')
$$;

-- an order from our online page or an assistant (not a chat, not a QR code in the branch)
create or replace function everwake.is_online(p_source text)
returns boolean language sql immutable as $$
  select coalesce(p_source, '') in ('web', 'chatgpt', 'claude', 'gemini', 'assistant')
$$;

-- it came from a WhatsApp chat (or the team), so it counts in "wrote → ordered"
create or replace function everwake.from_chat(p_source text)
returns boolean language sql immutable as $$
  select p_source is distinct from 'qr' and not everwake.is_online(p_source)
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
alter table everwake.qr_codes add column if not exists kind text not null default 'branch' check (kind in ('branch', 'online'));
create unique index if not exists qr_codes_online_uidx on everwake.qr_codes (branch_id) where kind = 'online';

alter table everwake.qr_checkouts
  add column if not exists channel      text not null default 'qr'
                                        check (channel in ('qr', 'web', 'chatgpt', 'claude', 'gemini', 'assistant')),
  add column if not exists fulfilment   text check (fulfilment in ('pickup', 'delivery')),   -- null = a QR code in the branch
  add column if not exists zone_id      uuid references everwake.delivery_zones(id) on delete set null,
  add column if not exists delivery_fee numeric(12, 2),
  add column if not exists address      jsonb,
  add column if not exists address_text text,
  add column if not exists location     jsonb,
  add column if not exists eta_text     text;

-- a cart an assistant put together, waiting for its person to open it
create table if not exists everwake.web_carts (
  id             bigint generated always as identity primary key,
  token          text not null unique default substr(everwake.random_token(), 1, 24),
  tenant_id      uuid not null references everwake.tenants(id) on delete cascade,
  branch_id      uuid not null references everwake.branches(id) on delete cascade,
  channel        text not null default 'assistant',
  lines          jsonb not null,             -- [{code, quantity, choices, notes}] as the QR checkout takes them
  fulfilment     text check (fulfilment in ('pickup', 'delivery')),
  area           text,                       -- the neighbourhood they named, nothing more exact
  checkout_token text,
  opened_at      timestamptz,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '24 hours'
);
create index if not exists web_carts_tenant_idx on everwake.web_carts (tenant_id, created_at);

create table if not exists everwake.pos_connections (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references everwake.tenants(id) on delete cascade,
  provider     text not null check (provider in ('foodics', 'odoo', 'loyverse')),
  status       text not null default 'setup' check (status in ('setup', 'on', 'off')),
  name         text,                                  -- the account's name there
  config       jsonb not null default '{}'::jsonb,    -- nothing secret: {url, db, login, reference, origin…}
  secret_id    uuid,                                  -- Vault: the token / key
  branches     jsonb not null default '{}'::jsonb,    -- {our branch id: {id, name}}
  options      jsonb not null default '{}'::jsonb,    -- {send_orders, send_when, stock, status, pay_cash, pay_card, charge_id}
  catalog      jsonb not null default '[]'::jsonb,    -- its products, as last read: [{id, name, name_en, price, available}]
  catalog_at   timestamptz,
  lists        jsonb not null default '{}'::jsonb,    -- its branches, payment methods, charges (to choose from)
  hook_token   text not null unique default everwake.random_token(),
  next_pull_at timestamptz not null default now(),
  last_ok_at   timestamptz,
  last_error   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, provider)
);

create table if not exists everwake.pos_items (
  connection_id uuid not null references everwake.pos_connections(id) on delete cascade,
  tenant_id     uuid not null references everwake.tenants(id) on delete cascade,
  item_code     text not null,
  pos_id        text not null,
  pos_name      text,
  matched       text not null default 'auto' check (matched in ('auto', 'hand')),
  -- what the POS last said about it, per place ("all" or our branch id): we act only when this changes,
  -- so a dish the team switched off here stays off
  stock         jsonb not null default '{}'::jsonb,
  primary key (connection_id, item_code)
);

create table if not exists everwake.pos_jobs (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null references everwake.tenants(id) on delete cascade,
  connection_id uuid not null references everwake.pos_connections(id) on delete cascade,
  order_id      bigint not null references everwake.orders(id) on delete cascade,
  kind          text not null check (kind in ('order', 'cancel')),
  status        text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts      int not null default 0,
  next_try_at   timestamptz not null default now(),
  last_error    text,
  pos_ref       text,            -- the order's id there
  pos_no        text,            -- the number their cashier sees
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  unique (connection_id, order_id, kind)
);
create index if not exists pos_jobs_due_idx on everwake.pos_jobs (status, next_try_at) where status in ('queued', 'sending');
create index if not exists pos_jobs_ref_idx on everwake.pos_jobs (connection_id, pos_ref);

-- a menu brought in from the POS goes through the same review as any other import
alter table everwake.menu_imports drop constraint if exists menu_imports_source_kind_check;
alter table everwake.menu_imports add constraint menu_imports_source_kind_check
  check (source_kind in ('pdf', 'image', 'url', 'text', 'csv', 'pos'));

-- ---------------------------------------------------------------------
-- The restaurant's page and the directory (public)
-- ---------------------------------------------------------------------
-- the branch's online code: what the menu, prices and checkout hang on
create or replace function everwake.online_code(p_branch uuid)
returns text language plpgsql as $$
declare v text;
begin
  select code into v from everwake.qr_codes where branch_id = p_branch and kind = 'online';
  if v is null then
    insert into everwake.qr_codes (tenant_id, branch_id, kind)
    select b.tenant_id, b.id, 'online' from everwake.branches b where b.id = p_branch
    on conflict do nothing;
    select code into v from everwake.qr_codes where branch_id = p_branch and kind = 'online';
  end if;
  return v;
end $$;

-- open to the public, and to an assistant when p_where = 'assistants' · 'listed' for the directory
create or replace function everwake.network_open(t everwake.tenants, p_where text default 'on')
returns boolean language sql stable as $$
  -- a supermarket (021) has its own page; the directory and the assistants are for somewhere to eat
  select t.status = 'live' and (s ->> 'on')::boolean
         and (p_where not in ('listed', 'assistants') or (s ->> p_where)::boolean and coalesce(to_jsonb(t) ->> 'kind', 'restaurant') = 'restaurant')
    from (select everwake.network_settings(t.settings) as s) x
$$;

create or replace function everwake.network_pay(p_tenant uuid, s jsonb)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'card', coalesce((s ->> 'card')::boolean, true)
            and exists (select 1 from everwake.payment_accounts a
                         where a.tenant_id = p_tenant and a.enabled and a.public_key is not null and a.secret_key_id is not null),
    'cash', coalesce((s ->> 'cash')::boolean, true),
    'cash_confirm', case when s ->> 'cash_confirm' = 'direct' then 'direct' else 'whatsapp' end)
$$;

-- who can bring food to an area or a pin: {ok, zone_id, zone, branch_id, branch_code, fee, min_order, eta_min, eta_max, state}
create or replace function everwake.network_delivery(p_tenant uuid, p_area text, p_lat double precision default null,
                                                     p_lng double precision default null, p_branch uuid default null)
returns jsonb language plpgsql stable as $$
declare r record; m jsonb; v_zone uuid;
begin
  if p_lat is not null and p_lng is not null then
    select * into r from everwake.zones_at(p_tenant, p_lat, p_lng) z
     where p_branch is null or z.branch_id = p_branch limit 1;
    if found then
      return jsonb_build_object('ok', true, 'zone_id', r.zone_id, 'zone', r.zone_name, 'branch_id', r.branch_id,
        'branch_code', r.branch_code, 'branch', r.branch_name, 'fee', r.delivery_fee, 'min_order', r.min_order,
        'eta_min', r.eta_min, 'eta_max', r.eta_max, 'state', r.branch_state);
    end if;
  end if;
  if nullif(btrim(coalesce(p_area, '')), '') is not null then
    -- the exact neighbourhood first, then the open branch
    select x into m from jsonb_array_elements(everwake.match_area(p_tenant, p_area) -> 'matches') x
     where p_branch is null or x ->> 'branch_id' = p_branch::text
     order by (everwake.norm(x ->> 'matched') = everwake.norm(p_area)) desc,
              case x ->> 'branch_state' when 'open' then 0 when 'unknown' then 1 else 2 end limit 1;
    if m is not null then
      return jsonb_build_object('ok', true, 'zone_id', m -> 'zone_id', 'zone', m -> 'zone_name', 'branch_id', m -> 'branch_id',
        'branch_code', m -> 'branch_code', 'branch', m -> 'branch_name', 'fee', m -> 'delivery_fee', 'min_order', m -> 'min_order',
        'eta_min', m -> 'eta_min', 'eta_max', m -> 'eta_max', 'state', m -> 'branch_state');
    end if;
  end if;
  return jsonb_build_object('ok', false, 'error', 'OUT_OF_ZONE');
end $$;

-- one restaurant for a card in the directory or an assistant's answer
create or replace function everwake.network_card(t everwake.tenants, p_terms text[] default null, p_area text default null,
                                                 p_lat double precision default null, p_lng double precision default null)
returns jsonb language plpgsql stable as $$
declare s jsonb := everwake.network_settings(t.settings); d jsonb; v_branches jsonb; v_dishes jsonb;
begin
  if (s ->> 'delivery')::boolean and (nullif(btrim(coalesce(p_area, '')), '') is not null or p_lat is not null) then
    d := everwake.network_delivery(t.id, p_area, p_lat, p_lng);
  end if;
  select jsonb_agg(jsonb_build_object('code', b.code, 'name_ar', b.name_ar, 'name_en', b.name_en, 'area_ar', b.area_ar,
           'address_ar', b.address_ar, 'address_en', b.address_en, 'maps_url', b.maps_url, 'lat', b.lat, 'lng', b.lng,
           'phone', b.phone, 'state', everwake.branch_state(b.id), 'hours_text_ar', b.hours_text_ar, 'prep_minutes', coalesce(b.prep_minutes, 20),
           'pickup', b.pickup_enabled and (s ->> 'pickup')::boolean, 'delivery', b.delivery_enabled and (s ->> 'delivery')::boolean,
           'km', case when p_lat is not null and b.lat is not null then round(everwake.haversine_km(b.lat, b.lng, p_lat, p_lng)::numeric, 1) end)
           order by case when p_lat is not null and b.lat is not null then everwake.haversine_km(b.lat, b.lng, p_lat, p_lng) end nulls last, b.sort, b.created_at)
    into v_branches from everwake.branches b where b.tenant_id = t.id and b.is_active;
  if cardinality(p_terms) > 0 then
    select jsonb_agg(x) into v_dishes from (
      select jsonb_build_object('name_ar', i.name_ar, 'name_en', i.name_en, 'price', i.price) as x
        from everwake.menu_items i
       where i.tenant_id = t.id and i.is_active and i.orderable and i.is_available and i.price is not null
         and exists (select 1 from unnest(p_terms) q
                      where everwake.norm(concat_ws(' ', i.name_ar, i.name_en, array_to_string(i.aliases, ' '), array_to_string(i.tags, ' ')))
                            like '%' || q || '%')
       order by i.is_signature desc, i.sort limit 4) y;
  end if;
  return jsonb_build_object(
    'slug', t.slug, 'kind', t.kind, 'name_ar', t.name_ar, 'name_en', nullif(t.name_en, ''), 'about_ar', nullif(s ->> 'about_ar', ''),
    'about_en', nullif(s ->> 'about_en', ''), 'cuisines', s -> 'cuisines', 'currency', t.currency, 'currency_symbol', t.currency_symbol_ar,
    'language', t.default_language, 'logo_url', t.profile -> 'brand' ->> 'logo_url', 'color', t.profile -> 'brand' ->> 'color',
    -- a dish makes a good cover; one product off a shelf doesn't, so a supermarket shows its colour
    'cover_url', coalesce(nullif(s ->> 'cover_url', ''),
        (select m.url from everwake.item_media m join everwake.menu_items i on i.id = m.item_id
          where t.kind <> 'supermarket' and i.tenant_id = t.id and i.is_active and m.url is not null
          order by i.is_signature desc, i.is_featured desc, m.is_primary desc, i.sort limit 1)),
    'open', exists (select 1 from jsonb_array_elements(coalesce(v_branches, '[]'::jsonb)) b where b ->> 'state' in ('open', 'unknown')),
    'branches', coalesce(v_branches, '[]'::jsonb), 'dishes', coalesce(v_dishes, '[]'::jsonb), 'delivery_here', d,
    'delivery', (s ->> 'delivery')::boolean, 'pickup', (s ->> 'pickup')::boolean,
    'min_price', (select min(i.price) from everwake.menu_items i where i.tenant_id = t.id and i.is_active and i.orderable and i.price > 0),
    -- shown once there are enough of them to mean something
    'rating', (select case when count(*) >= 5 then jsonb_build_object('stars', round(avg(f.stars), 1), 'count', count(*)) end
                 from everwake.feedback f where f.tenant_id = t.id));
end $$;

-- p: {terms[] (any of them), area, lat, lng, open_now, mode delivery|pickup, where listed|assistants, limit, offset}
create or replace function everwake.network_search(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable as $$
declare
  v_terms text[]; v_where text := case when p ->> 'where' = 'assistants' then 'assistants' else 'listed' end;
  v_lat double precision := nullif(p ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p ->> 'lng', '')::double precision;
  v_area text := nullif(btrim(coalesce(p ->> 'area', '')), '');
  v_mode text := nullif(p ->> 'mode', '');
  v_out jsonb;
begin
  select array_agg(q) into v_terms from (
    select everwake.norm(x) as q from jsonb_array_elements_text(case when jsonb_typeof(p -> 'terms') = 'array' then p -> 'terms' else '[]'::jsonb end) x limit 8) y
   where length(q) >= 2;
  with hit as (
    select t, everwake.network_card(t, v_terms, v_area, v_lat, v_lng) as c,
           everwake.norm(concat_ws(' ', t.name_ar, t.name_en)) as nm,
           everwake.norm(concat_ws(' ', s ->> 'about_ar', s ->> 'about_en',
             (select string_agg(x, ' ') from jsonb_array_elements_text(s -> 'cuisines') x))) as ab
      from everwake.tenants t, lateral (select everwake.network_settings(t.settings) as s) z
     where everwake.network_open(t, v_where)),
  scored as (
    select c, case when v_terms is null then 1
                   when exists (select 1 from unnest(v_terms) q where nm like '%' || q || '%') then 4
                   when exists (select 1 from unnest(v_terms) q where ab like '%' || q || '%') then 3
                   when jsonb_array_length(c -> 'dishes') > 0 then 2 else 0 end as score,
           coalesce((c -> 'delivery_here' ->> 'ok')::boolean, false) as delivers,
           -- somewhere they can collect it from in the area they named
           v_area is not null and exists (select 1 from jsonb_array_elements(c -> 'branches') b
             where everwake.norm(concat_ws(' ', b ->> 'area_ar', b ->> 'name_ar', b ->> 'name_en', b ->> 'address_ar', b ->> 'address_en'))
                   like '%' || everwake.norm(v_area) || '%') as is_there
      from hit),
  kept as (
    select * from scored
     where score > 0
       and (not coalesce((p ->> 'open_now')::boolean, false) or (c ->> 'open')::boolean)
       and (v_area is null and v_lat is null
            or v_mode is distinct from 'pickup' and delivers
            or v_mode is distinct from 'delivery' and (c ->> 'pickup')::boolean
               and (is_there or exists (select 1 from jsonb_array_elements(c -> 'branches') b where (b ->> 'km')::numeric <= 10)))
       and (v_mode is null or (c ->> v_mode)::boolean))
  select jsonb_build_object('total', (select count(*) from kept),
           'restaurants', coalesce(jsonb_agg(c order by (c ->> 'open')::boolean desc, score desc, delivers desc, c ->> 'name_ar'), '[]'::jsonb))
    into v_out
    from (select * from kept order by (c ->> 'open')::boolean desc, score desc, delivers desc, c ->> 'name_ar'
           limit least(greatest(coalesce((p ->> 'limit')::int, 24), 1), 60) offset greatest(coalesce((p ->> 'offset')::int, 0), 0)) k;
  return v_out;
end $$;

-- the restaurant's page: the card, and what the checkout needs (ways to pay, areas it delivers to)
create or replace function everwake.network_restaurant(p_slug text, p_where text default 'on')
returns jsonb language plpgsql stable as $$
declare t everwake.tenants%rowtype; s jsonb;
begin
  select * into t from everwake.tenants where slug = p_slug;
  if not found or not everwake.network_open(t, p_where) then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  s := everwake.network_settings(t.settings);
  return jsonb_build_object('ok', true, 'listed', (s ->> 'listed')::boolean, 'pay', everwake.network_pay(t.id, s),
    'website', nullif(t.profile ->> 'website', ''), 'instagram', nullif(t.profile ->> 'instagram', ''),
    'whatsapp', (select ch.phone_number from everwake.whatsapp_channels ch where ch.tenant_id = t.id and ch.is_active order by ch.created_at limit 1),
    'updated_at', t.updated_at,
    'hours', (select jsonb_object_agg(b.code, b.hours) from everwake.branches b where b.tenant_id = t.id and b.is_active),
    'zones', case when (s ->> 'delivery')::boolean then coalesce((
        select jsonb_agg(jsonb_build_object('name_ar', z.name_ar, 'name_en', z.name_en, 'areas', to_jsonb(z.areas), 'branch_code', b.code,
                 'fee', coalesce(z.delivery_fee, b.delivery_fee), 'min_order', coalesce(z.min_order, b.min_order),
                 'eta_min', z.eta_min, 'eta_max', z.eta_max) order by z.name_ar)
          from everwake.delivery_zones z join everwake.branches b on b.id = z.branch_id and b.is_active and b.delivery_enabled
         where z.tenant_id = t.id and z.is_active), '[]'::jsonb) else '[]'::jsonb end)
    || everwake.network_card(t);
end $$;

-- a branch's menu online: the QR menu (016) with its online code, and the online ways to pay
create or replace function everwake.network_menu(p_slug text, p_branch text default null, p_where text default 'on')
returns jsonb language plpgsql as $$
declare t everwake.tenants%rowtype; v_branch uuid; v_code text; m jsonb;
begin
  select * into t from everwake.tenants where slug = p_slug;
  if not found or not everwake.network_open(t, p_where) then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select b.id into v_branch from everwake.branches b
   where b.tenant_id = t.id and b.is_active and (nullif(p_branch, '') is null or b.code = p_branch)
   order by case everwake.branch_state(b.id) when 'open' then 0 when 'unknown' then 1 when 'closed' then 2 else 3 end, b.sort, b.created_at limit 1;
  if v_branch is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
  v_code := everwake.online_code(v_branch);
  m := everwake.qr_menu(v_code);
  return m || jsonb_build_object('code', v_code, 'slug', t.slug, 'pay', everwake.network_pay(t.id, everwake.network_settings(t.settings)));
end $$;

-- ---------------------------------------------------------------------
-- A cart from an assistant (no personal data: dishes, and at most an area)
-- p: slug, branch, channel, lines, fulfilment, area — already priced once by the caller
-- ---------------------------------------------------------------------
create or replace function everwake.web_cart_create(p jsonb)
returns jsonb language plpgsql as $$
declare t everwake.tenants%rowtype; v_branch uuid; c everwake.web_carts%rowtype;
begin
  select * into t from everwake.tenants where slug = p ->> 'slug';
  if not found or not everwake.network_open(t, 'assistants') then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select id into v_branch from everwake.branches where tenant_id = t.id and code = p ->> 'branch' and is_active;
  if v_branch is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) not between 1 and 40 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  -- nobody fills the table through one restaurant
  if (select count(*) from everwake.web_carts w where w.tenant_id = t.id and w.created_at > now() - interval '10 minutes') >= 300 then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  insert into everwake.web_carts (tenant_id, branch_id, channel, lines, fulfilment, area)
  values (t.id, v_branch, case when everwake.is_online(p ->> 'channel') then p ->> 'channel' else 'assistant' end, p -> 'lines',
          case when p ->> 'fulfilment' in ('pickup', 'delivery') then p ->> 'fulfilment' end, left(nullif(btrim(p ->> 'area'), ''), 80))
  returning * into c;
  return jsonb_build_object('ok', true, 'token', c.token, 'expires_at', c.expires_at);
end $$;

create or replace function everwake.web_cart_open(p_token text)
returns jsonb language plpgsql as $$
declare c everwake.web_carts%rowtype;
begin
  update everwake.web_carts set opened_at = coalesce(opened_at, now()) where token = p_token returning * into c;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if c.expires_at < now() and c.checkout_token is null then return jsonb_build_object('ok', false, 'error', 'EXPIRED',
    'slug', (select slug from everwake.tenants where id = c.tenant_id)); end if;
  return jsonb_build_object('ok', true, 'slug', (select slug from everwake.tenants where id = c.tenant_id),
    'branch', (select code from everwake.branches where id = c.branch_id), 'lines', c.lines, 'fulfilment', c.fulfilment, 'area', c.area,
    'channel', c.channel, 'checkout_token', c.checkout_token);
end $$;

-- where the order got to, for the assistant that made the cart: no name, number or address in it
create or replace function everwake.web_cart_status(p_token text)
returns jsonb language plpgsql stable as $$
declare c everwake.web_carts%rowtype; k everwake.qr_checkouts%rowtype; o everwake.orders%rowtype;
begin
  select * into c from everwake.web_carts where token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if c.checkout_token is not null then select * into k from everwake.qr_checkouts where token = c.checkout_token; end if;
  if k.order_id is not null then select * into o from everwake.orders where id = k.order_id; end if;
  return jsonb_build_object('ok', true, 'channel', c.channel,
    'restaurant', (select jsonb_build_object('slug', slug, 'name_ar', name_ar, 'name_en', nullif(name_en, ''), 'currency', currency) from everwake.tenants where id = c.tenant_id),
    'status', case when o.id is not null then o.status
                   when k.status = 'awaiting_payment' and k.expires_at < now() or k.status = 'expired' then 'expired'
                   when k.status = 'cancelled' then 'cancelled'
                   when k.id is not null then case when k.payment_method = 'card' then 'waiting_for_payment' else 'waiting_for_confirmation' end
                   when c.expires_at < now() then 'expired'
                   when c.opened_at is not null then 'checkout_opened' else 'checkout_not_opened' end,
    'order_no', o.order_no, 'fulfilment', coalesce(k.fulfilment, c.fulfilment), 'eta', o.eta_text, 'total', coalesce(o.total, k.total),
    'placed_at', o.placed_at);
end $$;

-- ---------------------------------------------------------------------
-- The online checkout. The dashboard priced the dishes; the fee, the
-- minimum and the branch are decided here, never by the browser.
-- p: code (the branch's online code), cart, totals {subtotal, discount_total, applied_offers, vat, total},
--    [discount_total and total are the food's; delivery_discount = a free-delivery offer's part]
--    payment_method card|cash, fulfilment, customer {full_name, phone}, address {area, street, building,
--    floor, apartment, landmark}, location {lat, lng}, notes, channel, cart_token
-- ---------------------------------------------------------------------
create or replace function everwake.online_checkout_create(p jsonb)
returns jsonb language plpgsql as $$
declare
  q       everwake.qr_codes%rowtype;
  t       everwake.tenants%rowtype;
  b       everwake.branches%rowtype;
  c       everwake.qr_checkouts%rowtype;
  s       jsonb; ms jsonb; pay jsonb; d jsonb; r jsonb;
  tot     jsonb := coalesce(p -> 'totals', '{}'::jsonb);
  a       jsonb := everwake.jobj(p -> 'address');
  loc     jsonb := everwake.jobj(p -> 'location');
  v_mode  text := p ->> 'fulfilment';
  v_state text;
  v_name  text := left(nullif(btrim(p -> 'customer' ->> 'full_name'), ''), 80);
  v_phone text;
  v_cust  bigint;
  v_fee   numeric;
  v_off   numeric := 0;      -- what an offer takes off the delivery fee
  v_zone  uuid;
  v_eta   text;
  v_addr  text;
  v_chan  text;
  v_ticket int;
  v_short jsonb;
begin
  select * into q from everwake.qr_codes where code = p ->> 'code' and is_active and kind = 'online';
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  select * into b from everwake.branches where id = q.branch_id;
  if not everwake.network_open(t) or not b.is_active then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  s := everwake.network_settings(t.settings);
  ms := everwake.merged_settings(t.settings);
  pay := everwake.network_pay(t.id, s);

  v_state := everwake.branch_state(b.id);
  if v_state in ('closed', 'not_accepting', 'paused') then return jsonb_build_object('ok', false, 'error', 'BRANCH_CLOSED', 'hours', b.hours_text_ar); end if;
  if v_state = 'busy' then return jsonb_build_object('ok', false, 'error', 'BRANCH_BUSY', 'reason', b.busy_reason); end if;
  if jsonb_array_length(coalesce(p -> 'cart' -> 'items', '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  if coalesce(p ->> 'payment_method', '') not in ('card', 'cash') or not (pay ->> (p ->> 'payment_method'))::boolean then
    return jsonb_build_object('ok', false, 'error', 'PAYMENT');
  end if;
  v_phone := everwake.wa_phone(p -> 'customer' ->> 'phone', t.country);
  if v_phone is null then return jsonb_build_object('ok', false, 'error', 'PHONE'); end if;
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'NAME'); end if;

  if v_mode = 'delivery' then
    if not (s ->> 'delivery')::boolean or not b.delivery_enabled then return jsonb_build_object('ok', false, 'error', 'NO_DELIVERY'); end if;
    d := everwake.network_delivery(t.id, a ->> 'area', nullif(loc ->> 'lat', '')::double precision, nullif(loc ->> 'lng', '')::double precision, b.id);
    if (d ->> 'ok')::boolean then
      v_zone := (d ->> 'zone_id')::uuid; v_fee := (d ->> 'fee')::numeric;
      v_eta := case when d ->> 'eta_max' is not null then concat_ws('–', d ->> 'eta_min', d ->> 'eta_max') || ' دقيقة' end;
      if (d ->> 'min_order')::numeric > coalesce((tot ->> 'subtotal')::numeric, 0) then
        return jsonb_build_object('ok', false, 'error', 'BELOW_MINIMUM', 'min_order', (d ->> 'min_order')::numeric);
      end if;
    -- a restaurant that drew zones delivers inside them only (unless it said otherwise)
    elsif coalesce((ms ->> 'require_zone_for_delivery')::boolean, true)
          and exists (select 1 from everwake.delivery_zones z where z.tenant_id = t.id and z.is_active) then
      -- another branch may cover them: the page switches to it
      d := everwake.network_delivery(t.id, a ->> 'area', nullif(loc ->> 'lat', '')::double precision, nullif(loc ->> 'lng', '')::double precision);
      return jsonb_build_object('ok', false, 'error', case when (d ->> 'ok')::boolean then 'OTHER_BRANCH' else 'OUT_OF_ZONE' end,
                                'branch', d ->> 'branch_code');
    else
      v_fee := b.delivery_fee;
      if b.min_order > coalesce((tot ->> 'subtotal')::numeric, 0) then
        return jsonb_build_object('ok', false, 'error', 'BELOW_MINIMUM', 'min_order', b.min_order);
      end if;
    end if;
    -- a card pays the whole amount now, so the fee has to be known
    if v_fee is null and p ->> 'payment_method' = 'card' then return jsonb_build_object('ok', false, 'error', 'FEE_UNKNOWN'); end if;
    a := jsonb_strip_nulls(jsonb_build_object('area', left(nullif(btrim(a ->> 'area'), ''), 120), 'street', left(nullif(btrim(a ->> 'street'), ''), 160),
           'building', left(nullif(btrim(a ->> 'building'), ''), 60), 'floor', left(nullif(btrim(a ->> 'floor'), ''), 20),
           'apartment', left(nullif(btrim(a ->> 'apartment'), ''), 20), 'landmark', left(nullif(btrim(a ->> 'landmark'), ''), 160)));
    if a ->> 'street' is null or a ->> 'building' is null or (a ->> 'area' is null and loc ->> 'lat' is null) then
      return jsonb_build_object('ok', false, 'error', 'ADDRESS');
    end if;
    v_addr := concat_ws('، ', coalesce(a ->> 'area', d ->> 'zone'), a ->> 'street', 'عمارة ' || (a ->> 'building'), 'الدور ' || (a ->> 'floor'),
                        'شقة ' || (a ->> 'apartment'), 'علامة مميزة: ' || (a ->> 'landmark'));
    loc := case when loc ->> 'lat' is not null then jsonb_build_object('lat', (loc ->> 'lat')::double precision, 'lng', (loc ->> 'lng')::double precision,
             'maps_url', 'https://maps.google.com/?q=' || (loc ->> 'lat') || ',' || (loc ->> 'lng')) end;
  elsif v_mode = 'pickup' then
    if not (s ->> 'pickup')::boolean or not b.pickup_enabled then return jsonb_build_object('ok', false, 'error', 'NO_PICKUP'); end if;
    a := null; loc := null; v_fee := 0; v_addr := 'استلام من الفرع';
  else
    return jsonb_build_object('ok', false, 'error', 'FULFILMENT');
  end if;

  if t.kind = 'supermarket' then
    v_short := everwake.stock_short(t.id, b.id, p -> 'cart' -> 'items');
    if v_short is not null then return jsonb_build_object('ok', false, 'error', 'NOT_ENOUGH', 'items', v_short); end if;
  end if;

  v_off := least(coalesce((tot ->> 'delivery_discount')::numeric, 0), coalesce(v_fee, 0));
  v_fee := v_fee - v_off;

  -- a number keeps at most a few carts open at once
  if (select count(*) from everwake.qr_checkouts x where x.tenant_id = t.id and x.channel <> 'qr' and x.status = 'awaiting_payment'
        and x.expires_at > now() and x.customer ->> 'phone' = '0' || substr(v_phone, 3)) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;

  v_cust := everwake.customer_for_phone(t.id, v_phone, v_name);
  v_chan := (select w.channel from everwake.web_carts w where w.token = nullif(p ->> 'cart_token', '') and w.tenant_id = t.id);
  select coalesce(max(x.ticket), 0) + 1 into v_ticket from everwake.qr_checkouts x
   where x.branch_id = b.id and (x.created_at at time zone t.timezone)::date = (now() at time zone t.timezone)::date;

  insert into everwake.qr_checkouts (tenant_id, branch_id, qr_code_id, ticket, cart, subtotal, discount_total, applied_offers, vat, total,
                                     currency, payment_method, customer, customer_id, notes, expires_at, channel, fulfilment, zone_id,
                                     delivery_fee, address, address_text, location, eta_text)
  values (t.id, b.id, q.id, v_ticket, p -> 'cart', (tot ->> 'subtotal')::numeric, coalesce((tot ->> 'discount_total')::numeric, 0) + v_off,
          coalesce(tot -> 'applied_offers', '[]'::jsonb), (tot ->> 'vat')::numeric, (tot ->> 'total')::numeric + coalesce(v_fee, 0), t.currency,
          p ->> 'payment_method',
          jsonb_strip_nulls(jsonb_build_object('full_name', v_name, 'phone', case when t.country = 'EG' then '0' || substr(v_phone, 3) else '+' || v_phone end,
                                               'delivery_method', v_mode, 'payment_method', case when p ->> 'payment_method' = 'card' then 'online' else 'cash' end)),
          v_cust, left(nullif(btrim(p ->> 'notes'), ''), 300), now() + interval '30 minutes', coalesce(v_chan, 'web'), v_mode, v_zone, v_fee, a, v_addr, loc, v_eta)
  returning * into c;
  update everwake.web_carts set checkout_token = c.token where token = nullif(p ->> 'cart_token', '') and tenant_id = t.id;

  -- cash without the WhatsApp step: straight to the kitchen, to pay on the door
  if c.payment_method = 'cash' and (pay ->> 'cash_confirm' = 'direct'
      or not exists (select 1 from everwake.whatsapp_channels ch where ch.tenant_id = t.id and ch.is_active and ch.phone_number is not null)) then
    r := everwake.qr_checkout_paid(c.id, 'cod');
    return jsonb_build_object('ok', true, 'token', c.token, 'total', c.total, 'payment_method', 'cash', 'order_no', r ->> 'order_no');
  end if;
  return jsonb_build_object('ok', true, 'token', c.token, 'total', c.total, 'payment_method', c.payment_method,
                            'confirm', case when c.payment_method = 'cash' then 'whatsapp' end);
end $$;

-- the branch's WhatsApp hears about an online order, like it does about an agent's
create or replace function everwake.online_order_ticket(o everwake.orders)
returns void language plpgsql as $$
declare t everwake.tenants%rowtype; v text;
begin
  select * into t from everwake.tenants where id = o.tenant_id;
  if not coalesce((everwake.merged_settings(t.settings) ->> 'send_order_ticket')::boolean, true) then return; end if;
  v := concat_ws(E'\n',
    '🆕 طلب أونلاين رقم ' || o.order_no || ' · ' || case o.source when 'chatgpt' then 'ChatGPT' when 'claude' then 'Claude' when 'gemini' then 'Gemini'
         when 'assistant' then 'مساعد ذكي' else 'صفحة الطلب' end,
    (select string_agg('• ' || trim(to_char(i.quantity, 'FM999990.###')) || '× ' || i.name || coalesce(' (' || i.notes || ')', ''), E'\n' order by i.line_no)
       from everwake.order_items i where i.order_id = o.id),
    'ملاحظات: ' || nullif(o.notes, ''),
    case when o.delivery_method = 'delivery' then '🛵 توصيل: ' || coalesce(o.address_text, '') else '🛍️ استلام من الفرع' end,
    o.location ->> 'maps_url',
    '👤 ' || concat_ws(' · ', o.customer ->> 'full_name', o.customer ->> 'phone'),
    '💵 ' || everwake.money_text(o.total, t.currency_symbol_ar) || case when o.payment_status = 'paid' then ' · مدفوع أونلاين' else ' · كاش' end
      || case when o.delivery_method = 'delivery' and o.delivery_fee is null then ' (من غير التوصيل)' else '' end);
  perform everwake.queue_ops_ticket(o.tenant_id, o.branch_id, v);
end $$;

-- ---------------------------------------------------------------------
-- POS connections
-- ---------------------------------------------------------------------
-- what the dashboard shows (never a key)
create or replace function everwake.pos_view(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare v_shop boolean;
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  -- a supermarket has thousands of products: the page gets how many are matched and the first that are not (pos_catalog has the rest)
  v_shop := (select kind = 'supermarket' from everwake.tenants where id = p_tenant);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'provider', c.provider, 'status', c.status, 'name', c.name, 'config', c.config - 'origin', 'has_key', c.secret_id is not null,
      'branches', c.branches, 'options', c.options, 'lists', c.lists, 'catalog', case when v_shop then '[]'::jsonb else c.catalog end, 'catalog_at', c.catalog_at,
      'products', case when v_shop then (
        with ours as (select m.code, m.name_ar, m.name_en, m.price, exists (select 1 from everwake.pos_items i where i.connection_id = c.id and i.item_code = m.code) as on_it
                        from everwake.menu_items m where m.tenant_id = p_tenant and m.is_active)
        select jsonb_build_object('there', jsonb_array_length(c.catalog), 'ours', count(*), 'matched', count(*) filter (where on_it),
                 'more', (select count(*) from jsonb_array_elements(c.catalog) x left join (select distinct i.pos_id from everwake.pos_items i where i.connection_id = c.id) m on m.pos_id = x ->> 'id'
                           where m.pos_id is null and (x ->> 'price')::numeric > 0 and x ->> 'id' <> coalesce(c.options ->> 'charge_id', '')),
                 'fee', (select x ->> 'name' from jsonb_array_elements(c.catalog) x where x ->> 'id' = c.options ->> 'charge_id' limit 1),
                 'open', coalesce((select jsonb_agg(to_jsonb(o) - 'on_it' order by o.name_ar) from (select * from ours where not on_it order by name_ar limit 12) o), '[]'::jsonb)) from ours) end,
      'last_ok_at', c.last_ok_at, 'last_error', c.last_error, 'created_at', c.created_at,
      'items', case when v_shop then '{}'::jsonb else coalesce((select jsonb_object_agg(i.item_code, jsonb_build_object('pos_id', i.pos_id, 'pos_name', i.pos_name, 'matched', i.matched))
                           from everwake.pos_items i where i.connection_id = c.id), '{}'::jsonb) end,
      'jobs', jsonb_build_object(
        'sent', (select count(*) from everwake.pos_jobs j where j.connection_id = c.id and j.status = 'sent' and j.created_at > now() - interval '7 days'),
        'waiting', (select count(*) from everwake.pos_jobs j where j.connection_id = c.id and j.status in ('queued', 'sending')),
        'failed', (select count(*) from everwake.pos_jobs j where j.connection_id = c.id and j.status = 'failed' and j.created_at > now() - interval '7 days'),
        'recent', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'kind', j.kind, 'status', j.status, 'attempts', j.attempts, 'last_error', j.last_error,
                              'pos_no', j.pos_no, 'order_no', o.order_no, 'created_at', j.created_at, 'sent_at', j.sent_at) order by j.id desc)
                              from (select * from everwake.pos_jobs x where x.connection_id = c.id order by x.id desc limit 8) j
                              join everwake.orders o on o.id = j.order_id), '[]'::jsonb)))
    order by c.created_at) from everwake.pos_connections c where c.tenant_id = p_tenant), '[]'::jsonb);
end $$;

-- connect or change one. p: provider, name, config, secret (only when given), branches, options, status, catalog, lists.
-- Called by the dashboard's server after it checked who is asking.
create or replace function everwake.pos_save(p_tenant uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; v_on boolean;
begin
  insert into everwake.pos_connections (tenant_id, provider) values (p_tenant, p ->> 'provider')
  on conflict (tenant_id, provider) do update set updated_at = now() returning * into c;
  v_on := c.status = 'on';
  update everwake.pos_connections x
     set name = coalesce(nullif(p ->> 'name', ''), x.name),
         config = x.config || everwake.jobj(p -> 'config'),
         secret_id = case when nullif(p ->> 'secret', '') is not null
                          then everwake.vault_put(x.secret_id, p ->> 'secret', 'everwake_pos_' || x.id) else x.secret_id end,
         branches = case when jsonb_typeof(p -> 'branches') = 'object' then p -> 'branches' else x.branches end,
         options = x.options || everwake.jobj(p -> 'options'),
         catalog = case when jsonb_typeof(p -> 'catalog') = 'array' then p -> 'catalog' else x.catalog end,
         catalog_at = case when jsonb_typeof(p -> 'catalog') = 'array' then now() else x.catalog_at end,
         lists = x.lists || everwake.jobj(p -> 'lists'),
         status = case when p ->> 'status' in ('setup', 'on', 'off') then p ->> 'status' else x.status end,
         last_error = case when nullif(p ->> 'secret', '') is not null or p ->> 'status' = 'on' then null else x.last_error end,
         next_pull_at = now(), updated_at = now()
   where x.id = c.id returning * into c;
  -- a supermarket that turns it on rings its sales up there, not on our till page
  if c.status = 'on' and not v_on then
    update everwake.tenants set settings = settings || jsonb_build_object('stock', everwake.stock_settings(settings) || '{"cashier": "program"}'::jsonb)
     where id = p_tenant and kind = 'supermarket';
  end if;
  return jsonb_build_object('ok', true, 'id', c.id, 'status', c.status);
end $$;

-- everything the server needs to talk to it (service role only)
create or replace function everwake.pos_connection(p_id uuid)
returns jsonb language sql stable security definer set search_path = everwake, pg_temp as $$
  select jsonb_build_object('id', c.id, 'tenant_id', c.tenant_id, 'provider', c.provider, 'status', c.status, 'config', c.config,
           'branches', c.branches, 'options', c.options, 'lists', c.lists, 'catalog', c.catalog, 'hook_token', c.hook_token, 'secret', everwake.vault_get(c.secret_id),
           'shop', coalesce((select to_jsonb(t) ->> 'kind' = 'supermarket' from everwake.tenants t where t.id = c.tenant_id), false))   -- (the column comes with 021)
    from everwake.pos_connections c where c.id = p_id
$$;

create or replace function everwake.pos_forget()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
begin
  if old.secret_id is not null and to_regnamespace('vault') is not null then
    delete from vault.secrets where id = old.secret_id;
  end if;
  return old;
end $$;
drop trigger if exists pos_connections_forget on everwake.pos_connections;
create trigger pos_connections_forget after delete on everwake.pos_connections for each row execute function everwake.pos_forget();

create or replace function everwake.pos_remove(p_id uuid)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_tenant uuid;
begin
  select tenant_id into v_tenant from everwake.pos_connections where id = p_id;
  if v_tenant is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.require_role(v_tenant, array['owner', 'manager']);
  delete from everwake.pos_connections where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- same name (Arabic or English) = same dish; what the team matched by hand stays
create or replace function everwake.pos_match(p_id uuid)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; n int;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  -- their product is gone: an automatic match goes with it
  delete from everwake.pos_items i where i.connection_id = c.id and i.matched = 'auto'
     and i.pos_id not in (select x ->> 'id' from jsonb_array_elements(c.catalog) x where x ->> 'id' is not null);
  -- by barcode (021), then by name in either language; of two with one name, the one at our price
  with theirs as materialized (
    select x ->> 'id' as id, x ->> 'name' as name, (x ->> 'price')::numeric as price, everwake.norm(x ->> 'name') as n1, everwake.norm(x ->> 'name_en') as n2,
           everwake.norm_barcode(x ->> 'barcode') as bc from jsonb_array_elements(c.catalog) x),
  ours as materialized (
    select m.code, m.price, m.barcodes, everwake.norm(m.name_ar) as n1, everwake.norm(m.name_en) as n2 from everwake.menu_items m
     where m.tenant_id = c.tenant_id and m.is_active and not exists (select 1 from everwake.pos_items i where i.connection_id = c.id and i.item_code = m.code)),
  hit as (
    select o.code, h.id, h.name, 0 as far from ours o cross join lateral unnest(o.barcodes) b(b) join theirs h on h.bc = b.b
    union all
    select o.code, h.id, h.name, case when h.price is not distinct from o.price then 1 else 2 end
      from (select code, price, n1 as k from ours union select code, price, n2 from ours) o
      join (select id, name, price, n1 as k from theirs union select id, name, price, n2 from theirs) h on h.k = o.k and o.k <> '')
  insert into everwake.pos_items (connection_id, tenant_id, item_code, pos_id, pos_name)
  select distinct on (hit.code) c.id, c.tenant_id, hit.code, hit.id, hit.name from hit order by hit.code, hit.far
  on conflict (connection_id, item_code) do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'added', n, 'matched', (select count(*) from everwake.pos_items where connection_id = c.id));
end $$;

create or replace function everwake.pos_match_by_hand(p_id uuid, p_code text, p_pos_id text)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; x jsonb;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.require_role(c.tenant_id, array['owner', 'manager']);
  if nullif(p_pos_id, '') is null then
    delete from everwake.pos_items where connection_id = c.id and item_code = p_code;
    return jsonb_build_object('ok', true);
  end if;
  select e into x from jsonb_array_elements(c.catalog) e where e ->> 'id' = p_pos_id;
  if x is null or not exists (select 1 from everwake.menu_items where tenant_id = c.tenant_id and code = p_code) then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;
  insert into everwake.pos_items (connection_id, tenant_id, item_code, pos_id, pos_name, matched)
  values (c.id, c.tenant_id, p_code, p_pos_id, x ->> 'name', 'hand')
  on conflict (connection_id, item_code) do update set pos_id = excluded.pos_id, pos_name = excluded.pos_name, matched = 'hand', stock = '{}'::jsonb;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- Orders on their way to the POS
-- ---------------------------------------------------------------------
create or replace function everwake.orders_to_pos()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c record; v_was text := case when tg_op = 'UPDATE' then old.status end; v_when text;
begin
  if new.status = 'draft' or new.order_no is null or new.status is not distinct from v_was then return null; end if;
  for c in select * from everwake.pos_connections x where x.tenant_id = new.tenant_id and x.status = 'on'
            and coalesce((x.options ->> 'send_orders')::boolean, true) and x.branches ? new.branch_id::text loop
    v_when := coalesce(c.options ->> 'send_when', case when c.provider = 'loyverse' then 'completed' else 'placed' end);
    if new.status in ('rejected', 'cancelled') then
      -- not sent yet: never mind it; sent: tell them
      update everwake.pos_jobs set status = 'skipped', last_error = null
       where connection_id = c.id and order_id = new.id and kind = 'order' and status in ('queued', 'failed');
      insert into everwake.pos_jobs (tenant_id, connection_id, order_id, kind)
      select new.tenant_id, c.id, new.id, 'cancel' from everwake.pos_jobs j
       where j.connection_id = c.id and j.order_id = new.id and j.kind = 'order' and j.status in ('sent', 'sending')
      on conflict do nothing;
    elsif v_when = 'completed' and new.status in ('delivered', 'picked_up')
          or v_when <> 'completed' and coalesce(v_was, 'draft') = 'draft' then
      insert into everwake.pos_jobs (tenant_id, connection_id, order_id, kind) values (new.tenant_id, c.id, new.id, 'order') on conflict do nothing;
    end if;
  end loop;
  return null;
end $$;
-- at commit: the order's lines are already there
drop trigger if exists orders_pos on everwake.orders;
create constraint trigger orders_pos after insert or update on everwake.orders
  deferrable initially deferred for each row execute function everwake.orders_to_pos();

-- the next orders to send, each with what its POS calls the dishes
create or replace function everwake.pos_claim(p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v jsonb;
begin
  with due as (
    select j.id from everwake.pos_jobs j join everwake.pos_connections c on c.id = j.connection_id and c.status = 'on'
     where (j.status = 'queued' and j.next_try_at <= now()) or (j.status = 'sending' and j.next_try_at < now() - interval '3 minutes')
     order by j.id limit greatest(1, least(coalesce(p_limit, 20), 50)) for update of j skip locked),
  u as (update everwake.pos_jobs j set status = 'sending', attempts = j.attempts + 1, next_try_at = now() from due where j.id = due.id returning j.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'attempts', u.attempts, 'connection', everwake.pos_connection(u.connection_id),
           'pos_ref', (select x.pos_ref from everwake.pos_jobs x where x.connection_id = u.connection_id and x.order_id = u.order_id and x.kind = 'order'),
           'reason', o.reject_reason,
           'order', everwake.order_payload(o) || jsonb_build_object('id', o.id, 'branch_id', o.branch_id, 'location', o.location, 'address_parts', o.address),
           'items', coalesce((select jsonb_object_agg(i.item_code, i.pos_id) from everwake.pos_items i where i.connection_id = u.connection_id), '{}'::jsonb))
         order by u.id), '[]'::jsonb)
    into v from u join everwake.orders o on o.id = u.order_id;
  return v;
end $$;

-- p: {id, ok, skip, pos_ref, pos_no, error, error_ar (for the branch's WhatsApp), final}
create or replace function everwake.pos_result(p jsonb)
returns void language plpgsql security definer set search_path = everwake, pg_temp as $$
declare j everwake.pos_jobs%rowtype; o everwake.orders%rowtype; v_ok boolean := coalesce((p ->> 'ok')::boolean, false); v_dead boolean;
begin
  select * into j from everwake.pos_jobs where id = (p ->> 'id')::bigint for update;
  if not found then return; end if;
  if v_ok then
    update everwake.pos_jobs set status = case when (p ->> 'skip')::boolean then 'skipped' else 'sent' end, sent_at = now(), last_error = null,
           pos_ref = coalesce(nullif(p ->> 'pos_ref', ''), pos_ref), pos_no = coalesce(nullif(p ->> 'pos_no', ''), pos_no) where id = j.id;
    update everwake.pos_connections set last_ok_at = now(), last_error = null where id = j.connection_id;
    return;
  end if;
  -- 1, 2, 4, 8, 16, 32 minutes; something a retry can't fix (a dish not matched) stops at once
  v_dead := coalesce((p ->> 'final')::boolean, false) or j.attempts >= 7;
  update everwake.pos_jobs set status = case when v_dead then 'failed' else 'queued' end,
         next_try_at = now() + make_interval(mins => power(2, least(greatest(j.attempts, 1), 6) - 1)::int), last_error = left(p ->> 'error', 300) where id = j.id;
  update everwake.pos_connections set last_error = left(p ->> 'error', 300) where id = j.connection_id;
  -- the branch must know: nobody at the cashier will see this order otherwise
  if v_dead and j.kind = 'order' then
    select * into o from everwake.orders where id = j.order_id;
    perform everwake.queue_ops_ticket(o.tenant_id, o.branch_id, '⚠️ الطلب ' || o.order_no || ' موصلش لسيستم الكاشير، سجّلوه بإيديكم. السبب: ' || left(coalesce(p ->> 'error_ar', p ->> 'error', '?'), 160));
  end if;
end $$;

create or replace function everwake.pos_retry(p_job bigint)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare j everwake.pos_jobs%rowtype;
begin
  select * into j from everwake.pos_jobs where id = p_job;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.require_role(j.tenant_id, array['owner', 'manager']);
  update everwake.pos_jobs set status = 'queued', attempts = 0, next_try_at = now(), last_error = null where id = j.id and status = 'failed';
  return jsonb_build_object('ok', found);
end $$;

-- connections whose stock and open orders are due a look (each every 5 minutes)
create or replace function everwake.pos_pull_claim(p_limit int default 5)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v jsonb;
begin
  with due as (select id from everwake.pos_connections where status = 'on' and next_pull_at <= now() and secret_id is not null
                order by next_pull_at limit p_limit for update skip locked),
  u as (update everwake.pos_connections c set next_pull_at = now() + interval '5 minutes' from due where c.id = due.id returning c.*)
  select coalesce(jsonb_agg(everwake.pos_connection(u.id) || jsonb_build_object('open_refs', coalesce((
           select jsonb_agg(jsonb_build_object('ref', j.pos_ref, 'delivery', o.delivery_method = 'delivery', 'paid', o.payment_status = 'paid'))
             from everwake.pos_jobs j join everwake.orders o on o.id = j.order_id
            where j.connection_id = u.id and j.kind = 'order' and j.status = 'sent' and j.pos_ref is not null
              and o.status in ('placed', 'accepted', 'preparing', 'ready', 'out_for_delivery') and o.placed_at > now() - interval '1 day'), '[]'::jsonb))), '[]'::jsonb)
    into v from u;
  return v;
end $$;

-- "something changed there": look now instead of within five minutes, at most every ten seconds.
-- By the connection's own token, or (Foodics has one address for all) by the account's reference.
create or replace function everwake.pos_nudge(p_token text, p_reference text default null)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare n int;
begin
  update everwake.pos_connections c set next_pull_at = now()
   -- (a supermarket's till sells all day long, and a look reads its whole stock: once a minute is enough)
   where c.status = 'on' and c.next_pull_at < now() + case when exists (select 1 from everwake.tenants t where t.id = c.tenant_id and t.kind = 'supermarket') then interval '4 minutes' else interval '4 minutes 50 seconds' end
     and case when p_token = 'foodics' then c.provider = 'foodics' and c.config ->> 'reference' = p_reference else c.hook_token::text = p_token end;
  get diagnostics n = row_count;
  return n;
end $$;

-- the POS said what is in stock. p_rows: [{pos_id, place: our branch id or null, available}]
create or replace function everwake.pos_stock(p_id uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare r record; n int := 0; v_place text; v_item uuid; v_shop boolean;
begin
  select t.kind = 'supermarket' into v_shop from everwake.pos_connections c join everwake.tenants t on t.id = c.tenant_id where c.id = p_id;
  -- a supermarket takes the numbers themselves (021); what is left decides if it can be bought
  if v_shop then n := everwake.pos_levels(p_id, p_rows); end if;
  for r in
    select i.item_code, i.tenant_id, i.stock, x ->> 'place' as place,
           case when v_shop and x ->> 'quantity' is not null then not coalesce((x ->> 'off')::boolean, false) else (x ->> 'available')::boolean end as available
      from everwake.pos_items i join jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x on x ->> 'pos_id' = i.pos_id
     where i.connection_id = p_id loop
    v_place := coalesce(nullif(r.place, ''), 'all');
    -- the first look only remembers; after that, a change there is a change here
    if (r.stock ->> v_place)::boolean is distinct from r.available then
      update everwake.pos_items set stock = stock || jsonb_build_object(v_place, r.available) where connection_id = p_id and item_code = r.item_code;
      if r.stock ? v_place or not r.available then
        select id into v_item from everwake.menu_items where tenant_id = r.tenant_id and code = r.item_code and is_active;
        if v_item is not null then
          perform everwake.set_item_availability(v_item, r.available, case when v_place = 'all' then null else v_place::uuid end);
          n := n + 1;
        end if;
      end if;
    end if;
  end loop;
  return n;
end $$;

-- the cashier moved the order there: it moves here (forward only), and the customer is told as usual
create or replace function everwake.pos_order_status(p_id uuid, p_ref text, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare o everwake.orders%rowtype; v_rank jsonb := '{"placed":1,"accepted":2,"preparing":3,"ready":4,"out_for_delivery":5,"delivered":6,"picked_up":6}'; v text := p_status;
begin
  select x.* into o from everwake.pos_jobs j join everwake.orders x on x.id = j.order_id
   where j.connection_id = p_id and j.pos_ref = p_ref and j.kind = 'order' limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if v = 'done' then v := case when o.delivery_method = 'delivery' then 'delivered' else 'picked_up' end; end if;
  if v = 'out_for_delivery' and o.delivery_method is distinct from 'delivery' then return jsonb_build_object('ok', true, 'same', true); end if;
  if o.status not in ('placed', 'accepted', 'preparing', 'ready', 'out_for_delivery')
     or v not in ('rejected', 'cancelled') and coalesce((v_rank ->> v)::int, 0) <= (v_rank ->> o.status)::int then
    return jsonb_build_object('ok', true, 'same', true);
  end if;
  return jsonb_build_object('ok', true) || everwake.set_order_status(o.id, v, p_note);
end $$;

-- dashboards with POS work waiting: the minute job wakes them (019: push_due_origins)
create or replace function everwake.pos_due_origins()
returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(distinct c.config ->> 'origin'), '[]'::jsonb)
    from everwake.pos_connections c
   where c.status = 'on' and c.config ->> 'origin' is not null
     and (c.next_pull_at <= now() or exists (select 1 from everwake.pos_jobs j where j.connection_id = c.id
           and (j.status = 'queued' and j.next_try_at <= now() or j.status = 'sending' and j.next_try_at < now() - interval '3 minutes')))
$$;

-- ---------------------------------------------------------------------
-- Who may see what
-- ---------------------------------------------------------------------
alter table everwake.web_carts enable row level security;
alter table everwake.pos_connections enable row level security;
alter table everwake.pos_items enable row level security;
alter table everwake.pos_jobs enable row level security;
-- the dashboard reads connections through pos_view (keys and tokens stay here)
grant all on everwake.web_carts, everwake.pos_connections, everwake.pos_items, everwake.pos_jobs to service_role;

revoke execute on all functions in schema everwake from public, anon;
grant execute on all functions in schema everwake to service_role;
grant execute on function everwake.default_network(), everwake.network_settings(jsonb), everwake.is_online(text), everwake.from_chat(text), everwake.pos_view(uuid),
  everwake.pos_remove(uuid), everwake.pos_match_by_hand(uuid, text, text), everwake.pos_retry(bigint)
  to authenticated;
