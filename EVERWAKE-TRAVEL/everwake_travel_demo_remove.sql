-- Everwake Travel · takes the demo agency "Sahab Travel" out again, with everything in it. Other agencies are not touched.
drop trigger if exists demo_keeps_quiet on travel.outbox;
drop function if exists travel.demo_keeps_quiet();
-- the clock's notes about what it already reminded
delete from travel.clock_log l using (select id from travel.agencies where id = md5('sahab:agency')::uuid union all select id from travel.bookings where agency_id = md5('sahab:agency')::uuid union all select id from travel.booking_items where agency_id = md5('sahab:agency')::uuid union all select id from travel.quotes where agency_id = md5('sahab:agency')::uuid) x where l.key like '%' || x.id || '%';
delete from travel.agencies where id = md5('sahab:agency')::uuid;
delete from travel.users where id in (select md5('sahab:u' || n)::uuid from generate_series(1, 5) n);
select 'Sahab Travel is gone' as result, (select count(*) from travel.agencies) as agencies_left;
