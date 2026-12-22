-- Slots, booking and cancelling.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

create schema t;
create table t.v (k text primary key, v text);
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;

insert into public.clinics (slug, name, settings) values ('t-book', 'Book', '{"booking_days_ahead": 14, "booking_lead_minutes": 0}');
insert into public.specialties (clinic_id, slug, name) select id, 'heart', 'قلب' from public.clinics where slug = 't-book';
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select clinic_id, id, 'د. اختبار', 'استشاري', 300 from public.specialties where slug = 'heart'
    and clinic_id = (select id from public.clinics where slug = 't-book');
insert into t.v select 'clinic', id::text from public.clinics where slug = 't-book';
insert into t.v select 'doctor', id::text from public.doctors where clinic_id = t.g('clinic')::uuid;
insert into t.v values ('day', ((now() at time zone 'Africa/Cairo')::date + 3)::text);
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  values (t.g('clinic')::uuid, t.g('doctor')::uuid, extract(dow from t.g('day')::date)::int, '17:00', '19:10', 20);
insert into t.v values ('at', ((t.g('day') || ' 17:00')::timestamp at time zone 'Africa/Cairo')::text);

create function t.slots() returns table (at timestamptz, free boolean) language sql stable as $$
  select (s ->> 'at')::timestamptz, (s ->> 'free')::boolean
  from jsonb_array_elements(public.booking_day('t-book', 'heart', t.g('day')::date) #> '{doctors,0,slots}') s
$$;
create function t.book(p_at timestamptz, p_name text default 'محمد عبد الرحمن', p_phone text default '+201012345678',
    p_age int default 40, p_consent boolean default true, p_request uuid default gen_random_uuid(),
    p_complaint text default null, p_ip text default null) returns jsonb language sql as $$
  select public.book_appointment('t-book', t.g('doctor')::uuid, p_at, p_name, p_phone, p_age, p_complaint,
    p_consent, 'qr', p_request, p_ip)
$$;

-- ------------------------------------------------ the day view
select is((select count(*)::int from t.slots()), 6, 'two hours ten minutes hold six full slots, not seven');
select is((select min(at) from t.slots()), t.g('at')::timestamptz, 'first slot is 17:00 Cairo time');
select is((select bool_and(free) from t.slots()), true, 'all free at first');
select is(public.booking_day('t-book', 'heart') ->> 'date', t.g('day'), 'opens on the first day with room');
select is(jsonb_array_length(public.booking_day('t-book', 'heart') -> 'days'), 15, 'today plus fourteen days');
select is(public.booking_day('t-book', 'heart', '2020-01-01') ->> 'date', t.g('day'), 'a past date falls back');
select is(public.booking_day('t-book', 'nothing'), null, 'unknown specialty');
select is(public.booking_clinic('nothing'), null, 'unknown clinic');

-- ------------------------------------------------ booking
select is(t.book(t.g('at')::timestamptz, p_request => '11111111-1111-4111-8111-111111111111', p_complaint => ' نهجان ') ->> 'ok',
  'true', 'books a free slot');
select is((select count(*)::int from t.slots() where not free), 1, 'and it shows as booked');
select is((select complaint from public.appointment_complaints c where c.clinic_id = t.g('clinic')::uuid), 'نهجان', 'complaint is kept, trimmed');
select is(t.book(t.g('at')::timestamptz, 'سارة علي', '+201112345678') ->> 'code', 'slot_taken', 'nobody else can take it');
select is(t.book(t.g('at')::timestamptz, p_request => '11111111-1111-4111-8111-111111111111') ->> 'repeat', 'true',
  'the same tap twice returns the same booking');
select is((select count(*)::int from public.appointments where clinic_id = t.g('clinic')::uuid), 1, 'and makes only one');
select throws_ok(format($$insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at)
  select clinic_id, doctor_id, patient_id, starts_at + interval '10 minutes', ends_at + interval '10 minutes'
  from public.appointments where clinic_id = %L$$, t.g('clinic')), '23P01', null, 'the table itself refuses an overlap');

select is(t.book(t.g('at')::timestamptz + interval '5 minutes') ->> 'code', 'slot_unavailable', 'a time between slots');
select is(t.book(t.g('at')::timestamptz - interval '7 days') ->> 'code', 'slot_unavailable', 'a time in the past');
select is(t.book(t.g('at')::timestamptz + interval '21 days') ->> 'code', 'slot_unavailable', 'a time past the window');
select is(t.book(t.g('at')::timestamptz + interval '20 minutes', p_phone => '+20212345678') ->> 'code', 'invalid', 'a landline');
select is(t.book(t.g('at')::timestamptz + interval '20 minutes', p_consent => false) ->> 'code', 'invalid', 'no consent');
select is(t.book(t.g('at')::timestamptz + interval '20 minutes', p_name => ' ') ->> 'code', 'invalid', 'no name');

-- ------------------------------------------------ one phone, a whole family
select is(t.book(t.g('at')::timestamptz + interval '20 minutes', 'محمد عبدالرحمن') ->> 'ok', 'true', 'same person, name typed differently');
select is((select count(*)::int from public.patients where clinic_id = t.g('clinic')::uuid), 1, 'stays one patient');
select is(t.book(t.g('at')::timestamptz + interval '40 minutes', 'ليلى محمد', p_age => 6) ->> 'ok', 'true', 'his daughter, same phone');
select is((select count(*)::int from public.patients where clinic_id = t.g('clinic')::uuid), 2, 'is a patient of her own');

-- ------------------------------------------------ the patient's own link
insert into t.v select 'token', token from public.appointment_tokens
  where appointment_id = (select id from public.appointments where request_id = '11111111-1111-4111-8111-111111111111');
select is(public.booking_by_token(t.g('token')) #>> '{patient,name}', 'محمد عبد الرحمن', 'the link opens the booking');
select is(public.booking_by_token('guess'), null, 'a guess opens nothing');
select is(public.cancel_booking_by_token(t.g('token')) ->> 'ok', 'true', 'the patient cancels');
select is((select free from t.slots() where at = t.g('at')::timestamptz), true, 'the slot is free again at once');
select is(public.cancel_booking_by_token(t.g('token')) ->> 'code', 'cannot_cancel', 'cancelling twice does nothing');
select is(t.book(t.g('at')::timestamptz, 'سارة علي', '+201112345678') ->> 'ok', 'true', 'and another patient takes it');

-- ------------------------------------------------ leave, holidays, limits
insert into public.booking_attempts (clinic_id, ip_hash) select t.g('clinic')::uuid, 'busy' from generate_series(1, 40);
select is(t.book(t.g('at')::timestamptz + interval '60 minutes', p_ip => 'busy') ->> 'code', 'too_many_attempts', 'a flood is slowed down');
insert into public.schedule_exceptions (clinic_id, doctor_id, date, closed, start_time, end_time, slot_minutes)
  values (t.g('clinic')::uuid, t.g('doctor')::uuid, t.g('day')::date, false, '10:00', '11:00', 30);
select is((select count(*)::int from t.slots()), 2, 'custom hours replace the weekly schedule');
insert into public.schedule_exceptions (clinic_id, date, reason) values (t.g('clinic')::uuid, t.g('day')::date, 'إجازة');
select is((select count(*)::int from t.slots()), 0, 'a clinic holiday closes everyone');
select is((public.booking_day('t-book', 'heart') ->> 'date')::date, t.g('day')::date + 7, 'and the page opens on the next day with room');

select * from finish();
rollback;
