-- =====================================================================
-- Everwake Travel · 010 · the agency's own system
--
-- Whatever it is (Odoo, a spreadsheet, a REST API, their database), the dashboard turns its rows into one
-- plain shape and hands them to upsert_external(). A row is recognised by its own id in their system, so a
-- second sync updates instead of doubling. A row that does not fit is skipped and reported, never guessed at.
--
--   entity        fields of a row (id is theirs; everything else optional unless marked *)
--   destinations  id*, name*, name_ar, country, kind, airports[], aliases[]
--   suppliers     id*, name*, kind, phone, whatsapp, email, country, city, payment_terms
--   hotels        id*, name*, name_ar, destination, country, stars, address, supplier_id, facilities[], description, images[], distance_to_haram_m, active
--   rooms         id*, hotel_id*, name*, max_adults, max_children, max_occupancy, beds, view, sharing
--   rates         id*, hotel_id* (or service_id*), room_id, meal_plan, currency, valid_from*, valid_to*, cost*, sell, basis, extra_adult_cost, single_cost, min_nights, release_days, refundable, cancellation
--   availability  hotel_id* (or service_id*), room_id, date* (or from*, to*), left*, stop_sale
--   flights       id*, airline*, flight_no, origin*, destination*, depart_at*, arrive_at*, currency, cost*, sell, child_cost, infant_cost, seats_left, baggage, stops, cabin
--   services      id*, kind (transfer/activity/meal/visa/insurance/extra), name*, destination, vehicle, max_pax, description
--   packages      id*, name*, name_ar, type, destination, nights, currency, prices {double, triple, quad, child…}, price, summary, inclusions[], active
--   departures    id*, package_id*, start_date*, end_date, seats, seats_left, price
--   customers     id*, name*, phone, email, nationality, city, tags[]
--   bookings      id*, customer_id*, title*, status, start_date, end_date, adults, total, paid, currency
-- =====================================================================

create or replace function travel.ext_flag(p text, p_default boolean) returns boolean language sql immutable as $$
  select case when p is null or btrim(p) = '' then p_default when lower(btrim(p)) in ('true', 't', '1', 'yes', 'y', 'نعم', 'active', 'on') then true when lower(btrim(p)) in ('false', 'f', '0', 'no', 'n', 'لا', 'inactive', 'off') then false else p_default end $$;
-- a list that arrives as ["a", "b"] or as "a, b؛ c"
create or replace function travel.ext_list(p jsonb) returns text[] language sql immutable as $$
  select case when p is null or p = 'null' then '{}' when jsonb_typeof(p) = 'array' then travel.texts(p) else array(select btrim(x) from regexp_split_to_table(p #>> '{}', '[,;،؛\n|]') x where btrim(x) <> '') end $$;
create or replace function travel.ext_meal(p text) returns text language sql immutable as $$
  select case when u in ('RO', 'BB', 'HB', 'FB', 'AI', 'UAI') then u when u ~ 'ULTRA' then 'UAI' when u ~ 'ALL ?INC' or p ~ 'شامل' then 'AI' when u ~ 'FULL' or p ~ 'كامل' then 'FB' when u ~ 'HALF' or p ~ 'نصف' then 'HB' when u ~ 'BREAK|B&B' or p ~ '(فطار|إفطار|افطار)' then 'BB' when u ~ 'ROOM|EP' or p ~ 'بدون' then 'RO' end from (select upper(btrim(coalesce(p, ''))) as u) x $$;
-- finds the destination, or opens it (their catalog says it exists)
create or replace function travel.ext_destination(p_agency uuid, p_name text, p_country text) returns uuid language plpgsql as $$
declare d uuid; begin
  if coalesce(btrim(p_name), '') = '' then return null; end if;
  d := travel.find_destination(p_agency, p_name); if d is not null then return d; end if;
  insert into travel.destinations (agency_id, name, country) values (p_agency, btrim(p_name), case when upper(btrim(coalesce(p_country, ''))) ~ '^[A-Z]{2}$' then upper(btrim(p_country)) else '' end) returning id into d; return d;
end $$;

create or replace function travel.upsert_external(p_agency uuid, p_source text, p_entity text, p_rows jsonb) returns jsonb
language plpgsql as $$
declare
  r jsonb; i int := 0; made int := 0; changed int := 0; skipped int := 0; errs jsonb := '[]'; is_new boolean; xid text; pid uuid; rid uuid; did uuid; cu uuid; n numeric; d0 date; d1 date; base text; tz text; ph text; pk uuid; st text;
begin
  select base_currency, timezone into base, tz from travel.agencies where id = p_agency;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1; is_new := null; pid := null; rid := null;
    begin
      r := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(r) e where e.value not in ('null', '""')), '{}');
      xid := nullif(btrim(r ->> 'id'), '');
      if xid is null and p_entity <> 'availability' then raise exception 'no id'; end if;
      if p_entity in ('destinations', 'suppliers', 'hotels', 'rooms', 'services', 'packages', 'customers') and nullif(btrim(r ->> 'name'), '') is null then raise exception 'no name'; end if;
      if p_entity in ('rates', 'availability', 'rooms') then
        select id into pid from travel.products where agency_id = p_agency and ext_source = p_source and ext_id = coalesce(r ->> 'hotel_id', r ->> 'service_id');
        if pid is null then raise exception 'unknown hotel or service %', coalesce(r ->> 'hotel_id', r ->> 'service_id', '(none given)'); end if;
        if p_entity <> 'rooms' and r ->> 'room_id' is not null then
          select id into rid from travel.room_types where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'room_id'; if rid is null then raise exception 'unknown room %', r ->> 'room_id'; end if;
        end if;
      end if;
      case p_entity
      when 'destinations' then
        insert into travel.destinations (agency_id, name, name_ar, country, kind, airport_codes, aliases) select p_agency, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), upper(coalesce(r ->> 'country', '')), case when r ->> 'kind' in ('country', 'city', 'region', 'island', 'resort_area') then r ->> 'kind' else 'city' end, travel.ext_list(r -> 'airports'), travel.ext_list(r -> 'aliases')
         where not exists (select 1 from travel.destinations where agency_id = p_agency and travel.norm(name) = travel.norm(r ->> 'name')); is_new := found;
      when 'suppliers' then
        insert into travel.suppliers (agency_id, name, kind, phone, whatsapp, email, country, city, payment_terms, ext_source, ext_id, synced_at)
        values (p_agency, r ->> 'name', case when r ->> 'kind' in ('hotel', 'airline', 'transport', 'dmc', 'restaurant', 'tour_operator', 'guide', 'visa', 'insurance', 'consolidator') then r ->> 'kind' else 'other' end, coalesce(r ->> 'phone', ''), coalesce(travel.phone(coalesce(r ->> 'whatsapp', r ->> 'phone')), ''), coalesce(r ->> 'email', ''), case when upper(r ->> 'country') ~ '^[A-Z]{2}$' then upper(r ->> 'country') else '' end, coalesce(r ->> 'city', ''), coalesce(r ->> 'payment_terms', ''), p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, phone = coalesce(nullif(excluded.phone, ''), suppliers.phone), whatsapp = coalesce(nullif(excluded.whatsapp, ''), suppliers.whatsapp), email = coalesce(nullif(excluded.email, ''), suppliers.email), synced_at = now() returning (xmax = 0) into is_new;
      when 'hotels' then
        did := travel.ext_destination(p_agency, r ->> 'destination', r ->> 'country');
        insert into travel.products (agency_id, kind, name, name_ar, destination_id, supplier_id, description, images, active, attributes, verified, ext_source, ext_id, synced_at)
        values (p_agency, 'hotel', btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), did, (select id from travel.suppliers where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'supplier_id'), coalesce(r ->> 'description', ''), travel.ext_list(r -> 'images'), travel.ext_flag(r ->> 'active', true),
                jsonb_strip_nulls(jsonb_build_object('stars', travel.as_num(r ->> 'stars'), 'address', r ->> 'address', 'facilities', case when r ? 'facilities' then to_jsonb(travel.ext_list(r -> 'facilities')) end, 'distance_to_haram_m', travel.as_num(r ->> 'distance_to_haram_m'))), false, p_source, xid, now())
        -- what the agency wrote here (description, checked facts, photos) is kept; their system leads on the rest
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, name_ar = coalesce(nullif(excluded.name_ar, ''), products.name_ar), destination_id = coalesce(excluded.destination_id, products.destination_id), supplier_id = coalesce(excluded.supplier_id, products.supplier_id), description = coalesce(nullif(products.description, ''), excluded.description),
            images = case when cardinality(products.images) > 0 then products.images else excluded.images end, active = excluded.active, attributes = excluded.attributes || products.attributes, synced_at = now(), updated_at = now() returning (xmax = 0) into is_new;
      when 'services' then
        did := travel.ext_destination(p_agency, r ->> 'destination', r ->> 'country');
        insert into travel.products (agency_id, kind, name, name_ar, destination_id, description, attributes, active, verified, ext_source, ext_id, synced_at)
        values (p_agency, case when r ->> 'kind' in ('transfer', 'activity', 'meal', 'visa', 'insurance', 'extra') then r ->> 'kind' else 'extra' end, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), did, coalesce(r ->> 'description', ''), jsonb_strip_nulls(jsonb_build_object('vehicle', r ->> 'vehicle', 'max_pax', travel.as_num(r ->> 'max_pax'), 'duration_hours', travel.as_num(r ->> 'duration_hours'))), travel.ext_flag(r ->> 'active', true), false, p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, destination_id = coalesce(excluded.destination_id, products.destination_id), active = excluded.active, attributes = excluded.attributes || products.attributes, synced_at = now(), updated_at = now() returning (xmax = 0) into is_new;
      when 'rooms' then
        insert into travel.room_types (agency_id, product_id, name, name_ar, max_adults, max_children, max_occupancy, beds, view, sharing, ext_source, ext_id, synced_at)
        values (p_agency, pid, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), least(12, greatest(1, coalesce(travel.as_num(r ->> 'max_adults'), travel.as_num(r ->> 'sharing'), 2)))::int, least(8, greatest(0, coalesce(travel.as_num(r ->> 'max_children'), 1)))::int, least(16, greatest(1, coalesce(travel.as_num(r ->> 'max_occupancy'), coalesce(travel.as_num(r ->> 'max_adults'), 2) + coalesce(travel.as_num(r ->> 'max_children'), 1))))::int, coalesce(r ->> 'beds', ''), coalesce(r ->> 'view', ''), travel.as_num(r ->> 'sharing')::int, p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, max_adults = excluded.max_adults, max_children = excluded.max_children, max_occupancy = excluded.max_occupancy, beds = coalesce(nullif(excluded.beds, ''), room_types.beds), view = coalesce(nullif(excluded.view, ''), room_types.view), synced_at = now() returning (xmax = 0) into is_new;
      when 'rates' then
        d0 := travel.as_date(r ->> 'valid_from'); d1 := travel.as_date(r ->> 'valid_to'); n := travel.as_num(r ->> 'cost');
        if d0 is null or d1 is null then raise exception 'no dates'; end if; if n is null then raise exception 'no cost'; end if;
        if r ->> 'meal_plan' is not null and travel.ext_meal(r ->> 'meal_plan') is null then raise exception 'unknown meal plan "%"', r ->> 'meal_plan'; end if;
        select kind into st from travel.products where id = pid;
        insert into travel.rate_plans (agency_id, product_id, room_type_id, name, meal_plan, currency, valid_from, valid_to, basis, cost, sell, single_cost, extra_adult_cost, min_nights, release_days, refundable, cancellation, active, ext_source, ext_id, synced_at)
        values (p_agency, pid, rid, coalesce(r ->> 'name', ''), travel.ext_meal(r ->> 'meal_plan'), upper(coalesce(r ->> 'currency', base)), d0, d1, case when r ->> 'basis' in ('room_night', 'person_night', 'person', 'vehicle', 'unit', 'booking') then r ->> 'basis' when st = 'hotel' then 'room_night' when st = 'transfer' then 'vehicle' when st in ('activity', 'meal', 'visa', 'insurance') then 'person' else 'unit' end,
                n, travel.as_num(r ->> 'sell'), travel.as_num(r ->> 'single_cost'), coalesce(travel.as_num(r ->> 'extra_adult_cost'), 0), greatest(1, coalesce(travel.as_num(r ->> 'min_nights'), 1))::int, greatest(0, coalesce(travel.as_num(r ->> 'release_days'), 0))::int, travel.ext_flag(r ->> 'refundable', true), coalesce(r ->> 'cancellation', ''), travel.ext_flag(r ->> 'active', true), p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set product_id = excluded.product_id, room_type_id = excluded.room_type_id, meal_plan = excluded.meal_plan, currency = excluded.currency, valid_from = excluded.valid_from, valid_to = excluded.valid_to, basis = excluded.basis, cost = excluded.cost, sell = excluded.sell, single_cost = excluded.single_cost, extra_adult_cost = excluded.extra_adult_cost, min_nights = excluded.min_nights, release_days = excluded.release_days, refundable = excluded.refundable, cancellation = excluded.cancellation, active = excluded.active, synced_at = now() returning (xmax = 0) into is_new;
      when 'availability' then
        d0 := travel.as_date(coalesce(r ->> 'date', r ->> 'from')); d1 := coalesce(travel.as_date(r ->> 'to'), d0); n := travel.as_num(r ->> 'left');
        if d0 is null then raise exception 'no date'; end if; if n is null then raise exception 'no number of rooms left'; end if;
        -- their number is what is left; what we have sold and they do not know about yet stays taken
        insert into travel.allotments (agency_id, product_id, room_type_id, day, total, sold, stop_sale, updated_by) select p_agency, pid, rid, g::date, greatest(0, n)::int, 0, travel.ext_flag(r ->> 'stop_sale', false), 'connector' from generate_series(d0, least(d1, d0 + 730), interval '1 day') g
        on conflict (product_id, coalesce(room_type_id, '00000000-0000-0000-0000-000000000000'::uuid), day) do update set total = excluded.total + allotments.sold, stop_sale = excluded.stop_sale, updated_by = 'connector', updated_at = now(); is_new := false;
      when 'flights' then
        if travel.as_num(r ->> 'cost') is null then raise exception 'no cost'; end if;
        insert into travel.flight_fares (agency_id, airline, airline_code, flight_no, origin, destination, depart_at, arrive_at, stops, cabin, baggage, currency, adult_cost, adult_sell, child_cost, infant_cost, seats_total, active, ext_source, ext_id, synced_at)
        values (p_agency, coalesce(r ->> 'airline', split_part(r ->> 'flight_no', ' ', 1), ''), coalesce(r ->> 'airline_code', ''), coalesce(r ->> 'flight_no', ''), upper(btrim(r ->> 'origin')), upper(btrim(r ->> 'destination')),
                case when r ->> 'depart_at' ~ '(Z|[+-]\d\d:?\d\d)$' then (r ->> 'depart_at')::timestamptz else (r ->> 'depart_at')::timestamp at time zone tz end, case when r ->> 'arrive_at' ~ '(Z|[+-]\d\d:?\d\d)$' then (r ->> 'arrive_at')::timestamptz else (r ->> 'arrive_at')::timestamp at time zone tz end,
                least(3, coalesce(travel.as_num(r ->> 'stops'), 0))::int, case when lower(r ->> 'cabin') in ('premium', 'business', 'first') then lower(r ->> 'cabin') else 'economy' end, coalesce(r ->> 'baggage', ''), upper(coalesce(r ->> 'currency', base)), travel.as_num(r ->> 'cost'), travel.as_num(r ->> 'sell'), travel.as_num(r ->> 'child_cost'), coalesce(travel.as_num(r ->> 'infant_cost'), 0), greatest(0, coalesce(travel.as_num(r ->> 'seats_left'), 0))::int, travel.ext_flag(r ->> 'active', true), p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set depart_at = excluded.depart_at, arrive_at = excluded.arrive_at, currency = excluded.currency, adult_cost = excluded.adult_cost, adult_sell = excluded.adult_sell, child_cost = excluded.child_cost, infant_cost = excluded.infant_cost, seats_total = excluded.seats_total + case when excluded.seats_total > 0 then flight_fares.seats_sold else 0 end, baggage = coalesce(nullif(excluded.baggage, ''), flight_fares.baggage), active = excluded.active, synced_at = now() returning (xmax = 0) into is_new;
      when 'packages' then
        did := travel.ext_destination(p_agency, r ->> 'destination', r ->> 'country');
        insert into travel.packages (agency_id, name, name_ar, type, destination_id, nights, summary, inclusions, currency, pricing_mode, person_prices, status, created_by, ext_source, ext_id, synced_at)
        values (p_agency, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), case when r ->> 'type' in ('honeymoon', 'family', 'luxury', 'budget', 'adventure', 'umrah', 'hajj', 'religious', 'business', 'weekend', 'group') then r ->> 'type' else 'leisure' end, did, least(90, greatest(1, coalesce(travel.as_num(r ->> 'nights'), 7)))::int, coalesce(r ->> 'summary', ''), travel.ext_list(r -> 'inclusions'), upper(coalesce(r ->> 'currency', base)), 'per_person',
                case when jsonb_typeof(r -> 'prices') = 'object' then (select jsonb_object_agg(e.key, travel.as_num(e.value #>> '{}')) from jsonb_each(r -> 'prices') e where travel.as_num(e.value #>> '{}') is not null) when travel.as_num(r ->> 'price') is not null then jsonb_build_object('double', travel.as_num(r ->> 'price')) else '{}' end,
                case when travel.ext_flag(r ->> 'active', true) then 'published' else 'archived' end, 'connector', p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, name_ar = coalesce(nullif(excluded.name_ar, ''), packages.name_ar), type = excluded.type, destination_id = coalesce(excluded.destination_id, packages.destination_id), nights = excluded.nights, currency = excluded.currency, person_prices = coalesce(nullif(excluded.person_prices, '{}'), packages.person_prices),
            summary = coalesce(nullif(packages.summary, ''), excluded.summary), inclusions = case when cardinality(packages.inclusions) > 0 then packages.inclusions else excluded.inclusions end, status = case when excluded.status = 'archived' then 'archived' when packages.status = 'archived' then 'published' else packages.status end, synced_at = now(), updated_at = now() returning (xmax = 0) into is_new;
      when 'departures' then
        select id into pk from travel.packages where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'package_id'; if pk is null then raise exception 'unknown package %', coalesce(r ->> 'package_id', '(none given)'); end if;
        d0 := travel.as_date(r ->> 'start_date'); if d0 is null then raise exception 'no date'; end if;
        n := coalesce(travel.as_num(r ->> 'seats_left'), travel.as_num(r ->> 'seats'), 0);
        insert into travel.departures (agency_id, package_id, start_date, end_date, seats_total, person_prices, status, ext_source, ext_id, synced_at) values (p_agency, pk, d0, travel.as_date(r ->> 'end_date'), greatest(0, n)::int, case when travel.as_num(r ->> 'price') is not null then jsonb_build_object('double', travel.as_num(r ->> 'price')) end, case when travel.ext_flag(r ->> 'active', true) then 'open' else 'closed' end, p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set start_date = excluded.start_date, end_date = excluded.end_date, seats_total = excluded.seats_total + case when r ? 'seats_left' then departures.seats_sold else 0 end, person_prices = excluded.person_prices, status = case when departures.status in ('cancelled', 'departed') then departures.status else excluded.status end, synced_at = now() returning (xmax = 0) into is_new;
      when 'customers' then
        ph := travel.phone(r ->> 'phone');
        -- somebody who already wrote to us is linked, not doubled
        select id into cu from travel.customers where agency_id = p_agency and ext_source = p_source and ext_id = xid;
        if cu is null then select id into cu from travel.customers where agency_id = p_agency and merged_into is null and ext_id is null and ((ph is not null and phone = ph) or (r ->> 'email' is not null and email = lower(r ->> 'email'))) limit 1; end if;
        is_new := cu is null;
        if cu is null then insert into travel.customers (name_given, agency_id, name, phone, email, nationality, city, tags, kind, ext_source, ext_id, synced_at) values (true, p_agency, btrim(r ->> 'name'), ph, lower(r ->> 'email'), r ->> 'nationality', r ->> 'city', travel.ext_list(r -> 'tags'), 'customer', p_source, xid, now()) returning id into cu;
        else update travel.customers set name = case when name_given and name <> '' then name else coalesce(nullif(btrim(r ->> 'name'), ''), name) end, name_given = true, phone = coalesce(phone, ph), email = coalesce(email, lower(r ->> 'email')), nationality = coalesce(nationality, r ->> 'nationality'), city = coalesce(city, r ->> 'city'), ext_source = p_source, ext_id = xid, synced_at = now() where id = cu; end if;
        if ph is not null then insert into travel.customer_identities (agency_id, customer_id, kind, value) values (p_agency, cu, 'phone', ph) on conflict do nothing; end if;
      when 'bookings' then
        select id into cu from travel.customers where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'customer_id'; if cu is null then raise exception 'unknown customer %', coalesce(r ->> 'customer_id', '(none given)'); end if;
        st := case when r ->> 'status' in ('requested', 'confirming', 'awaiting_payment', 'confirmed', 'documents_issued', 'travelling', 'completed', 'cancelled') then r ->> 'status' when travel.as_date(r ->> 'end_date') < current_date then 'completed' else 'confirmed' end;
        select id into pid from travel.bookings where agency_id = p_agency and ext_source = p_source and ext_id = xid; is_new := pid is null;
        if pid is null then
          insert into travel.bookings (agency_id, number, customer_id, title, status, start_date, end_date, adults, currency, total, cost, source, ext_source, ext_id, synced_at, confirmed_at) values (p_agency, coalesce(nullif(r ->> 'number', ''), 'EXT-' || xid), cu, coalesce(r ->> 'title', 'Trip'), st, travel.as_date(r ->> 'start_date'), coalesce(travel.as_date(r ->> 'end_date'), travel.as_date(r ->> 'start_date')), coalesce(travel.as_num(r ->> 'adults'), 1)::int, upper(coalesce(r ->> 'currency', base)), coalesce(travel.as_num(r ->> 'total'), 0), coalesce(travel.as_num(r ->> 'cost'), 0), 'connector', p_source, xid, now(), case when st not in ('requested', 'confirming', 'awaiting_payment', 'cancelled') then now() end) returning id into pid;
          if coalesce(travel.as_num(r ->> 'paid'), 0) > 0 then insert into travel.payments (agency_id, booking_id, customer_id, direction, method, amount, currency, amount_booking, status, note) values (p_agency, pid, cu, 'in', 'other', travel.as_num(r ->> 'paid'), upper(coalesce(r ->> 'currency', base)), travel.as_num(r ->> 'paid'), 'received', 'imported'); end if;
        else update travel.bookings set status = st, start_date = travel.as_date(r ->> 'start_date'), end_date = coalesce(travel.as_date(r ->> 'end_date'), end_date), total = coalesce(travel.as_num(r ->> 'total'), total), synced_at = now(), updated_at = now() where id = pid; end if;
      else raise exception 'unknown kind of data "%"', p_entity; end case;
      if is_new then made := made + 1; else changed := changed + 1; end if;
    exception when others then
      skipped := skipped + 1; if jsonb_array_length(errs) < 25 then errs := errs || jsonb_build_object('row', i, 'id', r ->> 'id', 'why', left(sqlerrm, 200)); end if;
    end;
  end loop;
  return jsonb_build_object('read', i, 'created', made, 'updated', changed, 'skipped', skipped, 'errors', errs);
end $$;

-- what is waiting to go back, as one plain object their connector can map
create or replace function travel.sync_payload(p_entity text, p_id uuid) returns jsonb
language sql stable as $$
  select case p_entity
    when 'customer' then (select jsonb_build_object('id', id, 'ext_source', ext_source, 'ext_id', ext_id, 'name', name, 'phone', phone, 'email', email, 'nationality', nationality) from travel.customers where id = p_id)
    when 'lead' then (select jsonb_build_object('id', l.id, 'title', l.title, 'stage', l.stage, 'customer', c.name, 'phone', c.phone, 'email', c.email, 'customer_ext_source', c.ext_source, 'customer_ext_id', c.ext_id, 'destination', l.destination, 'start_date', l.start_date, 'nights', l.nights, 'adults', l.adults, 'children', cardinality(l.child_ages), 'budget', l.budget, 'currency', l.budget_currency, 'score', l.score) from travel.leads l join travel.customers c on c.id = l.customer_id where l.id = p_id)
    when 'booking' then (select jsonb_build_object('id', b.id, 'ext_source', b.ext_source, 'ext_id', b.ext_id, 'number', b.number, 'title', b.title, 'status', b.status, 'customer', c.name, 'phone', c.phone, 'email', c.email, 'customer_ext_source', c.ext_source, 'customer_ext_id', c.ext_id, 'start_date', b.start_date, 'end_date', b.end_date, 'adults', b.adults, 'children', cardinality(b.child_ages), 'currency', b.currency, 'total', b.total, 'cost', b.cost,
        'lines', (select jsonb_agg(jsonb_build_object('title', i.title, 'qty', i.qty, 'price', i.price, 'cost', i.cost, 'start_date', i.start_date, 'end_date', i.end_date) order by i.position) from travel.booking_items i where i.booking_id = b.id and i.status <> 'cancelled')) from travel.bookings b join travel.customers c on c.id = b.customer_id where b.id = p_id)
    when 'payment' then (select jsonb_build_object('id', p.id, 'booking', b.number, 'booking_ext_source', b.ext_source, 'booking_ext_id', b.ext_id, 'direction', p.direction, 'method', p.method, 'amount', p.amount, 'currency', p.currency, 'reference', p.reference, 'paid_at', p.paid_at) from travel.payments p join travel.bookings b on b.id = p.booking_id where p.id = p_id)
  end $$;
