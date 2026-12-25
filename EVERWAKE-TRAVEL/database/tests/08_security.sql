begin; \i tests/_setup.sql
insert into travel.agencies (id, slug, name) values ('00000000-0000-0000-0000-0000000000aa', 'other', 'Other agency');
insert into travel.customers (agency_id, name) values ('00000000-0000-0000-0000-0000000000aa', 'Not yours');
insert into travel.users (id, username, password_hash) values ('00000000-0000-0000-0000-0000000000ab', 'stranger', 'secret-hash'); insert into travel.agency_members (agency_id, user_id) values ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-0000000000ab');
create temp table tok as select (select token from travel.quotes where status = 'viewed' limit 1) as q, (select token from travel.bookings where status = 'confirmed' limit 1) as t; grant select on tok to travel_app;
-- every table that belongs to an agency is behind the wall
do $$ begin assert not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' where n.nspname = 'travel' and c.relkind = 'r' and not c.relrowsecurity), 'a table without a policy'; end $$;
set local role travel_app;
do $$ declare n int; begin
  -- no agency: nothing at all, except through a link's own function
  assert (select count(*) from travel.customers) = 0 and (select count(*) from travel.bookings) = 0 and (select count(*) from travel.files) = 0, 'nobody';
  assert (select travel.quote_view(q) ->> 'number' from tok) is not null and (select travel.trip_view(t) ->> 'number' from tok) is not null, 'a link opens its own page';
end $$;
select set_config('travel.agency_id', md5('sahab:agency')::uuid::text, true) \g /dev/null
do $$ declare n int; begin
  assert (select count(*) from travel.customers) > 30 and not exists (select 1 from travel.customers where name = 'Not yours'), 'its own';
  assert (select count(*) from travel.agencies) = 1 and (select count(*) from travel.users) = 5, 'its own team';
  update travel.customers set name = 'x' where agency_id = '00000000-0000-0000-0000-0000000000aa'; get diagnostics n = row_count; assert n = 0, 'cannot change another''s';
  begin insert into travel.customers (agency_id, name) values ('00000000-0000-0000-0000-0000000000aa', 'planted'); assert false, 'planted a row'; exception when insufficient_privilege then null; end;
  begin perform password_hash from travel.users; assert false, 'read password hashes'; exception when insufficient_privilege then null; end;
  begin perform engine_secret from travel.platform; assert false, 'read the engine secret'; exception when insufficient_privilege then null; end;
  -- the functions work inside the wall
  assert (travel.overview(md5('sahab:agency')::uuid) ->> 'month_sales')::numeric >= 0 and travel.link('/x') like 'http%', 'functions';
end $$;
reset role; rollback;
