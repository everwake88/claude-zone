-- =====================================================================
-- Everwake Travel · 005 · finding trips, and offers with frozen prices
--
-- The agent and the staff search with the same functions. p_staff adds what only
-- the team may see (cost and margin); the agent never receives them.
-- =====================================================================

-- airports people name by city, in both languages (a shared list, not per agency)
create table if not exists travel.airports (
  code text primary key check (code ~ '^[A-Z]{3}$'), city text not null, city_ar text not null, country text not null, aliases text[] not null default '{}');
insert into travel.airports values
  ('CAI', 'Cairo', 'القاهرة', 'EG', '{}'), ('SPX', 'Giza (Sphinx)', 'الجيزة', 'EG', '{سفنكس}'), ('HBE', 'Alexandria', 'الإسكندرية', 'EG', '{برج العرب,اسكندرية}'), ('HRG', 'Hurghada', 'الغردقة', 'EG', '{}'),
  ('SSH', 'Sharm El Sheikh', 'شرم الشيخ', 'EG', '{sharm,شرم}'), ('LXR', 'Luxor', 'الأقصر', 'EG', '{}'), ('ASW', 'Aswan', 'أسوان', 'EG', '{}'), ('RMF', 'Marsa Alam', 'مرسى علم', 'EG', '{}'),
  ('IST', 'Istanbul', 'إسطنبول', 'TR', '{اسطنبول,استانبول}'), ('SAW', 'Istanbul Sabiha', 'إسطنبول صبيحة', 'TR', '{}'), ('AYT', 'Antalya', 'أنطاليا', 'TR', '{antalia}'), ('ADB', 'Izmir', 'إزمير', 'TR', '{}'), ('TZX', 'Trabzon', 'طرابزون', 'TR', '{}'), ('BJV', 'Bodrum', 'بودروم', 'TR', '{}'),
  ('JED', 'Jeddah', 'جدة', 'SA', '{}'), ('MED', 'Madinah', 'المدينة المنورة', 'SA', '{medina,المدينة}'), ('RUH', 'Riyadh', 'الرياض', 'SA', '{}'), ('DMM', 'Dammam', 'الدمام', 'SA', '{}'),
  ('DXB', 'Dubai', 'دبي', 'AE', '{}'), ('AUH', 'Abu Dhabi', 'أبوظبي', 'AE', '{ابو ظبي}'), ('SHJ', 'Sharjah', 'الشارقة', 'AE', '{}'), ('DOH', 'Doha', 'الدوحة', 'QA', '{}'), ('KWI', 'Kuwait', 'الكويت', 'KW', '{}'), ('BAH', 'Manama', 'المنامة', 'BH', '{البحرين}'), ('MCT', 'Muscat', 'مسقط', 'OM', '{}'),
  ('AMM', 'Amman', 'عمان', 'JO', '{}'), ('BEY', 'Beirut', 'بيروت', 'LB', '{}'), ('TUN', 'Tunis', 'تونس', 'TN', '{}'), ('CMN', 'Casablanca', 'الدار البيضاء', 'MA', '{كازابلانكا}'), ('RAK', 'Marrakech', 'مراكش', 'MA', '{}'),
  ('MLE', 'Malé', 'ماليه', 'MV', '{male,maldives,المالديف}'), ('SEZ', 'Mahé', 'ماهي', 'SC', '{seychelles,سيشل}'), ('ZNZ', 'Zanzibar', 'زنجبار', 'TZ', '{}'), ('MRU', 'Mauritius', 'موريشيوس', 'MU', '{}'), ('CMB', 'Colombo', 'كولومبو', 'LK', '{سريلانكا}'),
  ('BKK', 'Bangkok', 'بانكوك', 'TH', '{}'), ('HKT', 'Phuket', 'بوكيت', 'TH', '{}'), ('KUL', 'Kuala Lumpur', 'كوالالمبور', 'MY', '{}'), ('DPS', 'Bali', 'بالي', 'ID', '{}'), ('SIN', 'Singapore', 'سنغافورة', 'SG', '{}'),
  ('LHR', 'London', 'لندن', 'GB', '{}'), ('CDG', 'Paris', 'باريس', 'FR', '{}'), ('FCO', 'Rome', 'روما', 'IT', '{}'), ('MXP', 'Milan', 'ميلانو', 'IT', '{}'), ('BCN', 'Barcelona', 'برشلونة', 'ES', '{}'), ('MAD', 'Madrid', 'مدريد', 'ES', '{}'), ('ATH', 'Athens', 'أثينا', 'GR', '{}'),
  ('ZRH', 'Zurich', 'زيورخ', 'CH', '{زيورخ}'), ('GVA', 'Geneva', 'جنيف', 'CH', '{}'), ('VIE', 'Vienna', 'فيينا', 'AT', '{}'), ('PRG', 'Prague', 'براغ', 'CZ', '{}'), ('BUD', 'Budapest', 'بودابست', 'HU', '{}'), ('AMS', 'Amsterdam', 'أمستردام', 'NL', '{}'), ('FRA', 'Frankfurt', 'فرانكفورت', 'DE', '{}'), ('MUC', 'Munich', 'ميونخ', 'DE', '{}'),
  ('TBS', 'Tbilisi', 'تبليسي', 'GE', '{جورجيا}'), ('GYD', 'Baku', 'باكو', 'AZ', '{أذربيجان}'), ('LCA', 'Larnaca', 'لارنكا', 'CY', '{قبرص}'), ('SJJ', 'Sarajevo', 'سراييفو', 'BA', '{البوسنة}'), ('SVO', 'Moscow', 'موسكو', 'RU', '{}')
on conflict (code) do nothing;

-- a place as people write it → the agency's destination (exact spellings first, then part of a name)
create or replace function travel.find_destination(p_agency uuid, p_text text) returns uuid
language sql stable as $$
  with t as (select travel.norm(p_text) as q), d as (
    select x.id, x.kind, array(select travel.norm(n) from unnest(array[x.name, x.name_ar, x.country] || x.aliases) n where travel.norm(n) <> '') as names
      from travel.destinations x where x.agency_id = p_agency and x.active)
  select d.id from d, t where t.q <> '' and (t.q = any (d.names) or exists (select 1 from unnest(d.names) n where length(n) > 2 and (' ' || t.q || ' ' like '% ' || n || ' %' or ' ' || n || ' ' like '% ' || t.q || ' %'
                                             or ' ' || t.q || ' ' like '% ' || regexp_replace(n, '^ال', '') || ' %')))
   order by (t.q = any (d.names)) desc, case d.kind when 'city' then 0 when 'island' then 1 when 'resort_area' then 2 when 'region' then 3 else 4 end,
            (select max(length(n)) from unnest(d.names) n where ' ' || t.q || ' ' like '% ' || n || ' %') desc nulls last limit 1
$$;
-- a destination with everything inside it (Turkey → Istanbul, Antalya…)
create or replace function travel.within_destination(p_id uuid) returns uuid[]
language sql stable as $$
  with recursive t as (select id from travel.destinations where id = p_id union select d.id from travel.destinations d join t on d.parent_id = t.id) select array_agg(id) from t
$$;
-- "Cairo", "القاهرة", "CAI" or one of the agency's destinations → airport codes
create or replace function travel.find_airports(p_agency uuid, p_text text) returns text[]
language plpgsql stable as $$
declare q text := travel.norm(p_text); c text[]; d uuid;
begin
  if q = '' then return '{}'; end if;
  if upper(btrim(p_text)) ~ '^[A-Z]{3}$' then return array[upper(btrim(p_text))]; end if;
  d := travel.find_destination(p_agency, p_text);
  if d is not null then
    select array_agg(distinct code) into c from travel.destinations x, unnest(x.airport_codes) code where x.id = any (travel.within_destination(d));
    if cardinality(c) > 0 then return c; end if;
  end if;
  select array_agg(code) into c from travel.airports a
   where exists (select 1 from unnest(array[a.city, a.city_ar] || a.aliases) n where travel.norm(n) = q or ' ' || q || ' ' like '% ' || travel.norm(n) || ' %');
  return coalesce(c, '{}');
end $$;

-- ---- reading a request the way the AI and the forms send it --------------------------------------------
create or replace function travel.ints(p jsonb) returns int[] language sql immutable as $$
  select coalesce(array_agg(x::int), '{}') from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]' end) x where x ~ '^\d{1,3}$' $$;
create or replace function travel.texts(p jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]' end) x where btrim(x) <> '' $$;
-- numbers and dates as people (and their spreadsheets) write them: ٤٠٠٠, 1,650, 05/03/2027 is the 5th of March
create or replace function travel.latin_digits(p text) returns text language sql immutable as $$ select translate(p, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫', '01234567890123456789.') $$;
create or replace function travel.as_date(p text) returns date language plpgsql immutable as $$
declare t text := btrim(travel.latin_digits(p)); m text[];
begin
  m := regexp_match(t, '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})');
  if m is not null then return make_date(m[3]::int, m[2]::int, m[1]::int); end if;
  -- only a full date: '2027-03-05', with or without a time. "today" or "5" is not one
  if t !~ '^\d{4}-\d{1,2}-\d{1,2}' then return null; end if;
  return substring(t from '^\d{4}-\d{1,2}-\d{1,2}')::date;
exception when others then return null; end $$;
create or replace function travel.as_num(p text) returns numeric language sql immutable as $$
  select case when t ~ '^-?\d+(\.\d+)?$' then t::numeric end from (select translate(travel.latin_digits(p), ',٬ ', '') as t) x $$;

-- does a product have what they asked for? (private_beach, pool, wheelchair, near_haram, halal…)
create or replace function travel.has_feature(p travel.products, p_feature text) returns boolean
language sql immutable as $$
  select case f
    when 'private_beach' then p.attributes ->> 'beach' = 'private'
    when 'beach' then coalesce(p.attributes ->> 'beach', 'none') <> 'none'
    when 'near_haram' then coalesce(nullif(p.attributes ->> 'distance_to_haram_m', '')::numeric, 1e9) <= 500
    when 'wheelchair' then p.attributes ->> 'accessible' = 'true'
    when 'accessible' then p.attributes ->> 'accessible' = 'true'
    when 'kids' then p.attributes ->> 'family_friendly' = 'true'
    when 'family' then p.attributes ->> 'family_friendly' = 'true'
    when 'honeymoon' then p.attributes ->> 'romantic' = 'true' or 'honeymoon' = any (p.tags)
    when 'halal' then p.attributes ->> 'halal_food' = 'true' or p.attributes -> 'dietary' ->> 'halal' = 'true'
    else p.attributes ->> f = 'true' or p.attributes -> 'dietary' ->> f = 'true' or f = any (p.tags)
      or exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(p.attributes -> 'facilities') = 'array' then p.attributes -> 'facilities' else '[]' end) x where travel.norm(x) like '%' || travel.norm(replace(f, '_', ' ')) || '%')
      or travel.norm(p.description || ' ' || p.description_ar) like '%' || travel.norm(replace(f, '_', ' ')) || '%'
  end from (select replace(lower(btrim(p_feature)), ' ', '_') as f) x
$$;

-- what the agent may see of a priced line: no cost, no markup
create or replace function travel.public_item(p jsonb) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls((p - array['ok', 'cost', 'source_cost', 'source_currency', 'supplier_id', 'priced', 'stale'])
    || jsonb_build_object('refundable', p -> 'priced' -> 'refundable', 'cancellation', nullif(p -> 'priced' -> 'cancellation', '[]'), 'rooms', p -> 'priced' -> 'rooms', 'per_person', p -> 'priced' -> 'per_person',
                          'to_confirm', case when p ->> 'availability' <> 'available' or (p ->> 'stale')::boolean then true end)) $$;

-- ---- hotels ------------------------------------------------------------------------------------------------
-- {destination, check_in, nights, adults, child_ages, rooms, meal_plan, max_total, max_per_night, currency, min_stars, features, name, limit}
create or replace function travel.search_hotels(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare
  dest uuid; ids uuid[]; d_in date := travel.as_date(a ->> 'check_in'); n int := (travel.as_num(a ->> 'nights'))::int; ad int := coalesce((travel.as_num(a ->> 'adults'))::int, 2);
  ages int[] := travel.ints(a -> 'child_ages'); rms int := (travel.as_num(a ->> 'rooms'))::int; meal text := upper(nullif(btrim(a ->> 'meal_plan'), '')); cur text; feats text[] := travel.texts(a -> 'features');
  max_total numeric := travel.as_num(a ->> 'max_total'); max_night numeric := travel.as_num(a ->> 'max_per_night'); lim int := least(coalesce((travel.as_num(a ->> 'limit'))::int, 5), 25);
  h travel.products%rowtype; rt travel.room_types%rowtype; m text; o jsonb; opts jsonb; found jsonb := '[]'; reasons jsonb := '{}'; met text[]; unmet text[]; total int := 0; budget numeric; best numeric;
begin
  if nullif(btrim(a ->> 'destination'), '') is not null then
    dest := travel.find_destination(p_agency, a ->> 'destination');
    if dest is null then
      return jsonb_build_object('ok', false, 'reason', 'destination_not_sold', 'we_sell', (select jsonb_agg(name order by name) from travel.destinations where agency_id = p_agency and active and kind <> 'country'));
    end if;
    ids := travel.within_destination(dest);
  end if;
  if d_in is null or n is null then return '{"ok": false, "reason": "need_dates", "needed": ["check_in", "nights"]}'; end if;
  cur := coalesce(nullif(upper(a ->> 'currency'), ''), (select quote_currency from travel.agencies where id = p_agency));
  budget := coalesce(max_total, max_night * n);
  for h in select * from travel.products p where p.agency_id = p_agency and p.kind = 'hotel' and p.active and (ids is null or p.destination_id = any (ids))
             and coalesce(nullif(p.attributes ->> 'stars', '')::numeric, 0) >= coalesce(travel.as_num(a ->> 'min_stars'), 0)
             and (nullif(btrim(a ->> 'name'), '') is null or travel.norm(p.name || ' ' || p.name_ar) like '%' || travel.norm(a ->> 'name') || '%')
             -- an adults-only hotel is never offered to a family with children
             and not (coalesce(p.attributes ->> 'adults_only', '') = 'true' and exists (select 1 from unnest(ages) x where x < 16)) loop
    total := total + 1; opts := '[]'; best := null;
    for rt in select * from travel.room_types where product_id = h.id and active loop
      for m in select distinct x.meal_plan from travel.rate_plans x where x.product_id = h.id and (x.room_type_id = rt.id or x.room_type_id is null) and x.active and (meal is null or x.meal_plan = meal) loop
        o := travel.price_stay(h.id, rt.id, m, d_in, n, ad, ages, rms, cur);
        if not (o ->> 'ok')::boolean then
          reasons := reasons || jsonb_build_object(o ->> 'reason', coalesce((reasons ->> (o ->> 'reason'))::int, 0) + 1); continue;
        end if;
        if o ->> 'availability' = 'sold_out' then reasons := reasons || jsonb_build_object('sold_out', coalesce((reasons ->> 'sold_out')::int, 0) + 1); continue; end if;
        opts := opts || jsonb_build_array(case when p_staff then o else travel.public_item(o) end || jsonb_build_object('room', rt.name, 'view', nullif(rt.view, ''), 'beds', nullif(rt.beds, '')));
        best := least(best, (o ->> 'price')::numeric);
      end loop;
    end loop;
    if best is null then continue; end if;
    select coalesce(array_agg(f) filter (where travel.has_feature(h, f)), '{}'), coalesce(array_agg(f) filter (where not travel.has_feature(h, f)), '{}') into met, unmet from unnest(feats) f;
    found := found || jsonb_build_object(
      'product_id', h.id, 'hotel', h.name, 'hotel_ar', nullif(h.name_ar, ''), 'place', (select name from travel.destinations where id = h.destination_id), 'stars', h.attributes -> 'stars',
      'about', left(h.description, 300), 'beach', h.attributes -> 'beach', 'distance_to_haram_m', h.attributes -> 'distance_to_haram_m', 'photos', cardinality(h.images),
      'has', to_jsonb(met), 'not_on_file', to_jsonb(unmet), 'from', best, 'within_budget', case when budget is not null then best <= budget end,
      -- the best few: inside the budget first, the cheapest, then something better
      'options', (select jsonb_agg(x order by (x ->> 'price')::numeric) from (select x from jsonb_array_elements(opts) x
                   order by (budget is null or (x ->> 'price')::numeric <= budget) desc, (x ->> 'availability' = 'available') desc, (x ->> 'price')::numeric limit case when p_staff then 12 else 3 end) y));
  end loop;
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'currency', cur, 'check_in', d_in, 'nights', n, 'adults', ad, 'child_ages', to_jsonb(ages), 'hotels_on_file', total,
    'hotels', coalesce((select jsonb_agg(jsonb_strip_nulls(x)) from (select x from jsonb_array_elements(found) x
                 order by coalesce((x ->> 'within_budget')::boolean, true) desc, jsonb_array_length(x -> 'not_on_file'), (x ->> 'from')::numeric limit lim) y), '[]'),
    'why_others_not', nullif(reasons, '{}'),
    'cheapest', case when budget is not null then (select min((x ->> 'from')::numeric) from jsonb_array_elements(found) x) end));
end $$;

-- ---- flights -----------------------------------------------------------------------------------------------
-- {origin, destination, date, return_date, flex_days, max_stops, cabin, adults, child_ages, currency, sort}
create or replace function travel.search_flights(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare o text[] := travel.find_airports(p_agency, a ->> 'origin'); d text[] := travel.find_airports(p_agency, a ->> 'destination'); cur text; tz text;
        leg text; dt date; legs jsonb := '{}'; list jsonb; flex int := least(coalesce((travel.as_num(a ->> 'flex_days'))::int, 0), 14); near jsonb;
begin
  if cardinality(o) = 0 then return jsonb_build_object('ok', false, 'reason', 'unknown_airport', 'which', 'origin'); end if;
  if cardinality(d) = 0 then return jsonb_build_object('ok', false, 'reason', 'unknown_airport', 'which', 'destination'); end if;
  select coalesce(nullif(upper(a ->> 'currency'), ''), quote_currency), timezone into cur, tz from travel.agencies where id = p_agency;
  if travel.as_date(a ->> 'date') is null then return '{"ok": false, "reason": "need_dates", "needed": ["date"]}'; end if;
  foreach leg in array '{outbound,return}'::text[] loop
    dt := travel.as_date(case leg when 'outbound' then a ->> 'date' else a ->> 'return_date' end);
    continue when dt is null;
    select coalesce(jsonb_agg(x order by (x ->> 'availability' = 'available') desc, case when a ->> 'sort' = 'fastest' then (x ->> 'minutes')::numeric else (x ->> 'price')::numeric end), '[]') into list from (
      select (case when p_staff then p else travel.public_item(p) end) || jsonb_build_object('airline', ff.airline, 'flight', ff.flight_no, 'from', ff.origin, 'to', ff.destination,
               'departs', to_char(ff.depart_at at time zone tz, 'YYYY-MM-DD HH24:MI'), 'arrives', to_char(ff.arrive_at at time zone tz, 'YYYY-MM-DD HH24:MI'),
               'minutes', (extract(epoch from ff.arrive_at - ff.depart_at) / 60)::int, 'stops', ff.stops, 'baggage', nullif(ff.baggage, ''), 'cabin', ff.cabin) as x
        from travel.flight_fares ff, lateral travel.price_flight(ff.id, coalesce((travel.as_num(a ->> 'adults'))::int, 1), travel.ints(a -> 'child_ages'), cur) p
       where ff.agency_id = p_agency and ff.active and ff.depart_at > now()
         and ff.origin = any (case leg when 'outbound' then o else d end) and ff.destination = any (case leg when 'outbound' then d else o end)
         and (ff.depart_at at time zone tz)::date between dt - flex and dt + flex
         and ff.stops <= coalesce((travel.as_num(a ->> 'max_stops'))::int, 3) and (nullif(a ->> 'cabin', '') is null or ff.cabin = a ->> 'cabin')
         and (p ->> 'ok')::boolean and p ->> 'availability' <> 'sold_out'
       limit 8) y;
    legs := legs || jsonb_build_object(leg, list);
    -- nothing that day: the nearest days we do hold
    if jsonb_array_length(list) = 0 then
      select jsonb_agg(day order by abs(day - dt)) into near from (select distinct (ff.depart_at at time zone tz)::date as day from travel.flight_fares ff
        where ff.agency_id = p_agency and ff.active and ff.depart_at > now() and ff.origin = any (case leg when 'outbound' then o else d end) and ff.destination = any (case leg when 'outbound' then d else o end)
          and abs((ff.depart_at at time zone tz)::date - dt) <= 10 limit 6) z;
      legs := legs || jsonb_build_object(leg || '_nothing_on_file', jsonb_build_object('say', 'fare on request', 'days_we_have', coalesce(near, '[]')));
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'currency', cur) || legs;
end $$;

-- ---- ready trips ----------------------------------------------------------------------------------------------
-- {destination, type, start_date, month ("2026-12"), nights, adults, child_ages, rooms, sharing, origin, max_total, currency, text, limit}
create or replace function travel.search_packages(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare
  dest uuid; ids uuid[]; pk travel.packages%rowtype; dp travel.departures%rowtype; sd date := travel.as_date(a ->> 'start_date'); m1 date := travel.as_date(nullif(a ->> 'month', '') || '-01');
  ad int := coalesce((travel.as_num(a ->> 'adults'))::int, 2); ages int[] := travel.ints(a -> 'child_ages'); rms int := (travel.as_num(a ->> 'rooms'))::int; cur text; budget numeric := travel.as_num(a ->> 'max_total');
  pr jsonb; opts jsonb; found jsonb := '[]'; lim int := least(coalesce((travel.as_num(a ->> 'limit'))::int, 5), 30); d1 date; d2 date;
begin
  if nullif(btrim(a ->> 'destination'), '') is not null then dest := travel.find_destination(p_agency, a ->> 'destination'); ids := travel.within_destination(dest); end if;
  if dest is null and nullif(btrim(a ->> 'destination'), '') is not null and nullif(a ->> 'type', '') is null then
    return jsonb_build_object('ok', false, 'reason', 'destination_not_sold', 'we_sell', (select jsonb_agg(name order by name) from travel.destinations where agency_id = p_agency and active and kind <> 'country'));
  end if;
  cur := coalesce(nullif(upper(a ->> 'currency'), ''), (select quote_currency from travel.agencies where id = p_agency));
  d1 := greatest(coalesce(sd - 10, m1, travel.today(p_agency)), travel.today(p_agency)); d2 := coalesce(sd + 10, (m1 + interval '1 month')::date - 1, travel.today(p_agency) + 180);
  for pk in select * from travel.packages p where p.agency_id = p_agency and p.status = 'published'
              and (ids is null or p.destination_id = any (ids) or exists (select 1 from travel.package_components c join travel.products x on x.id = c.product_id where c.package_id = p.id and x.destination_id = any (ids)))
              and (nullif(a ->> 'type', '') is null or p.type = a ->> 'type' or a ->> 'type' = any (p.tags))
              and (nullif(btrim(a ->> 'text'), '') is null or travel.norm(p.name || ' ' || p.name_ar || ' ' || p.summary || ' ' || p.tags::text) like '%' || travel.norm(a ->> 'text') || '%')
              order by abs(p.nights - coalesce((travel.as_num(a ->> 'nights'))::int, p.nights)), p.created_at loop
    opts := '[]';
    if exists (select 1 from travel.departures where package_id = pk.id) then
      for dp in select * from travel.departures where package_id = pk.id and status = 'open' and start_date between d1 and d2 order by case when sd is null then 0 else abs(start_date - sd) end, start_date limit 4 loop
        pr := travel.price_package(pk.id, null, ad, ages, rms, a ->> 'sharing', dp.id, nullif(a ->> 'origin', ''), cur);
        if (pr ->> 'ok')::boolean and pr -> 'items' -> 0 ->> 'availability' <> 'sold_out' then
          opts := opts || jsonb_strip_nulls(jsonb_build_object('departure_id', dp.id, 'start_date', dp.start_date, 'end_date', pr -> 'end_date', 'total', pr -> 'total', 'places_left', greatest(dp.seats_total - dp.seats_sold, 0),
                    'sharing', pr -> 'items' -> 0 -> 'priced' -> 'sharing', 'per_person', pr -> 'items' -> 0 -> 'priced' -> 'per_person', 'to_confirm', case when pr -> 'items' -> 0 ->> 'availability' <> 'available' then true end,
                    'cost', case when p_staff then pr -> 'items' -> 0 -> 'cost' end));
        elsif not (pr ->> 'ok')::boolean then opts := opts || jsonb_build_object('departure_id', dp.id, 'start_date', dp.start_date, 'not_priced', pr - 'ok'); end if;
      end loop;
      continue when jsonb_array_length(opts) = 0;
    elsif sd is not null then
      pr := travel.price_package(pk.id, sd, ad, ages, rms, a ->> 'sharing', null, nullif(a ->> 'origin', ''), cur);
      if (pr ->> 'ok')::boolean then
        opts := opts || jsonb_strip_nulls(jsonb_build_object('start_date', sd, 'end_date', pr -> 'end_date', 'total', pr -> 'total',
                  'includes', (select jsonb_agg(x ->> 'title') from jsonb_array_elements(pr -> 'items') x where not coalesce((x ->> 'optional')::boolean, false)),
                  'extras', (select jsonb_agg(jsonb_build_object('title', x ->> 'title', 'price', x -> 'price')) from jsonb_array_elements(pr -> 'items') x where (x ->> 'optional')::boolean),
                  'on_request', (select jsonb_agg(x ->> 'label') from jsonb_array_elements(pr -> 'unpriced') x where not coalesce((x ->> 'optional')::boolean, false)),
                  'to_confirm', case when exists (select 1 from jsonb_array_elements(pr -> 'items') x where x ->> 'availability' <> 'available') then true end,
                  'cost', case when p_staff then (select sum((x ->> 'cost')::numeric) from jsonb_array_elements(pr -> 'items') x where not coalesce((x ->> 'optional')::boolean, false)) end));
      end if;
    end if;
    found := found || jsonb_strip_nulls(jsonb_build_object('package_id', pk.id, 'package', pk.name, 'package_ar', nullif(pk.name_ar, ''), 'type', pk.type, 'place', (select name from travel.destinations where id = pk.destination_id),
      'nights', pk.nights, 'summary', left(coalesce(nullif(pk.summary, ''), pk.summary_ar), 300), 'highlights', case when cardinality(pk.highlights) > 0 then to_jsonb(pk.highlights[1:6]) end,
      'inclusions', case when cardinality(pk.inclusions) > 0 then to_jsonb(pk.inclusions) end, 'exclusions', case when cardinality(pk.exclusions) > 0 then to_jsonb(pk.exclusions) end,
      'hotels', case when pk.religious <> '{}' then pk.religious -> 'hotels' end, 'photos', cardinality(pk.images), 'options', opts,
      'within_budget', case when budget is not null and jsonb_array_length(opts) > 0 then (select min((x ->> 'total')::numeric) from jsonb_array_elements(opts) x) <= budget end));
  end loop;
  return jsonb_build_object('ok', true, 'currency', cur, 'adults', ad, 'child_ages', to_jsonb(ages),
    'packages', coalesce((select jsonb_agg(x) from (select x from jsonb_array_elements(found) with ordinality t(x, n) order by coalesce((x ->> 'within_budget')::boolean, true) desc, n limit lim) y), '[]'));
end $$;

-- ---- transfers, activities, meals, visas, insurance, extras -------------------------------------------------------
-- {kind, destination, date, adults, child_ages, qty, days, features, text, currency, limit}
create or replace function travel.search_services(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare dest uuid; ids uuid[]; pr travel.products%rowtype; it jsonb; found jsonb := '[]'; feats text[] := travel.texts(a -> 'features'); unmet text[]; day date := travel.as_date(a ->> 'date'); cur text;
begin
  if nullif(btrim(a ->> 'destination'), '') is not null then dest := travel.find_destination(p_agency, a ->> 'destination'); ids := travel.within_destination(dest); end if;
  cur := coalesce(nullif(upper(a ->> 'currency'), ''), (select quote_currency from travel.agencies where id = p_agency));
  for pr in select * from travel.products p where p.agency_id = p_agency and p.active and p.kind <> 'hotel' and (nullif(a ->> 'kind', '') is null or p.kind = a ->> 'kind')
              and (ids is null or p.destination_id is null or p.destination_id = any (ids)
                   or p.kind = 'visa' and p.attributes ->> 'country' = (select country from travel.destinations where id = dest))
              and (dest is not null or nullif(btrim(a ->> 'destination'), '') is null or p.destination_id is null)
              and (nullif(btrim(a ->> 'text'), '') is null or travel.norm(p.name || ' ' || p.name_ar || ' ' || p.description || ' ' || p.tags::text || ' ' || p.attributes::text) like '%' || travel.norm(a ->> 'text') || '%')
              order by (p.destination_id is null), p.name loop
    it := travel.price_service(pr.id, coalesce(day, travel.today(p_agency) + 30), coalesce((travel.as_num(a ->> 'adults'))::int, 2), travel.ints(a -> 'child_ages'), (travel.as_num(a ->> 'qty'))::int, coalesce((travel.as_num(a ->> 'days'))::int, 1), cur);
    select coalesce(array_agg(f), '{}') into unmet from unnest(feats) f where not travel.has_feature(pr, f);
    found := found || jsonb_strip_nulls(jsonb_build_object('product_id', pr.id, 'kind', pr.kind, 'name', pr.name, 'name_ar', nullif(pr.name_ar, ''), 'about', nullif(left(pr.description, 220), ''),
      'details', nullif(pr.attributes, '{}'), 'not_on_file', nullif(to_jsonb(unmet), '[]'), 'photos', nullif(cardinality(pr.images), 0), 'policy', nullif(left(pr.policies, 200), ''))
      || case when (it ->> 'ok')::boolean then (case when p_staff then it else travel.public_item(it) end) - array['title', 'title_ar', 'kind', 'product_id', 'details', 'start_date', 'end_date'] else jsonb_build_object('no_price', it ->> 'reason') end);
  end loop;
  return jsonb_build_object('ok', true, 'currency', cur, 'priced_for', coalesce(day, travel.today(p_agency) + 30), 'date_given', day is not null,
    'services', coalesce((select jsonb_agg(x) from (select x from jsonb_array_elements(found) x order by coalesce(jsonb_array_length(x -> 'not_on_file'), 0), (x ? 'no_price'), (x ->> 'price')::numeric limit least(coalesce((travel.as_num(a ->> 'limit'))::int, 8), 40)) y), '[]'));
end $$;

-- policies, FAQs, visa notes: words first, then anything that contains one of them
create or replace function travel.search_knowledge(p_agency uuid, p_query text, p_limit int default 4) returns jsonb
language sql stable as $$
  with w as (select array_agg(x) as words from regexp_split_to_table(travel.norm(p_query), ' ') x where length(x) > 1),
  q as (select to_tsquery('simple', string_agg(quote_literal(case when x ~ '^ال.{3,}' then substr(x, 3) else x end) || ':*' || ' | ' || quote_literal(x) || ':*', ' | ')) as tq from w, unnest(w.words) x)
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'kind', kind, 'text', left(body, 1500), 'updated', updated_at::date) order by rk desc), '[]') from (
    select k.*, ts_rank(k.tsv, q.tq) + (select count(*) from w, unnest(w.words) x where travel.norm(k.title || ' ' || k.body) like '%' || case when x ~ '^ال.{3,}' then substr(x, 3) else x end || '%') as rk
      from travel.knowledge_entries k, q
     where k.agency_id = p_agency and k.active and (k.tsv @@ q.tq or exists (select 1 from w, unnest(w.words) x where length(x) > 3 and travel.norm(k.title || ' ' || k.body) like '%' || case when x ~ '^ال.{3,}' then substr(x, 3) else x end || '%'))
     order by rk desc limit p_limit) s
$$;

-- =====================================================================
-- Quotes
-- =====================================================================
-- one line of an offer, priced now. {"kind", …the ids and dates}; staff may add a line of their own (kind custom)
create or replace function travel.price_spec(p_agency uuid, s jsonb, p_adults int, p_ages int[], p_rooms int, p_currency text) returns jsonb
language plpgsql stable as $$
declare r jsonb; k text := s ->> 'kind'; ok boolean;
begin
  -- the ids must be this agency's own
  if s ->> 'product_id' is not null then select exists (select 1 from travel.products where id = (s ->> 'product_id')::uuid and agency_id = p_agency and active) into ok;
  elsif s ->> 'fare_id' is not null then select exists (select 1 from travel.flight_fares where id = (s ->> 'fare_id')::uuid and agency_id = p_agency) into ok;
  elsif s ->> 'package_id' is not null then select exists (select 1 from travel.packages where id = (s ->> 'package_id')::uuid and agency_id = p_agency) into ok;
  else ok := k = 'custom'; end if;
  if not coalesce(ok, false) then return '{"ok": false, "reason": "not_in_catalog"}'; end if;
  if k = 'hotel' then
    r := travel.price_stay((s ->> 'product_id')::uuid, (s ->> 'room_type_id')::uuid, s ->> 'meal_plan', travel.as_date(coalesce(s ->> 'check_in', s ->> 'start_date')), (s ->> 'nights')::int,
                           coalesce((s ->> 'adults')::int, p_adults), case when s ? 'child_ages' then travel.ints(s -> 'child_ages') else p_ages end, coalesce((s ->> 'rooms')::int, p_rooms), p_currency);
  elsif k = 'flight' then
    r := travel.price_flight((s ->> 'fare_id')::uuid, p_adults, p_ages, p_currency);
  elsif k = 'package' then
    return travel.price_package((s ->> 'package_id')::uuid, travel.as_date(s ->> 'start_date'), p_adults, p_ages, p_rooms, s ->> 'sharing', (s ->> 'departure_id')::uuid, s ->> 'origin', p_currency);
  elsif k = 'custom' then
    r := jsonb_build_object('ok', true, 'kind', 'custom', 'title', s ->> 'title', 'details', coalesce(s ->> 'details', ''), 'start_date', travel.as_date(s ->> 'start_date'), 'end_date', travel.as_date(s ->> 'end_date'), 'qty', 1,
      'cost', coalesce((s ->> 'cost')::numeric, 0), 'price', (s ->> 'price')::numeric, 'source_currency', p_currency, 'source_cost', coalesce((s ->> 'cost')::numeric, 0), 'supplier_id', s -> 'supplier_id', 'availability', 'on_request', 'stale', false, 'priced', '{}'::jsonb);
  else
    r := travel.price_service((s ->> 'product_id')::uuid, travel.as_date(coalesce(s ->> 'date', s ->> 'start_date')), p_adults, p_ages, (s ->> 'qty')::int, coalesce((s ->> 'days')::int, 1), p_currency);
  end if;
  if not (r ->> 'ok')::boolean then return r; end if;
  return jsonb_build_object('ok', true, 'items', jsonb_build_array(r || jsonb_build_object('optional', coalesce((s ->> 'optional')::boolean, false))), 'unpriced', '[]'::jsonb);
end $$;

create or replace function travel.deposit_of(p_agency uuid, p_total numeric) returns numeric
language sql stable as $$ select least(p_total, travel.round_price(p_agency, p_total * deposit_pct / 100)) from travel.agencies where id = p_agency $$;

-- An offer. {customer_id, conversation_id, lead_id, title, lang, currency, start_date, adults, child_ages, rooms, items: [specs], note, itinerary, replaces}
-- Everything is priced again here and frozen. Nothing is made when a line cannot be priced: the problems come back instead.
create or replace function travel.create_quote(p_agency uuid, p jsonb, p_by text default 'staff', p_user uuid default null) returns jsonb
language plpgsql as $$
declare
  ag travel.agencies%rowtype; q travel.quotes%rowtype; old travel.quotes%rowtype; cu travel.customers%rowtype; pk travel.packages%rowtype;
  s jsonb; r jsonb; it jsonb; items jsonb := '[]'; bad jsonb := '[]'; missing jsonb := '[]'; i int := 0; pos int := 0; cur text; ad int; ages int[]; rms int; tot numeric := 0; cst numeric := 0; conf boolean := false; d1 date; d2 date; num text; ver int := 1; pkid uuid; depid uuid; fxr jsonb;
begin
  select * into ag from travel.agencies where id = p_agency;
  select * into cu from travel.customers where id = (p ->> 'customer_id')::uuid and agency_id = p_agency;
  if not found then return '{"ok": false, "reason": "no_customer"}'; end if;
  cur := coalesce(nullif(upper(p ->> 'currency'), ''), ag.quote_currency);
  if travel.fx(p_agency, cur, ag.base_currency) is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', cur); end if;
  ad := coalesce((p ->> 'adults')::int, 2); ages := travel.ints(p -> 'child_ages'); rms := (p ->> 'rooms')::int;
  if jsonb_typeof(p -> 'items') is distinct from 'array' or jsonb_array_length(p -> 'items') = 0 then return '{"ok": false, "reason": "nothing_in_it"}'; end if;
  for s in select * from jsonb_array_elements(p -> 'items') loop
    i := i + 1;
    if s ->> 'kind' = 'custom' and p_by <> 'staff' then bad := bad || jsonb_build_object('item', i, 'reason', 'not_in_catalog'); continue; end if;
    r := travel.price_spec(p_agency, s, ad, ages, rms, cur);
    if not (r ->> 'ok')::boolean then bad := bad || (jsonb_build_object('item', i, 'kind', s ->> 'kind', 'ref', s -> 'ref') || (r - 'ok')); continue; end if;
    for it in select * from jsonb_array_elements(r -> 'items') loop
      if it ->> 'availability' = 'sold_out' then bad := bad || jsonb_build_object('item', i, 'ref', s -> 'ref', 'title', it ->> 'title', 'reason', 'sold_out'); end if;
      items := items || jsonb_build_array(it);
    end loop;
    missing := missing || (r -> 'unpriced');
    if s ->> 'kind' = 'package' then pkid := (s ->> 'package_id')::uuid; depid := (s ->> 'departure_id')::uuid; end if;
  end loop;
  if jsonb_array_length(bad) > 0 then return jsonb_build_object('ok', false, 'reason', 'cannot_price', 'problems', bad); end if;
  for it in select * from jsonb_array_elements(items) loop
    if not coalesce((it ->> 'optional')::boolean, false) then
      tot := tot + (it ->> 'price')::numeric; cst := cst + (it ->> 'cost')::numeric;
      conf := conf or it ->> 'availability' <> 'available' or coalesce((it ->> 'stale')::boolean, false);
    end if;
    d1 := least(d1, travel.as_date(it ->> 'start_date')); d2 := greatest(d2, travel.as_date(it ->> 'end_date'));
  end loop;
  conf := conf or jsonb_array_length(missing) > 0;
  if pkid is not null then select * into pk from travel.packages where id = pkid; end if;
  -- a change to an earlier offer keeps its number and becomes its next version
  if p ->> 'replaces' is not null then
    select * into old from travel.quotes where id = (p ->> 'replaces')::uuid and agency_id = p_agency and customer_id = cu.id;
    if found and old.status <> 'accepted' then num := old.number; select max(version) + 1 into ver from travel.quotes where agency_id = p_agency and number = num; end if;
  end if;
  num := coalesce(num, travel.next_number(p_agency, 'Q'));
  select coalesce(jsonb_object_agg(currency, rate), '{}') || jsonb_build_object(ag.base_currency, 1) into fxr from travel.fx_rates where agency_id = p_agency;
  tot := travel.round_price(p_agency, tot);
  insert into travel.quotes (agency_id, number, version, root_id, customer_id, conversation_id, lead_id, package_id, departure_id, title, lang, start_date, end_date, adults, child_ages, rooms, currency, fx,
                             cost, list_price, total, deposit, to_confirm, itinerary, inclusions, exclusions, note, valid_until, created_by, user_id)
  values (p_agency, num, ver, coalesce(old.root_id, old.id), cu.id, (p ->> 'conversation_id')::uuid, (p ->> 'lead_id')::uuid, pkid, depid,
          coalesce(nullif(btrim(p ->> 'title'), ''), case when cu.lang = 'ar' then nullif(pk.name_ar, '') end, pk.name, items -> 0 ->> 'title'), coalesce(nullif(p ->> 'lang', ''), cu.lang), coalesce(d1, travel.as_date(p ->> 'start_date')), coalesce(d2, d1), ad, ages,
          coalesce(rms, (select max((x ->> 'qty')::int) from jsonb_array_elements(items) x where x ->> 'kind' = 'hotel'), 1), cur, fxr, cst, tot, tot, travel.deposit_of(p_agency, tot), conf,
          case when jsonb_typeof(p -> 'itinerary') = 'array' then p -> 'itinerary' else coalesce(pk.itinerary, '[]') end, coalesce(pk.inclusions, '{}'), coalesce(pk.exclusions, '{}'), coalesce(p ->> 'note', ''),
          -- never valid past the day before travel
          least(now() + make_interval(hours => ag.quote_valid_hours), greatest(coalesce(d1, current_date + 365)::timestamptz, now() + interval '1 hour')), p_by, p_user)
  returning * into q;
  for it in select * from jsonb_array_elements(items) loop
    insert into travel.quote_items (agency_id, quote_id, position, kind, title, title_ar, details, product_id, room_type_id, fare_id, package_id, departure_id, supplier_id, start_date, end_date, nights, qty, meal_plan, cost, price,
                                    source_currency, source_cost, availability, optional, priced)
    values (p_agency, q.id, pos, it ->> 'kind', it ->> 'title', coalesce(it ->> 'title_ar', ''), coalesce(it ->> 'details', ''), (it ->> 'product_id')::uuid, (it ->> 'room_type_id')::uuid, (it ->> 'fare_id')::uuid,
            (it ->> 'package_id')::uuid, (it ->> 'departure_id')::uuid, (it ->> 'supplier_id')::uuid, travel.as_date(it ->> 'start_date'), travel.as_date(it ->> 'end_date'), (it ->> 'nights')::int, coalesce((it ->> 'qty')::int, 1), it ->> 'meal_plan',
            (it ->> 'cost')::numeric, (it ->> 'price')::numeric, it ->> 'source_currency', (it ->> 'source_cost')::numeric, it ->> 'availability', coalesce((it ->> 'optional')::boolean, false),
            (it -> 'priced') || case when (it ->> 'stale')::boolean then '{"stale": true}'::jsonb else '{}'::jsonb end);
    pos := pos + 1;
  end loop;
  if old.id is not null and num = old.number then update travel.quotes set status = 'replaced' where agency_id = p_agency and number = num and id <> q.id and status in ('draft', 'sent', 'viewed', 'expired'); end if;
  if q.lead_id is not null then update travel.leads set stage = 'options', updated_at = now() where id = q.lead_id and stage in ('new', 'collecting'); end if;
  perform travel.log_event(p_agency, 'quote_created', case when p_by = 'agent' then 'agent' else 'staff' end, q.number || case when q.version > 1 then ' v' || q.version else '' end || ' · ' || q.title || ' · ' || q.total || ' ' || q.currency,
    jsonb_build_object('customer_id', cu.id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number, 'total', q.total, 'currency', q.currency), p_user);
  return jsonb_build_object('ok', true, 'quote_id', q.id, 'number', q.number, 'version', q.version, 'token', q.token, 'total', q.total, 'currency', q.currency, 'to_confirm', q.to_confirm, 'not_priced', missing);
end $$;

-- marked as sent: by the agent's own message, or by staff
create or replace function travel.quote_sent(p_quote uuid, p_actor text default 'staff', p_user uuid default null) returns void
language plpgsql as $$
declare q travel.quotes%rowtype;
begin
  update travel.quotes set status = 'sent', sent_at = now() where id = p_quote and status = 'draft' returning * into q;
  if not found then return; end if;
  update travel.leads set stage = 'quoted', updated_at = now() where id = q.lead_id and stage in ('new', 'collecting', 'options');
  perform travel.log_event(q.agency_id, 'quote_sent', p_actor, q.number || ' · ' || q.title, jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number, 'total', q.total, 'currency', q.currency), p_user);
end $$;

-- A lower price. The agent never decides: it says what the customer asked for, and this answers what can be done.
-- Never below the minimum margin nor past the largest discount; the first time only half of the room there is.
-- Staff (p_user) go straight to the price they type; under the minimum margin only an owner or a manager may (p_override).
create or replace function travel.ask_discount(p_quote uuid, p_asked numeric, p_reason text default '', p_user uuid default null, p_override boolean default false) returns jsonb
language plpgsql as $$
declare q travel.quotes%rowtype; ag travel.agencies%rowtype; lowest numeric; target numeric; given numeric; before int; out_ text;
begin
  select * into q from travel.quotes where id = p_quote for update;
  if not found then return '{"ok": false, "reason": "no_such_quote"}'; end if;
  if q.status not in ('draft', 'sent', 'viewed') then return jsonb_build_object('ok', false, 'reason', 'quote_is_' || q.status); end if;
  if q.valid_until < now() then return '{"ok": false, "reason": "quote_expired"}'; end if;
  select * into ag from travel.agencies where id = q.agency_id;
  lowest := least(q.total, ceil(greatest(q.cost / (1 - ag.min_margin_pct / 100), q.list_price * (1 - ag.max_discount_pct / 100)) / ag.round_to) * ag.round_to);
  if p_user is not null then
    if p_asked is null or p_asked <= 0 or p_asked > q.list_price then return '{"ok": false, "reason": "bad_price"}'; end if;
    if p_asked < lowest and not p_override then
      return jsonb_build_object('ok', false, 'reason', 'below_minimum_margin', 'lowest', lowest, 'currency', q.currency);
    end if;
    target := p_asked; out_ := 'approved';
  else
    select count(*) into before from travel.discount_log where quote_id = q.id and by_user is null and outcome in ('granted', 'partial');
    -- a price above the current one is no request at all
    if p_asked is not null and p_asked >= q.total then return jsonb_build_object('ok', false, 'reason', 'already_at_or_below', 'total', q.total, 'currency', q.currency); end if;
    target := case when before = 0 then ceil((q.total - (q.total - lowest) / 2) / ag.round_to) * ag.round_to else lowest end;
    if p_asked is not null and p_asked >= target then target := p_asked; end if;
    out_ := case when target >= q.total then 'refused' when p_asked is null or target <= p_asked then 'granted' else 'partial' end;
  end if;
  given := q.total - target;
  insert into travel.discount_log (agency_id, quote_id, asked_total, granted_pct, granted, reason, outcome, by_user)
  values (q.agency_id, q.id, p_asked, case when q.list_price > 0 then round(greatest(given, 0) / q.list_price * 100, 2) else 0 end, greatest(given, 0), left(coalesce(p_reason, ''), 300), out_, p_user);
  update travel.leads set stage = 'negotiating', updated_at = now() where id = q.lead_id and stage in ('options', 'quoted');
  if out_ = 'refused' then
    return jsonb_build_object('ok', false, 'reason', 'no_more_room', 'total', q.total, 'currency', q.currency, 'instead', 'offer a cheaper room, fewer nights, another date or fewer extras (search again)');
  end if;
  update travel.quotes set total = target, discount = list_price - target, deposit = travel.deposit_of(agency_id, target) where id = q.id;
  perform travel.log_event(q.agency_id, 'discount', case when p_user is null then 'agent' else 'staff' end, q.number || ' · ' || q.total || ' → ' || target || ' ' || q.currency,
    jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number, 'from', q.total, 'to', target, 'currency', q.currency), p_user);
  return jsonb_build_object('ok', true, 'outcome', out_, 'was', q.total, 'new_total', target, 'currency', q.currency, 'deposit', travel.deposit_of(q.agency_id, target), 'last_price', target <= lowest);
end $$;

-- what the customer sees on /q/<token>: no costs, no margins
create or replace function travel.quote_view(p_token text, p_count boolean default false) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare q travel.quotes%rowtype; ag travel.agencies%rowtype; bk record;
begin
  select * into q from travel.quotes where token = p_token;
  if not found then return null; end if;
  select * into ag from travel.agencies where id = q.agency_id;
  if q.status in ('sent', 'viewed', 'draft') and q.valid_until < now() then update travel.quotes set status = 'expired' where id = q.id returning * into q; end if;
  if p_count and q.status in ('draft', 'sent', 'viewed') then
    if q.viewed_at is null then
      perform travel.log_event(q.agency_id, 'quote_viewed', 'customer', q.number || ' · ' || q.title, jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number));
    end if;
    update travel.quotes set status = case when status = 'sent' then 'viewed' else status end, viewed_at = coalesce(viewed_at, now()), views = views + 1 where id = q.id returning * into q;
  end if;
  select number, token, status into bk from travel.bookings where quote_id = q.id and status <> 'cancelled';
  return jsonb_build_object('number', q.number, 'version', q.version, 'title', q.title, 'status', q.status, 'lang', q.lang, 'start_date', q.start_date, 'end_date', q.end_date, 'adults', q.adults, 'child_ages', to_jsonb(q.child_ages), 'rooms', q.rooms,
    'currency', q.currency, 'list_price', q.list_price, 'discount', q.discount, 'total', q.total, 'deposit', q.deposit, 'to_confirm', q.to_confirm, 'itinerary', q.itinerary, 'inclusions', to_jsonb(q.inclusions), 'exclusions', to_jsonb(q.exclusions),
    'note', q.note, 'valid_until', q.valid_until, 'customer', (select name from travel.customers where id = q.customer_id), 'booking', case when bk.number is not null then jsonb_build_object('number', bk.number, 'token', bk.token, 'status', bk.status) end,
    'newer', (select x.token from travel.quotes x where x.agency_id = q.agency_id and x.number = q.number and x.version > q.version and x.status in ('sent', 'viewed') order by x.version desc limit 1),
    'timezone', ag.timezone, 'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'profile', ag.profile - array['bank', 'instapay']),
    'items', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'title_ar', nullif(i.title_ar, ''), 'details', nullif(i.details, ''), 'start_date', i.start_date, 'end_date', i.end_date, 'nights', i.nights, 'qty', i.qty, 'meal_plan', i.meal_plan,
                'price', i.price, 'optional', i.optional, 'to_confirm', i.availability <> 'available', 'cancellation', nullif(i.priced -> 'cancellation', '[]'),
                'images', (select to_jsonb(coalesce(nullif(rt.images, '{}'), p.images)) from travel.products p left join travel.room_types rt on rt.id = i.room_type_id where p.id = i.product_id),
                'about', (select nullif(case when q.lang = 'ar' then coalesce(nullif(p.description_ar, ''), p.description) else p.description end, '') from travel.products p where p.id = i.product_id),
                'stars', (select p.attributes -> 'stars' from travel.products p where p.id = i.product_id))) order by i.position), '[]') from travel.quote_items i where i.quote_id = q.id),
    'images', (select to_jsonb(images) from travel.packages where id = q.package_id));
end $$;

create or replace function travel.decline_quote(p_token text, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare q travel.quotes%rowtype;
begin
  update travel.quotes set status = 'declined', decided_at = now(), decline_reason = left(p_reason, 500) where token = p_token and status in ('draft', 'sent', 'viewed') returning * into q;
  if not found then return '{"ok": false}'; end if;
  perform travel.log_event(q.agency_id, 'quote_declined', 'customer', q.number || case when p_reason <> '' then ' · ' || p_reason else '' end, jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number));
  perform travel.add_task(q.agency_id, 'follow_up', 'Offer declined: ' || q.number, p_reason, jsonb_build_object('customer_id', q.customer_id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'quote_id', q.id), now() + interval '1 day');
  return '{"ok": true}';
end $$;
