-- The waitlist: who is offered a freed time, and that only one person gets it.
begin;
create extension if not exists pgtap with schema extensions;
select plan(54);

create schema t;
create table t.v (k text primary key, v text);
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;

insert into public.clinics (slug, name, settings) values ('t-wait', 'Wait',
  '{"booking_days_ahead": 14, "booking_lead_minutes": 0, "offers_from_hour": 0, "offers_to_hour": 24, "reminder_hours": []}');
insert into t.v select 'clinic', id::text from public.clinics where slug = 't-wait';
insert into public.specialties (clinic_id, slug, name) values (t.g('clinic')::uuid, 'heart', 'قلب');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select clinic_id, id, 'د. اختبار', 'استشاري', 300 from public.specialties where clinic_id = t.g('clinic')::uuid;
insert into t.v select 'doctor', id::text from public.doctors where clinic_id = t.g('clinic')::uuid;
insert into t.v values ('day', ((now() at time zone 'Africa/Cairo')::date + 3)::text), ('later', ((now() at time zone 'Africa/Cairo')::date + 5)::text);
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select t.g('clinic')::uuid, t.g('doctor')::uuid, extract(dow from t.g(d)::date)::int, '17:00', '18:00', 20 from unnest(array['day', 'later']) d;

create function t.at(p_day text, p_time text) returns timestamptz language sql stable as $$
  select (t.g(p_day)::date + p_time::time) at time zone 'Africa/Cairo' $$;
create function t.book(p_key text, p_at timestamptz, p_n int) returns text language plpgsql as $$
declare r jsonb;
begin
  r := public.book_appointment('t-wait', t.g('doctor')::uuid, p_at, 'مريض رقم ' || p_n, '+2010000000' || lpad(p_n::text, 2, '0'), 40, null, true, 'qr', gen_random_uuid(), null);
  insert into t.v values (p_key, r ->> 'id'), (p_key || '.token', r ->> 'token');
  return coalesce(r ->> 'code', r ->> 'ok');
end $$;
create function t.join(p_key text, p_n int, p_from text default 'day', p_to text default 'day', p_part text default 'any') returns text language plpgsql as $$
declare r jsonb;
begin
  r := public.join_waitlist('t-wait', t.g('doctor')::uuid, t.g(p_from)::date, t.g(p_to)::date, p_part, 'منتظر رقم ' || p_n,
    '+2011000000' || lpad(p_n::text, 2, '0'), 30, true, 'instagram', null);
  insert into t.v values (p_key, r ->> 'token') on conflict (k) do update set v = excluded.v;
  -- One after the other: inside a test everything happens at the same instant.
  update public.waitlist_entries set created_at = now() - make_interval(hours => 1, mins => -p_n) where token = r ->> 'token';
  return coalesce(r ->> 'code', r ->> 'ok');
end $$;
create function t.due(p_type text) returns setof jsonb language sql as $$
  select m from jsonb_array_elements(public.due_messages()) m where m ->> 'type' = p_type and m #>> '{clinic,id}' = t.g('clinic') $$;
create function t.save_all() returns void language sql as $$
  insert into public.notifications (clinic_id, type, template, recipient, body, dedupe_key, status, waitlist_entry_id)
    select t.g('clinic')::uuid, m ->> 'type', m ->> 'type', m ->> 'phone', 'نص', m ->> 'key', 'sent', (m ->> 'entry_id')::uuid
    from jsonb_array_elements(public.due_messages()) m where m #>> '{clinic,id}' = t.g('clinic') $$;
create function t.open_offers() returns text[] language sql stable as $$
  select array_agg(v.k order by v.k) from public.waitlist_offers o join public.waitlist_entries e on e.id = o.entry_id
  join t.v on v.v = e.token where o.status = 'open' $$;
create function t.opening() returns uuid language sql stable as $$
  select id from public.slot_openings where clinic_id = t.g('clinic')::uuid and closed_at is null $$;

-- ------------------------------------------------ joining
select is(t.join('early', 90), 'free_now', 'the day still has room: book it instead');
select is(t.book('a1', t.at('day', '17:00'), 1), 'true', 'first slot booked');
select is(t.book('a2', t.at('day', '17:20'), 2), 'true', 'second');
select is(t.book('a3', t.at('day', '17:40'), 3), 'true', 'third: the day is full');
select is(t.book('far', t.at('later', '17:00'), 60) || t.book('x', t.at('later', '17:20'), 61) || t.book('y', t.at('later', '17:40'), 62),
  'truetruetrue', 'and so is another day');
select is(t.join('w1', 1), 'true', 'joins the waitlist');
select is(char_length(t.g('w1')), 24, 'with a private link');
select is(t.join('w1b', 1, 'day', 'later'), 'true', 'joining again');
select is(t.g('w1b'), t.g('w1'), 'keeps the same place');
select is((select count(*)::int from public.waitlist_entries where clinic_id = t.g('clinic')::uuid), 1, 'and does not add a second');
select is(t.join('bad', 9, 'later', 'day'), 'invalid', 'a range that ends before it starts');
select is(t.join('bad', 9, 'day', 'day', 'night'), 'invalid', 'an unknown part of the day');
select t.join('w2', 2), t.join('w3', 3), t.join('w4', 4), t.join('w5', 5, 'day', 'day', 'morning'), t.join('w6', 6, 'later', 'later');
delete from t.v where k = 'w1b';

-- ------------------------------------------------ a time frees up
select is_empty($$select * from t.due('waitlist_slot_offer')$$, 'nothing is offered while nothing is free');
select is(public.cancel_booking_by_token(t.g('a2.token')) ->> 'ok', 'true', 'someone cancels');
select is((select count(*)::int from t.due('waitlist_slot_offer')), 3, 'three people are offered it');
select is(t.open_offers(), array['w1', 'w2', 'w3'],
  'the first three in line; not who wants mornings, nor who wants another day');
select is((select (m ->> 'starts_at')::timestamptz from t.due('waitlist_slot_offer') m limit 1), t.at('day', '17:20'), 'and it is the freed time');
select t.save_all();
select is_empty($$select * from t.due('waitlist_slot_offer')$$, 'each is told once');
select is(jsonb_array_length(public.waitlist_by_token(t.g('w2')) -> 'offers'), 1, 'their page shows the offer');
select is(jsonb_array_length(public.waitlist_by_token(t.g('w4')) -> 'offers'), 0, 'the fourth sees none yet');
select is((select s ->> 'free' from jsonb_array_elements(public.booking_day('t-wait', 'heart', t.g('day')::date) #> '{doctors,0,slots}') s
  where (s ->> 'at')::timestamptz = t.at('day', '17:20')), 'true', 'and the time is open to everyone in the booking app');

-- ------------------------------------------------ nobody answers for half an hour
update public.slot_openings set offered_at = now() - interval '31 minutes';
select t.save_all();
select is(t.open_offers(), array['w1', 'w2', 'w3', 'w4'], 'the next in line is offered it too, and the first three still can');
select is(public.decline_offer(t.g('w1'), t.opening()) ->> 'ok', 'true', 'the first says not this one');
select is((select status from public.waitlist_entries where token = t.g('w1')), 'waiting', 'and stays on the list');

-- ------------------------------------------------ first to accept
insert into t.v select 'opening', t.opening()::text;
insert into t.v select 'won', public.accept_offer(t.g('w4'), t.g('opening')::uuid) ->> 'id';
select is((select status::text || '|' || source || '|' || fee || '|' || (starts_at = t.at('day', '17:20')) from public.appointments where id = t.g('won')::uuid),
  'confirmed|instagram|300|true', 'the one who accepts gets it, already confirmed');
select is(public.accept_offer(t.g('w4'), t.g('opening')::uuid) ->> 'id', t.g('won'), 'tapping twice is the same booking');
select is(public.accept_offer(t.g('w2'), t.g('opening')::uuid) ->> 'code', 'taken', 'the next one is told it is taken');
select is((select count(*)::int from public.appointments where clinic_id = t.g('clinic')::uuid and starts_at = t.at('day', '17:20') and status <> 'cancelled'), 1, 'one booking for that time');
select is((select array_agg(v.k order by v.k) from t.due('waitlist_slot_taken') m join t.v on v.v = m ->> 'token'), array['w3'],
  'whoever has not answered hears it is taken; not who accepted, declined, or was told as they tapped');
select t.save_all();
select is_empty($$select * from t.due('waitlist_slot_taken')$$, 'once');
select is((select status from public.waitlist_entries where token = t.g('w4')), 'booked', 'the winner leaves the list');
select is((select status from public.waitlist_entries where token = t.g('w2')), 'waiting', 'the others keep their place');

-- ------------------------------------------------ taken from the booking app instead
update public.waitlist_offers set created_at = now() - interval '1 hour';
select is(public.cancel_booking_by_token(t.g('a3.token')) ->> 'ok', 'true', 'another cancels');
select t.save_all();
insert into t.v select 'opening2', t.opening()::text;
select is(t.open_offers(), array['w1', 'w2', 'w3'], 'offered again, to the front of the line');
select is(t.book('walkin', t.at('day', '17:40'), 50), 'true', 'someone books it from the app');
select is(public.accept_offer(t.g('w1'), t.g('opening2')::uuid) ->> 'code', 'taken', 'so the offer is gone');
select is((select count(*)::int from t.due('waitlist_slot_taken')), 2, 'and the two who did not tap are told');
select t.save_all();

-- ------------------------------------------------ waiting for something earlier
insert into t.v select 'far.wait', public.join_waitlist_for_booking(t.g('far.token')) ->> 'token';
update public.waitlist_entries set created_at = now() - interval '2 hours' where token = t.g('far.wait');
select is(public.booking_by_token(t.g('far.token')) ->> 'waitlist', t.g('far.wait'), 'the booking page knows they are waiting');
update public.waitlist_offers set created_at = now() - interval '1 hour';
select public.cancel_booking_by_token(t.g('a1.token'));
select t.save_all();
insert into t.v select 'opening3', t.opening()::text;
select is(public.accept_offer(t.g('far.wait'), t.g('opening3')::uuid) ->> 'id', t.g('far'), 'accepting moves the booking they had');
select is((select starts_at from public.appointments where id = t.g('far')::uuid), t.at('day', '17:00'), 'to the earlier time');
select is((select count(*)::int from public.appointments a join public.patients p on p.id = a.patient_id where p.phone = '+201000000060' and a.clinic_id = t.g('clinic')::uuid), 1, 'they do not end up with two');
select is((select starts_at from public.slot_openings where id = t.opening()), t.at('later', '17:00'), 'and the time they left is offered to who wants it');

-- ------------------------------------------------ holding one day, wanting another
select is(public.move_booking(t.g('far.token'), t.g('doctor')::uuid, t.at('later', '17:00')) ->> 'ok', 'true', 'they change their mind and go back');
select is(public.join_waitlist('t-wait', t.g('doctor')::uuid, t.g('later')::date, t.g('later')::date, 'any', 'مريض رقم 1', '+201000000001', 40, true, 'qr', null) ->> 'ok',
  'true', 'someone joins with the form');
select is((select appointment_id from public.waitlist_entries e join public.patients p on p.id = e.patient_id where p.phone = '+201000000001'), null,
  'their cancelled booking is not one to move');
insert into t.v select 'x.wait', public.join_waitlist_for_booking(t.g('x.token'), t.g('doctor')::uuid, t.g('day')::date, t.g('day')::date, 'evening') ->> 'token';
select is(public.waitlist_by_token(t.g('x.wait')) #>> '{booking,token}', t.g('x.token'), 'waiting for another day keeps the booking they have');
select is(public.join_waitlist_for_booking(t.g('x.token'), t.g('doctor')::uuid, t.g('later')::date + 30, t.g('later')::date + 30) ->> 'code', 'invalid', 'a day too far ahead');
select is(public.join_waitlist_for_booking(t.g('a1.token')) ->> 'code', 'not_found', 'nor with a cancelled booking');
select is(public.join_waitlist_for_booking(t.g('x.token')) ->> 'token', t.g('x.wait'), 'one place per doctor');
select public.move_booking(t.g('far.token'), t.g('doctor')::uuid, t.at('day', '17:00'));

-- ------------------------------------------------ booking for themselves, leaving, nights
select public.leave_waitlist(t.g('w3'));
select is((select status from public.waitlist_entries where token = t.g('w3')), 'cancelled', 'leaving the list');
select is(public.book_appointment('t-wait', t.g('doctor')::uuid, t.at('later', '17:00'), 'منتظر رقم 6', '+201100000006', 30, null, true, 'qr', gen_random_uuid(), null) ->> 'ok',
  'true', 'someone waiting books that day themselves');
select is((select status from public.waitlist_entries where token = t.g('w6')), 'booked', 'and is taken off the list');

update public.clinics set settings = settings || '{"offers_to_hour": 0}' where id = t.g('clinic')::uuid;
update public.waitlist_offers set created_at = now() - interval '1 hour';
select public.cancel_booking_by_token(t.g('walkin.token'));
select is_empty($$select * from t.due('waitlist_slot_offer') m where (m ->> 'starts_at')::timestamptz = t.at('day', '17:40')$$, 'nobody is messaged at night');
update public.clinics set settings = settings || '{"offers_to_hour": 24}' where id = t.g('clinic')::uuid;
select isnt_empty($$select * from t.due('waitlist_slot_offer') m where (m ->> 'starts_at')::timestamptz = t.at('day', '17:40')$$, 'in the morning they are');

select * from finish();
rollback;
