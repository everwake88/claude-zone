-- shared by every test: the demo agency's ids, and a clean transaction that is rolled back
create or replace function pg_temp.id(p text) returns uuid language sql immutable as $$ select md5('sahab:' || p)::uuid $$;
create or replace function pg_temp.ag() returns uuid language sql immutable as $$ select md5('sahab:agency')::uuid $$;
create or replace function pg_temp.say(p_phone text, p_text text, p_ext text default null) returns jsonb language sql as $$
  select travel.intake(jsonb_build_object('provider', 'evolution', 'token', 'demo-whatsapp-token', 'external_key', 'sahab', 'thread_key', p_phone, 'reply_to', p_phone, 'name', 'Test Person', 'text', p_text, 'external_id', coalesce(p_ext, md5(random()::text)), 'identities', jsonb_build_array(jsonb_build_object('kind', 'phone', 'value', p_phone)))) $$;
-- a day in the high season with rooms on file
create or replace function pg_temp.fill(p_hotel text, p_room text, p_day date, p_nights int, p_left int) returns void language sql as $$
  update travel.allotments set total = p_left, sold = 0, stop_sale = false where product_id = pg_temp.id('h:' || p_hotel) and room_type_id = pg_temp.id('r:' || p_hotel || ':' || p_room) and day >= p_day and day < p_day + p_nights $$;
