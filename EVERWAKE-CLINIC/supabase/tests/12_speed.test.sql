-- The quick ways of asking give the answers the slow ones did (20261229000300_speed.sql).
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

create schema t;
create table t.v (k text primary key, v text);
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.v where k = p $$;

insert into public.clinics (slug, name, settings) select s, 'عيادة ' || s, '{"booking_lead_minutes": 0, "booking_days_ahead": 14}' from unnest(array['t-near', 't-other']) s;
insert into t.v select slug, id::text from public.clinics where slug in ('t-near', 't-other');
insert into public.specialties (clinic_id, slug, name) select id, 'heart', 'قلب' from public.clinics where slug in ('t-near', 't-other');
insert into public.doctors (clinic_id, specialty_id, name, title, fee) select clinic_id, id, 'doc', 'استشاري', 300 from public.specialties where clinic_id in (t.id('t-near'), t.id('t-other'));
insert into t.v select 'd_' || v.k, d.id::text from public.doctors d join t.v on v.v = d.clinic_id::text;
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select d.clinic_id, d.id, w, '00:00', '23:40', 20 from public.doctors d, generate_series(0, 6) w where d.id in (t.id('d_t-near'), t.id('d_t-other'));
insert into public.patients (clinic_id, name, name_key, phone) values (t.id('t-near'), 'منى علي', 'منى علي', '+201000000001');
insert into t.v select 'patient', id::text from public.patients where clinic_id = t.id('t-near');
create function t.today() returns date language sql stable as $$ select (now() at time zone 'Africa/Cairo')::date $$;
create function t.at(p_day int, p_time time) returns timestamptz language sql stable as $$ select (t.today() + p_day + p_time) at time zone 'Africa/Cairo' $$;
create function t.free(p_at timestamptz) returns boolean language sql stable as $$
  select free from private.doctor_slots(t.id('d_t-near'), t.today(), t.today() + 14) where starts_at = p_at $$;
create function t.take(p_from timestamptz, p_to timestamptz) returns uuid language sql as $$
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at) values (t.id('t-near'), t.id('d_t-near'), t.id('patient'), p_from, p_to) returning id $$;

select has_index('public', 'appointments', 'appointments_doctor_id_starts_at_idx', array['doctor_id', 'starts_at'], 'a doctor''s bookings are found by time');

-- ---------------------------------------------------------------- what a booking covers
select t.take(t.at(1, '10:00'), t.at(1, '14:00'));
select ok(not t.free(t.at(1, '10:00')) and not t.free(t.at(1, '12:00')) and not t.free(t.at(1, '13:40')), 'a booking of four hours, the longest there is, covers its last minutes too');
select ok(t.free(t.at(1, '09:40')) and t.free(t.at(1, '14:00')), 'and nothing before or after it');
select t.take(t.at(1, '16:10'), t.at(1, '16:30'));
select ok(not t.free(t.at(1, '16:00')) and not t.free(t.at(1, '16:20')) and t.free(t.at(1, '16:40')), 'one that starts between two times takes both');

-- ---------------------------------------------------------------- the nearest free time
select is(private.next_free(t.id('d_t-near'), t.today() + 2, t.today() + 14), t.at(2, '00:00'), 'the nearest free time');
insert into public.schedule_exceptions (clinic_id, doctor_id, date) select t.id('t-near'), t.id('d_t-near'), t.today() + d from generate_series(0, 5) d;
select is(private.next_free(t.id('d_t-near'), t.today(), t.today() + 14), t.at(6, '00:00'), 'is found after the first three days too');
select is((public.booking_clinic('t-near') #>> '{specialties,0,doctors,0,next_free}')::timestamptz, t.at(6, '00:00'), 'and is what the front page shows');
select is(private.next_free(t.id('d_t-near'), t.today(), t.today() + 4), null, 'none when there is none');

-- ---------------------------------------------------------------- titles
select is(public.clinic_name('t-near'), 'عيادة t-near', 'a page knows whose it is');
select is(public.clinic_name('nowhere'), null, 'and says nothing for a clinic that isn''t there');

-- ---------------------------------------------------------------- many phones, one address
insert into public.booking_attempts (clinic_id, ip_hash) select t.id('t-other'), 'shared' from generate_series(1, 40);
create function t.book(p_slug text, p_at timestamptz) returns text language sql as $$
  select coalesce(r ->> 'code', 'ok') from public.book_appointment(p_slug, t.id('d_' || p_slug), p_at, 'منى علي', '+201000000002', 40, null, true, 'web', gen_random_uuid(), 'shared') r $$;
select is(t.book('t-other', t.at(7, '10:00')), 'too_many_attempts', 'forty attempts in an hour are enough at one clinic');
select is(t.book('t-near', t.at(7, '10:00')), 'ok', 'and don''t stop the patients of another');

select * from finish();
rollback;
