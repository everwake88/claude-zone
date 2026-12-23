begin; \i tests/_setup.sql
do $$
declare v jsonb; r jsonb; g uuid := pg_temp.ag(); k uuid; n int; c uuid;
begin
  select id into k from travel.packages where agency_id = g and slug = 'umrah-economy';
  update travel.packages set landing = '{"on": true, "show_price": true}', status = 'published' where id = k;
  -- the page shows what the agency chose, and nothing private
  v := travel.landing_view('sahab', 'umrah-economy'); assert v ->> 'name' is not null and (v ->> 'from')::numeric = (select min(x::numeric) from travel.packages p, jsonb_each_text(p.person_prices) e(s, x) where p.id = k and s in ('quad', 'triple', 'double', 'single')), 'from price ' || v::text;
  assert jsonb_array_length(v -> 'departures') >= 1 and not v::text ilike '%person_costs%' and v -> 'agency' -> 'profile' -> 'bank' is null and v -> 'agency' -> 'profile' -> 'instapay' is null, 'nothing private';
  update travel.packages set landing = '{"on": true, "show_price": false}' where id = k; v := travel.landing_view('sahab', 'umrah-economy'); assert v -> 'from' = 'null' and v -> 'prices' = 'null', 'prices hidden when asked';
  update travel.packages set landing = '{"on": false}' where id = k; assert travel.landing_view('sahab', 'umrah-economy') is null, 'switched off'; assert travel.landing_lead('sahab', 'umrah-economy', '{"name": "A", "phone": "01001234567"}') ->> 'reason' = 'no_such_page';
  update travel.packages set landing = '{"on": true}' where id = k;
  -- somebody leaves a number
  assert travel.landing_lead('sahab', 'umrah-economy', '{"name": "", "phone": "01001234567"}') ->> 'reason' = 'name_missing'; assert travel.landing_lead('sahab', 'umrah-economy', '{"name": "Nada", "phone": "12"}') ->> 'reason' = 'bad_phone';
  r := travel.landing_lead('sahab', 'umrah-economy', jsonb_build_object('name', 'Nada Kamal', 'phone', '010 9911 2233', 'adults', 3, 'note', 'Ground floor please', 'departure_id', travel.landing_view('sahab', 'umrah-economy') -> 'departures' -> 0 ->> 'id')); assert (r ->> 'ok')::boolean, r::text;
  select id into c from travel.customers where agency_id = g and phone = travel.phone('01099112233'); assert c is not null; assert (select adults = 3 and source = 'landing' and package_id = k and start_date is not null and stage = 'new' from travel.leads where customer_id = c), 'one lead';
  assert exists (select 1 from travel.tasks where customer_id = c and kind = 'follow_up' and status = 'open'), 'somebody has to call';
  r := travel.landing_lead('sahab', 'umrah-economy', '{"name": "Nada", "phone": "+201099112233"}'); assert (r ->> 'again')::boolean; select count(*) into n from travel.leads where customer_id = c; assert n = 1, 'twice is once';
  -- a number we know keeps its own name
  perform travel.landing_lead('sahab', 'umrah-economy', jsonb_build_object('name', 'Somebody Else', 'phone', (select phone from travel.customers where id = (select customer_id from travel.bookings where agency_id = g limit 1)))); assert not exists (select 1 from travel.customers where name = 'Somebody Else'), 'known customers are not renamed';
  -- and it works for a visitor who may read nothing else
  set local role travel_app; perform set_config('travel.agency_id', '', true); assert travel.landing_view('sahab', 'umrah-economy') ->> 'name' is not null; assert (select count(*) from travel.packages) = 0 and (select count(*) from travel.customers) = 0, 'a visitor reads no table'; reset role;
end $$; rollback;
