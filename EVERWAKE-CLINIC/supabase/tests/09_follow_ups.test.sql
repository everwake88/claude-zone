-- The follow-up: only the doctor's day, one message, a time held for one patient, taken with one tap.
-- And the owner's numbers: what they add up to, and that nobody else can read them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(103);

create schema t;
grant usage on schema t to authenticated;
create table t.v (k text primary key, v text);
grant select on t.v to authenticated;
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.v where k = p $$;

-- Somewhere it is two in the afternoon, whenever this runs: nobody is reminded at night.
insert into public.clinics (slug, name, timezone, settings)
  select v.slug, v.slug, (select name from pg_timezone_names where name ~ '^Etc/GMT[+-]\d+$'
      and extract(hour from now() at time zone name) = 14 order by name limit 1), '{"booking_lead_minutes": 0}'
  from (values ('t-back'), ('t-else')) v(slug);
insert into t.v select slug, id::text from public.clinics where slug in ('t-back', 't-else');
insert into public.specialties (clinic_id, slug, name) select id, 'heart', 'قلب' from public.clinics where slug in ('t-back', 't-else');
insert into public.doctors (clinic_id, specialty_id, name, title, fee, follow_up_fee)
  select s.clinic_id, s.id, n, 'استشاري', 300, case n when 'one' then 50 end from public.specialties s, unnest(array['one', 'two']) n where s.clinic_id = t.id('t-back');
insert into t.v select 'd_' || name, id::text from public.doctors where clinic_id = t.id('t-back');

create function t.person(p_key text, p_clinic text, p_role public.staff_role, p_doctor uuid default null) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.id(p_clinic), p_role, p_key, null, p_doctor);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 't-back', 'owner'), t.person('secretary', 't-back', 'secretary'), t.person('labdoc', 't-back', 'lab_doctor'),
  t.person('doc1', 't-back', 'doctor', t.id('d_one')), t.person('doc2', 't-back', 'doctor', t.id('d_two')), t.person('stranger', 't-else', 'owner');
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

create function t.today() returns date language sql stable as $$ select (now() at time zone (select timezone from public.clinics where id = t.id('t-back')))::date $$;
create function t.at(p_in int, p_time text) returns timestamptz language sql stable as $$
  select (t.today() + p_in + p_time::time) at time zone (select timezone from public.clinics where id = t.id('t-back')) $$;
create function t.clock(p timestamptz) returns text language sql stable as $$
  select to_char(p at time zone (select timezone from public.clinics where id = t.id('t-back')), 'HH24:MI') $$;
-- Both doctors work from five to six, every day, twenty minutes each: three patients.
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select t.id('t-back'), d::uuid, w, '17:00', '18:00', 20 from unnest(array[t.g('d_one'), t.g('d_two')]) d, generate_series(0, 6) w;

-- A patient who was seen p_ago days ago, at p_time, and whose report is still a draft.
create function t.seen(p_key text, p_n int, p_doctor text, p_time text default '17:20', p_ago int default 3) returns uuid language plpgsql as $$
declare v_patient uuid; v_app uuid; v_visit uuid;
begin
  insert into public.patients (clinic_id, name, name_key, phone, consent_at)
    values (t.id('t-back'), 'مريض ' || p_key, private.name_key('مريض ' || p_key), '+2010100000' || lpad(p_n::text, 2, '0'), now()) returning id into v_patient;
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, source, fee)
    values (t.id('t-back'), t.id(p_doctor), v_patient, t.at(-p_ago, p_time) + make_interval(secs => p_n), t.at(-p_ago, p_time) + make_interval(secs => p_n + 1), 'done', 'qr', 300) returning id into v_app;
  insert into public.visits (clinic_id, appointment_id, doctor_id, patient_id, started_at, ended_at, report)
    values (t.id('t-back'), v_app, t.id(p_doctor), v_patient, t.at(-p_ago, p_time), t.at(-p_ago, p_time), '{}') returning id into v_visit;
  insert into t.v values (p_key, v_visit::text), (p_key || '.patient', v_patient::text);
  return v_visit;
end $$;
-- As the app does it: the treating doctor's own account, straight into the visit.
create function t.save(p_key text, p_date date) returns void language sql as $$
  update public.visits set report_status = 'saved', saved_at = now(), follow_up_date = p_date where id = t.id(p_key) $$;
create function t.settle() returns void language sql as $$
  update public.follow_ups set set_at = now() - interval '1 hour' where set_at = now() $$;
create function t.due() returns setof jsonb language sql as $$
  select m from jsonb_array_elements(public.due_messages()) m where m ->> 'type' like 'follow_up%' and m #>> '{clinic,id}' = t.g('t-back') $$;
create function t.log(m jsonb) returns void language sql as $$
  insert into public.notifications (clinic_id, type, template, recipient, body, dedupe_key, status)
    values (t.id('t-back'), m ->> 'type', m ->> 'type', m ->> 'phone', 'نص', m ->> 'key', 'sent') $$;
create function t.f(p_key text) returns public.follow_ups language sql stable as $$ select f from public.follow_ups f where visit_id = t.id(p_key) $$;
grant execute on all functions in schema t to authenticated;

-- ------------------------------------------------ the doctor's day
select t.seen('a', 1, 'd_one'), t.seen('b', 2, 'd_one'), t.seen('c', 3, 'd_two');
select t.as('doc1');
update public.visits set follow_up_date = t.today() + 2 where id = t.id('a');
select t.server();
select is((select count(*)::int from public.follow_ups where visit_id = t.id('a')), 0, 'a day in a draft is not a follow-up yet');
select t.as('doc1');
select lives_ok($$select t.save('a', t.today() + 2)$$, 'the doctor saves the report with a day');
select t.server();
select is((t.f('a')).date, t.today() + 2, 'and it is the doctor''s day exactly');
select is(char_length((t.f('a')).token), 24, 'with a private link');
select is((t.f('a')).slot_at, null, 'no time is chosen yet');
select is((select count(*)::int from t.due()), 0, 'nobody is messaged in the minute it is saved: the doctor may correct it');
select t.settle();
select t.as('doc1');
update public.visits set report = '{"plan": []}' where id = t.id('a');
select t.save('a', t.today() + 2);
select t.server();
select ok((t.f('a')).set_at < now(), 'saved again with the same day, it is the same follow-up');
select t.as('doc1');
select t.save('a', t.today() + 9);
select t.server();
select is(((t.f('a')).date, (t.f('a')).set_at)::text, (t.today() + 9, now())::text, 'another day replaces the first');
select t.settle();
select is((select count(*)::int from t.due()), 0, 'nine days ahead is too early to remind');
select t.as('doc1');
select t.save('a', null);
select t.server();
select is((t.f('a')).date, null, 'taken back');
select is((select count(*)::int from t.due()), 0, 'and nobody is reminded of it');
select t.as('doc1');
select t.save('b', null);
select t.server();
select is((select count(*)::int from public.follow_ups where visit_id = t.id('b')), 0, 'a visit without a follow-up leaves nothing');

-- ------------------------------------------------ the reminder
select t.as('doc1');
select t.save('a', t.today() + 2), t.save('b', t.today() + 2);
select t.server();
select t.settle();
update public.clinics set settings = settings || '{"follow_up_days": 0}' where id = t.id('t-back');
select is((select count(*)::int from t.due()), 0, 'a clinic can turn the reminder off');
update public.clinics set settings = settings || '{"follow_up_days": 1}' where id = t.id('t-back');
select is((select count(*)::int from t.due()), 0, 'or have it closer to the day');
update public.clinics set settings = settings - 'follow_up_days', timezone = (select name from pg_timezone_names
  where name ~ '^Etc/GMT[+-]\d+$' and extract(hour from now() at time zone name) = 3 order by name limit 1) where id = t.id('t-back');
select is((select count(*)::int from t.due()), 0, 'nobody is messaged at three in the morning');
update public.clinics set timezone = (select timezone from public.clinics where id = t.id('t-else')) where id = t.id('t-back');

create table t.first as select m from t.due() m;
create table t.again as select m from t.due() m;
select is((select count(*)::int from t.first), 2, 'two days before, both are due');
select is((select string_agg(m ->> 'type', ',') from t.first), 'follow_up_reminder,follow_up_reminder', 'each with a time');
select is((select string_agg(t.clock((m ->> 'starts_at')::timestamptz), ',' order by m ->> 'patient') from t.first), '17:20,17:40',
  'the hour they came at last, and the nearest free one for the second');
select is((select bool_and((m ->> 'date')::date = t.today() + 2 and ((m ->> 'starts_at')::timestamptz at time zone (m #>> '{clinic,timezone}'))::date = t.today() + 2) from t.first),
  true, 'on the doctor''s day and no other');
select results_eq('select m from t.first order by 1', 'select m from t.again order by 1', 'asked twice, the same times to the same people');
select is((select count(*)::int from t.first where m ? 'visit_id' or m ? 'report' or m ->> 'fee' is not null), 0, 'nothing medical and no price travels with it');
select ok((t.f('a')).held_until > now() + interval '22 hours' and (t.f('a')).held_until <= now() + interval '1 day', 'the time is held for about a day');
select is(public.book_appointment('t-back', t.id('d_one'), t.at(2, '17:20'), 'حد تاني خالص', '+201055555555', 30, null, true, 'web', gen_random_uuid(), null) ->> 'code',
  'slot_taken', 'nobody else can book a held time');
select is((select x ->> 'free' from jsonb_array_elements(public.booking_day('t-back', 'heart', t.today() + 2) -> 'doctors') d, jsonb_array_elements(d -> 'slots') x
  where d ->> 'id' = t.g('d_one') and (x ->> 'at')::timestamptz = t.at(2, '17:20')), 'false', 'and it shows as taken');
select is((select x ->> 'free' from jsonb_array_elements(public.booking_day('t-back', 'heart', t.today() + 2, (t.f('a')).token) -> 'doctors') d, jsonb_array_elements(d -> 'slots') x
  where (x ->> 'at')::timestamptz = t.at(2, '17:20')), 'true', 'except to the patient it is held for');
select is(jsonb_array_length(public.booking_day('t-back', 'heart', null, (t.f('a')).token) -> 'doctors'), 1, 'who sees their own doctor only');
select is(public.booking_day('t-back', 'heart', t.today() + 2, (t.f('a')).token) #>> '{doctors,0,fee}', '50', 'at the price of a follow-up');
select is(public.booking_day('t-back', 'heart', t.today() + 12, (t.f('a')).token) #>> '{doctors,0,fee}', '300', 'which does not hold for ever');
select is(public.booking_slot('t-back', t.id('d_one'), t.at(2, '17:20'), (t.f('a')).token) #>> '{doctor,fee}', '50', 'and the form says the same');
select is(public.booking_slot('t-back', t.id('d_one'), t.at(2, '17:20')) #>> '{doctor,fee}', '300', 'as before without a follow-up');
select is(public.booking_slot('t-back', t.id('d_two'), t.at(2, '17:20'), (t.f('a')).token) #>> '{doctor,fee}', '300', 'another doctor''s price is their own');
select t.log(m) from t.first;
select is((select count(*)::int from t.due()), 0, 'one message, and no more');

-- ------------------------------------------------ one tap
select is(public.follow_up_by_token((t.f('a')).token) ->> 'state', 'open', 'the link knows it is waiting for an answer');
select is((public.follow_up_by_token((t.f('a')).token) #>> '{held,at}')::timestamptz, t.at(2, '17:20'), 'and which time is kept for them');
select is(public.follow_up_by_token('nothing-like-it') , null, 'and a made-up one opens nothing');
select is(public.book_follow_up('nothing-like-it', now(), true) ->> 'code', 'not_found', 'nor books anything');
select is(public.book_follow_up((t.f('a')).token, t.at(2, '17:40'), true) ->> 'code', 'changed', 'a tap books only the time its message named');
insert into t.v select 'a.booked', public.book_follow_up((t.f('a')).token, t.at(2, '17:20'), true)::text;
select is(t.g('a.booked')::jsonb ->> 'ok', 'true', 'one tap and it is booked');
select is((select type || ' ' || source || ' ' || status || ' ' || fee || ' ' || (starts_at = t.at(2, '17:20')) || ' ' || (patient_id = t.id('a.patient')) from public.appointments
  where id = (t.g('a.booked')::jsonb ->> 'id')::uuid), 'follow_up follow_up confirmed 50 true true', 'as a confirmed follow-up at its own price, for the same patient');
select is(public.booking_by_token(t.g('a.booked')::jsonb ->> 'token') ->> 'type', 'follow_up', 'the booking page can tell what it is');
select is(public.book_follow_up((t.f('a')).token, t.at(2, '17:20'), true) ->> 'id', t.g('a.booked')::jsonb ->> 'id', 'tapped twice, one booking');
select is(((t.f('a')).appointment_id::text, (t.f('a')).held_until)::text, (t.g('a.booked')::jsonb ->> 'id', null::timestamptz)::text, 'the time is theirs, no longer held');
select is(public.follow_up_by_token((t.f('a')).token) ->> 'state', 'booked', 'and the link says so');
select is(public.book_follow_up((t.f('a')).token, t.at(4, '17:20')) ->> 'code', 'already', 'a second time is a change of booking, not another one');

-- The hold runs out: the time is anyone's, and the button still works while it is free.
update public.follow_ups set held_until = now() - interval '1 minute' where visit_id = t.id('b');
select is(public.follow_up_by_token((t.f('b')).token) -> 'held', 'null'::jsonb, 'after the hold the page no longer promises the time');
select is(public.book_appointment('t-back', t.id('d_one'), t.at(2, '17:40'), 'حد تاني خالص', '+201055555555', 30, null, true, 'web', gen_random_uuid(), null) ->> 'ok',
  'true', 'someone else books it');
select is(public.book_follow_up((t.f('b')).token, t.at(2, '17:40'), true) ->> 'code', 'slot_taken', 'and a late tap is told so');
select is(public.book_follow_up((t.f('b')).token, t.at(2, '17:10')) ->> 'code', 'slot_unavailable', 'a time the doctor does not have is refused');
select is(public.book_follow_up((t.f('b')).token, t.at(40, '17:00')) ->> 'code', 'slot_unavailable', 'nor beyond the days open to booking');
select is(public.book_follow_up((t.f('b')).token, null) ->> 'code', 'slot_unavailable', 'nor no time at all');
select is(public.book_follow_up((t.f('b')).token, t.at(15, '17:40')) ->> 'ok', 'true', 'they choose any other day themselves');
select is((select fee from public.appointments where id = (t.f('b')).appointment_id), 300, 'past the two weeks it is an ordinary consultation');

-- ------------------------------------------------ no time that day, and those who need no reminder
select t.as('doc2');
select t.save('c', t.today() + 1);
select t.server();
select t.settle();
insert into public.schedule_exceptions (clinic_id, doctor_id, date, closed) values (t.id('t-back'), t.id('d_two'), t.today() + 1, true);
create table t.none as select m from t.due() m;
select is((select (m ->> 'type') || ' ' || coalesce(m ->> 'starts_at', 'no time') || ' ' || (m ->> 'date') from t.none), 'follow_up_open no time ' || (t.today() + 1),
  'the doctor is off that day: the patient is asked to choose, and no other day is proposed');
delete from public.schedule_exceptions where clinic_id = t.id('t-back');
select is((select count(*)::int from private.doctor_slots(t.id('d_two'), t.today() + 1, t.today() + 7) where not free), 0, 'and nothing of the doctor''s is held for nobody');
insert into public.slot_openings (clinic_id, doctor_id, starts_at) select t.id('t-back'), t.id('d_two'), t.at(1, x) from unnest(array['17:00', '17:20']) x;
select is(t.clock((select starts_at from private.follow_up_slot(t.f('c')))), '17:40', 'a time being offered to the waiting list is left to it');
delete from public.slot_openings where clinic_id = t.id('t-back');
insert into t.v select 'own', public.book_appointment('t-back', t.id('d_two'), t.at(5, '17:00'), 'مريض c', '+201010000003', 40, null, true, 'web', gen_random_uuid(), null)::text;
select is((select count(*)::int from t.due()), 0, 'someone who already booked with that doctor is not reminded');
select is(public.book_follow_up((t.f('c')).token, (t.f('c')).slot_at, true) ->> 'id', t.g('own')::jsonb ->> 'id', 'and if they tap an older message it is that booking');
select is((select status::text from public.appointments where id = (t.g('own')::jsonb ->> 'id')::uuid), 'confirmed', 'which is now confirmed');
update public.appointments set doctor_id = t.id('d_one') where id = (t.g('own')::jsonb ->> 'id')::uuid;
select is((select count(*)::int from t.due()), 1, 'a booking with another doctor is not this follow-up');
select t.as('doc2');
select t.save('c', null);
select t.server();
select is(public.book_follow_up((t.f('c')).token, t.at(3, '17:00')) ->> 'code', 'closed', 'a follow-up the doctor took back cannot be booked');
select is(public.follow_up_by_token((t.f('c')).token) ->> 'state', 'closed', 'and its link says so');

-- ------------------------------------------------ the assistant
select t.seen('chat', 4, 'd_two');
select t.as('doc2');
select t.save('chat', t.today() + 6);
select t.server();
insert into public.conversations (clinic_id, channel, external_thread_id, phone, name) values (t.id('t-back'), 'whatsapp', '201010000004', '+201010000004', 'م');
select is((select private.chat_follow_ups(v) #>> '{0,date}' from public.conversations v where v.external_thread_id = '201010000004' and v.clinic_id = t.id('t-back')), (t.today() + 6)::text,
  'the assistant knows the day the doctor set');
insert into public.conversations (clinic_id, channel, external_thread_id, phone, name) values (t.id('t-back'), 'instagram', 'ig-4', '+201010000004', 'م');
select is((select private.chat_follow_ups(v) from public.conversations v where v.external_thread_id = 'ig-4' and v.clinic_id = t.id('t-back')), '[]'::jsonb,
  'but not on a channel where anyone could give that number');

-- ------------------------------------------------ who may see and do what
select t.as('doc1');
select is((select count(visit_id)::int from public.follow_ups), 2, 'a doctor follows their own patients');
select throws_ok('select token from public.follow_ups', '42501', null, 'without the patients'' private links');
select throws_ok($$update public.follow_ups set date = current_date$$, '42501', null, 'the day changes in the report and nowhere else');
select throws_ok($$select public.book_follow_up('x', now())$$, '42501', null, 'booking by link is the server''s');
select is(public.owner_dashboard(7), null, 'a doctor has no owner''s numbers');
select is(public.save_prices('[]', 14) ->> 'code', 'not_allowed', 'nor a say in prices');
select t.as('doc2');
select is((select count(visit_id)::int from public.follow_ups where doctor_id = t.id('d_one')), 0, 'nor sees another doctor''s follow-ups');
select t.as('secretary');
select is((select count(visit_id)::int from public.follow_ups), 0, 'the secretary sees bookings, not what a doctor wrote');
select is(public.owner_dashboard(7), null, 'and not the owner''s numbers');
select is(public.save_prices('[]', 14) ->> 'code', 'not_allowed', 'nor changes prices');
select t.as('labdoc');
select is((select count(visit_id)::int from public.follow_ups), 0, 'the lab does not see them');
select is(public.owner_dashboard(7), null, 'nor the numbers');
select t.as('owner');
select is((select count(visit_id)::int from public.follow_ups), 0, 'nor does the owner');
set local role anon;
select throws_ok('select public.owner_dashboard(7)', '42501', null, 'the numbers are not public');
select throws_ok($$select public.follow_up_by_token('x')$$, '42501', null, 'nor are follow-ups');
reset role;
select set_config('request.jwt.claims', '', true);

-- ------------------------------------------------ settings and prices
select t.as('owner');
select is(public.save_message_settings(24, 2, '08:00', true, 3) ->> 'ok', 'true', 'the owner chooses how long before');
select is(public.save_message_settings(24, 2, '08:00', true, 5) ->> 'code', 'invalid', 'among the choices given');
select is(public.save_message_settings(24, 2, '08:00') ->> 'ok', 'true', 'and what is left out is left alone');
select is((select settings ->> 'follow_up_days' from public.clinics where id = t.id('t-back')), '3', 'as it was');
select is(public.save_prices(jsonb_build_array(jsonb_build_object('doctor', t.g('d_one'), 'fee', 350, 'follow_up', 0),
  jsonb_build_object('doctor', t.g('d_two'), 'fee', 400, 'follow_up', null)), 30) ->> 'ok', 'true', 'prices are saved together');
select is((select string_agg(fee || '/' || coalesce(follow_up_fee::text, '-'), ' ' order by name) from public.doctors where clinic_id = t.id('t-back')), '350/0 400/-', 'free is not the same as unset');
select is(public.save_prices(jsonb_build_array(jsonb_build_object('doctor', t.g('d_one'), 'fee', -5, 'follow_up', 0)), 30) ->> 'code', 'invalid', 'a price below nothing is refused');
select is(public.save_prices(jsonb_build_array(jsonb_build_object('doctor', t.g('d_one'), 'follow_up', 0)), 30) ->> 'code', 'invalid', 'so is no price');
select is(public.save_prices('[]', 21) ->> 'code', 'invalid', 'and a stretch that is not offered');
select t.as('stranger');
select is(public.save_prices(jsonb_build_array(jsonb_build_object('doctor', t.g('d_one'), 'fee', 1, 'follow_up', 0)), 30) ->> 'code', 'invalid', 'another clinic''s owner cannot reach them');
select is(public.owner_dashboard(7) #>> '{now,bookings}', '0', 'and sees their own numbers only');
select t.server();

-- ------------------------------------------------ the owner's numbers
delete from public.follow_ups where clinic_id = t.id('t-back');
delete from public.visits where clinic_id = t.id('t-back');
delete from public.appointment_tokens where clinic_id = t.id('t-back');
delete from public.appointments where clinic_id = t.id('t-back');
create function t.app(p_doctor text, p_in int, p_time text, p_status text, p_source text, p_fee int) returns uuid language sql as $$
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, source, fee)
    values (t.id('t-back'), t.id(p_doctor), t.id('a.patient'), t.at(p_in, p_time), t.at(p_in, p_time) + interval '20 minutes', p_status::public.appointment_status, p_source::public.booking_source, p_fee) returning id $$;
select t.app('d_one', 0, '10:00', 'done', 'qr', 300), t.app('d_one', 0, '11:00', 'no_show', 'instagram', 300), t.app('d_one', 0, '17:00', 'booked', 'qr', 300),
  t.app('d_two', 0, '10:00', 'done', 'agent', 400), t.app('d_two', 0, '12:00', 'cancelled', 'qr', 400), t.app('d_two', 0, '13:40', 'arrived', 'desk', 400);
select t.app('d_one', -3, '10:00', 'done', 'qr', 300), t.app('d_one', -3, '11:00', 'done', 'follow_up', 0), t.app('d_one', -3, '12:00', 'confirmed', 'qr', 300);
-- Arrived four days ago and nobody ever closed it: seen, and paid.
select t.app('d_two', -4, '10:00', 'arrived', 'qr', 400);
-- The week before: the same hour seven days ago is where the comparison stops.
select t.app('d_one', -7, '10:00', 'done', 'qr', 200), t.app('d_one', -7, '20:00', 'done', 'qr', 999), t.app('d_two', -9, '10:00', 'no_show', 'qr', 400);
select t.app('d_one', -40, '10:00', 'done', 'qr', 5000), t.app('d_one', 1, '10:00', 'booked', 'qr', 300);

insert into public.visits (clinic_id, appointment_id, doctor_id, patient_id)
  select clinic_id, id, doctor_id, patient_id from public.appointments where clinic_id = t.id('t-back') and doctor_id = t.id('d_one') and starts_at = t.at(0, '10:00');
insert into public.lab_tests (clinic_id, code, name, price, turnaround_hours, active) values (t.id('t-back'), 'CBC', 'صورة دم', 150, 4, true), (t.id('t-back'), 'FBS', 'سكر', 60, 4, true);
insert into public.lab_orders (clinic_id, visit_id, patient_id, ordering_doctor_id) select clinic_id, id, patient_id, doctor_id from public.visits where clinic_id = t.id('t-back');
insert into public.lab_order_items (clinic_id, order_id, test_id, collected_at, expected_at)
  select o.clinic_id, o.id, x.id, now() - interval '3 hours', now() - case x.code when 'CBC' then interval '2 hours' else interval '-1 hour' end
  from public.lab_orders o, public.lab_tests x where o.clinic_id = t.id('t-back') and x.clinic_id = o.clinic_id;
insert into public.lab_results (item_id, clinic_id, approved_by, approved_at)
  select i.id, i.clinic_id, t.id('labdoc'), now() - case when i.expected_at < now() then interval '1 hour' else interval '30 minutes' end from public.lab_order_items i where i.clinic_id = t.id('t-back');

select t.as('owner');
create temp table n as select public.owner_dashboard(1) as day, public.owner_dashboard(7) as week, public.owner_dashboard(30) as month;
select is((select (day -> 'now') - 'unmarked_day' from n), jsonb_build_object('bookings', 5, 'cancelled', 1, 'came', 3, 'missed', 1, 'unmarked', 0, 'consultations', 700,
  'lab', 210, 'results', 2, 'lab_minutes', 135, 'lab_late', 1), 'today adds up');
select is((select day -> 'before' from n), 'null'::jsonb, 'and is not compared: it is not over');
select is((select (week -> 'now') - 'unmarked_day' from n), jsonb_build_object('bookings', 9, 'cancelled', 1, 'came', 6, 'missed', 1, 'unmarked', 1, 'consultations', 1400,
  'lab', 210, 'results', 2, 'lab_minutes', 135, 'lab_late', 1), 'so does the week, with one booking nobody marked');
select is((select week #>> '{now,unmarked_day}' from n), (t.at(-3, '12:00') at time zone 'Africa/Cairo')::date::text, 'and the day to look at');
select is((select week #>> '{before,consultations}' || ' ' || (week #>> '{before,came}') || ' ' || (week #>> '{before,missed}') || ' ' || (week #>> '{before,bookings}') from n),
  '200 1 1 3', 'the week before is counted up to the same hour');
select is((select month #>> '{now,consultations}' from n), '2599', 'the month holds both weeks and nothing older');
select is((select string_agg((d ->> 'name') || ' ' || (d ->> 'bookings') || ' ' || (d ->> 'came') || ' ' || (d ->> 'missed') || ' ' || (d ->> 'revenue'), ', ')
  from n, jsonb_array_elements(week -> 'doctors') d), 'one 6 3 1 600, two 3 3 0 800', 'each doctor, busiest first');
select is((select string_agg((d ->> 'source') || ' ' || (d ->> 'bookings'), ', ') from n, jsonb_array_elements(week -> 'sources') d),
  'qr 5, instagram 1, agent 1, desk 1, follow_up 1', 'where bookings came from');
select is((select jsonb_array_length(week -> 'daily') || ' ' || (week #>> '{daily,3,bookings}') || ' ' || (week #>> '{daily,4,bookings}') || ' ' || (week #>> '{daily,6,missed}') from n), '7 3 0 1', 'day by day, empty days included');
select is((select day -> 'daily' from n), 'null'::jsonb, 'one day has no days');
select is((select (week ->> 'samples') from n), 'false', 'no made-up patients here');
select is(public.owner_dashboard(5), null, 'only the periods the page offers');
select is((select count(*)::int from n where week::text like '%مريض%' or week::text like '%صورة دم%' or week::text ~ '\+20'), 0, 'no patient, number or test is named');
select t.server();
update public.patients set is_demo = true where id = t.id('a.patient');
select t.as('owner');
select is(public.owner_dashboard(1) ->> 'samples', 'true', 'and when there are, the page can say so');
select t.server();

select * from finish();
rollback;
