-- The live queue: the order, the estimates, what the desk can do, and who is told what.
begin;
create extension if not exists pgtap with schema extensions;
select plan(76);

create schema t;
grant usage on schema t to authenticated;
create table t.v (k text primary key, v text);
grant select on t.v to authenticated;
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.v where k = p $$;

-- Somewhere it is two in the afternoon, whenever this runs: "today" has room on both sides.
insert into public.clinics (slug, name, timezone, settings)
  select v.slug, v.slug, (select name from pg_timezone_names where name ~ '^Etc/GMT[+-]\d+$'
      and extract(hour from now() at time zone name) = 14 order by name limit 1), '{}'
  from (values ('t-queue'), ('t-other')) v(slug);
insert into t.v select slug, id::text from public.clinics where slug in ('t-queue', 't-other');
insert into public.specialties (clinic_id, slug, name) values (t.id('t-queue'), 'heart', 'قلب');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select s.clinic_id, s.id, n, 'استشاري', 300 from public.specialties s, unnest(array['one', 'two', 'three']) n
  where s.clinic_id = t.id('t-queue');
insert into t.v select name, id::text from public.doctors where clinic_id = t.id('t-queue');

create function t.person(p_key text, p_clinic text, p_role public.staff_role, p_doctor uuid default null) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.id(p_clinic), p_role, p_key, null, p_doctor);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 't-queue', 'owner'), t.person('secretary', 't-queue', 'secretary'),
  t.person('doc1', 't-queue', 'doctor', t.id('one')), t.person('doc2', 't-queue', 'doctor', t.id('two')),
  t.person('lab', 't-queue', 'lab_staff'), t.person('stranger', 't-other', 'secretary');
create function t.as(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.g(p_key), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- A booking p_min minutes from now, a quarter of an hour long.
create function t.book(p_doctor text, p_key text, p_min int, p_status public.appointment_status default 'booked') returns void
language plpgsql as $$
declare v_patient uuid; v_id uuid;
begin
  insert into public.patients (clinic_id, name, name_key, phone)
    values (t.id('t-queue'), p_key, p_key, '+2010' || lpad((select count(*) from public.patients)::text, 8, '0')) returning id into v_patient;
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, created_at)
    values (t.id('t-queue'), t.id(p_doctor), v_patient, now() + make_interval(mins => p_min), now() + make_interval(mins => p_min + 15),
      p_status, now() - interval '3 days') returning id into v_id;
  insert into public.appointment_tokens values (v_id, t.id('t-queue'), 'token-' || p_key);
  insert into t.v values (p_key, v_id::text);
end $$;

-- The line as text: name, how many before them, minutes from now. A dash: not in the line now.
create function t.line(p_doctor text) returns text language sql as $$
  select string_agg(v.k || ' ' || coalesce(l.ahead || ' ' || round(extract(epoch from l.turn_at - now()) / 60), '-'), ', ' order by l.place nulls last, a.starts_at)
  from private.queue_line(t.id(p_doctor)) l join public.appointments a on a.id = l.id join t.v on v.v = l.id::text $$;
-- What is due for one doctor's patients: name, type, how many before them.
create function t.due(p_doctor text) returns text language sql as $$
  select string_agg((m ->> 'patient') || ' ' || (m ->> 'type') || ' ' || (m ->> 'ahead'), ', ' order by m ->> 'turn_at')
  from private.due_turns() m join public.appointments a on a.id = (m ->> 'appointment_id')::uuid where a.doctor_id = t.id(p_doctor) $$;
-- As the app does with them, p_ago minutes ago.
create function t.tell(p_doctor text, p_ago int default 0, p_status text default 'sent') returns void language sql as $$
  insert into public.notifications (clinic_id, type, recipient, body, dedupe_key, status, appointment_id, about, created_at)
  select a.clinic_id, m ->> 'type', 'x', 'x', m ->> 'key', p_status, a.id, jsonb_build_object('ahead', m -> 'ahead', 'turn_at', m -> 'turn_at'), now() - make_interval(mins => p_ago)
  from private.due_turns() m join public.appointments a on a.id = (m ->> 'appointment_id')::uuid where a.doctor_id = t.id(p_doctor) $$;

grant execute on all functions in schema t to authenticated;

-- ------------------------------------------------ the order and the estimates
select t.book('one', 'a', -30, 'arrived'), t.book('one', 'b', -15, 'arrived'), t.book('one', 'c', 0, 'confirmed'),
  t.book('one', 'd', 15, 'arrived'), t.book('one', 'e', 30), t.book('one', 'f', 45), t.book('one', 'z', 24 * 60);
select is(t.line('one'), 'a 0 0, b 1 15, c 2 30, d 3 45, e 4 60, f 5 75', 'by time, one slot each; tomorrow is not in it');
select is(t.due('one'), null, 'before the doctor starts nobody is told anything');

select t.as('stranger');
select is(public.queue_next(t.id('one'), null, t.id('a')) ->> 'code', 'not_allowed', 'another clinic cannot move the line');
select is(public.queue_skip(t.id('a')) ->> 'code', 'not_allowed', 'nor skip');
select is(public.queue_back(t.id('one'), null) ->> 'code', 'not_allowed', 'nor go back');
select is(public.queue_board(), '[]', 'and sees none of it');
select t.as('lab');
select is(public.queue_next(t.id('one'), null, t.id('a')) ->> 'code', 'not_allowed', 'the lab does not run the line');
select is(public.queue_board(), '[]', 'or see it');
select t.as('doc2');
select is(public.queue_next(t.id('one'), null, t.id('a')) ->> 'code', 'not_allowed', 'a doctor does not run another doctor''s line');
select t.as('secretary');
select is(public.queue_next(t.id('one'), null, t.id('c')) ->> 'code', 'changed', 'someone who is not here cannot go in');
select is(public.queue_next(t.id('one'), null, null) ->> 'code', 'changed', 'nobody out and nobody in is not a step');
select is(public.queue_next(t.id('two'), null, t.id('a')) ->> 'code', 'changed', 'nor to another doctor');
select is(public.queue_next(t.id('one'), null, t.id('a')) ->> 'ok', 'true', 'the first one goes in');
select is(public.queue_next(t.id('one'), null, t.id('b')) ->> 'code', 'changed', 'a second tap from an old screen does nothing');
reset role;
select is((select status::text from public.appointments where id = t.id('a')), 'in_consultation', 'a is inside');
select is(t.line('one'), 'a 0 0, b 1 15, c 2 30, d 3 45, e 4 60, f 5 75', 'whoever is inside counts as one before you');

-- ------------------------------------------------ who is told
select is(t.due('one'), 'b your_turn_next 1, c queue_update 2, d queue_update 3, e queue_update 4, f queue_update 5',
  'the next one, and everyone within the hour');
select is((select count(*)::int from jsonb_array_elements(public.due_messages()) m where m ->> 'type' in ('queue_update', 'your_turn_next')
  and m #>> '{clinic,slug}' = 't-queue'), 5, 'they go out with the other messages');
update public.clinics set settings = '{"queue_messages": false}' where id = t.id('t-queue');
select is(t.due('one'), null, 'unless the clinic turned them off');
update public.clinics set settings = '{}' where id = t.id('t-queue');
select t.tell('one', 20);
select is(t.due('one'), null, 'each is told once');

-- The doctor is quicker: a out, b in, five minutes ago.
update public.appointments set called_at = now() - interval '20 minutes' where id = t.id('a');
select t.as('doc1');
select is(public.queue_next(t.id('one'), t.id('a'), t.id('b')) ->> 'ok', 'true', 'a doctor can call the next one');
reset role;
select is((select status || ' ' || (finished_at = now()) from public.appointments where id = t.id('a')), 'done true', 'whoever was inside is done');
select is(t.line('one'), 'b 0 0, c 1 15, d 2 30, e 3 45, f 4 60', 'and everyone moves up');
select is(t.due('one'), 'c your_turn_next 1, d queue_update 2', 'news only for the next one and for whom two are left');

-- Undo.
select t.as('secretary');
select is(public.queue_back(t.id('one'), t.id('a')) ->> 'code', 'changed', 'a step back from an old screen does nothing');
select is(public.queue_back(t.id('one'), t.id('b')) ->> 'ok', 'true', 'the last step can be taken back');
reset role;
select is(t.line('one'), 'a 0 -20, b 1 4, c 2 19, d 3 34, e 4 49, f 5 64', 'a is inside again, and running over');
select is((select called_at from public.appointments where id = t.id('b')), null, 'b waits again');
select t.as('secretary');
select is(public.queue_back(t.id('one'), t.id('a')) ->> 'ok', 'true', 'and the one before it');
select is(public.queue_back(t.id('one'), null) ->> 'code', 'too_late', 'until there is nothing to take back');
select is(public.queue_next(t.id('one'), null, t.id('a')) ->> 'ok', 'true', 'forward again');

-- ------------------------------------------------ skipping, coming late, not coming
select is(public.queue_skip(t.id('b')) ->> 'ok', 'true', 'b went out to the pharmacy');
select is(public.queue_skip(t.id('c')) ->> 'code', 'changed', 'someone who is not here is not skipped');
reset role;
select is(t.line('one'), 'a 0 0, c 1 15, d 2 30, b 3 45, e 4 60, f 5 75', 'the next one who is here goes before them');
select t.as('secretary');
select is(public.queue_skip(t.id('b')) ->> 'code', 'nobody_after', 'with nobody here after them there is nothing to skip to');
select is(public.set_appointment_status(t.id('e'), 'no_show') ->> 'code', 'too_early', 'nobody is a no-show before their time');
reset role;
select t.book('one', 'l', -45);
select is(t.line('one'), 'a 0 0, c 1 15, d 2 30, b 3 45, e 4 60, f 5 75, l -', 'long past their time and not here: not in the line');
select is(public.booking_by_token('token-l') -> 'turn' ->> 'ahead', null, 'and they get no number');
select t.as('secretary');
select is(public.set_appointment_status(t.id('l'), 'arrived') ->> 'ok', 'true', 'they do come');
reset role;
select is(t.line('one'), 'a 0 0, l 1 15, c 2 30, d 3 45, b 4 60, e 5 75, f 6 90', 'behind those already due, not in front of everyone');
select t.as('secretary');
select is(public.set_appointment_status(t.id('l'), 'confirmed') ->> 'ok', 'true', 'pressed by mistake');
reset role;
select is((select arrived_at is null and turn_at is null from public.appointments where id = t.id('l')), true, 'leaves no trace');
insert into public.notifications (clinic_id, type, recipient, body, dedupe_key, status, appointment_id, about, created_at)
  values (t.id('t-queue'), 'queue_update', 'x', 'x', 'told-l', 'sent', t.id('l'), jsonb_build_object('ahead', 3, 'turn_at', now()), now() - interval '1 hour');
select is(split_part(t.line('one'), ', ', 2), 'l 1 15', 'someone we told to come later is not late');
select t.as('secretary');
select is(public.set_appointment_status(t.id('l'), 'no_show') ->> 'ok', 'true', 'they never came');
select is(public.set_appointment_status(t.id('z'), 'arrived') ->> 'code', 'too_early', 'tomorrow''s patient has not arrived');
reset role;

-- ------------------------------------------------ someone early, and a doctor with a free moment
select t.book('two', 'g', 40), t.book('two', 'h', 60, 'arrived'), t.book('two', 'i', -10, 'arrived');
select is(t.line('two'), 'i 0 0, g 1 40, h 2 60', 'before the doctor starts, everyone at their own time');
select t.as('doc2');
select is(public.queue_next(t.id('two'), null, t.id('i')) ->> 'ok', 'true', 'the doctor starts');
reset role;
select is(t.line('two'), 'i 0 0, h 1 15, g 2 40', 'who is here goes before who is not, and nobody is told to come before their time');
update public.appointments set called_at = now() - interval '46 minutes' where id = t.id('i');
select is(t.due('two'), null, 'a line that stopped moving says nothing');
select is(public.booking_by_token('token-g') #>> '{turn,running}', 'false', 'and gives no estimate');
update public.appointments set called_at = now() - interval '13 hours' where id = t.id('i');
select isnt(public.due_messages(), null, 'the last patient of the day was never sent out');
select is((select status || ' ' || coalesce(finished_at::text, 'unknown') from public.appointments where id = t.id('i')), 'done unknown', 'they are done, and not measured');

-- ------------------------------------------------ how long a consultation takes
select is(private.consult_time(t.id('two')), interval '15 minutes', 'the slot, to begin with');
insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, called_at, finished_at)
  select t.id('t-queue'), t.id('two'), (select patient_id from public.appointments where id = t.id('g')), x.at, x.at + interval '15 minutes', 'done', x.at, x.at + x.took
  from (select now() - make_interval(days => 2, hours => n) as at, case n when 5 then interval '5 seconds' when 6 then interval '5 hours' else interval '10 minutes' end as took
        from generate_series(1, 6) n) x;
select is(private.consult_time(t.id('two')), interval '15 minutes', 'four real ones are too few, and a mis-tap is not one');
insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, called_at, finished_at)
  select t.id('t-queue'), t.id('two'), (select patient_id from public.appointments where id = t.id('g')), now() - interval '3 days', now() - interval '3 days' + interval '15 minutes',
    'done', now() - interval '3 days', now() - interval '3 days' + interval '20 minutes';
select is(private.consult_time(t.id('two')), interval '12 minutes', 'then the average of the real ones');

-- ------------------------------------------------ few messages, and true ones
select t.book('three', 'p', -5, 'in_consultation'), t.book('three', 'q', 10), t.book('three', 'r', 25), t.book('three', 's', 40), t.book('three', 'u', 150);
update public.appointments set called_at = now() where id = t.id('p');
select is(t.due('three'), 'q your_turn_next 1, r queue_update 2, s queue_update 3', 'not two hours before');
select t.tell('three', 5, 'queued');
update public.appointments set called_at = now() - interval '44 minutes' where id = t.id('p');
update public.notifications set about = about || jsonb_build_object('turn_at', now()) where appointment_id = t.id('s');
select is(t.due('three'), null, 'nothing on top of a message from five minutes ago');
update public.notifications set created_at = now() - interval '11 minutes' where appointment_id = t.id('s');
select is(t.due('three'), 's queue_update 3', 'a quarter of an hour''s difference is news');
insert into public.notifications (clinic_id, type, recipient, body, dedupe_key, status, appointment_id, about, created_at)
  select t.id('t-queue'), 'queue_update', 'x', 'x', 'more-' || n, 'sent', t.id('s'), jsonb_build_object('ahead', 3, 'turn_at', now()), now() - make_interval(mins => 11 + n)
  from generate_series(1, 3) n;
select is(t.due('three'), null, 'but four are enough');
select t.as('secretary');
select is(public.set_appointment_status(t.id('q'), 'arrived') ->> 'ok', 'true', 'q arrives');
select is(public.queue_next(t.id('three'), t.id('p'), t.id('q')) ->> 'ok', 'true', 'and goes in');
reset role;
select is((select status || ' ' || error from public.notifications where appointment_id = t.id('q')), 'skipped turn_passed',
  'before n8n collected "you are next": it is not sent');
update public.appointments set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where id = t.id('r');
select is((select status from public.notifications where appointment_id = t.id('r')), 'skipped', 'nor is it to someone who moved to another day');

-- ------------------------------------------------ the patient asks
select is((public.booking_by_token('token-c') -> 'turn') - 'at'::text, '{"ahead": 1, "next": true, "running": true}', 'their page has their place');
select is(public.booking_by_token('token-z') -> 'turn', 'null'::jsonb, 'but not on another day');
select is(public.booking_by_token('token-q') -> 'turn', 'null'::jsonb, 'nor while they are inside');
select is(public.booking_by_token('token-p') -> 'turn', 'null'::jsonb, 'nor once they have been in');
insert into public.conversations (clinic_id, channel, external_thread_id, phone) select t.id('t-queue'), 'whatsapp', p.phone, p.phone
  from public.patients p join public.appointments a on a.patient_id = p.id where a.id in (t.id('b'), t.id('a'));
select is((select (private.chat_bookings(v) #> '{0}') - '{token,starts_at,doctor}'::text[] #- '{turn,at}' from public.conversations v join public.patients p on p.phone = v.phone and p.clinic_id = v.clinic_id
    where p.name = 'b'), '{"open": false, "patient": "b", "status": "arrived", "away": false, "turn": {"ahead": 3, "next": false, "running": true}}',
  'the assistant knows it too, after the booked time has passed');
select is((select private.chat_bookings(v) from public.conversations v join public.patients p on p.phone = v.phone and p.clinic_id = v.clinic_id where p.name = 'a'), '[]',
  'until they are in');

-- ------------------------------------------------ the desk's screen
select t.as('secretary');
select is((select string_agg(l #>> '{doctor,name}', ' ' order by l #>> '{doctor,name}') from jsonb_array_elements(public.queue_board()) l), 'one three two', 'the secretary sees every doctor who has patients today');
select is((select count(*)::int from jsonb_array_elements(public.queue_board()) l, jsonb_array_elements(l -> 'people') p where p ->> 'token' is null), 0, 'with the link each patient has');
select t.as('doc1');
select is((select string_agg(l #>> '{doctor,name}', ' ') from jsonb_array_elements(public.queue_board()) l), 'one', 'a doctor sees their own');
select is((select count(*)::int from jsonb_array_elements(public.queue_board()) l, jsonb_array_elements(l -> 'people') p where p ->> 'token' is not null or p ->> 'told' is not null), 0, 'without the patients'' links');
reset role;
select ok(not has_function_privilege('anon', 'public.queue_board()', 'execute') and not has_function_privilege('anon', 'public.queue_next(uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.queue_skip(uuid)', 'execute') and not has_function_privilege('anon', 'public.queue_back(uuid, uuid)', 'execute'), 'visitors can call none of it');

select t.as('owner');
select is(public.save_message_settings(24, 2, '08:00', false) ->> 'ok', 'true', 'the owner turns the messages off');
reset role;
select is((select settings ->> 'queue_messages' from public.clinics where id = t.id('t-queue')), 'false', 'and it is kept');

select * from finish();
rollback;
