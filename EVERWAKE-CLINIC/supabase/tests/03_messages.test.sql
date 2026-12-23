-- Reminders, the doctor's morning list, the outbox, and what a patient can do from a message.
begin;
create extension if not exists pgtap with schema extensions;
select plan(55);

create schema t;
create table t.v (k text primary key, v text);
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;

-- A zone where it is now between 10:00 and 10:59, so the tests pass at any hour of the day.
insert into t.v select 'zone', 'Etc/GMT' || case when o > 0 then '-' || o when o < 0 then '+' || -o else '' end
  from (select case when 10 - h < -12 then 34 - h else 10 - h end as o
        from (select extract(hour from now() at time zone 'UTC')::int as h) x) y;
insert into public.clinics (slug, name, timezone, settings, wa_phone_id) values ('t-msg', 'Msg', t.g('zone'),
  '{"booking_days_ahead": 14, "booking_lead_minutes": 0, "reminder_hours": [24, 2], "doctor_schedule_time": "09:30"}', '990000000001');
insert into t.v select 'clinic', id::text from public.clinics where slug = 't-msg';
insert into public.specialties (clinic_id, slug, name) values (t.g('clinic')::uuid, 'heart', 'قلب'), (t.g('clinic')::uuid, 'skin', 'جلدية');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select clinic_id, id, v.name, 'استشاري', v.fee from public.specialties s
  join (values ('heart', 'د. اختبار', 300), ('heart', 'د. تاني', 500), ('skin', 'د. جلد', 100)) v(slug, name, fee) using (slug)
  where clinic_id = t.g('clinic')::uuid;
insert into t.v select v.k, d.id::text from public.doctors d join (values ('doctor', 'د. اختبار'), ('second', 'د. تاني'), ('skin', 'د. جلد')) v(k, name)
  using (name) where d.clinic_id = t.g('clinic')::uuid;
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select t.g('clinic')::uuid, d::uuid, w, '08:00', '20:00', 30 from generate_series(0, 6) w, unnest(array[t.g('doctor'), t.g('second')]) d;

create function t.at(p_day int, p_time text) returns timestamptz language sql stable as $$
  select ((now() at time zone t.g('zone'))::date + p_day + p_time::time) at time zone t.g('zone') $$;
-- Books, then backdates the booking so it looks made a week ago.
create function t.book(p_key text, p_at timestamptz, p_name text default 'محمد علي', p_demo boolean default false) returns text
language plpgsql as $$
declare r jsonb;
begin
  r := public.book_appointment('t-msg', t.g('doctor')::uuid, p_at, p_name, '+201012345678', 40, 'سر الشكوى', true, 'qr',
    gen_random_uuid(), null, p_demo);
  insert into t.v values (p_key, r ->> 'id'), (p_key || '.token', r ->> 'token');
  update public.appointments set created_at = now() - interval '7 days' where id = (r ->> 'id')::uuid;
  return r ->> 'ok';
end $$;
create function t.due(p_type text) returns setof jsonb language sql as $$
  select m from jsonb_array_elements(public.due_messages()) m
  where m ->> 'type' = p_type and m #>> '{clinic,id}' = t.g('clinic') $$;
-- What the app does with one: writes it down, once.
create function t.save(m jsonb, p_status text default 'queued') returns int language plpgsql as $$
declare n int;
begin
  insert into public.notifications (clinic_id, type, appointment_id, template, recipient, body, dedupe_key, status, expires_at)
    values (t.g('clinic')::uuid, m ->> 'type', (m ->> 'appointment_id')::uuid, m ->> 'type', coalesce(m ->> 'phone', ''), 'نص',
      m ->> 'key', p_status, coalesce((m ->> 'expires_at')::timestamptz, now() + interval '1 day'))
    on conflict (clinic_id, dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------ who is reminded
select is(t.book('tomorrow', t.at(1, '10:00')), 'true', 'booked for tomorrow at 10:00');
select is(t.book('late', t.at(1, '18:00')), 'true', 'booked for tomorrow evening');
select is(t.book('soon', t.at(0, '12:00')), 'true', 'booked for today at 12:00');
select results_eq($$select m ->> 'appointment_id' from t.due('reminder_24h') m$$, array[t.g('tomorrow')],
  'the day-before reminder is due for the one inside 24 hours, not the one after it');
select results_eq($$select m ->> 'appointment_id' from t.due('reminder_2h') m$$, array[t.g('soon')], 'and the two-hour one for noon today');
select is((select m ->> 'patient' || '|' || (m ->> 'phone') || '|' || (m ->> 'token') from t.due('reminder_24h') m),
  'محمد علي|+201012345678|' || t.g('tomorrow.token'), 'with what the message needs');
select ok((select m::text !~ 'سر الشكوى' from t.due('reminder_24h') m), 'and never the complaint');

update public.appointments set starts_at = now() + interval '11 hours', ends_at = now() + interval '11 hours 30 minutes' where id = t.g('tomorrow')::uuid;
select is_empty($$select * from t.due('reminder_24h')$$, 'too late for "tomorrow": skipped');
update public.appointments set starts_at = now() + interval '13 hours', ends_at = now() + interval '13 hours 30 minutes', moved_at = null where id = t.g('tomorrow')::uuid;
select isnt_empty($$select * from t.due('reminder_24h')$$, 'a few hours late after an outage: still sent');
update public.appointments set created_at = now() - interval '5 minutes' where id = t.g('tomorrow')::uuid;
select is_empty($$select * from t.due('reminder_24h')$$, 'booked just now: no reminder on top of the booking message');
update public.appointments set created_at = now() - interval '7 days', status = 'cancelled' where id = t.g('tomorrow')::uuid;
select is_empty($$select * from t.due('reminder_24h')$$, 'cancelled: no reminder');
update public.appointments set status = 'confirmed' where id = t.g('tomorrow')::uuid;
select isnt_empty($$select * from t.due('reminder_24h')$$, 'confirmed: still reminded');
update public.clinics set settings = settings || '{"reminder_hours": []}' where id = t.g('clinic')::uuid;
select is_empty($$select * from t.due('reminder_24h')$$, 'reminders switched off');
update public.clinics set settings = settings || '{"reminder_hours": [24, 2]}' where id = t.g('clinic')::uuid;

-- ------------------------------------------------ once
select is((select t.save(m) from t.due('reminder_24h') m), 1, 'the first run writes it');
select is_empty($$select * from t.due('reminder_24h')$$, 'the next run finds nothing due');
select is(t.save(jsonb_build_object('type', 'reminder_24h', 'appointment_id', t.g('tomorrow'),
  'key', (select dedupe_key from public.notifications where type = 'reminder_24h' and clinic_id = t.g('clinic')::uuid))), 0,
  'and a second run that raced it writes nothing');

-- ------------------------------------------------ sending
insert into t.v select 'claimed', public.claim_messages()::text;
select is((select count(*)::int from jsonb_array_elements(t.g('claimed')::jsonb) m where m ->> 'wa_phone_id' = '990000000001'), 1, 'the sender gets the message');
select is((select status from public.notifications where appointment_id = t.g('tomorrow')::uuid), 'sending', 'it is marked as handed over');
select is((select count(*)::int from jsonb_array_elements(public.claim_messages()) m where m ->> 'wa_phone_id' = '990000000001'), 0, 'and handed over once');
insert into t.v select 'n', id::text from public.notifications where appointment_id = t.g('tomorrow')::uuid;

select public.message_result(t.g('n')::uuid, false, null, 'busy', true);
select is((select status from public.notifications where id = t.g('n')::uuid), 'queued', 'Meta is busy: back in the queue');
select is(jsonb_array_length(public.claim_messages()), 0, 'but not straight away');
update public.notifications set claimed_at = now() - interval '5 minutes' where id = t.g('n')::uuid;
select is(jsonb_array_length(public.claim_messages()), 1, 'five minutes later it goes');
select public.message_result(t.g('n')::uuid, true, 'wamid.1', null, false);
select is((select status || external_id || (sent_at is not null) from public.notifications where id = t.g('n')::uuid), 'sentwamid.1true', 'sent, with Meta''s id');
select public.message_receipt(t.g('n')::uuid, 'read', null);
select public.message_receipt(t.g('n')::uuid, 'delivered', null);
select is((select status from public.notifications where id = t.g('n')::uuid), 'read', 'receipts out of order never go backwards');
select public.message_result(t.g('n')::uuid, false, null, 'late', true);
select is((select status from public.notifications where id = t.g('n')::uuid), 'read', 'nor does a late report');

update public.notifications set status = 'sending', claimed_at = now() - interval '20 minutes' where id = t.g('n')::uuid;
select is(jsonb_array_length(public.claim_messages()), 0, 'handed over and never reported: not sent a second time');
select is((select status || error from public.notifications where id = t.g('n')::uuid), 'failedno_report', 'it shows as failed, for the desk to call');

select is((select t.save(m) from t.due('reminder_2h') m), 1, 'the two-hour reminder is written');
update public.notifications set expires_at = now() - interval '1 minute' where appointment_id = t.g('soon')::uuid;
select is(jsonb_array_length(public.claim_messages()), 0, 'a message whose time passed is dropped');
update public.notifications set expires_at = now() + interval '1 hour', status = 'queued' where appointment_id = t.g('soon')::uuid;
select is(public.cancel_booking_by_token(t.g('soon.token')) ->> 'ok', 'true', 'the patient cancels before it leaves');
select is((select status || error from public.notifications where appointment_id = t.g('soon')::uuid), 'skippedbooking_changed', 'so the reminder never goes');

-- ------------------------------------------------ the doctor's morning
select is((select count(*)::int from t.due('doctor_day_schedule')), 2, 'every doctor who is in today, not the one who is not');
select is(t.book('today', t.at(0, '15:00'), 'سعاد حسين'), 'true', 'a booking for this afternoon');
select is((select jsonb_path_query_array(m, '$.list[*].patient')::text from t.due('doctor_day_schedule') m where m ->> 'doctor' = 'د. اختبار'),
  '["سعاد حسين", "محمد علي"]', 'the list has today''s patients in order, without the cancelled one or tomorrow''s');
select t.save(m, 'mock') from t.due('doctor_day_schedule') m;
select is_empty($$select * from t.due('doctor_day_schedule')$$, 'once a day');
delete from public.notifications where type = 'doctor_day_schedule' and clinic_id = t.g('clinic')::uuid;
update public.clinics set settings = settings || '{"doctor_schedule_time": "11:00"}' where id = t.g('clinic')::uuid;
select is_empty($$select * from t.due('doctor_day_schedule')$$, 'not before the clinic''s time');
update public.clinics set settings = settings || '{"doctor_schedule_time": "07:00"}' where id = t.g('clinic')::uuid;
select is_empty($$select * from t.due('doctor_day_schedule')$$, 'and not hours after it');

-- ------------------------------------------------ confirm, move
select is(public.confirm_booking_by_token(t.g('late.token')) ->> 'ok', 'true', 'the patient confirms');
select is((select status::text from public.appointments where id = t.g('late')::uuid), 'confirmed', 'and it is confirmed');
select is(public.confirm_booking_by_token(t.g('soon.token')) ->> 'code', 'cannot_confirm', 'a cancelled one cannot be');

select is(public.move_booking(t.g('late.token'), t.g('doctor')::uuid, t.at(2, '09:00')) ->> 'changed', 'true', 'moved to another day');
select is((select starts_at from public.appointments where id = t.g('late')::uuid), t.at(2, '09:00'), 'the booking has the new time');
select is((select status::text || fee from public.appointments where id = t.g('late')::uuid), 'confirmed300', 'same status, same price');
select is(public.booking_by_token(t.g('late.token')) ->> 'id', t.g('late'), 'and the patient''s link still opens it');
select is((select s ->> 'free' from jsonb_array_elements(public.booking_slot('t-msg', t.g('doctor')::uuid, t.at(1, '18:00')) -> 'slots') s
  where (s ->> 'at')::timestamptz = t.at(1, '18:00')), 'true', 'the old time is free again');
select is(public.move_booking(t.g('late.token'), t.g('doctor')::uuid, t.at(0, '15:00')) ->> 'code', 'slot_taken', 'not onto someone else');
select is(public.move_booking(t.g('late.token'), t.g('doctor')::uuid, t.at(2, '09:10')) ->> 'code', 'slot_unavailable', 'not between slots');
select is(public.move_booking(t.g('late.token'), t.g('skin')::uuid, t.at(2, '09:00')) ->> 'code', 'not_found', 'not to another specialty');
select is(public.move_booking(t.g('late.token'), t.g('second')::uuid, t.at(2, '11:00')) ->> 'ok', 'true', 'a colleague in the same one is fine');
select is((select fee from public.appointments where id = t.g('late')::uuid), 500, 'at that doctor''s price');
select is(public.move_booking(t.g('soon.token'), t.g('doctor')::uuid, t.at(2, '12:00')) ->> 'code', 'cannot_move', 'a cancelled booking stays cancelled');

-- ------------------------------------------------ what patients write
select is(public.receive_message('990000000001', '201012345678', '+201012345678', 'wamid.in1', 'text', 'ممكن أأجل؟', true) ->> 'new', 'true', 'a patient writes');
select is(public.receive_message('990000000001', '201012345678', '+201012345678', 'wamid.in1', 'text', 'ممكن أأجل؟', true) ->> 'new', 'false', 'Meta sends it twice: kept once');
select is((select unread_count from public.conversations where clinic_id = t.g('clinic')::uuid), 1, 'one unread');
select is(public.receive_message('999999999', '2010', '+201012345678', 'wamid.in2', 'text', 'x', true), null, 'a number that belongs to no clinic');

select * from finish();
rollback;
