-- The consultation: who may open it, what may be written in it, and who hears it live.
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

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
  from (values ('t-visits')) v(slug);
insert into t.v select 'clinic', id::text from public.clinics where slug = 't-visits';
insert into public.specialties (clinic_id, slug, name) values (t.id('clinic'), 'heart', 'قلب');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select s.clinic_id, s.id, n, 'استشاري', 300 from public.specialties s, unnest(array['one', 'two']) n where s.clinic_id = t.id('clinic');
insert into t.v select name, id::text from public.doctors where clinic_id = t.id('clinic');

create function t.person(p_key text, p_role public.staff_role, p_doctor uuid default null) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.id('clinic'), p_role, p_key, null, p_doctor);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 'owner'), t.person('secretary', 'secretary'), t.person('lab', 'lab_staff'),
  t.person('doc1', 'doctor', t.id('one')), t.person('doc2', 'doctor', t.id('two'));
create function t.as(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.g(p_key), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema t to authenticated;

create function t.book(p_doctor text, p_key text, p_min int, p_status public.appointment_status) returns void language plpgsql as $$
declare v_patient uuid; v_id uuid;
begin
  insert into public.patients (clinic_id, name, name_key, phone) values (t.id('clinic'), p_key, p_key, '+2010' || lpad((random() * 99999999)::int::text, 8, '0'))
    returning id into v_patient;
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, fee, source)
    values (t.id('clinic'), t.id(p_doctor), v_patient, now() + make_interval(mins => p_min), now() + make_interval(mins => p_min + 15), p_status, 300, 'desk') returning id into v_id;
  insert into t.v values (p_key, v_id::text), (p_key || '.patient', v_patient::text);
end $$;
select t.book('one', 'amal', -40, 'arrived'), t.book('one', 'basem', -20, 'arrived'), t.book('one', 'carol', 0, 'confirmed'),
  t.book('one', 'later', 4000, 'confirmed'), t.book('one', 'gone', 40, 'cancelled'), t.book('one', 'done', -60, 'done'), t.book('two', 'other', 0, 'arrived');
create function t.status(p text) returns text language sql stable security definer as $$ select status::text from public.appointments where id = t.id(p) $$;
create function t.visit(p text) returns uuid language sql stable security definer as $$ select id from public.visits where appointment_id = t.id(p) $$;
grant execute on all functions in schema t to authenticated;

-- ---------------------------------------------------------------- «ابدأ»
select t.as('secretary');
select is(public.start_visit(t.id('amal')) ->> 'code', 'not_allowed', 'the front desk cannot open a consultation');
select t.as('owner');
select is(public.start_visit(t.id('amal')) ->> 'code', 'not_allowed', 'nor can the owner');
select t.as('doc2');
select is(public.start_visit(t.id('amal')) ->> 'code', 'not_allowed', 'nor can another doctor');
select t.as('doc1');
select is(public.start_visit(t.id('gone')) ->> 'code', 'cancelled', 'a cancelled booking does not start');
select is(public.start_visit(t.id('later')) ->> 'code', 'other_day', 'nor does one on another day');
select is(public.start_visit(t.id('amal')) ->> 'ok', 'true', 'the doctor starts');
select is(t.status('amal'), 'in_consultation', 'and the patient is inside');
select is((select count(*)::int from public.visits where appointment_id = t.id('amal') and ended_at is null), 1, 'one open visit');
select is(public.start_visit(t.id('amal')) ->> 'visit', t.visit('amal')::text, 'pressed again, it is the same visit');
select is(public.start_visit(t.id('basem')) ->> 'ok', 'true', 'the next one goes in');
select is(t.status('amal') || ' ' || t.status('basem'), 'done in_consultation', 'and the one before is done');
select isnt((select ended_at from public.visits where id = t.visit('amal')), null, 'with their visit ended');
select is(public.start_visit(t.id('amal')) ->> 'visit', t.visit('amal')::text, 'opening a finished visit');
select is(t.status('amal') || ' ' || t.status('basem'), 'done in_consultation', 'does not move the line');
select is(public.start_visit(t.id('done')) ->> 'ok', 'true', 'one the desk already closed can be written up');
select is(t.status('done') || ' ' || t.status('basem'), 'done in_consultation', 'and that does not move the line either');
select is(public.start_visit(t.id('carol')) ->> 'ok', 'true', 'a patient nobody marked as arrived can start');
reset role;
select ok((select arrived_at is not null and called_at is not null from public.appointments where id = t.id('carol')), 'and is marked as arrived and called');

update public.visits set ended_at = now() where id = t.visit('carol');
update public.appointments set status = 'arrived' where id = t.id('carol');
select t.as('doc1');
select is(public.start_visit(t.id('carol')) ->> 'visit', t.visit('carol')::text, 'sent back to the waiting room and in again, it is the same visit');
reset role;
select ok((select ended_at is null from public.visits where id = t.visit('carol')) and t.status('carol') = 'in_consultation', 'open once more');

-- ---------------------------------------------------------------- end, and go on
select t.as('doc2');
select is(public.end_visit(t.visit('carol')) ->> 'code', 'not_allowed', 'another doctor cannot end it');
select is(public.resume_visit(t.visit('amal')) ->> 'code', 'not_allowed', 'or reopen it');
select t.as('doc1');
select is(public.end_visit(t.visit('carol')), '{"ok": true, "moved": true}', 'the visit ends');
select is(t.status('carol'), 'done', 'and the patient is out');
select is(public.end_visit(t.visit('carol')), '{"ok": true, "moved": false}', 'ending twice is harmless');
select is(public.resume_visit(t.visit('carol')), '{"ok": true, "moved": true}', 'it can go on');
select is(t.status('carol'), 'in_consultation', 'with the patient inside again');
select is(public.resume_visit(t.visit('amal')), '{"ok": true, "moved": false}', 'going on with one while another is inside');
select is(t.status('amal') || ' ' || t.status('carol'), 'done in_consultation', 'does not put two inside');
select is(public.end_visit(t.visit('amal')) ->> 'ok', 'true', 'and it ends again');

-- ---------------------------------------------------------------- words
select ok(public.put_turns(t.visit('carol'), '[{"id":"a-1","voice":"a:1","text":"إيه اللي تاعبك؟"},{"id":"a-2","voice":"a:2","text":"بقالي"}]'), 'words are written');
select ok(public.put_turns(t.visit('carol'), '[{"id":"a-2","voice":"a:2","text":"بقالي أسبوعين بنهج"},{"id":"a-3","voice":"a:1","text":"من السلم؟"}]'), 'and grow');
select is((select string_agg(x ->> 'text', ' | ' order by i) from public.visits, jsonb_array_elements(transcript) with ordinality e(x, i) where id = t.visit('carol')),
  'إيه اللي تاعبك؟ | بقالي أسبوعين بنهج | من السلم؟', 'a turn that grew replaces itself, in its place');
select ok(public.put_turns(t.visit('carol'), '[{"id":"a-3","voice":"a:1","text":"من السلم؟"}]'), 'sent twice');
select is((select jsonb_array_length(transcript) from public.visits where id = t.visit('carol')), 3, 'is written once');
select throws_ok(format('select public.put_turns(%L, %L)', t.visit('carol'), '[{"id":"a-4","voice":"a:1","text":"x","audio":"UklGRg"}]'), '23514', null, 'no field but words');
select throws_ok(format('select public.put_turns(%L, %L)', t.visit('carol'), jsonb_build_array(jsonb_build_object('id', 'a-4', 'voice', 'a:1', 'text', repeat('UklGRgAA', 20)))),
  '23514', null, 'and no text that is not words');
select throws_ok(format('update public.visits set transcript = %L where id = %L', '{"a":1}', t.visit('carol')), '23514', null, 'a transcript is a list');
select t.as('doc2');
select ok(not public.put_turns(t.visit('carol'), '[{"id":"b-1","voice":"b:1","text":"غلط"}]'), 'another doctor writes nothing');
select is((select count(*)::int from public.visits where doctor_id = t.id('one')), 0, 'and reads nothing');
select t.as('secretary');
select is((select count(*)::int from public.visits), 0, 'nor does the front desk');
reset role;
update public.visits set ended_at = now() - interval '5 minutes' where id = t.visit('amal');
select t.as('doc1');
select ok(not public.put_turns(t.visit('amal'), '[{"id":"a-1","voice":"a:1","text":"كلام مريض تاني"}]'), 'an ended visit takes no more words');

-- ---------------------------------------------------------------- the report
select throws_ok(format('update public.visits set report_status = %L, saved_at = now() where id = %L', 'saved', t.visit('carol')), '23514', null, 'an empty report cannot be saved');
select lives_ok(format('update public.visits set report = %L, report_status = %L, saved_at = now(), follow_up_date = current_date + 14, voices = %L where id = %L',
  '{"plan":[]}', 'saved', '{"a:1":"doctor"}', t.visit('carol')), 'the doctor saves');
select throws_ok(format('update public.visits set transcript = %L where id = %L', '[]', t.visit('carol')), '23514', null, 'a saved visit keeps its words');
select throws_ok(format('update public.visits set report_status = %L where id = %L', 'draft', t.visit('carol')), '23514', null, 'and stays saved');
select lives_ok(format('update public.visits set report = %L where id = %L', '{"plan":[{"text":"تصحيح"}]}', t.visit('carol')), 'the doctor can still correct the report');
select ok(not public.put_turns(t.visit('carol'), '[{"id":"a-9","voice":"a:1","text":"بعد الحفظ"}]'), 'no words are added after saving');
select is(public.resume_visit(t.visit('carol')) ->> 'code', 'saved', 'or by going on with it');
select t.as('owner');
select is((select count(*)::int from public.visits), 0, 'the owner does not read a saved report');

-- ---------------------------------------------------------------- the phone
select t.as('doc2');
select is(public.mic_code(t.visit('basem')), null, 'no code for another doctor''s visit');
select t.as('doc1');
select is(public.mic_code(t.visit('amal')), null, 'or for one that is over');
select is(public.resume_visit(t.visit('amal')) ->> 'ok', 'true', 'open again');
select ok(length(public.mic_code(t.visit('amal'))) = 24, 'the desk gets a code');
reset role;
insert into t.v select 'code', null; insert into t.v select 'old', null;
create function t.new_code(p_k text) returns void language sql security definer as $$ update t.v set v = public.mic_code(t.visit('amal')) where k = p_k $$;
grant execute on function t.new_code(text) to authenticated;
select t.as('doc1');
select t.new_code('code'), t.new_code('old');
reset role;
select ok(not exists (select 1 from private.mic_codes where code_hash = t.g('code')), 'the code itself is not stored');
update private.mic_codes set expires_at = now() - interval '1 second' where code_hash = encode(extensions.digest(t.g('old'), 'sha256'), 'hex');
select t.as('doc2');
select is(public.mic_pair(t.g('code')) ->> 'code', 'other_doctor', 'another doctor''s phone is turned away');
select t.as('doc1');
select is(public.mic_pair(t.g('old')) ->> 'code', 'expired', 'a code from more than two minutes ago is over');
select is(public.mic_pair(t.g('code')) ->> 'visit', t.visit('amal')::text, 'the doctor''s phone is paired');
select is(public.mic_pair(t.g('code')) ->> 'code', 'expired', 'and the code works once');
select throws_ok('select * from private.mic_codes', '42501', null, 'codes cannot be read');

-- ---------------------------------------------------------------- live
-- The policies are what Realtime asks before it lets anyone join a private channel.
reset role;
create function t.may(p_topic text, p_extension text) returns text language plpgsql as $$
begin
  perform set_config('realtime.topic', p_topic, true);
  insert into realtime.messages (topic, extension, private) values (p_topic, p_extension, true);
  return 'yes';
exception when insufficient_privilege then return 'no';
end $$;
grant execute on all functions in schema t to authenticated;
select t.as('doc1');
select is(t.may('doctor:' || t.g('one'), 'broadcast'), 'yes', 'a doctor speaks on their own channel');
select is((select count(*)::int from realtime.messages), 1, 'and hears it');
select is(t.may('doctor:' || t.g('one'), 'persistence'), 'no', 'nothing said on it is kept');
select is(t.may('doctor:' || t.g('two'), 'broadcast'), 'no', 'not on another doctor''s');
select t.as('doc2');
select is(t.may('doctor:' || t.g('one'), 'broadcast') || (select count(*) from realtime.messages), 'no0', 'who can neither speak nor listen here');
select t.as('secretary');
select is(t.may('doctor:' || t.g('one'), 'broadcast') || (select count(*) from realtime.messages), 'no0', 'nor can the front desk');
select t.as('lab');
select is(t.may('doctor:', 'broadcast'), 'no', 'and having no doctor opens nothing');

select * from finish();
rollback;
