-- Days off: who may enter them, what they close, and that nobody booked on such a day is left
-- thinking they still have their time.
begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

create schema t;
grant usage on schema t to authenticated;
create table t.v (k text primary key, v text);
grant select on t.v to authenticated;
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.v where k = p $$;

-- Somewhere it is two in the afternoon, whenever this runs: nobody is written to at night.
insert into public.clinics (slug, name, timezone, settings)
  select v.slug, v.slug, (select name from pg_timezone_names where name ~ '^Etc/GMT[+-]\d+$'
      and extract(hour from now() at time zone name) = 14 order by name limit 1), '{"booking_lead_minutes": 0}'
  from (values ('t-off'), ('t-else')) v(slug);
insert into t.v select slug, id::text from public.clinics where slug in ('t-off', 't-else');
insert into public.specialties (clinic_id, slug, name) select id, 'heart', 'قلب' from public.clinics where slug in ('t-off', 't-else');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select s.clinic_id, s.id, n, 'استشاري', 300 from public.specialties s, unnest(array['one', 'two']) n where s.clinic_id = t.id('t-off');
insert into public.doctors (clinic_id, specialty_id, name, title, fee) select clinic_id, id, 'far', 'استشاري', 1 from public.specialties where clinic_id = t.id('t-else');
insert into t.v select 'd_' || name, id::text from public.doctors where clinic_id in (t.id('t-off'), t.id('t-else'));

create function t.person(p_key text, p_clinic text, p_role public.staff_role, p_doctor uuid default null) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.id(p_clinic), p_role, p_key, null, p_doctor);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 't-off', 'owner'), t.person('secretary', 't-off', 'secretary'), t.person('labtech', 't-off', 'lab_staff'),
  t.person('doc1', 't-off', 'doctor', t.id('d_one')), t.person('stranger', 't-else', 'owner');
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
create function t.today() returns date language sql stable security definer as $$ select (now() at time zone (select timezone from public.clinics where id = t.id('t-off')))::date $$;
create function t.at(p_in int, p_time text) returns timestamptz language sql stable security definer as $$
  select (t.today() + p_in + p_time::time) at time zone (select timezone from public.clinics where id = t.id('t-off')) $$;
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select t.id('t-off'), d::uuid, w, '17:00', '19:00', 20 from unnest(array[t.g('d_one'), t.g('d_two')]) d, generate_series(0, 6) w;

create function t.book(p_key text, p_n int, p_doctor text, p_in int, p_time text, p_status public.appointment_status default 'confirmed') returns void language plpgsql as $$
declare v_patient uuid; v_app uuid;
begin
  insert into public.patients (clinic_id, name, name_key, phone, consent_at)
    values (t.id('t-off'), 'مريض ' || p_key, private.name_key('مريض ' || p_key), '+2010200000' || lpad(p_n::text, 2, '0'), now()) returning id into v_patient;
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, fee, created_at)
    values (t.id('t-off'), t.id(p_doctor), v_patient, t.at(p_in, p_time), t.at(p_in, p_time) + interval '20 minutes', p_status, 300, now() - interval '5 days') returning id into v_app;
  insert into public.appointment_tokens (appointment_id, clinic_id, token) values (v_app, t.id('t-off'), rpad('tok' || p_key, 24, 'x'));
  insert into t.v values (p_key, v_app::text), ('tok_' || p_key, rpad('tok' || p_key, 24, 'x'));
end $$;
select t.book('a', 1, 'd_one', 3, '17:00'), t.book('b', 2, 'd_one', 3, '17:20', 'booked'), t.book('c', 3, 'd_two', 3, '17:00'),
  t.book('d', 4, 'd_one', 4, '17:00'), t.book('e', 5, 'd_one', 0, '17:00'), t.book('f', 6, 'd_one', 3, '17:40', 'cancelled'),
  t.book('g', 7, 'd_one', 1, '13:30'), t.book('h', 8, 'd_one', 0, '10:00');
create function t.away(p_key text) returns boolean language sql stable security definer as $$ select away_at is not null from public.appointments where id = t.id(p_key) $$;
create function t.free(p_doctor text, p_in int) returns bigint language sql stable security definer as $$
  select count(*) filter (where free) from private.doctor_slots(t.id(p_doctor), t.today() + p_in, t.today() + p_in) $$;

grant execute on all functions in schema t to authenticated;

-- ---------------------------------------------------------------- who may
select t.as('doc1');
select is(public.close_days(t.id('d_one'), t.today() + 3, t.today() + 3, null, true) ->> 'code', 'not_allowed', 'a doctor asks the front desk');
select is(public.open_days(t.id('d_one'), t.today(), t.today() + 9) ->> 'code', 'not_allowed', 'nor opens one');
select is(public.days_off(), null, 'and has no such screen');
select t.as('labtech');
select is(public.close_days(null, t.today() + 3, t.today() + 3, null, true) ->> 'code', 'not_allowed', 'nor the lab');
select t.as('stranger');
select is(public.close_days(t.id('d_one'), t.today() + 3, t.today() + 3, null, true) ->> 'code', 'not_found', 'nor another clinic');
select is(public.close_days(null, t.today() + 3, t.today() + 3, null, true) ->> 'ok', 'true', 'who may close their own');
select t.server();
select ok(not t.away('a'), 'which is not this one');

-- ---------------------------------------------------------------- looking first
select t.as('secretary');
select is(public.close_days(t.id('d_one'), t.today() - 1, t.today() + 3, null, false) ->> 'code', 'past', 'yesterday cannot be closed');
select is(public.close_days(t.id('d_one'), t.today() + 3, t.today() + 2, null, false) ->> 'code', 'range', 'nor backwards');
select is(public.close_days(t.id('d_one'), t.today(), t.today() + 200, null, false) ->> 'code', 'range', 'nor half a year at once');
select is(public.close_days(null, null, null, null, false) ->> 'code', 'past', 'nor no day at all');
select is((select jsonb_agg(x ->> 'patient') from jsonb_array_elements(public.close_days(t.id('d_one'), t.today() + 3, t.today() + 3, null, false) -> 'people') x),
  '["مريض a", "مريض b"]'::jsonb, 'whose times these are: not the other doctor''s, not a cancelled one');
select is(jsonb_array_length(public.close_days(null, t.today(), t.today() + 4, null, false) -> 'people'), 6, 'the whole clinic: everybody still to come');
select is(public.days_off() -> 'off', '[]'::jsonb, 'and looking closes nothing');

-- ---------------------------------------------------------------- closing
select is(jsonb_array_length(public.close_days(t.id('d_one'), t.today() + 3, t.today() + 5, '  مؤتمر   طبي ', true) -> 'people'), 3, 'three days of one doctor');
select t.server();
select ok(t.away('a') and t.away('b') and t.away('d'), 'their patients need another time');
select ok(not t.away('c') and not t.away('e') and not t.away('f'), 'nobody else does');
select is(t.free('d_one', 3), 0::bigint, 'nobody can book that day');
select is(t.free('d_two', 3), 5::bigint, 'the other doctor is there');
select t.as('secretary');
select is(public.days_off() -> 'off' -> 0, jsonb_build_object('doctor_id', t.id('d_one'), 'doctor', 'one', 'from', t.today() + 3, 'to', t.today() + 5, 'reason', 'مؤتمر طبي'), 'one line for the three days');
select is(jsonb_array_length(public.days_off() -> 'waiting'), 3, 'and who still needs a time');
select is(public.days_off() -> 'waiting' -> 0 ->> 'told', null, 'not told yet');
select is(jsonb_array_length(public.close_days(t.id('d_one'), t.today() + 5, t.today() + 6, 'مؤتمر طبي', true) -> 'people'), 0, 'closed again, one day longer: nobody new');
select is(public.days_off() -> 'off' -> 0 ->> 'to', (t.today() + 6)::text, 'the same line, longer');
select is(public.set_appointment_status(t.id('b'), 'confirmed') ->> 'code', 'away', 'the desk cannot confirm a time that is not there');

-- ---------------------------------------------------------------- telling them
select t.server();
create temp table due as select m from jsonb_array_elements(public.due_messages()) m where m -> 'clinic' ->> 'slug' = 't-off';
select is((select count(*) from due where m ->> 'type' = 'doctor_away'), 3::bigint, 'one message each');
select ok((select bool_and((m ->> 'away')::boolean) from due where m ->> 'type' = 'doctor_away'), 'which knows');
select is((select count(*) from due where m ->> 'type' = 'doctor_away' and m::text like '%مؤتمر%'), 0::bigint, 'and does not carry the clinic''s own note');
insert into public.notifications (clinic_id, type, dedupe_key, recipient, body, status, appointment_id)
  select t.id('t-off'), m ->> 'type', m ->> 'key', m ->> 'phone', 'x', 'sent', (m ->> 'appointment_id')::uuid from due where m ->> 'type' = 'doctor_away';
select is((select count(*) from jsonb_array_elements(public.due_messages()) m where m ->> 'type' = 'doctor_away' and m -> 'clinic' ->> 'slug' = 't-off'), 0::bigint, 'once');
select t.as('secretary');
select is(public.days_off() -> 'waiting' -> 0 -> 'told' ->> 'status', 'sent', 'the desk sees it went');
select t.server();
-- At night it waits for the morning, unless the visit is before that.
update public.clinics set settings = settings || '{"offers_from_hour": 20}' where id = t.id('t-off');
delete from public.notifications where clinic_id = t.id('t-off') and type = 'doctor_away';
select is((select count(*) from jsonb_array_elements(public.due_messages()) m where m ->> 'type' = 'doctor_away' and m -> 'clinic' ->> 'slug' = 't-off'), 0::bigint, 'nobody is woken for a day after tomorrow');
select t.as('secretary');
select is(jsonb_array_length(public.close_days(t.id('d_one'), t.today(), t.today(), null, true) -> 'people'), 1, 'today: those whose time has passed are not in it');
select t.server();
select is((select jsonb_agg(m ->> 'patient') from jsonb_array_elements(public.due_messages()) m where m ->> 'type' = 'doctor_away' and m -> 'clinic' ->> 'slug' = 't-off'), '["مريض e"]'::jsonb, 'today''s patient is told at once');
update public.clinics set settings = settings - 'offers_from_hour' where id = t.id('t-off');

-- ---------------------------------------------------------------- the patient
select is(public.booking_by_token(t.g('tok_a')) ->> 'away', 'true', 'their page says it');
select is(public.booking_by_token(t.g('tok_c')) ->> 'away', 'false', 'nobody else''s does');
select is(public.confirm_booking_by_token(t.g('tok_a')) ->> 'code', 'cannot_confirm', 'an old reminder''s button cannot confirm it');
select is(public.move_booking(t.g('tok_a'), t.id('d_one'), t.at(4, '17:20')) ->> 'code', 'slot_unavailable', 'nor move it to another closed day');
insert into public.notifications (clinic_id, type, dedupe_key, recipient, body, status, appointment_id)
  select t.id('t-off'), 'doctor_away', private.away_key(id, away_at), '+20', 'x', 'queued', id from public.appointments where id in (t.id('a'), t.id('b'), t.id('d'));
select is(public.move_booking(t.g('tok_a'), t.id('d_two'), t.at(3, '17:40')) ->> 'ok', 'true', 'another doctor, the same day');
select ok(not t.away('a'), 'and all is well');
select is((select error from public.notifications where appointment_id = t.id('a') and type = 'doctor_away'), 'booking_changed', 'a message still waiting is not sent');
select is(public.cancel_booking_by_token(t.g('tok_b')) ->> 'ok', 'true', 'or they cancel');
select is((select status from public.notifications where appointment_id = t.id('b') and type = 'doctor_away'), 'skipped', 'and hear no more of it');

-- ---------------------------------------------------------------- what else reads a booking
select ok(not exists (select 1 from private.queue_line(t.id('d_one')) where id = t.id('e')), 'not in today''s line');
select is((select count(*) from private.due_doctor_days() m where m ->> 'doctor' = 'one' and m -> 'clinic' ->> 'slug' = 't-off'), 0::bigint, 'the doctor gets no list on a day off');
update public.appointments set away_at = null where id = t.id('g');
select is((select count(*) from private.due_reminders() m where m ->> 'appointment_id' = t.g('g')), 1::bigint, 'tomorrow''s patient would be reminded');
insert into public.notifications (clinic_id, type, dedupe_key, recipient, body, status, appointment_id)
  values (t.id('t-off'), 'reminder_24h', 'g-reminder', '+20', 'x', 'queued', t.id('g'));
select t.as('owner');
select is(jsonb_array_length(public.close_days(null, t.today() + 1, t.today() + 1, 'عيد', true) -> 'people'), 1, 'the owner closes the clinic tomorrow');
select t.server();
select is((select error from public.notifications where dedupe_key = 'g-reminder'), 'day_closed', 'a reminder already written is not sent');
delete from public.notifications where dedupe_key = 'g-reminder';
select is((select count(*) from private.due_reminders() m where m ->> 'appointment_id' = t.g('g')), 0::bigint, 'and no new one is');
select is(t.free('d_two', 1), 0::bigint, 'a clinic holiday closes everybody''s day');

-- ---------------------------------------------------------------- opening again
insert into public.notifications (clinic_id, type, dedupe_key, recipient, body, status, appointment_id)
  select t.id('t-off'), 'doctor_away', private.away_key(id, away_at), '+20', 'x', 'delivered', id from public.appointments where id = t.id('g');
select t.as('secretary');
select is(public.close_days(t.id('d_one'), t.today() + 1, t.today() + 1, null, true) ->> 'ok', 'true', 'the doctor is away on the holiday too');
select is(public.open_days(null, t.today() + 1, t.today() + 1) -> 'told', '[]'::jsonb, 'the clinic opens, the doctor is still away');
select t.server();
select ok(t.away('g'), 'so their patient still needs a time');
select t.as('secretary');
select is(public.open_days(t.id('d_one'), t.today() + 1, t.today() + 1) -> 'told' -> 0 ->> 'patient', 'مريض g', 'back after all: who was told otherwise, to call them');
select t.server();
select ok(not t.away('g'), 'and the booking is good as it was');
select is(public.confirm_booking_by_token(t.g('tok_g')) ->> 'ok', 'true', 'and can be confirmed');

-- ---------------------------------------------------------------- made in the same moment, and never answered
select t.book('i', 9, 'd_one', 5, '17:00', 'booked');
select ok(not t.away('i'), 'a booking that slipped in while the day was being closed');
do $$ begin perform public.due_messages(); end $$;
select ok(t.away('i'), 'is found with the next messages');
update public.appointments set starts_at = now() - interval '1 day 4 hours', ends_at = now() - interval '1 day 3 hours 40 minutes' where id = t.id('i');
update public.appointments set away_at = now() - interval '2 days' where id = t.id('i');
do $$ begin perform public.due_messages(); end $$;
select ok((select status from public.appointments where id = t.id('i')) = 'cancelled', 'the day went by: cancelled, and never a no-show');
select t.as('secretary');
select is(public.set_appointment_status(t.id('e'), 'arrived') ->> 'ok', 'true', 'one who comes all the same is let in');
select t.server();
select ok(not t.away('e'), 'and is in the line like anyone');

-- ---------------------------------------------------------------- a time that was kept for a follow-up
update public.appointments set status = 'done', starts_at = now() - interval '5 days', ends_at = now() - interval '5 days' + interval '20 minutes' where id = t.id('h');
insert into public.visits (clinic_id, appointment_id, doctor_id, patient_id, report_status, saved_at, report, follow_up_date, started_at)
  select clinic_id, id, doctor_id, patient_id, 'saved', now(), '{}', t.today() + 2, starts_at from public.appointments where id = t.id('h');
update public.follow_ups set set_at = now() - interval '1 hour', reminded_at = now(), slot_at = t.at(2, '17:00'), slot_ends_at = t.at(2, '17:20'), held_until = now() + interval '1 day' where clinic_id = t.id('t-off');
select t.as('secretary');
select is(public.close_days(t.id('d_one'), t.today() + 2, t.today() + 2, null, true) ->> 'ok', 'true', 'the doctor''s own day for a follow-up closes');
select t.server();
select ok((select slot_at is null and held_until is null and reminded_at is null and set_at = now() from public.follow_ups where clinic_id = t.id('t-off')),
  'nothing is kept for them any more, and they will be asked again');

select * from finish();
rollback;
