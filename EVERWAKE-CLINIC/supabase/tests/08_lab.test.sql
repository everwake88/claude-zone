-- The lab: an order's whole life, who may do each step, and every way a stranger could try to read a result.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema t;
grant usage on schema t to authenticated;
create table t.v (k text primary key, v text);
grant select on t.v to authenticated;
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.v where k = p $$;

-- Somewhere it is two in the afternoon, whenever this runs: results are not announced at night.
insert into public.clinics (slug, name, timezone, settings)
  select v.slug, v.slug, (select name from pg_timezone_names where name ~ '^Etc/GMT[+-]\d+$'
      and extract(hour from now() at time zone name) = 14 order by name limit 1), '{}'
  from (values ('t-lab'), ('t-else')) v(slug);
insert into t.v select slug, id::text from public.clinics where slug in ('t-lab', 't-else');
insert into public.specialties (clinic_id, slug, name) select id, 'heart', 'قلب' from public.clinics where slug in ('t-lab', 't-else');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select s.clinic_id, s.id, n, 'استشاري', 300 from public.specialties s, unnest(array['one', 'two']) n where s.clinic_id = t.id('t-lab');
insert into t.v select 'd_' || name, id::text from public.doctors where clinic_id = t.id('t-lab');

create function t.person(p_key text, p_clinic text, p_role public.staff_role, p_doctor uuid default null) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.id(p_clinic), p_role, p_key, null, p_doctor);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 't-lab', 'owner'), t.person('secretary', 't-lab', 'secretary'), t.person('staff', 't-lab', 'lab_staff'), t.person('labdoc', 't-lab', 'lab_doctor'),
  t.person('doc1', 't-lab', 'doctor', t.id('d_one')), t.person('doc2', 't-lab', 'doctor', t.id('d_two')), t.person('stranger', 't-else', 'lab_doctor');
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
grant execute on all functions in schema t to authenticated;

insert into public.lab_tests (clinic_id, code, name, price, prep_instructions, turnaround_hours, sensitive, fields, active) values
  (t.id('t-lab'), 'FBS', 'سكر صايم', 60, 'صايم من ٨ لـ ١٠ ساعات.', 3, false, '[{"label": "", "unit": "mg/dL", "range": "70-99"}]', true),
  (t.id('t-lab'), 'CBC', 'صورة دم', 150, null, 4, false, '[]', true),
  (t.id('t-lab'), 'HIV', 'نقص المناعة', 300, null, 24, true, '[]', true),
  (t.id('t-lab'), 'OLD', 'تحليل اتوقف', 10, null, 1, false, '[]', false),
  (t.id('t-else'), 'FBS', 'سكر عيادة تانية', 60, null, 3, false, '[]', true);
insert into t.v select 'x_' || code, id::text from public.lab_tests where clinic_id = t.id('t-lab');
insert into t.v select 'x_other', id::text from public.lab_tests where clinic_id = t.id('t-else');

create function t.visit(p_key text, p_doctor text, p_ago interval) returns void language plpgsql as $$
declare v_patient uuid; v_appt uuid; v_visit uuid;
begin
  insert into public.patients (clinic_id, name, name_key, phone, birth_year) values (t.id('t-lab'), p_key, private.name_key(p_key), '+2010' || lpad((random() * 99999999)::int::text, 8, '0'), 1970)
    returning id into v_patient;
  insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status) values
    (t.id('t-lab'), t.id(p_doctor), v_patient, now() - p_ago, now() - p_ago + interval '15 minutes', 'done') returning id into v_appt;
  insert into public.visits (clinic_id, appointment_id, doctor_id, patient_id, started_at) values (t.id('t-lab'), v_appt, t.id(p_doctor), v_patient, now() - p_ago) returning id into v_visit;
  insert into t.v values (p_key, v_visit::text), (p_key || '.patient', v_patient::text);
end $$;
select t.visit('محمد علي', 'd_one', '1 hour'), t.visit('سعاد', 'd_one', '2 hours'), t.visit('قديم', 'd_one', '9 days'), t.visit('ليلى', 'd_two', '1 hour');

-- ------------------------------------------------ the doctor orders
create function t.order(p_visit text, p_tests text[]) returns jsonb language sql as $$
  select public.order_tests(t.id(p_visit), array(select t.id('x_' || k) from unnest(p_tests) k)) $$;
grant execute on function t.order(text, text[]) to authenticated;

select t.as('doc2');
select is(t.order('محمد علي', '{FBS}') ->> 'code', 'not_allowed', 'only for one''s own visit');
select t.as('secretary');
select is(t.order('محمد علي', '{FBS}') ->> 'code', 'not_allowed', 'and only a doctor');
select t.as('doc1');
select is(t.order('قديم', '{FBS}') ->> 'code', 'old_visit', 'not for last week''s visit');
select is(t.order('محمد علي', '{}') ->> 'code', 'empty', 'an order has something in it');
select is(t.order('محمد علي', '{other}') ->> 'code', 'unknown_test', 'not another clinic''s test');
select is(t.order('محمد علي', '{OLD}') ->> 'code', 'unknown_test', 'nor one that was put away');
select is(t.order('محمد علي', '{FBS,CBC,FBS}') ->> 'changed', 'true', 'two tests, one of them pressed twice');
select is((select count(*)::int from public.lab_order_items), 2, 'make two samples');
select is(t.order('محمد علي', '{FBS,CBC}') ->> 'changed', 'false', 'pressing again changes nothing');
select is((select count(*)::int from public.lab_orders), 1, 'one order per visit');
select is((select string_agg(sample_code, ' ' order by sample_code) from public.lab_order_items), '1001-1 1001-2', 'every sample has its own code');
select is((select sum(price)::int from public.lab_order_items), 210, 'with the price of the day');
select t.server();
insert into t.v select 'o1', id::text from public.lab_orders where clinic_id = t.id('t-lab');
insert into t.v select 'i_' || lt.code, i.id::text from public.lab_order_items i join public.lab_tests lt on lt.id = i.test_id where i.clinic_id = t.id('t-lab');

-- ------------------------------------------------ the patient hears how to prepare
create function t.due(p_type text) returns jsonb language sql as $$
  select coalesce(jsonb_agg(m), '[]'::jsonb) from jsonb_array_elements(public.due_messages()) m where m ->> 'type' = p_type and m -> 'clinic' ->> 'slug' = 't-lab' $$;
create function t.sent(m jsonb, p_status text default 'sent') returns void language sql as $$
  insert into public.notifications (clinic_id, type, recipient, body, message, dedupe_key, order_id, status) values ((m -> 'clinic' ->> 'id')::uuid, m ->> 'type', m ->> 'phone', 'x', '{"values": ["سكر صايم"]}', m ->> 'key', (m ->> 'order_id')::uuid, p_status) $$;
insert into t.v select 'prep', t.due('lab_prep') ->> 0;
select is(jsonb_array_length(t.g('prep')::jsonb -> 'tests'), 2, 'instructions are due at once, for both tests');
select is(t.g('prep')::jsonb ->> 'doctor', 'one', 'and name the doctor');
select t.sent(t.g('prep')::jsonb, 'queued');
select is(t.due('lab_prep'), '[]'::jsonb, 'once');
select is((select count(*)::int from public.notifications where order_id = t.id('o1') and message is not null), 1, 'what it says is kept while it waits');
select t.as('doc1');
select is(t.order('محمد علي', '{FBS,CBC,HIV}') ->> 'changed', 'true', 'one more test');
select t.server();
select is((select status || ' ' || error from public.notifications where dedupe_key = t.g('prep')::jsonb ->> 'key'), 'skipped order_changed', 'what was not sent yet is replaced');
select is(jsonb_array_length(t.due('lab_prep') -> 0 -> 'tests'), 3, 'by instructions for the new list');
select t.sent(t.due('lab_prep') -> 0);
insert into t.v select 'i_HIV', i.id::text from public.lab_order_items i where i.test_id = t.id('x_HIV');

select public.due_messages();
select is((select count(*)::int from public.notifications where order_id = t.id('o1') and message is not null), 0, 'and not once it has left');

-- ------------------------------------------------ who sees the order
select t.as('secretary');
select is((select status from public.lab_orders), 'ordered', 'the front desk sees that there is an order');
select is((select count(*)::int from public.lab_order_items) + (select count(*)::int from public.lab_results), 0, 'not what is in it');
select is(public.lab_board(), '[]'::jsonb, 'nor the board');
select is(public.lab_order(t.id('o1')), null, 'nor one order');
select t.as('owner');
select is(public.lab_board(), '[]'::jsonb, 'nor does the owner');
select t.as('doc2');
select is((select count(*)::int from public.lab_orders) + (select count(*)::int from public.lab_order_items), 0, 'nor another doctor');
select t.as('stranger');
select is(public.lab_board(), '[]'::jsonb, 'nor another clinic''s lab');
select is(public.move_samples(t.id('o1'), 'collected') ->> 'code', 'not_allowed', 'which can''t touch it either');
select t.as('staff');
select is(public.lab_board() -> 0 ->> 'patient', 'محمد علي', 'the lab sees it under the patient''s name');
select is(jsonb_array_length(public.lab_board() -> 0 -> 'items'), 3, 'with its three samples');
select ok(not (public.lab_board() -> 0 ? 'phone') and not (public.lab_board()::text like '%+2010%'), 'and no phone number');
select is(jsonb_array_length(public.lab_board('محمد على')), 1, 'found by name, however it is spelled');
select is(jsonb_array_length(public.lab_board('1001-2')), 1, 'or by the code on a label');
select is(public.lab_board('%'), public.lab_board('_'), 'a sign that means "anything" to the database means nothing here');

-- ------------------------------------------------ samples
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"value": "104"}]}', null, true) ->> 'code', 'changed', 'no result before there is a sample');
select is(public.move_samples(t.id('o1'), 'processing') ->> 'code', 'changed', 'nor analysis');
select is(public.move_samples(t.id('o1'), 'ready') ->> 'code', 'changed', 'and "ready" is not a step anyone can press');
select is(public.move_samples(t.id('o1'), 'collected', array[t.id('i_FBS'), t.id('i_CBC')]) ->> 'moved', '2', 'two samples are drawn');
select is((select expected_at - collected_at from public.lab_order_items where id = t.id('i_FBS')), interval '3 hours', 'each is expected when its test says');
select is((select status from public.lab_orders where id = t.id('o1')), 'in_progress', 'the order is in the lab');
select is(public.move_samples(t.id('o1'), 'ordered', array[t.id('i_CBC')]) ->> 'ok', 'true', 'a wrong press is taken back');
select is((select sample_code || ' ' || (collected_at is null) from public.lab_order_items where id = t.id('i_CBC')), '1001-2 true', 'and keeps its label');
select is(public.move_samples(t.id('o1'), 'collected') ->> 'moved', '2', 'everything that waits, at once');
select t.as('doc1');
select is(t.order('محمد علي', '{FBS,CBC}') ->> 'code', 'already_drawn', 'the doctor can''t take off what was drawn');
select t.as('staff');
select is(public.move_samples(t.id('o1'), 'processing') ->> 'moved', '3', 'analysis starts');
select is(public.move_samples(t.id('o1'), 'ordered', array[t.id('i_CBC')]) ->> 'ok', 'true', 'a bad sample is drawn again');
select is((select sample_code from public.lab_order_items where id = t.id('i_CBC')), '1001-4', 'in a new tube with a new code');
select is(public.move_samples(t.id('o1'), 'collected') ->> 'moved', '1', 'and joins the others');

-- ------------------------------------------------ results
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"value": 104}]}', null, true) ->> 'code', 'invalid', 'a result is text');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"value": "104", "advice": "x"}]}', null, true) ->> 'code', 'invalid', 'and nothing but a result');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{}', null, true) ->> 'code', 'empty', 'an empty one can''t be sent');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{}', t.g('t-lab') || '/' || t.g('i_CBC') || '/abcdefgh.pdf', true) ->> 'code', 'no_file', 'nor another sample''s file');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{}', t.g('t-lab') || '/' || t.g('i_FBS') || '/abcdefgh.pdf', true) ->> 'code', 'no_file', 'nor one that was never uploaded');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"label": "", "value": "10", "unit": "mg/dL", "range": "70-99", "flag": "low"}]}', null, false) ->> 'ok', 'true', 'saved half way');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"label": "", "value": "104", "unit": "mg/dL", "range": "70-99", "flag": "high"}]}', null, true) ->> 'ok', 'true', 'sent to the lab doctor');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"value": "1"}]}', null, true) ->> 'code', 'changed', 'who has it now');
select is(public.approve_results(t.id('o1'), array[t.id('i_FBS')]) ->> 'code', 'not_allowed', 'lab staff can''t approve');
select t.as('doc1');
select is((select count(*)::int from public.lab_results), 0, 'the doctor doesn''t see a result nobody approved');
select is((select status::text from public.lab_order_items where id = t.id('i_FBS')), 'review', 'only that it is being reviewed');
select is(public.approve_results(t.id('o1'), array[t.id('i_FBS')]) ->> 'code', 'not_allowed', 'and can''t approve it');
select t.as('stranger');
select is(public.approve_results(t.id('o1'), array[t.id('i_FBS')]) ->> 'code', 'not_allowed', 'nor can another clinic''s lab doctor');
select t.as('labdoc');
select is(public.move_samples(t.id('o1'), 'processing', array[t.id('i_FBS')], 'اعد التحليل') ->> 'ok', 'true', 'the lab doctor sends it back');
select t.as('staff');
select is(public.lab_order(t.id('o1')) #>> '{items,0,note}', 'اعد التحليل', 'with a reason the lab reads');
select is(public.save_result(t.id('o1'), t.id('i_FBS'), '{"items": [{"label": "", "value": "101", "unit": "mg/dL", "range": "70-99", "flag": "high"}]}', null, true) ->> 'ok', 'true', 'done again');
select t.as('labdoc');
select is(public.approve_results(t.id('o1'), array[t.id('i_FBS'), t.id('i_CBC')]) ->> 'approved', '1', 'approved, and only what was reviewed');
select is((select note from public.lab_results where item_id = t.id('i_FBS')), null, 'the reason is gone');
select t.as('doc1');
select is((select values #>> '{items,0,value}' from public.lab_results), '101', 'the doctor who asked sees it at once');
select is(public.new_results() #>> '{0,patient}', 'محمد علي', 'and is told whose is new');
select is((public.new_results() #>> '{0,left}')::int, 2, 'and what is still coming');
select public.saw_results(t.id('محمد علي.patient'));
select is(public.new_results(), '[]'::jsonb, 'until they have looked');
select t.as('doc2');
select is((select count(*)::int from public.lab_results), 0, 'another doctor sees nothing');
select t.as('secretary');
select is((select count(*)::int from public.lab_results), 0, 'nor the front desk');
select t.server();
select is(t.due('lab_result_ready') || t.due('lab_result_pickup'), '[]'::jsonb, 'the patient hears when all of it is ready, not one by one');

select t.as('staff');
select public.move_samples(t.id('o1'), 'processing');
select public.save_result(t.id('o1'), t.id('i_CBC'), '{"items": [{"label": "Hb", "value": "13.1"}]}', null, true), public.save_result(t.id('o1'), t.id('i_HIV'), '{"items": [{"value": "Negative"}]}', null, true);
select t.as('labdoc');
select is(public.approve_results(t.id('o1'), array[t.id('i_CBC'), t.id('i_HIV')]) ->> 'ready', 'true', 'the last one makes the order ready');

-- ------------------------------------------------ the patient's link and code
select t.server();
insert into t.v select 'ready', t.due('lab_result_ready') ->> 0;
insert into t.v select 'link', t.g('ready')::jsonb ->> 'token';
select ok(t.g('link') ~ '^[\w-]{24}$', 'the patient is told, with a link');
select t.sent(t.g('ready')::jsonb);
select is(t.due('lab_result_ready'), '[]'::jsonb, 'once');
select is((select count(*)::int from public.result_links where token_hash = t.g('link')), 0, 'the link itself is not kept');
select is(public.result_by_token(t.g('link')) ->> 'state', 'code', 'it asks for a code');
select ok(not (public.result_by_token(t.g('link')) ?| array['patient', 'items', 'doctor']), 'and shows nothing else, not even a name');
select is(public.result_by_token('x'), null, 'a made-up link opens nothing');
insert into t.v select 'otp', public.ask_result_code(t.g('link')) ->> 'otp';
select ok(t.g('otp') ~ '^\d{6}$', 'a code is made');
select is(public.ask_result_code(t.g('link')) ->> 'code', 'too_soon', 'not two in a minute');
select is((select count(*)::int from public.result_links where otp_hash = t.g('otp')), 0, 'the code is not kept either');
create function t.wrong() returns text language sql as $$ select lpad(((t.g('otp')::int + 1) % 1000000)::text, 6, '0') $$;
select is(public.open_result(t.g('link'), t.wrong()) ->> 'code', 'wrong', 'a wrong code');
select is(public.open_result(t.g('link'), null) ->> 'code', 'wrong', 'or none');
insert into t.v select 'view', public.open_result(t.g('link'), t.g('otp')) ->> 'view';
select ok(t.g('view') is not null, 'the right code opens it');
select is(public.open_result(t.g('link'), t.g('otp')) ->> 'code', 'code_over', 'once');
insert into t.v select 'page', public.result_by_token(t.g('link'), t.g('view'))::text;
select is(t.g('page')::jsonb ->> 'state', 'open', 'the page shows the result');
select is((select string_agg(i ->> 'name', ', ') from jsonb_array_elements(t.g('page')::jsonb -> 'items') i), 'سكر صايم, صورة دم', 'without the test that is handed over in person');
select ok(not (t.g('page') like '%نقص المناعة%' or t.g('page') like '%Negative%'), 'which it doesn''t name');
select is(t.g('page')::jsonb ->> 'pickup', 'true', 'only that something waits at the lab');
select is(public.result_by_token(t.g('link'), 'x') ->> 'state', 'code', 'another phone with the same link is asked for a code');
update public.result_links set view_expires_at = now() - interval '1 second';
select is(public.result_by_token(t.g('link'), t.g('view')) ->> 'state', 'code', 'half an hour later, so is this one');

-- Guessing: five tries to a code, five codes to a link.
update public.result_links set code_sent_at = now() - interval '2 minutes';
update t.v set v = public.ask_result_code(t.g('link')) ->> 'otp' where k = 'otp';
select is((select string_agg(public.open_result(t.g('link'), t.wrong()) ->> 'code', ' ') from generate_series(1, 5)), 'wrong wrong wrong wrong code_over', 'the fifth wrong try ends the code');
select is(public.open_result(t.g('link'), t.g('otp')) ->> 'code', 'code_over', 'so the right one is too late');
update public.result_links set code_sent_at = null, codes = 5;
select is(public.ask_result_code(t.g('link')) ->> 'code', 'too_many', 'and there are only five codes');
update public.result_links set codes = 1, otp_expires_at = now() - interval '1 second', otp_hash = private.code_hash(id, '123456'), attempts = 0;
select is(public.open_result(t.g('link'), '123456') ->> 'code', 'code_over', 'a code is good for ten minutes');

-- The link runs out, and a new one goes to the patient.
select is(public.renew_result_link(t.g('link')) ->> 'code', 'still_good', 'no second link while one works');
update public.result_links set expires_at = now() - interval '1 second';
select is(public.result_by_token(t.g('link')) ->> 'state', 'expired', 'three days later it is over');
select is(public.ask_result_code(t.g('link')) ->> 'code', 'expired', 'and gives no codes');
insert into t.v select 'link2', public.renew_result_link(t.g('link')) ->> 'token';
select is(public.result_by_token(t.g('link2')) ->> 'state', 'code', 'a new one works the same way');
update public.result_links set expires_at = now() - interval '1 second';
select is(public.renew_result_link(t.g('link2')) ->> 'code', 'too_many', 'but not all day long');

-- ------------------------------------------------ approved by mistake
update public.result_links set expires_at = now() + interval '1 day';
select t.as('staff');
select is(public.reopen_result(t.id('o1'), t.id('i_CBC')) ->> 'code', 'not_allowed', 'only the lab doctor takes a result back');
select t.as('labdoc');
select is(public.reopen_result(t.id('o1'), t.id('i_CBC')) ->> 'ok', 'true', 'which leaves');
select t.as('doc1');
select is((select count(*)::int from public.lab_results where item_id = t.id('i_CBC')), 0, 'the doctor''s screen');
select t.server();
update public.result_links set view_hash = private.code_hash(id, 'v'), view_expires_at = now() + interval '5 minutes';
select is(jsonb_array_length(public.result_by_token(t.g('link'), 'v') -> 'items'), 1, 'and the patient''s page');
select is(public.result_by_token(t.g('link'), 'v') ->> 'checking', 'true', 'which says that part is being checked');
select t.as('labdoc');
select is(public.save_result(t.id('o1'), t.id('i_CBC'), '{"items": [{"label": "Hb", "value": "11.3", "flag": "low"}]}', null, true) ->> 'ok', 'true', 'the lab doctor corrects it in place');
select is(public.approve_results(t.id('o1'), array[t.id('i_CBC')]) ->> 'ready', 'true', 'and approves it again');
select t.server();
select is(jsonb_array_length(t.due('lab_result_ready')), 1, 'so the patient is told again');
update public.clinics set settings = '{"offers_from_hour": 15}' where id = t.id('t-lab');
select is(t.due('lab_result_ready'), '[]'::jsonb, 'but not at night');
update public.clinics set settings = '{}' where id = t.id('t-lab');

select t.as('staff');
select is(public.hand_over(t.id('o1')) ->> 'ok', 'true', 'the patient takes the paper');
select is(public.lab_board(), '[]'::jsonb, 'and the order leaves the board');
select is(jsonb_array_length(public.lab_board('1001')), 1, 'but can still be found');
select t.server();
select is(t.due('lab_result_ready'), '[]'::jsonb, 'nobody is told to come for what they have');

-- ------------------------------------------------ only a test that never leaves on WhatsApp
select t.as('doc1');
select is(t.order('سعاد', '{HIV}') ->> 'ok', 'true', 'a second patient');
select t.server();
insert into t.v select 'o2', o.id::text from public.lab_orders o where o.visit_id = t.id('سعاد');
insert into t.v select 'i2', i.id::text from public.lab_order_items i where i.order_id = t.id('o2');
select is(t.due('lab_prep') #>> '{0,tests,0,sensitive}', 'true', 'the message is told to leave the name out');
select t.as('staff');
select public.move_samples(t.id('o2'), 'collected'), public.save_result(t.id('o2'), t.id('i2'), '{"items": [{"value": "Negative"}]}', null, true);
select t.as('labdoc');
select public.approve_results(t.id('o2'), array[t.id('i2')]);
select t.server();
select is(jsonb_array_length(t.due('lab_result_pickup')), 1, 'ready, to be collected at the lab');
select is(t.due('lab_result_ready'), '[]'::jsonb, 'with no link');
select is((select count(*)::int from public.result_links where order_id = t.id('o2')), 0, 'and none exists');

-- ------------------------------------------------ taking an order back
select t.as('doc2');
select is(t.order('ليلى', '{CBC}') ->> 'ok', 'true', 'an order');
select is(t.order('ليلى', '{}') ->> 'ok', 'true', 'taken back before any sample');
select is((select status from public.lab_orders), 'cancelled', 'is cancelled');
select t.as('staff');
select is(jsonb_array_length(public.lab_board()), 1, 'and off the board');
select t.server();
select is((select count(*)::int from jsonb_array_elements(t.due('lab_prep')) m where m ->> 'patient' = 'ليلى'), 0, 'with nothing to prepare for');
select t.as('doc2');
select is(t.order('ليلى', '{FBS}') ->> 'ok', 'true', 'and can be made again');
select is((select sample_code from public.lab_order_items), '1003-2', 'without giving a code twice');

-- ------------------------------------------------ the files and the catalogue
select throws_ok($$insert into storage.objects (bucket_id, name) values ('lab-results', 'x.pdf')$$, '42501', null, 'nobody puts a file in by themselves');
select t.server();
insert into storage.objects (bucket_id, name) values ('lab-results', t.g('t-lab') || '/' || t.g('i2') || '/abcdefgh.pdf');
select is((select public from storage.buckets where id = 'lab-results'), false, 'the files are private');
select t.as('labdoc');
select is((select count(*)::int from storage.objects), 0, 'and not listed, even for the lab doctor');
select public.reopen_result(t.id('o2'), t.id('i2'));
select is(public.save_result(t.id('o2'), t.id('i2'), '{}', t.g('t-lab') || '/' || t.g('i2') || '/abcdefgh.pdf', true) ->> 'ok', 'true', 'a file can be a result by itself');
select is(public.approve_results(t.id('o2'), array[t.id('i2')]) ->> 'ok', 'true', 'and be approved');

select is(public.save_lab_test(t.id('x_FBS'), '{"code": "fbs", "name": "سكر صايم", "price": 70, "hours": 2, "prep": "صايم", "fields": [{"label": "", "unit": "mg/dL", "range": "70-100"}]}') ->> 'ok', 'true', 'the lab doctor keeps the catalogue');
select is(public.save_lab_test(null, '{"code": "CBC", "name": "تاني", "price": 1, "hours": 2}') ->> 'code', 'same_code', 'a code once');
select is(public.save_lab_test(null, '{"code": "NEW", "name": "جديد", "price": "x", "hours": 2}') ->> 'code', 'invalid', 'a price is a number');
select is(public.save_lab_test(null, '{"code": "NEW", "name": "جديد", "price": 1, "hours": 2, "fields": [{"label": 5}]}') ->> 'code', 'invalid', 'and lines are words');
select is(public.save_lab_test(t.id('x_other'), '{"code": "Z", "name": "زد", "price": 1, "hours": 2}') ->> 'code', 'not_found', 'not another clinic''s');
select t.as('owner');
select is(public.show_lab_test(t.id('x_CBC'), false) ->> 'ok', 'true', 'so does the owner');
select t.as('staff');
select is(public.save_lab_test(null, '{"code": "NEW", "name": "جديد", "price": 1, "hours": 2}') ->> 'code', 'not_allowed', 'lab staff don''t');
select is(public.show_lab_test(t.id('x_CBC'), true) ->> 'code', 'not_allowed', 'nor put tests away');

-- ------------------------------------------------ nobody signed in can use the patient's doors
select throws_ok($$select public.result_by_token('x')$$, '42501', null, 'the page is read by the server only');
select throws_ok($$select public.ask_result_code('x')$$, '42501', null, 'codes too');
select throws_ok($$select public.open_result('x', 'x')$$, '42501', null, 'and opening');
select throws_ok($$select public.renew_result_link('x')$$, '42501', null, 'and new links');
select throws_ok($$select public.result_file('x', 'x', null)$$, '42501', null, 'and files');
select throws_ok($$select * from public.result_links$$, '42501', null, 'and the links themselves');

select * from finish();
rollback;
