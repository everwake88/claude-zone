begin; \i tests/_setup.sql
do $$
declare d uuid := pg_temp.id('dep:umrah-economy1'); r jsonb; v jsonb; a uuid; b uuid; rm uuid; n int;
begin
  r := travel.auto_rooms(d, 'makkah'); assert (r ->> 'ok')::boolean and jsonb_array_length(r -> 'unplaced') = 0, 'rooms ' || r::text;
  -- nobody sleeps next to a stranger of the other gender, and no room is overfull
  assert not exists (select 1 from travel.group_rooms g join travel.group_room_members m on m.room_id = g.id join travel.group_people(d) p on p.traveler_id = m.traveler_id where g.departure_id = d and g.city = 'makkah' group by g.id having count(distinct p.gender) > 1 and count(distinct p.booking_id) > 1), 'mixed strangers';
  assert not exists (select 1 from travel.group_rooms g join travel.group_room_members m on m.room_id = g.id where g.departure_id = d group by g.id, g.beds having count(*) > g.beds), 'overfull';
  assert (select count(*) from travel.group_rooms g join travel.group_room_members m on m.room_id = g.id where g.departure_id = d and g.city = 'makkah') = (select count(*) from travel.group_people(d) where kind <> 'infant'), 'everyone has a bed';
  -- the family of four shares one room
  assert (select count(distinct m.room_id) from travel.group_people(d) p join travel.group_room_members m on m.traveler_id = p.traveler_id join travel.group_rooms g on g.id = m.room_id and g.city = 'makkah' where p.full_name like '%Zaghloul%' or p.full_name = 'Samia Kotb Nour') = 1, 'family together';
  -- by hand: refused for a stranger of the other gender, allowed for the same
  select traveler_id into a from travel.group_people(d) where full_name = 'Ramadan Awad Said'; select m.room_id into rm from travel.group_room_members m join travel.group_rooms g on g.id = m.room_id and g.city = 'makkah' join travel.group_people(d) p on p.traveler_id = m.traveler_id where p.full_name = 'Fayza Shaker Ali';
  assert travel.move_to_room(d, 'makkah', a, rm) ->> 'reason' in ('different_gender', 'room_full'), 'refused';
  r := travel.move_to_room(d, 'makkah', a, null); assert (r ->> 'ok')::boolean and not exists (select 1 from travel.group_room_members m join travel.group_rooms g on g.id = m.room_id where m.traveler_id = a and g.city = 'makkah'), 'taken out';
  r := travel.auto_seats(d); assert (r ->> 'buses')::int = 1 and (r ->> 'seated')::int = (select count(*) from travel.group_people(d)), 'seats ' || r::text;
  update travel.departures set bus_seats = 6 where id = d; r := travel.auto_seats(d); assert (r ->> 'buses')::int >= 3 and not exists (select 1 from travel.group_seats s join travel.group_people(d) p on p.traveler_id = s.traveler_id group by p.booking_id having count(distinct s.bus_no) > 1), 'a family on one bus';
  v := travel.group_view(d); assert jsonb_array_length(v -> 'people') = (select count(*) from travel.group_people(d)) and jsonb_array_length(v -> 'bookings') = 7, 'view';
  assert (select seats_sold from travel.departures where id = d) = (select count(*) from travel.group_people(d)), 'places taken';
  -- the last places
  update travel.departures set seats_total = seats_sold + 1 where id = d;
  r := travel.create_quote(pg_temp.ag(), jsonb_build_object('customer_id', pg_temp.id('c:1'), 'adults', 2, 'items', jsonb_build_array(jsonb_build_object('kind', 'package', 'package_id', pg_temp.id('p:umrah-economy'), 'departure_id', d, 'sharing', 'double'))));
  assert not coalesce((travel.book_quote((r ->> 'quote_id')::uuid) ->> 'ok')::boolean, false), 'two people, one place';
end $$; rollback;
