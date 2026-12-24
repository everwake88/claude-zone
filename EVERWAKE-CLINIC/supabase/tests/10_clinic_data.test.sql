-- A clinic's data from one file: all of it or none, only the owner's own clinic, nothing with a history lost.
begin;
create extension if not exists pgtap with schema extensions;
select plan(41);

create schema t;
grant usage on schema t to authenticated;
create table t.v (k text primary key, v text);
grant select on t.v to authenticated;
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.v where k = p $$;
insert into public.clinics (slug, name, settings) values ('t-file', 'قديم', '{"booking_lead_minutes": 0, "reminder_hours": [24, 2]}'), ('t-else', 'تاني', '{}');
insert into t.v select slug, id::text from public.clinics where slug in ('t-file', 't-else');
insert into public.specialties (clinic_id, slug, name) select id, 'heart', 'قلب' from public.clinics where slug in ('t-file', 't-else');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select s.clinic_id, s.id, n, 'استشاري', 300 from public.specialties s, unnest(array['one', 'two']) n where s.clinic_id = t.id('t-file')
  union all select s.clinic_id, s.id, 'theirs', 'استشاري', 300 from public.specialties s where s.clinic_id = t.id('t-else');
insert into t.v select 'd_' || name, id::text from public.doctors where clinic_id in (t.id('t-file'), t.id('t-else'));
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select t.id('t-file'), d::uuid, w, '17:00', '18:00', 20 from unnest(array[t.g('d_one'), t.g('d_two')]) d, generate_series(0, 6) w;
insert into public.services (clinic_id, name, price) values (t.id('t-file'), 'رسم قلب', 100), (t.id('t-file'), 'إيكو', 500);
insert into public.lab_tests (clinic_id, code, name, price, turnaround_hours) values (t.id('t-file'), 'CBC', 'صورة دم', 100, 4), (t.id('t-file'), 'OLD', 'قديم', 100, 4);
insert into public.faqs (clinic_id, question, answer) values (t.id('t-file'), 'بتفتحوا إمتى؟', 'الساعة خمسة');

create function t.person(p_key text, p_clinic text, p_role public.staff_role) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.id(p_clinic), p_role, p_key, null, null);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 't-file', 'owner'), t.person('secretary', 't-file', 'secretary');
create function t.as(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.g(p_key), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function t.server() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
-- A doctor in the file, by default as they are now.
create function t.doctor(p_key text, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('id', t.g('d_' || p_key), 'specialty', 'heart', 'name', p_key, 'title', 'استشاري', 'bio', '', 'fee', 300, 'follow_up_fee', null, 'active', true) || p $$;
create function t.hours(p_doctor text, p_from text, p_to text, p_day int default null) returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object('doctor', p_doctor, 'weekday', w, 'from', p_from, 'to', p_to, 'slot', 30)) from generate_series(0, 6) w where p_day is null or w = p_day $$;
grant usage on schema t to anon;
grant execute on all functions in schema t to authenticated, anon;

-- One booking in three days with each doctor at 17:20, inside today's hours.
insert into public.patients (clinic_id, name, name_key, phone, consent_at) values (t.id('t-file'), 'مريض', 'مريض', '+201000000001', now());
insert into public.appointments (clinic_id, patient_id, doctor_id, starts_at, ends_at, status, source, fee)
  select t.id('t-file'), (select id from public.patients where clinic_id = t.id('t-file')), d::uuid, at, at + interval '20 minutes', 'booked', 'web', 300
  from unnest(array[t.g('d_one'), t.g('d_two')]) d, (select (current_date + 3 + time '17:20') at time zone 'Africa/Cairo') x(at);

-- ---------------------------------------------------------------- who
select t.as('secretary');
select is(public.clinic_data(), null, 'a secretary cannot take the file out');
select is(public.import_clinic('{}', true) ->> 'code', 'not_allowed', 'nor put one in');
select t.server();
set local role anon;
select throws_ok('select public.clinic_data()', '42501', null, 'a visitor cannot call it');
select throws_ok('select public.import_clinic(''{}'', true)', '42501', null, 'nor the import');
select t.server();

-- ---------------------------------------------------------------- what goes out
select t.as('owner');
select is(public.clinic_data() -> 'clinic', '{"name": "قديم", "about": null, "address": null, "map_url": null, "phone": null, "days": 21}'::jsonb, 'the clinic as it is');
select is(jsonb_array_length(public.clinic_data() -> 'doctors'), 2, 'its own doctors and nobody else''s');
select is(public.clinic_data() -> 'hours' -> 0 ->> 'from', '17:00', 'hours are plain times');
select is((public.clinic_data() -> 'hours' -> 0 ->> 'weekday')::int, 6, 'and the week starts on Saturday');

-- ---------------------------------------------------------------- a try changes nothing
select is(public.import_clinic(jsonb_build_object('clinic', '{"name": "جديد", "about": null, "address": "طنطا", "map_url": null, "phone": "040", "days": 30}'::jsonb), false), '{"ok": true, "calls": []}'::jsonb, 'a try says it would work');
select is(public.clinic_data() #>> '{clinic,name}', 'قديم', 'and nothing has changed');
select is(public.import_clinic(jsonb_build_object('hours', t.hours(t.g('d_one'), '10:00', '14:00'), 'hours_for', jsonb_build_array(t.g('d_one'))), false) -> 'calls',
  '[{"doctor": "one", "n": 1}]'::jsonb, 'a try counts the bookings left outside the new hours');
select is((select count(*)::int from public.doctor_schedules where doctor_id = t.id('d_one') and start_time = '17:00'), 7, 'and leaves the hours alone');

-- ---------------------------------------------------------------- saving
select is(public.import_clinic(jsonb_build_object('clinic', '{"name": " جديد ", "about": null, "address": "طنطا", "map_url": null, "phone": "040", "days": 30}'::jsonb), true) ->> 'ok', 'true', 'the clinic is saved');
select is((select jsonb_build_array(name, address, settings) from public.clinics where slug = 't-file'),
  '["جديد", "طنطا", {"booking_lead_minutes": 0, "reminder_hours": [24, 2], "booking_days_ahead": 30}]'::jsonb, 'and its other settings are kept');
select is(public.import_clinic(jsonb_build_object(
  'specialties', '[{"slug": "kids", "name": "أطفال", "keywords": ["كحة", "سخونية"]}, {"slug": "heart", "name": "القلب", "keywords": []}]'::jsonb,
  'doctors', jsonb_build_array(t.doctor('one', '{"name": "الأول", "fee": 350, "follow_up_fee": 0}'),
    jsonb_build_object('id', '11111111-1111-4111-8111-111111111111', 'specialty', 'kids', 'name', 'new', 'title', 'أخصائي', 'bio', null, 'fee', 200, 'follow_up_fee', null, 'active', true)),
  'hours', t.hours('11111111-1111-4111-8111-111111111111', '18:00', '24:00', 6) || t.hours(t.g('d_one'), '17:00', '21:00', null),
  'hours_for', jsonb_build_array(t.g('d_one'), '11111111-1111-4111-8111-111111111111')), true), '{"ok": true, "calls": []}'::jsonb, 'specialties, doctors and hours together');
select is((select name || fee || follow_up_fee || sort from public.doctors where id = t.id('d_one')), 'الأول35001', 'the same doctor under a new name');
select is((select name || fee || sort from public.doctors where id = '11111111-1111-4111-8111-111111111111'), 'new2002', 'and a new one beside them');
select is((select active from public.doctors where id = t.id('d_two')), true, 'a doctor missing from the file stays');
select is((select count(*)::int from public.doctor_schedules where doctor_id = t.id('d_two')), 7, 'with their hours');
select is((select count(*)::int from public.doctor_schedules where doctor_id = t.id('d_one') and end_time = '21:00'), 7, 'listed doctors get the file''s hours');
select is((select name || sort from public.specialties where clinic_id = t.id('t-file') and slug = 'heart'), 'القلب2', 'a specialty is known by its link');
select ok(public.clinic_data() -> 'hours' @> jsonb_build_array(jsonb_build_object('doctor', t.g('d_one'), 'weekday', 5, 'from', '17:00', 'to', '21:00', 'slot', 30)), 'what went in comes out');
select ok(public.clinic_data() -> 'hours' @> '[{"weekday": 6, "from": "18:00", "to": "24:00", "slot": 30}]', 'midnight too');

select is(public.import_clinic(jsonb_build_object('doctors', jsonb_build_array(t.doctor('one', '{"active": false}'))), false) -> 'calls', '[{"doctor": "one", "n": 1}]'::jsonb, 'hiding a doctor names the patients to call');

select is(public.import_clinic('{"services": [{"name": "رسم قلب", "description": "في نفس اليوم", "price": 150}], "faqs": [],
  "tests": [{"code": "CBC", "name": "صورة دم كاملة", "price": 120, "prep": null, "hours": 6, "sensitive": false, "active": true, "fields": [{"label": "Hb", "unit": "g/dL", "range": "12-17"}]},
            {"code": "HIV", "name": "نقص المناعة", "price": 300, "prep": null, "hours": 24, "sensitive": true, "active": true, "fields": []}]}', true) ->> 'ok', 'true', 'services, questions and tests');
select is((select string_agg(name || price || active, ' ' order by price) from public.services where clinic_id = t.id('t-file')), 'رسم قلب150true إيكو500false', 'a service taken out is put away, not deleted');
select is((select count(*)::int from public.faqs where clinic_id = t.id('t-file') and not active), 1, 'and a question');
select is((select string_agg(code || price || active || sensitive, ' ' order by code) from public.lab_tests where clinic_id = t.id('t-file')), 'CBC120truefalse HIV300truetrue OLD100truefalse', 'a test missing from the file stays');

-- ---------------------------------------------------------------- all or nothing
select is(public.import_clinic(jsonb_build_object('clinic', '{"name": "نص", "days": 21}'::jsonb, 'doctors', jsonb_build_array(t.doctor('one', '{"specialty": "bones"}'))), true) ->> 'code', 'invalid', 'a specialty that is not there');
select is((select name from public.clinics where slug = 't-file'), 'جديد', 'undoes what came before it');
select is(public.import_clinic(jsonb_build_object('doctors', jsonb_build_array(t.doctor('theirs'))), true) ->> 'code', 'invalid', 'another clinic''s doctor cannot be changed');
select is(public.import_clinic(jsonb_build_object('hours', t.hours(t.g('d_theirs'), '10:00', '12:00'), 'hours_for', jsonb_build_array(t.g('d_theirs'))), true) ->> 'code', 'invalid', 'nor given hours here');
select is(public.import_clinic(jsonb_build_object('hours', t.hours(t.g('d_one'), '10:00', '12:00', 1) || t.hours(t.g('d_one'), '11:00', '13:00', 1), 'hours_for', jsonb_build_array(t.g('d_one'))), true) ->> 'code', 'invalid', 'nobody is in two places at once');
select is(public.import_clinic(jsonb_build_object('hours', t.hours(t.g('d_two'), '10:00', '12:00'), 'hours_for', jsonb_build_array(t.g('d_one'))), true) ->> 'code', 'invalid', 'hours for someone who is not being changed');
select is(public.import_clinic('{"tests": [{"code": "X", "name": "x", "price": -1, "hours": 1}]}', true) ->> 'code', 'invalid', 'what a table refuses is refused');
select is(public.import_clinic('{"tests": [{"code": "X", "name": "xx", "price": "كتير", "hours": 1}]}', true) ->> 'code', 'invalid', 'and what is not a number');
select is(public.import_clinic('{"clinic": {"name": "x", "days": 400}}', true) ->> 'code', 'invalid', 'nobody books a year ahead');
select is(public.import_clinic('[]', true) ->> 'code', 'invalid', 'and what is not a file');
select t.server();
select is((select count(*)::int from public.doctors where clinic_id = t.id('t-else') and name = 'theirs'), 1, 'the other clinic is as it was');
select is((select count(*)::int from public.appointments where clinic_id = t.id('t-file') and status = 'booked'), 2, 'and no booking was touched');
select is((select public from storage.buckets where id = 'clinic-media'), true, 'logos and photos can be seen by anyone');

select * from finish();
rollback;
