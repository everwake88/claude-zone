-- =====================================================================
-- Everwake Travel · 008 · groups: Umrah, Hajj and escorted trips
--
--   auto_rooms       the rooming list of a departure, city by city: families stay together,
--                    everyone else shares with people of the same gender and the same room size
--   auto_seats       the bus, bookings kept side by side
--   group_view       one departure for the operations screen: who, which room, visa, papers, money
--   set_visa         one traveler's visa, or a whole group's
-- =====================================================================

-- the people of a departure (infants need neither a bed nor a seat)
create or replace function travel.group_people(p_departure uuid) returns table (
  traveler_id uuid, booking_id uuid, number text, ord int, full_name text, kind text, gender text, sharing text, booked_at timestamptz)
language sql stable as $$
  select t.id, b.id, b.number, t.position, t.full_name, t.kind, t.gender,
         coalesce(t.sharing, (select x.sharing from travel.booking_travelers x where x.booking_id = b.id and x.sharing is not null order by x.position limit 1), 'quad'), b.created_at
    from travel.bookings b join travel.booking_travelers t on t.booking_id = b.id
   where b.departure_id = p_departure and b.status <> 'cancelled'
$$;
create or replace function travel.beds_of(p_sharing text) returns int language sql immutable as $$
  select case p_sharing when 'single' then 1 when 'double' then 2 when 'triple' then 3 when 'quint' then 5 else 4 end $$;

create or replace function travel.auto_rooms(p_departure uuid, p_city text, p_user uuid default null) returns jsonb
language plpgsql as $$
declare d travel.departures%rowtype; b record; p record; rid uuid; free int; size int; pos int := 0; placed int := 0; unplaced jsonb := '[]'; g text;
begin
  select * into d from travel.departures where id = p_departure for update;
  if not found then return '{"ok": false, "reason": "no_such_departure"}'; end if;
  delete from travel.group_rooms where departure_id = p_departure and city = p_city;
  -- parties with children, or men and women together: their own rooms, filled in order
  for b in select x.booking_id, min(x.sharing) as sharing, count(*) filter (where x.kind <> 'infant') as n, min(x.booked_at) as at from travel.group_people(p_departure) x
            group by x.booking_id having bool_or(x.kind <> 'adult') or (count(distinct x.gender) > 1) order by min(x.booked_at) loop
    size := travel.beds_of(b.sharing); free := 0;
    for p in select * from travel.group_people(p_departure) x where x.booking_id = b.booking_id and x.kind <> 'infant' order by x.ord loop
      if free = 0 then
        insert into travel.group_rooms (agency_id, departure_id, city, beds, who, position) values (d.agency_id, d.id, p_city, size, 'family', pos) returning id into rid; pos := pos + 1; free := size;
      end if;
      insert into travel.group_room_members (room_id, traveler_id, agency_id) values (rid, p.traveler_id, d.agency_id); free := free - 1; placed := placed + 1;
    end loop;
  end loop;
  -- the others: men with men, women with women, the same booking side by side
  foreach g in array '{m,f}'::text[] loop
    for size in 1..5 loop
      free := 0;
      for p in select * from travel.group_people(p_departure) x where x.gender = g and x.kind = 'adult' and travel.beds_of(x.sharing) = size
                 and not exists (select 1 from travel.group_people(p_departure) y where y.booking_id = x.booking_id and (y.kind <> 'adult' or (y.gender is not null and y.gender <> g)))
               order by x.booked_at, x.booking_id, x.ord loop
        if free = 0 then
          insert into travel.group_rooms (agency_id, departure_id, city, beds, who, position) values (d.agency_id, d.id, p_city, size, case g when 'm' then 'men' else 'women' end, pos) returning id into rid; pos := pos + 1; free := size;
        end if;
        insert into travel.group_room_members (room_id, traveler_id, agency_id) values (rid, p.traveler_id, d.agency_id); free := free - 1; placed := placed + 1;
      end loop;
    end loop;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('traveler_id', x.traveler_id, 'name', x.full_name, 'booking', x.number, 'why', 'gender_unknown') order by x.number, x.ord), '[]') into unplaced
    from travel.group_people(p_departure) x where x.kind <> 'infant' and not exists (select 1 from travel.group_room_members m join travel.group_rooms r on r.id = m.room_id where r.departure_id = p_departure and r.city = p_city and m.traveler_id = x.traveler_id);
  return jsonb_build_object('ok', true, 'rooms', pos, 'placed', placed, 'unplaced', unplaced);
end $$;

-- p_room null: out of every room of that city. Never two strangers of different gender, never more people than beds.
create or replace function travel.move_to_room(p_departure uuid, p_city text, p_traveler uuid, p_room uuid) returns jsonb
language plpgsql as $$
declare r travel.group_rooms%rowtype; t record; n int; clash text;
begin
  select * into t from travel.group_people(p_departure) x where x.traveler_id = p_traveler; if not found then return '{"ok": false, "reason": "not_in_this_group"}'; end if;
  if p_room is not null then
    select * into r from travel.group_rooms where id = p_room and departure_id = p_departure and city = p_city for update; if not found then return '{"ok": false, "reason": "no_such_room"}'; end if;
    select count(*) into n from travel.group_room_members where room_id = p_room and traveler_id <> p_traveler;
    if n >= r.beds then return '{"ok": false, "reason": "room_full"}'; end if;
    select x.full_name into clash from travel.group_room_members m join travel.group_people(p_departure) x on x.traveler_id = m.traveler_id
     where m.room_id = p_room and m.traveler_id <> p_traveler and x.booking_id <> t.booking_id and (x.gender is distinct from t.gender or t.gender is null) limit 1;
    if clash is not null then return jsonb_build_object('ok', false, 'reason', 'different_gender', 'with', clash); end if;
  end if;
  delete from travel.group_room_members m using travel.group_rooms x where x.id = m.room_id and x.departure_id = p_departure and x.city = p_city and m.traveler_id = p_traveler;
  if p_room is not null then
    insert into travel.group_room_members (room_id, traveler_id, agency_id) values (p_room, p_traveler, r.agency_id);
    update travel.group_rooms set who = case when (select count(distinct x.booking_id) from travel.group_room_members m join travel.group_people(p_departure) x on x.traveler_id = m.traveler_id where m.room_id = p_room) = 1
      and (select count(distinct x.gender) from travel.group_room_members m join travel.group_people(p_departure) x on x.traveler_id = m.traveler_id where m.room_id = p_room) > 1 then 'family' when t.gender = 'f' then 'women' when t.gender = 'm' then 'men' else who end where id = p_room;
  end if;
  return '{"ok": true}';
end $$;

create or replace function travel.auto_seats(p_departure uuid) returns jsonb
language plpgsql as $$
declare d travel.departures%rowtype; p record; bus int := 1; seat int := 0; n int := 0; party int; last uuid;
begin
  select * into d from travel.departures where id = p_departure for update; if not found then return '{"ok": false}'; end if;
  delete from travel.group_seats where departure_id = p_departure;
  for p in select * from travel.group_people(p_departure) x where x.kind <> 'infant' order by x.booked_at, x.booking_id, x.ord loop
    if p.booking_id is distinct from last then
      select count(*) into party from travel.group_people(p_departure) x where x.booking_id = p.booking_id and x.kind <> 'infant';
      -- a party that no longer fits starts on the next bus, unless it is bigger than a bus
      if seat + party > d.bus_seats and party <= d.bus_seats and seat > 0 then bus := bus + 1; seat := 0; end if;
      last := p.booking_id;
    end if;
    if seat >= d.bus_seats then bus := bus + 1; seat := 0; end if;
    seat := seat + 1; n := n + 1;
    insert into travel.group_seats (departure_id, traveler_id, agency_id, bus_no, seat_no) values (d.id, p.traveler_id, d.agency_id, bus, seat);
  end loop;
  return jsonb_build_object('ok', true, 'buses', case when n = 0 then 0 else bus end, 'seated', n);
end $$;

create or replace function travel.set_visa(p_travelers uuid[], p_status text, p_ref text default '', p_user uuid default null) returns int
language plpgsql as $$
declare n int; r record;
begin
  update travel.booking_travelers set visa_status = p_status, visa_ref = coalesce(nullif(p_ref, ''), visa_ref) where id = any (p_travelers); get diagnostics n = row_count;
  for r in select b.id, b.agency_id, b.customer_id, b.number, count(*) as k from travel.booking_travelers t join travel.bookings b on b.id = t.booking_id where t.id = any (p_travelers) group by b.id loop
    perform travel.log_event(r.agency_id, 'visa_' || p_status, 'staff', r.number || ' · ' || r.k, jsonb_build_object('customer_id', r.customer_id, 'booking_id', r.id, 'number', r.number, 'count', r.k), p_user);
    if p_status = 'rejected' then perform travel.add_task(r.agency_id, 'documents', 'Visa refused: ' || r.number, p_ref, jsonb_build_object('booking_id', r.id, 'customer_id', r.customer_id), now() + interval '4 hours', 'urgent'); end if;
  end loop;
  return n;
end $$;

create or replace function travel.group_view(p_departure uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', d.id, 'package', k.name, 'package_ar', coalesce(nullif(k.name_ar, ''), k.name), 'package_id', k.id, 'type', k.type, 'religious', k.religious, 'start_date', d.start_date, 'end_date', coalesce(d.end_date, d.start_date + k.nights), 'status', d.status,
    'seats_total', d.seats_total, 'seats_sold', d.seats_sold, 'leader_name', d.leader_name, 'leader_phone', d.leader_phone, 'bus_seats', d.bus_seats, 'notes', d.notes,
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', g.traveler_id, 'booking_id', g.booking_id, 'booking', g.number, 'name', g.full_name, 'kind', g.kind, 'gender', g.gender, 'sharing', g.sharing, 'relation', t.relation, 'mobility', t.mobility, 'dietary', t.dietary,
                  'passport_no', t.passport_no, 'passport_expiry', t.passport_expiry, 'nationality', t.nationality, 'birth_date', t.birth_date, 'verified', t.verified_at is not null, 'visa', t.visa_status, 'visa_ref', t.visa_ref, 'phone', c.phone, 'booking_status', b.status,
                  'bus', s.bus_no, 'seat', s.seat_no) order by g.booked_at, g.booking_id, g.ord), '[]')
                 from travel.group_people(d.id) g join travel.booking_travelers t on t.id = g.traveler_id join travel.bookings b on b.id = g.booking_id join travel.customers c on c.id = b.customer_id left join travel.group_seats s on s.departure_id = d.id and s.traveler_id = g.traveler_id),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'city', r.city, 'room_no', r.room_no, 'beds', r.beds, 'who', r.who, 'members', (select coalesce(jsonb_agg(m.traveler_id), '[]') from travel.group_room_members m where m.room_id = r.id)) order by r.city, r.position), '[]') from travel.group_rooms r where r.departure_id = d.id),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'customer', c.name, 'status', b.status, 'money', travel.booking_money(b.id), 'documents', travel.doc_checklist(b.id) - array['items']) order by b.created_at), '[]') from travel.bookings b join travel.customers c on c.id = b.customer_id where b.departure_id = d.id and b.status <> 'cancelled'))
    from travel.departures d join travel.packages k on k.id = d.package_id where d.id = p_departure
$$;
