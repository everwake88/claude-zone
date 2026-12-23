-- "وكل واحد شايف اللي يخصه بس": checked against the database, role by role.
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

-- ------------------------------------------------ two clinics, one account per role
create schema t;
create table t.ids (k text primary key, id uuid not null default gen_random_uuid());
insert into t.ids (k) values ('owner'), ('secretary'), ('doc_a'), ('doc_b'), ('lab_staff'), ('lab_doctor'),
  ('other_owner'), ('newcomer'), ('stopped');
create function t.id(p text) returns uuid language sql stable as $$ select id from t.ids where k = p $$;
create function t.be(p text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.id(p), 'role', 'authenticated')::text, true);
end $$;
grant usage on schema t to anon, authenticated;
grant select on t.ids to anon, authenticated;
grant execute on all functions in schema t to anon, authenticated;

insert into auth.users (id, email) select id, k || '@test.local' from t.ids;
insert into public.clinics (slug, name) values ('t-one', 'One'), ('t-two', 'Two');
insert into t.ids select 'c1', id from public.clinics where slug = 't-one';
insert into t.ids select 'c2', id from public.clinics where slug = 't-two';
insert into public.specialties (id, clinic_id, slug, name)
  values (gen_random_uuid(), t.id('c1'), 'heart', 'قلب'), (gen_random_uuid(), t.id('c2'), 'heart', 'قلب');
insert into t.ids select 's1', id from public.specialties where clinic_id = t.id('c1');
insert into t.ids select 's2', id from public.specialties where clinic_id = t.id('c2');
insert into t.ids (k) values ('d_a'), ('d_b'), ('d_other');
insert into public.doctors (id, clinic_id, specialty_id, name, title, fee) values
  (t.id('d_a'), t.id('c1'), t.id('s1'), 'A', 'A', 100),
  (t.id('d_b'), t.id('c1'), t.id('s1'), 'B', 'B', 100),
  (t.id('d_other'), t.id('c2'), t.id('s2'), 'X', 'X', 100);
select public.attach_staff(t.id('owner'), t.id('c1'), 'owner', 'Owner', null, null);
select public.attach_staff(t.id('secretary'), t.id('c1'), 'secretary', 'Sec', null, null);
select public.attach_staff(t.id('doc_a'), t.id('c1'), 'doctor', 'A', null, t.id('d_a'));
select public.attach_staff(t.id('doc_b'), t.id('c1'), 'doctor', 'B', null, t.id('d_b'));
select public.attach_staff(t.id('lab_staff'), t.id('c1'), 'lab_staff', 'Lab', null, null);
select public.attach_staff(t.id('lab_doctor'), t.id('c1'), 'lab_doctor', 'LabDoc', null, null);
select public.attach_staff(t.id('other_owner'), t.id('c2'), 'owner', 'Other', null, null);
select public.attach_staff(t.id('stopped'), t.id('c1'), 'secretary', 'Gone', null, null);
update public.profiles set must_change_password = false where clinic_id in (t.id('c1'), t.id('c2'));
update public.profiles set active = false where id = t.id('stopped');
select public.attach_staff(t.id('newcomer'), t.id('c1'), 'owner', 'New', null, null); -- still on one-time password

insert into t.ids (k) values ('p1'), ('p2'), ('px'), ('a1'), ('a2'), ('ax'), ('v1'), ('test'), ('order'), ('item');
insert into public.patients (id, clinic_id, name, name_key, phone) values
  (t.id('p1'), t.id('c1'), 'P1', 'p1', '+201000000001'),
  (t.id('p2'), t.id('c1'), 'P2', 'p2', '+201000000002'),
  (t.id('px'), t.id('c2'), 'PX', 'px', '+201000000003');
insert into public.appointments (id, clinic_id, doctor_id, patient_id, starts_at, ends_at) values
  (t.id('a1'), t.id('c1'), t.id('d_a'), t.id('p1'), now() + interval '2 days', now() + interval '2 days 20 minutes'),
  (t.id('a2'), t.id('c1'), t.id('d_b'), t.id('p2'), now() + interval '2 days', now() + interval '2 days 20 minutes'),
  (t.id('ax'), t.id('c2'), t.id('d_other'), t.id('px'), now() + interval '2 days', now() + interval '2 days 20 minutes');
insert into public.appointment_complaints values (t.id('a1'), t.id('c1'), 'وجع في الصدر');
insert into public.appointment_tokens values (t.id('a1'), t.id('c1'), 'secret-token');
insert into public.visits (id, clinic_id, appointment_id, doctor_id, patient_id)
  values (t.id('v1'), t.id('c1'), t.id('a1'), t.id('d_a'), t.id('p1'));
insert into public.patient_doctor_summaries (clinic_id, patient_id, doctor_id, summary)
  values (t.id('c1'), t.id('p1'), t.id('d_a'), 'ملخص');
insert into public.lab_tests (id, clinic_id, code, name, price, turnaround_hours)
  values (t.id('test'), t.id('c1'), 'FBS', 'سكر', 60, 3);
insert into public.lab_orders (id, clinic_id, visit_id, patient_id, ordering_doctor_id)
  values (t.id('order'), t.id('c1'), t.id('v1'), t.id('p1'), t.id('d_a'));
insert into public.lab_order_items (id, clinic_id, order_id, test_id)
  values (t.id('item'), t.id('c1'), t.id('order'), t.id('test'));

insert into t.ids (k) values ('e1'), ('ex'), ('n1'), ('nx');
insert into public.waitlist_entries (id, clinic_id, doctor_id, patient_id, from_date, to_date, token) values
  (t.id('e1'), t.id('c1'), t.id('d_a'), t.id('p2'), current_date + 1, current_date + 3, 'wait-token'),
  (t.id('ex'), t.id('c2'), t.id('d_other'), t.id('px'), current_date + 1, current_date + 3, 'wait-token-x');
insert into public.slot_openings (clinic_id, doctor_id, starts_at) values (t.id('c1'), t.id('d_a'), now() + interval '1 day');
insert into public.waitlist_offers (clinic_id, opening_id, entry_id) select clinic_id, id, t.id('e1') from public.slot_openings where clinic_id = t.id('c1');
insert into public.notifications (id, clinic_id, type, recipient, body, dedupe_key, message) values
  (t.id('n1'), t.id('c1'), 'reminder_24h', '+201000000001', 'x', 'k', '{"buttons": [{"reply": "confirm:secret-token"}]}'),
  (t.id('nx'), t.id('c2'), 'reminder_24h', '+201000000003', 'x', 'k', null);

-- ------------------------------------------------ every table is covered
select is((select count(*)::int from pg_class where relnamespace = 'public'::regnamespace
           and relkind = 'r' and not relrowsecurity), 0, 'row level security is on for every table');

-- ------------------------------------------------ patients (no login)
set local role anon;
select throws_ok('select * from public.appointments', '42501', null, 'anon cannot read bookings');
select throws_ok('select * from public.patients', '42501', null, 'anon cannot read patients');
select throws_ok($$select public.booking_by_token('secret-token')$$, '42501', null, 'anon cannot open a booking directly');
select throws_ok($$select public.book_appointment('t-one', null, now(), '', '', 1, '', true, 'qr', null, null)$$,
  '42501', null, 'anon cannot book around the server');

-- ------------------------------------------------ secretary
set local role authenticated;
select t.be('secretary');
select is((select count(*)::int from public.appointments), 2, 'secretary sees all bookings of the clinic only');
select is((select count(*)::int from public.patients), 2, 'secretary sees patient contacts of the clinic only');
select is((select count(*)::int from public.appointment_complaints), 0, 'secretary does not see complaints');
select is((select count(*)::int from public.visits), 0, 'secretary does not see visits');
select is((select count(*)::int from public.patient_doctor_summaries), 0, 'secretary does not see summaries');
select is((select count(*)::int from public.lab_orders), 1, 'secretary sees a lab order''s status');
select is((select count(*)::int from public.lab_order_items), 0, 'secretary does not see which tests');
select throws_ok('select * from public.appointment_tokens', '42501', null, 'secretary cannot read booking links');
select throws_ok('select * from public.access_log', '42501', null, 'the access log is not readable in the product');
select throws_ok($$update public.appointments set doctor_id = t.id('d_b')$$, '42501', null, 'secretary cannot rewrite a booking');
select is(public.set_appointment_status(t.id('a1'), 'confirmed') ->> 'ok', 'true', 'secretary confirms a booking');
select is(public.set_appointment_status(t.id('ax'), 'confirmed') ->> 'code', 'not_found', 'not another clinic''s booking');
select is(public.set_appointment_status(t.id('a1'), 'no_show') ->> 'code', 'too_early', 'no-show is refused before the time');
select is(public.set_staff_active(t.id('doc_a'), false) ->> 'code', 'not_allowed', 'secretary cannot stop accounts');
select is((select count(id)::int from public.notifications), 1, 'secretary reads the clinic''s messages only');
select throws_ok('select message from public.notifications', '42501', null, 'but not the codes behind their buttons');
select is((select count(id)::int from public.waitlist_entries), 1, 'secretary sees the clinic''s waitlist only');
select throws_ok('select token from public.waitlist_entries', '42501', null, 'but not the patients'' private links');
select is((select count(*)::int from public.waitlist_offers), 1, 'secretary sees who was offered what');
select is(public.remove_from_waitlist(t.id('ex')) ->> 'code', 'not_allowed', 'another clinic''s waitlist is out of reach');
select is(public.save_message_settings(24, 2, '08:00') ->> 'code', 'not_allowed', 'secretary cannot change the settings');
select is(public.set_staff_phone(t.id('doc_a'), '+201000000009') ->> 'code', 'not_allowed', 'nor where a doctor''s list goes');
select throws_ok('select public.claim_messages(1)', '42501', null, 'nor take messages out of the queue');

-- ------------------------------------------------ owner
select t.be('owner');
select is((select count(*)::int from public.profiles), 8, 'owner sees the clinic''s staff');
select is((select count(*)::int from public.visits), 0, 'owner does not see visits');
select is((select count(*)::int from public.appointment_complaints), 0, 'owner does not see complaints');
select is((select count(*)::int from public.lab_results), 0, 'owner does not see lab results');
select throws_ok($$update public.doctors set profile_id = t.id('owner') where id = t.id('d_a')$$,
  '42501', null, 'owner cannot take over a doctor''s account');
select throws_ok($$update public.profiles set role = 'doctor'$$, '42501', null, 'owner cannot rewrite roles');
select lives_ok($$update public.doctors set fee = 250 where id = t.id('d_a')$$, 'owner changes a fee');
select is(public.set_staff_active(t.id('owner'), false) ->> 'code', 'own_account', 'owner cannot lock themselves out');
select is(public.save_message_settings(48, null, '07:30') ->> 'ok', 'true', 'owner sets the reminder times');
select is(public.set_staff_phone(t.id('other_owner'), '+201000000009') ->> 'ok', 'false', 'not another clinic''s staff');
select throws_ok($$update public.clinics set settings = '{}'$$, '42501', null, 'settings are only saved through the check');
select throws_ok($$update public.clinics set wa_phone_id = '123456'$$, '42501', null, 'owner cannot point the clinic at another number');

-- ------------------------------------------------ doctors
select t.be('doc_a');
select is((select count(*)::int from public.appointments), 1, 'doctor sees own bookings only');
select is((select count(*)::int from public.patients), 1, 'doctor sees own patients only');
select is((select complaint from public.appointment_complaints), 'وجع في الصدر', 'treating doctor reads the complaint');
select is((select count(*)::int from public.visits), 1, 'treating doctor reads the visit');
select is((select count(*)::int from public.lab_order_items), 1, 'doctor follows own lab order');
select is((select count(id)::int from public.waitlist_entries), 0, 'doctor does not see the waitlist');
select is((select count(id)::int from public.notifications), 0, 'nor what was sent to patients');
select is((select fee from public.doctors where id = t.id('d_a')), 250, 'doctor reads the clinic''s doctors');
select throws_ok($$update public.visits set doctor_id = t.id('d_b')$$, '42501', null, 'a visit cannot be handed to another doctor');

select t.be('doc_b');
select is((select count(*)::int from public.visits), 0, 'another doctor does not see the visit');
select is((select count(*)::int from public.patient_doctor_summaries), 0, 'another doctor does not see the summary');
select is((select count(*)::int from public.appointment_complaints), 0, 'another doctor does not see the complaint');
select throws_ok($$insert into public.visits (clinic_id, appointment_id, doctor_id, patient_id)
  values (t.id('c1'), t.id('a1'), t.id('d_b'), t.id('p1'))$$, '42501', null, 'nor open a visit on that booking');

-- ------------------------------------------------ lab
select t.be('lab_staff');
select is((select count(*)::int from public.visits), 0, 'lab does not see consultation reports');
select is((select count(*)::int from public.patients), 0, 'lab does not see patient files');
select is((select count(id)::int from public.waitlist_entries) + (select count(id)::int from public.notifications), 0, 'nor the waitlist or messages');
select is((select patient_name from public.lab_order_patients()), 'P1', 'lab gets the name for the label');
insert into public.lab_results (item_id, clinic_id, values) values (t.id('item'), t.id('c1'), '{"glucose": 104}');
select is(public.approve_lab_item(t.id('item')) ->> 'code', 'not_allowed', 'lab staff cannot approve a result');
select throws_ok($$update public.lab_order_items set status = 'ready' where id = t.id('item')$$,
  '42501', null, 'nor mark it ready');

select t.be('doc_a');
select is((select count(*)::int from public.lab_results), 0, 'the doctor does not see an unapproved result');
select t.be('lab_doctor');
select is(public.approve_lab_item(t.id('item')) ->> 'ok', 'true', 'lab doctor approves');
select t.be('doc_a');
select is((select (values ->> 'glucose')::int from public.lab_results), 104, 'the approved result reaches the ordering doctor');

-- ------------------------------------------------ accounts that should see nothing
select t.be('stopped');
select is((select count(*)::int from public.appointments), 0, 'a stopped account sees nothing');
select t.be('newcomer');
select is((select count(*)::int from public.appointments), 0, 'an account on its one-time password sees nothing');
select is((select count(*)::int from public.profiles), 1, 'except its own profile');
select t.be('other_owner');
select is((select count(*)::int from public.patients where clinic_id = t.id('c1')), 0, 'another clinic sees nothing');

reset role;
select throws_ok($$update public.doctors set profile_id = t.id('owner') where id = t.id('d_a')$$,
  'P0001', 'doctor_account_is_permanent', 'even the server cannot move a doctor''s account');

select * from finish();
rollback;
