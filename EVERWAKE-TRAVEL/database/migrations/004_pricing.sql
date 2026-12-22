-- =====================================================================
-- Everwake Travel · 004 · small helpers, and the pricing engine
--
-- Every price a customer ever sees is worked out here, by arithmetic, from the
-- agency's own rates. The AI chooses what to price; it never gives a price.
--
--   price_stay      a hotel stay: each night from its own season, the party split into rooms,
--                   children by age, single and extra-adult rates, meal plan, minimum nights,
--                   release days, arrival days
--   price_service   a transfer (as many vehicles as needed), activity, meal, visa, insurance, extra
--   price_flight    one leg: adults, children 2–11, infants under 2
--   price_package   a ready trip: the sum of its parts, or a price per person by room sharing
--
-- Each answers the same shape ({"ok": true, "kind", "title", "cost", "price", "availability"…}) or
-- {"ok": false, "reason": "no_rate" | "too_many_people" | "min_nights" | …} — a reason, never a guess.
-- =====================================================================

-- ---- small helpers -------------------------------------------------------------------------------
create or replace function travel.today(p_agency uuid) returns date
language sql stable as $$ select (now() at time zone coalesce((select timezone from travel.agencies where id = p_agency), 'Africa/Cairo'))::date $$;

create or replace function travel.next_number(p_agency uuid, p_kind text) returns text
language plpgsql as $$
declare y int := extract(year from travel.today(p_agency)); k int;
begin
  insert into travel.counters (agency_id, kind, year, n) values (p_agency, p_kind, y, 1)
  on conflict (agency_id, kind, year) do update set n = travel.counters.n + 1 returning n into k;
  return p_kind || '-' || y || '-' || lpad(k::text, 4, '0');
end $$;

-- the live feed
create or replace function travel.log_event(p_agency uuid, p_kind text, p_actor text, p_summary text, p_ref jsonb default '{}', p_user uuid default null)
returns void language sql as $$
  insert into travel.events (agency_id, kind, actor, summary, user_id, customer_id, conversation_id, lead_id, quote_id, booking_id, data)
  values (p_agency, p_kind, p_actor, left(p_summary, 500), p_user,
          (p_ref ->> 'customer_id')::uuid, (p_ref ->> 'conversation_id')::uuid, (p_ref ->> 'lead_id')::uuid,
          (p_ref ->> 'quote_id')::uuid, (p_ref ->> 'booking_id')::uuid,
          nullif(p_ref - array['customer_id', 'conversation_id', 'lead_id', 'quote_id', 'booking_id'], '{}'))
$$;
create or replace function travel.notify_team(p_agency uuid, p_kind text, p_text text, p_link text default null, p_user uuid default null)
returns void language sql as $$
  insert into travel.notifications (agency_id, user_id, kind, text, link) values (p_agency, p_user, p_kind, left(p_text, 400), p_link)
$$;

-- who takes the next piece of work: the active member of these roles with the least open work
create or replace function travel.pick_assignee(p_agency uuid, p_roles text[]) returns uuid
language sql stable as $$
  select m.user_id from travel.agency_members m join travel.users u on u.id = m.user_id and u.active
   where m.agency_id = p_agency and m.active and m.takes_assignments and m.role = any (p_roles)
   order by (select count(*) from travel.tasks t where t.agency_id = p_agency and t.assignee_id = m.user_id and t.status = 'open')
          + (select count(*) from travel.leads l where l.agency_id = p_agency and l.assigned_to = m.user_id and l.stage not in ('won', 'lost')),
            m.created_at
   limit 1
$$;

create or replace function travel.add_task(p_agency uuid, p_kind text, p_title text, p_details text, p_ref jsonb default '{}',
                                           p_due timestamptz default null, p_priority text default 'normal', p_assignee uuid default null, p_by text default 'system')
returns bigint language plpgsql as $$
declare tid bigint; who uuid := p_assignee;
begin
  -- the same open task is not opened twice
  select id into tid from travel.tasks
   where agency_id = p_agency and status = 'open' and kind = p_kind and title = p_title
     and booking_id is not distinct from (p_ref ->> 'booking_id')::uuid
     and conversation_id is not distinct from (p_ref ->> 'conversation_id')::uuid limit 1;
  if tid is not null then return tid; end if;
  if who is null then
    who := travel.pick_assignee(p_agency, case when p_kind in ('verify_booking', 'supplier_confirmation', 'special_request', 'documents') then '{operations,sales,manager,owner}'::text[]
                                               when p_kind = 'payment_check' then '{finance,operations,manager,owner}'::text[]
                                               else '{sales,manager,owner}'::text[] end);
  end if;
  insert into travel.tasks (agency_id, kind, title, details, priority, assignee_id, due_at, created_by, customer_id, conversation_id, lead_id, booking_id, ref)
  values (p_agency, p_kind, left(p_title, 200), coalesce(p_details, ''), p_priority, who, p_due, p_by,
          (p_ref ->> 'customer_id')::uuid, (p_ref ->> 'conversation_id')::uuid, (p_ref ->> 'lead_id')::uuid, (p_ref ->> 'booking_id')::uuid, p_ref)
  returning id into tid;
  if who is not null then perform travel.notify_team(p_agency, 'task', p_title, '/tasks?id=' || tid, who); end if;
  return tid;
end $$;

-- ---- money ------------------------------------------------------------------------------------------
-- how many `p_to` one `p_from` is worth (null: the agency has no rate for one of them)
create or replace function travel.fx(p_agency uuid, p_from text, p_to text) returns numeric
language sql stable as $$
  select case when p_from = p_to then 1 else
    (select case when p_from = a.base_currency then 1 else (select rate from travel.fx_rates where agency_id = a.id and currency = p_from) end
          / case when p_to = a.base_currency then 1 else (select rate from travel.fx_rates where agency_id = a.id and currency = p_to) end
       from travel.agencies a where a.id = p_agency) end
$$;
-- prices are rounded up to the agency's step (1, 5, 10…)
create or replace function travel.round_price(p_agency uuid, p numeric) returns numeric
language sql stable as $$ select ceil(round(p, 4) / round_to) * round_to from travel.agencies where id = p_agency $$;

-- the most specific rule wins: product → supplier → destination → kind → every kind → the agency's default
create or replace function travel.markup_of(p_agency uuid, p_kind text, p_product uuid, p_supplier uuid, p_destination uuid, out pct numeric, out fixed numeric)
language sql stable as $$
  select coalesce(r.pct, a.default_markup_pct), coalesce(r.fixed, 0)
    from travel.agencies a
    left join lateral (
      select m.pct, m.fixed from travel.markup_rules m
       where m.agency_id = p_agency and m.active
         and (m.product_id is null or m.product_id = p_product) and (m.supplier_id is null or m.supplier_id = p_supplier)
         and (m.destination_id is null or m.destination_id = p_destination) and (m.kind is null or m.kind = p_kind)
       order by (m.product_id is not null) desc, (m.supplier_id is not null) desc, (m.destination_id is not null) desc, (m.kind is not null) desc
       limit 1) r on true
   where a.id = p_agency
$$;

-- what one child of this age costs: the band that covers the age, or null when none does (priced as an adult)
create or replace function travel.child_cost(p_policy jsonb, p_age int, p_adult numeric) returns numeric
language sql immutable as $$
  select case when b ? 'pct' then p_adult * (b ->> 'pct')::numeric / 100 else coalesce((b ->> 'cost')::numeric, 0) end
    from jsonb_array_elements(coalesce(p_policy, '[]')) b
   where p_age between coalesce((b ->> 'from')::int, 0) and coalesce((b ->> 'to')::int, 17)
   order by (b ->> 'from')::int limit 1
$$;

-- what one room costs for one night, for these people (net, in the rate's currency)
create or replace function travel.room_night_cost(r travel.rate_plans, p_adults int, p_ages int[]) returns numeric
language plpgsql immutable as $$
declare a int := p_adults; kids numeric := 0; k numeric; age int; per_adult numeric;
begin
  per_adult := case when r.basis = 'person_night' then r.cost else r.cost / r.base_occupancy end;
  foreach age in array coalesce(p_ages, '{}') loop
    k := travel.child_cost(r.child_policy, age, per_adult);
    if k is null then a := a + 1; else kids := kids + k; end if;
  end loop;
  if r.basis = 'person_night' then
    return case when a = 1 and r.single_cost is not null then r.single_cost else a * r.cost end + kids;
  end if;
  return case when a = 1 and r.single_cost is not null then r.single_cost
              else r.cost + greatest(0, a - r.base_occupancy) * r.extra_adult_cost end + kids;
end $$;

-- the party shared out over the rooms: [{"adults": 2, "ages": [6]}, …], or null when they do not fit.
-- 12 and older sleep as adults; under 2 (a cot) does not take a place.
create or replace function travel.split_party(p_adults int, p_ages int[], p_rooms int, p_max_adults int, p_max_children int, p_max_occupancy int) returns jsonb
language plpgsql immutable as $$
declare big int; kids int[]; rooms jsonb := '[]'; i int; best int; best_occ int; occ int; age int; ad int[]; ch jsonb[]; n int[]; kc int[];
begin
  big := p_adults + (select count(*) from unnest(coalesce(p_ages, '{}')) x where x >= 12);
  kids := array(select x from unnest(coalesce(p_ages, '{}')) x where x < 12 order by x desc);
  if p_rooms < 1 or big < p_rooms or p_adults < 1 then return null; end if;
  for i in 1..p_rooms loop
    ad[i] := big / p_rooms + case when i <= big % p_rooms then 1 else 0 end;
    if ad[i] > p_max_adults or ad[i] > p_max_occupancy then return null; end if;
    ch[i] := '[]'; n[i] := ad[i]; kc[i] := 0;
  end loop;
  foreach age in array kids loop
    best := null; best_occ := null;
    for i in 1..p_rooms loop
      occ := n[i] + case when age < 2 then 0 else 1 end;
      if occ <= p_max_occupancy and (age < 2 or kc[i] < p_max_children) and (best is null or n[i] < best_occ) then best := i; best_occ := n[i]; end if;
    end loop;
    if best is null then return null; end if;
    ch[best] := ch[best] || to_jsonb(age);
    if age >= 2 then n[best] := n[best] + 1; kc[best] := kc[best] + 1; end if;
  end loop;
  for i in 1..p_rooms loop rooms := rooms || jsonb_build_object('adults', ad[i], 'ages', ch[i]); end loop;
  return rooms;
end $$;

-- ---- is it there? -------------------------------------------------------------------------------------
-- available: enough rooms (or places) on file every day · on_request: ask the supplier · sold_out: closed
create or replace function travel.stock(p_product uuid, p_room uuid, p_from date, p_days int, p_qty int, out status text, out remaining int)
language plpgsql stable as $$
declare pr travel.products%rowtype; ag travel.agencies%rowtype; n int; closed int; low int; rel int; d0 date;
begin
  select * into pr from travel.products where id = p_product;
  select * into ag from travel.agencies where id = pr.agency_id;
  d0 := travel.today(pr.agency_id);
  select count(*), count(*) filter (where a.stop_sale), min(a.total - a.sold), count(*) filter (where a.release_days is not null and a.day - d0 < a.release_days)
    into n, closed, low, rel
    from travel.allotments a
   where a.product_id = p_product and a.room_type_id is not distinct from p_room and a.day >= p_from and a.day < p_from + greatest(p_days, 1);
  if closed > 0 then status := 'sold_out'; remaining := 0; return; end if;
  if n = 0 then status := case when coalesce(pr.free_sale, ag.free_sale_default) then 'available' else 'on_request' end; return; end if;
  remaining := low;
  status := case when n = greatest(p_days, 1) and low >= p_qty and rel = 0 then 'available' else 'on_request' end;
end $$;

-- a row that came from the agency's own system too long ago is quoted "to be confirmed"
create or replace function travel.is_stale(p_agency uuid, p_ext_source text, p_synced timestamptz) returns boolean
language sql stable as $$
  select p_ext_source is not null and (p_synced is null or p_synced < now() - make_interval(hours => (select stale_after_hours from travel.agencies where id = p_agency)))
$$;

-- ---- a hotel stay ----------------------------------------------------------------------------------------
create or replace function travel.price_stay(p_product uuid, p_room uuid, p_meal text, p_in date, p_nights int, p_adults int, p_ages int[],
                                             p_rooms int default null, p_currency text default null) returns jsonb
language plpgsql stable as $$
declare
  pr travel.products%rowtype; rt travel.room_types%rowtype; ag travel.agencies%rowtype; r travel.rate_plans%rowtype;
  split jsonb; n_rooms int; cur text; d date; d0 date; mk record; st record; one jsonb; best jsonb; m text;
  night_cost numeric; night_sell numeric; c numeric; rate_fx numeric; cost numeric := 0; price numeric := 0; src numeric := 0; src_cur text; mixed boolean := false;
  best_cost numeric; pick travel.rate_plans%rowtype; missing date[] := '{}'; nights jsonb := '[]'; names text[] := '{}'; incl text[] := '{}'; canc text[] := '{}';
  refundable boolean := true; stale boolean; short_by int; add_fixed boolean := false; nofx text;
begin
  select * into pr from travel.products where id = p_product and kind = 'hotel';
  if not found then return '{"ok": false, "reason": "no_such_hotel"}'; end if;
  select * into rt from travel.room_types where id = p_room and product_id = p_product;
  if not found then return '{"ok": false, "reason": "no_such_room"}'; end if;
  select * into ag from travel.agencies where id = pr.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency);
  d0 := travel.today(ag.id);
  if p_in is null or p_in < d0 then return '{"ok": false, "reason": "date_in_the_past"}'; end if;
  if coalesce(p_nights, 0) < 1 or p_nights > 120 then return '{"ok": false, "reason": "bad_nights"}'; end if;
  if coalesce(p_adults, 0) < 1 then return '{"ok": false, "reason": "no_adults"}'; end if;

  -- the meal plan was left open: the cheapest one on file for these dates
  if p_meal is null and exists (select 1 from travel.rate_plans x where x.product_id = p_product and x.room_type_id = p_room and x.active and x.meal_plan is not null) then
    for m in select distinct meal_plan from travel.rate_plans x where x.product_id = p_product and (x.room_type_id = p_room or x.room_type_id is null) and x.active and x.meal_plan is not null loop
      one := travel.price_stay(p_product, p_room, m, p_in, p_nights, p_adults, p_ages, p_rooms, p_currency);
      if best is null or (one ->> 'ok')::boolean and (not (best ->> 'ok')::boolean or (one ->> 'price')::numeric < (best ->> 'price')::numeric) then best := one; end if;
    end loop;
    return best;
  end if;

  -- rooms: as many as asked for, or the fewest the party fits in
  if p_rooms is not null then
    n_rooms := p_rooms; split := travel.split_party(p_adults, p_ages, p_rooms, rt.max_adults, rt.max_children, rt.max_occupancy);
  else
    for n_rooms in 1..least(p_adults, 60) loop
      split := travel.split_party(p_adults, p_ages, n_rooms, rt.max_adults, rt.max_children, rt.max_occupancy);
      exit when split is not null;
    end loop;
  end if;
  if split is null then
    return jsonb_build_object('ok', false, 'reason', 'too_many_people', 'max_adults', rt.max_adults, 'max_children', rt.max_children, 'max_occupancy', rt.max_occupancy, 'room', rt.name);
  end if;
  n_rooms := jsonb_array_length(split);
  select * into mk from travel.markup_of(ag.id, 'hotel', pr.id, pr.supplier_id, pr.destination_id);

  for d in select generate_series(p_in, p_in + p_nights - 1, interval '1 day')::date loop
    best_cost := null;
    for r in select * from travel.rate_plans x
              where x.product_id = p_product and (x.room_type_id = p_room or x.room_type_id is null) and x.active
                and x.meal_plan is not distinct from p_meal and x.basis in ('room_night', 'person_night') and d between x.valid_from and x.valid_to
                and p_nights >= x.min_nights and (x.max_nights is null or p_nights <= x.max_nights)
                and p_in - d0 >= x.release_days
                and (x.stay_days is null or extract(dow from p_in)::int = any (x.stay_days))
    loop
      rate_fx := travel.fx(ag.id, r.currency, cur);
      if rate_fx is null then nofx := r.currency; continue; end if;
      night_cost := 0;
      for one in select * from jsonb_array_elements(split) loop
        night_cost := night_cost + travel.room_night_cost(r, (one ->> 'adults')::int, array(select x::int from jsonb_array_elements_text(one -> 'ages') x));
      end loop;
      if best_cost is null or night_cost * rate_fx < best_cost * travel.fx(ag.id, pick.currency, cur) then best_cost := night_cost; pick := r; end if;
    end loop;
    if best_cost is null then missing := missing || d; continue; end if;
    rate_fx := travel.fx(ag.id, pick.currency, cur);
    night_sell := case when pick.sell is not null then n_rooms * pick.sell + (best_cost - n_rooms * pick.cost) * (1 + mk.pct / 100) else best_cost * (1 + mk.pct / 100) end;
    add_fixed := add_fixed or pick.sell is null;
    cost := cost + best_cost * rate_fx; price := price + night_sell * rate_fx;
    if src_cur is null then src_cur := pick.currency; elsif src_cur <> pick.currency then mixed := true; end if;
    src := src + best_cost;
    nights := nights || jsonb_build_object('day', d, 'rate', pick.name, 'rate_id', pick.id, 'cost', round(best_cost * rate_fx, 2), 'price', round(night_sell * rate_fx, 2));
    if pick.name <> '' and not pick.name = any (names) then names := names || pick.name; end if;
    if pick.includes <> '' and not pick.includes = any (incl) then incl := incl || pick.includes; end if;
    if pick.cancellation <> '' and not pick.cancellation = any (canc) then canc := canc || pick.cancellation; end if;
    refundable := refundable and pick.refundable;
    stale := coalesce(stale, false) or travel.is_stale(ag.id, pick.ext_source, pick.synced_at);
  end loop;

  if cardinality(missing) > 0 then
    -- why: a minimum stay, or simply no rate on file for those days
    select min(x.min_nights) into short_by from travel.rate_plans x
     where x.product_id = p_product and (x.room_type_id = p_room or x.room_type_id is null) and x.active and x.meal_plan is not distinct from p_meal
       and missing[1] between x.valid_from and x.valid_to and x.min_nights > p_nights;
    return jsonb_strip_nulls(jsonb_build_object('ok', false, 'reason', case when nofx is not null then 'no_exchange_rate' when short_by is not null then 'min_nights' else 'no_rate' end,
      'min_nights', short_by, 'currency', nofx, 'missing_from', missing[1], 'missing_nights', cardinality(missing)));
  end if;

  if add_fixed and mk.fixed > 0 then price := price + mk.fixed * travel.fx(ag.id, src_cur, cur); end if;
  select * into st from travel.stock(p_product, p_room, p_in, p_nights, n_rooms);
  price := travel.round_price(ag.id, price);
  return jsonb_build_object('ok', true, 'kind', 'hotel',
    'title', pr.name || ' — ' || rt.name, 'title_ar', coalesce(nullif(pr.name_ar, ''), pr.name) || ' — ' || coalesce(nullif(rt.name_ar, ''), rt.name),
    'details', array_to_string(incl, ' · '), 'product_id', pr.id, 'room_type_id', rt.id, 'supplier_id', pr.supplier_id,
    'start_date', p_in, 'end_date', p_in + p_nights, 'nights', p_nights, 'qty', n_rooms, 'meal_plan', p_meal,
    'currency', cur, 'cost', round(cost, 2), 'price', price, 'per_night', round(price / p_nights, 2),
    'source_currency', case when mixed then cur else src_cur end, 'source_cost', round(case when mixed then cost else src end, 2),
    'availability', st.status, 'left', st.remaining, 'stale', stale,
    'priced', jsonb_build_object('rooms', split, 'nights', nights, 'rates', to_jsonb(names), 'markup_pct', mk.pct, 'refundable', refundable, 'cancellation', to_jsonb(canc)));
end $$;

-- ---- a transfer, an activity, a meal, a visa, insurance, an extra -------------------------------------------
create or replace function travel.price_service(p_product uuid, p_date date, p_adults int, p_ages int[], p_qty int default null, p_days int default 1, p_currency text default null) returns jsonb
language plpgsql stable as $$
declare
  pr travel.products%rowtype; ag travel.agencies%rowtype; r travel.rate_plans%rowtype; pick travel.rate_plans%rowtype;
  cur text; d0 date; mk record; st record; c numeric; best numeric; sellv numeric; best_sell numeric; n int; best_n int := 1; f numeric; best_f numeric; age int; k numeric; a int; kids numeric; pax int; taken int; days int := greatest(coalesce(p_days, 1), 1);
  min_age int; nofx text;
begin
  select * into pr from travel.products where id = p_product and kind <> 'hotel';
  if not found then return '{"ok": false, "reason": "no_such_service"}'; end if;
  select * into ag from travel.agencies where id = pr.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency);
  d0 := travel.today(ag.id);
  if p_date is null or p_date < d0 then return '{"ok": false, "reason": "date_in_the_past"}'; end if;
  min_age := nullif(pr.attributes ->> 'min_age', '')::int;
  if min_age is not null and exists (select 1 from unnest(coalesce(p_ages, '{}')) x where x < min_age) then
    return jsonb_build_object('ok', false, 'reason', 'too_young', 'min_age', min_age);
  end if;
  pax := coalesce(p_adults, 1) + cardinality(coalesce(p_ages, '{}'));
  select * into mk from travel.markup_of(ag.id, pr.kind, pr.id, pr.supplier_id, pr.destination_id);
  for r in select * from travel.rate_plans x where x.product_id = p_product and x.active and x.basis not in ('room_night')
             and p_date between x.valid_from and x.valid_to and p_date - d0 >= x.release_days loop
    f := travel.fx(ag.id, r.currency, cur);
    if f is null then nofx := r.currency; continue; end if;
    n := 1;
    if r.basis in ('person', 'person_night') then
      a := coalesce(p_adults, 1); kids := 0;
      foreach age in array coalesce(p_ages, '{}') loop
        k := travel.child_cost(r.child_policy, age, r.cost);
        if k is null then a := a + 1; else kids := kids + k; end if;
      end loop;
      n := case when r.basis = 'person_night' then days else 1 end;
      c := (a * r.cost + kids) * n;
      sellv := case when r.sell is not null then (a * r.sell + kids * (1 + mk.pct / 100)) * n end;
      n := pax;
    elsif r.basis = 'vehicle' then
      -- as many vehicles as the people and their bags need (one bag each, infants none)
      n := greatest(coalesce(p_qty, 1),
                    ceil(pax / greatest(coalesce(nullif(pr.attributes ->> 'max_pax', '')::numeric, 4), 1))::int,
                    ceil((pax - (select count(*) from unnest(coalesce(p_ages, '{}')) x where x < 2))
                         / greatest(coalesce(nullif(pr.attributes ->> 'max_bags', '')::numeric, 1000), 1))::int);
      c := n * r.cost; sellv := n * r.sell;
    elsif r.basis = 'unit' then
      n := greatest(coalesce(p_qty, 1), 1); c := n * r.cost; sellv := n * r.sell;
    else
      c := r.cost; sellv := r.sell;
    end if;
    if best is null or c * f < best * best_f then best := c; best_f := f; best_n := n; best_sell := sellv; pick := r; end if;
  end loop;
  if best is null then return jsonb_strip_nulls(jsonb_build_object('ok', false, 'reason', case when nofx is not null then 'no_exchange_rate' else 'no_rate' end, 'currency', nofx)); end if;
  if best_sell is null then best_sell := best * (1 + mk.pct / 100) + mk.fixed; end if;
  taken := case when pick.basis in ('person', 'person_night') then pax else best_n end;
  select * into st from travel.stock(p_product, null, p_date, case when pick.basis = 'person_night' then days else 1 end, taken);
  return jsonb_build_object('ok', true, 'kind', pr.kind, 'title', pr.name, 'title_ar', coalesce(nullif(pr.name_ar, ''), pr.name),
    'details', pick.includes, 'product_id', pr.id, 'supplier_id', pr.supplier_id, 'start_date', p_date, 'end_date', p_date + case when pick.basis = 'person_night' then days else 0 end,
    'qty', best_n, 'currency', cur, 'cost', round(best * best_f, 2), 'price', travel.round_price(ag.id, best_sell * best_f),
    'source_currency', pick.currency, 'source_cost', round(best, 2),
    'availability', st.status, 'left', st.remaining, 'stale', travel.is_stale(ag.id, pick.ext_source, pick.synced_at),
    'priced', jsonb_build_object('basis', pick.basis, 'rate', pick.name, 'rate_id', pick.id, 'markup_pct', mk.pct, 'refundable', pick.refundable, 'cancellation', case when pick.cancellation = '' then '[]'::jsonb else jsonb_build_array(pick.cancellation) end));
end $$;

-- ---- a flight leg -------------------------------------------------------------------------------------------
create or replace function travel.price_flight(p_fare uuid, p_adults int, p_ages int[], p_currency text default null) returns jsonb
language plpgsql stable as $$
declare ff travel.flight_fares%rowtype; ag travel.agencies%rowtype; cur text; f numeric; mk record; a int; ch int; inf int; c numeric; s numeric; seats int; free int; tz text;
begin
  select * into ff from travel.flight_fares where id = p_fare and active;
  if not found then return '{"ok": false, "reason": "no_such_flight"}'; end if;
  if ff.depart_at < now() then return '{"ok": false, "reason": "date_in_the_past"}'; end if;
  select * into ag from travel.agencies where id = ff.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency); tz := ag.timezone;
  f := travel.fx(ag.id, ff.currency, cur);
  if f is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', ff.currency); end if;
  a := p_adults + (select count(*) from unnest(coalesce(p_ages, '{}')) x where x >= 12);
  ch := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x between 2 and 11);
  inf := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x < 2);
  if inf > a then return '{"ok": false, "reason": "one_infant_per_adult"}'; end if;
  select * into mk from travel.markup_of(ag.id, 'flight', null, ff.supplier_id, null);
  c := a * ff.adult_cost + ch * coalesce(ff.child_cost, ff.adult_cost) + inf * ff.infant_cost;
  s := a * coalesce(ff.adult_sell, ff.adult_cost * (1 + mk.pct / 100) + mk.fixed)
     + ch * coalesce(ff.child_sell, coalesce(ff.child_cost, ff.adult_cost) * (1 + mk.pct / 100) + mk.fixed)
     + inf * coalesce(ff.infant_sell, ff.infant_cost * (1 + mk.pct / 100));
  seats := a + ch; free := ff.seats_total - ff.seats_sold;
  return jsonb_build_object('ok', true, 'kind', 'flight',
    'title', trim(ff.airline || ' ' || ff.flight_no) || ' ' || ff.origin || ' → ' || ff.destination, 'title_ar', trim(ff.airline || ' ' || ff.flight_no) || ' ' || ff.origin || ' ← ' || ff.destination,
    'details', concat_ws(' · ', to_char(ff.depart_at at time zone tz, 'YYYY-MM-DD HH24:MI') || ' → ' || to_char(ff.arrive_at at time zone tz, 'HH24:MI'),
                         case when ff.stops = 0 then 'direct' else ff.stops || ' stop' || case when ff.via <> '' then ' via ' || ff.via else '' end end, nullif(ff.baggage, '')),
    'fare_id', ff.id, 'supplier_id', ff.supplier_id, 'start_date', (ff.depart_at at time zone tz)::date, 'end_date', (ff.arrive_at at time zone tz)::date,
    'qty', a + ch + inf, 'currency', cur, 'cost', round(c * f, 2), 'price', travel.round_price(ag.id, s * f), 'source_currency', ff.currency, 'source_cost', round(c, 2),
    'availability', case when ff.seats_total = 0 then 'on_request' when free >= seats then 'available' when free <= 0 then 'sold_out' else 'on_request' end, 'left', case when ff.seats_total > 0 then free end,
    'stale', travel.is_stale(ag.id, ff.ext_source, ff.synced_at),
    'priced', jsonb_build_object('adults', a, 'children', ch, 'infants', inf, 'markup_pct', mk.pct, 'refundable', ff.refundable, 'cancellation', case when ff.fare_rules = '' then '[]'::jsonb else jsonb_build_array(ff.fare_rules) end,
                                 'depart_at', ff.depart_at, 'arrive_at', ff.arrive_at, 'stops', ff.stops, 'baggage', ff.baggage));
end $$;

-- ---- a ready trip ---------------------------------------------------------------------------------------------
-- {"ok", "mode", "items": [each priced], "total", "unpriced": [{"kind", "label", "reason"}]}
create or replace function travel.price_package(p_package uuid, p_start date, p_adults int, p_ages int[], p_rooms int default null,
                                                p_sharing text default null, p_departure uuid default null, p_origin text default null, p_currency text default null) returns jsonb
language plpgsql stable as $$
declare
  pk travel.packages%rowtype; dep travel.departures%rowtype; ag travel.agencies%rowtype; cur text; f numeric; mk record;
  prices jsonb; costs jsonb; share text; a int; ch int; inf int; s numeric; c numeric; pa numeric; free int; st text;
  comp travel.package_components%rowtype; it jsonb; items jsonb := '[]'; unpriced jsonb := '[]'; total numeric := 0; startd date := p_start; fare uuid; org text; dst text; dest_name text;
begin
  select * into pk from travel.packages where id = p_package and status <> 'archived';
  if not found then return '{"ok": false, "reason": "no_such_package"}'; end if;
  select * into ag from travel.agencies where id = pk.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency);
  if p_departure is not null then
    select * into dep from travel.departures where id = p_departure and package_id = p_package;
    if not found then return '{"ok": false, "reason": "no_such_departure"}'; end if;
    startd := dep.start_date;
  end if;
  if startd is null or startd < travel.today(ag.id) then return '{"ok": false, "reason": "date_in_the_past"}'; end if;

  if pk.pricing_mode = 'per_person' then
    prices := pk.person_prices || coalesce(dep.person_prices, '{}'); costs := pk.person_costs;
    a := p_adults + (select count(*) from unnest(coalesce(p_ages, '{}')) x where x >= 12);
    ch := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x between 2 and 11);
    inf := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x < 2);
    share := coalesce(nullif(p_sharing, ''), case ceil(a::numeric / greatest(coalesce(p_rooms, ceil(a / 4.0)::int), 1))::int when 1 then 'single' when 2 then 'double' when 3 then 'triple' else 'quad' end);
    if not prices ? share then
      return jsonb_build_object('ok', false, 'reason', 'no_price_for_sharing', 'sharing', share, 'on_file', (select jsonb_agg(k) from jsonb_object_keys(prices) k where k not in ('child', 'infant')));
    end if;
    f := travel.fx(ag.id, pk.currency, cur);
    if f is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', pk.currency); end if;
    select * into mk from travel.markup_of(ag.id, 'package', null, null, pk.destination_id);
    pa := (prices ->> share)::numeric;
    s := a * pa + ch * coalesce((prices ->> 'child')::numeric, pa) + inf * coalesce((prices ->> 'infant')::numeric, 0);
    -- a cost that is not on file is taken as the price without the usual markup
    c := a * coalesce((costs ->> share)::numeric, pa / (1 + mk.pct / 100)) + ch * coalesce((costs ->> 'child')::numeric, coalesce((prices ->> 'child')::numeric, pa) / (1 + mk.pct / 100))
       + inf * coalesce((costs ->> 'infant')::numeric, coalesce((prices ->> 'infant')::numeric, 0) / (1 + mk.pct / 100));
    free := dep.seats_total - dep.seats_sold;
    st := case when dep.id is null then 'on_request' when dep.status <> 'open' then 'sold_out' when free >= a + ch then 'available' when free <= 0 then 'sold_out' else 'on_request' end;
    it := jsonb_build_object('ok', true, 'kind', 'package', 'title', pk.name, 'title_ar', coalesce(nullif(pk.name_ar, ''), pk.name), 'details', share || ' room',
      'package_id', pk.id, 'departure_id', dep.id, 'start_date', startd, 'end_date', coalesce(dep.end_date, startd + pk.nights), 'nights', pk.nights, 'qty', a + ch + inf,
      'currency', cur, 'cost', round(c * f, 2), 'price', travel.round_price(ag.id, s * f), 'source_currency', pk.currency, 'source_cost', round(c, 2),
      'availability', st, 'left', case when dep.id is not null then greatest(free, 0) end, 'stale', travel.is_stale(ag.id, coalesce(dep.ext_source, pk.ext_source), coalesce(dep.synced_at, pk.synced_at)),
      'priced', jsonb_build_object('sharing', share, 'per_person', travel.round_price(ag.id, pa * f), 'adults', a, 'children', ch, 'infants', inf, 'refundable', true, 'cancellation', '[]'::jsonb));
    return jsonb_build_object('ok', true, 'mode', 'per_person', 'items', jsonb_build_array(it), 'total', it -> 'price', 'currency', cur, 'unpriced', '[]'::jsonb,
                              'start_date', startd, 'end_date', it -> 'end_date');
  end if;

  for comp in select * from travel.package_components where package_id = p_package order by position, id loop
    it := null;
    if comp.kind = 'hotel' and comp.product_id is not null and comp.room_type_id is not null then
      it := travel.price_stay(comp.product_id, comp.room_type_id, comp.meal_plan, startd + comp.day_offset, coalesce(comp.nights, pk.nights), p_adults, p_ages, p_rooms, cur);
    elsif comp.kind = 'flight' then
      -- the trip's own origin takes the place of the package's (Alexandria instead of Cairo), both ways
      org := case when p_origin is not null and comp.origin = (select x.origin from travel.package_components x where x.package_id = p_package and x.kind = 'flight' order by x.day_offset, x.position limit 1) then p_origin else comp.origin end;
      dst := case when p_origin is not null and comp.destination = (select x.origin from travel.package_components x where x.package_id = p_package and x.kind = 'flight' order by x.day_offset, x.position limit 1) then p_origin else comp.destination end;
      select ff.id into fare from travel.flight_fares ff
       where ff.agency_id = pk.agency_id and ff.active and ff.origin = org and ff.destination = dst
         and (ff.depart_at at time zone ag.timezone)::date = startd + comp.day_offset
         and (ff.seats_total = 0 or ff.seats_total - ff.seats_sold >= p_adults)
       order by ff.adult_cost * travel.fx(ag.id, ff.currency, cur), ff.stops limit 1;
      it := case when fare is null then '{"ok": false, "reason": "fare_on_request"}'::jsonb else travel.price_flight(fare, p_adults, p_ages, cur) end;
      comp.label := coalesce(nullif(comp.label, ''), org || ' → ' || dst);
    elsif comp.product_id is not null then
      it := travel.price_service(comp.product_id, startd + comp.day_offset, p_adults, p_ages, null, coalesce(comp.nights, 1), cur);
    end if;
    if it is null or not (it ->> 'ok')::boolean then
      unpriced := unpriced || jsonb_build_object('kind', comp.kind, 'label', coalesce(nullif(comp.label, ''), (select name from travel.products where id = comp.product_id), comp.kind),
                                                 'day', startd + comp.day_offset, 'optional', comp.optional, 'reason', coalesce(it ->> 'reason', 'nothing_chosen'));
      continue;
    end if;
    items := items || (it || jsonb_build_object('optional', comp.optional));
    if not comp.optional then total := total + (it ->> 'price')::numeric; end if;
  end loop;
  if jsonb_array_length(items) = 0 then return jsonb_build_object('ok', false, 'reason', 'nothing_priced', 'unpriced', unpriced); end if;
  return jsonb_build_object('ok', true, 'mode', 'components', 'items', items, 'total', total, 'currency', cur, 'unpriced', unpriced,
                            'start_date', startd, 'end_date', startd + pk.nights);
end $$;
