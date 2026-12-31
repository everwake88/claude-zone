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
-- a new agency starts with what it needs, and with nothing of anybody else's
begin; \i tests/_setup.sql
do $$
declare g uuid; v jsonb;
begin
  g := travel.open_agency('{"name": "Delta Tours", "name_ar": "دلتا تورز", "slug": "delta-tours", "kind": "umrah", "currency": "EGP", "timezone": "Africa/Cairo"}');
  assert (select base_currency = 'EGP' and slug = 'delta-tours' from travel.agencies where id = g); assert (select count(*) from travel.channels where agency_id = g and kind = 'web' and length(webhook_token) > 15) = 1, 'a website chat of its own';
  assert exists (select 1 from travel.doc_requirements where agency_id = g and doc_kind = 'passport' and trip_type is null and country is null), 'a passport is asked for on every trip'; assert (select count(*) from travel.destinations where agency_id = g) >= 5;
  assert (select count(*) from travel.products where agency_id = g) = 0 and (select count(*) from travel.customers where agency_id = g) = 0;
  v := travel.overview(g); assert v is not null, 'the first screen works on an empty agency';
  begin perform travel.open_agency('{"name": "Delta again", "slug": "delta-tours"}'); assert false, 'the same address twice'; exception when unique_violation then null; end;
  begin set local role travel_app; perform travel.open_agency('{"name": "Sneaky", "slug": "sneaky"}'); assert false, 'an agency cannot open another one'; exception when insufficient_privilege then null; end; reset role;
end $$; rollback;
-- somebody who booked by phone still hears about the booking; a stranger is not written to
begin; \i tests/_setup.sql
do $$
declare g uuid := pg_temp.ag(); c uuid; b uuid; conv uuid; id_ uuid; r jsonb; n int; u uuid := (select user_id from travel.agency_members where agency_id = pg_temp.ag() limit 1);
begin
  select k.customer_id, k.id into c, b from travel.bookings k join travel.customers cu on cu.id = k.customer_id where k.agency_id = g and k.conversation_id is null and travel.latest_conversation(k.customer_id) is null and cu.phone is not null and not cu.opted_out limit 1;
  assert c is not null and travel.can_write(c); assert travel.tell_booking(b, 'booking_confirmed') is not null, 'the message is queued';
  select id into conv from travel.conversations where customer_id = c; assert (select o.to_address = cu.phone and o.conversation_id = conv from travel.outbox o, travel.customers cu where cu.id = c order by o.id desc limit 1), 'to their number'; assert travel.open_chat(c) = conv, 'one chat, not two';
  -- they answer: the same chat goes on
  r := pg_temp.say((select phone from travel.customers where id = c), 'شكراً'); assert (r ->> 'conversation_id')::uuid = conv, 'their answer lands in the same chat';
  insert into travel.customers (agency_id, name, phone) values (g, 'Never Wrote', '201099990001') returning id into c; select count(*) into n from travel.outbox;
  insert into travel.copilot_actions (agency_id, user_id, action, args, preview) values (g, u, 'send_messages', jsonb_build_object('customer_ids', jsonb_build_array(c), 'message', 'hi {name}'), '') returning id into id_;
  r := travel.copilot_run(id_, u); assert not (r ->> 'ok')::boolean and (select count(*) from travel.outbox) = n, 'no message to a stranger';
  update travel.channels set active = false where agency_id = g and kind = 'whatsapp'; assert not travel.can_write(c) and travel.open_chat(c) is null, 'no line, no chat';
end $$; rollback;
