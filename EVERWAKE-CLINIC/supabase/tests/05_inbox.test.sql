-- The inbox: messages from three apps, the assistant's turn, handing over, and the desk's replies.
begin;
create extension if not exists pgtap with schema extensions;
select plan(83);

create schema t;
grant usage on schema t to authenticated;
create table t.v (k text primary key, v text);
grant select on t.v to authenticated;
create function t.g(p text) returns text language sql stable as $$ select v from t.v where k = p $$;

insert into public.clinics (slug, name, timezone, settings, wa_phone_id, fb_page_id, ig_account_id) values
  ('t-box', 'Box', 'Africa/Cairo', '{"booking_days_ahead": 14, "booking_lead_minutes": 0}', '990000000011', '990000000012', '990000000013'),
  ('t-other', 'Other', 'Africa/Cairo', '{}', '990000000021', null, null);
insert into t.v select slug, id::text from public.clinics where slug in ('t-box', 't-other');
insert into public.specialties (clinic_id, slug, name) values (t.g('t-box')::uuid, 'heart', 'قلب');
insert into public.doctors (clinic_id, specialty_id, name, title, fee)
  select clinic_id, id, 'د. اختبار', 'استشاري', 300 from public.specialties where clinic_id = t.g('t-box')::uuid;
insert into t.v select 'doctor', id::text from public.doctors where clinic_id = t.g('t-box')::uuid;
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select t.g('t-box')::uuid, t.g('doctor')::uuid, w, '08:00', '20:00', 30 from generate_series(0, 6) w;

create function t.person(p_key text, p_clinic text, p_role public.staff_role, p_doctor uuid default null) returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (v, p_key || '@test.invalid');
  perform public.attach_staff(v, t.g(p_clinic)::uuid, p_role, p_key, null, p_doctor);
  update public.profiles set must_change_password = false where id = v;
  insert into t.v values (p_key, v::text);
end $$;
select t.person('owner', 't-box', 'owner'), t.person('secretary', 't-box', 'secretary'), t.person('second', 't-box', 'secretary'),
  t.person('doc', 't-box', 'doctor', t.g('doctor')::uuid), t.person('lab', 't-box', 'lab_staff'), t.person('stranger', 't-other', 'secretary');
create function t.as(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.g(p_key), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- One message from a patient; remembers the message and conversation ids under p_key.
create function t.write(p_key text, p_thread text, p_body text, p_channel public.channel default 'whatsapp', p_handled boolean default false,
  p_kind text default 'text') returns text language plpgsql as $$
declare r jsonb;
begin
  r := public.receive_message(p_channel, case p_channel when 'whatsapp' then '990000000011' when 'messenger' then '990000000012' else '990000000013' end,
    p_thread, 'ext.' || p_key, p_kind, p_body, case when p_channel = 'whatsapp' then '+' || p_thread end, 'اسم', null, p_handled);
  insert into t.v values (p_key, r ->> 'message_id'), (p_key || '.c', r #>> '{conversation,id}') on conflict (k) do nothing;
  return r ->> 'new';
end $$;
create function t.c(p_key text) returns public.conversations language sql stable as $$
  select * from public.conversations where id = t.g(p_key || '.c')::uuid $$;

-- ------------------------------------------------ what patients write
select is(t.write('a1', '201012345678', 'بكام الكشف؟'), 'true', 'a patient writes');
select is(t.write('a1', '201012345678', 'بكام الكشف؟'), 'false', 'Meta sends it twice: kept once');
select is((select count(*)::int from public.messages where conversation_id = t.g('a1.c')::uuid), 1, 'one message');
select is((t.c('a1')).mode, 'bot', 'the assistant answers first');
select is((t.c('a1')).unread_count, 0, 'so it is not unread for the desk');
select isnt((t.c('a1')).waiting_since, null, 'but the patient is waiting');
select is((t.c('a1')).preview, 'بكام الكشف؟', 'and the list shows what they wrote');
select is(public.receive_message('whatsapp', '999999999', '2010', 'ext.x', 'text', 'x'), null, 'a number that belongs to no clinic');
select is(t.write('ig1', '1789', 'السلام عليكم', 'instagram'), 'true', 'Instagram');
select is(t.write('fb1', '1789', 'السلام عليكم', 'messenger'), 'true', 'and Messenger');
select isnt(t.g('ig1.c'), t.g('fb1.c'), 'are different conversations, even with the same id');
select is(t.write('tap', '201055555555', 'تأكيد', 'whatsapp', true), 'true', 'a tapped button is kept too');
select is((t.c('tap')).waiting_since, null, 'but nobody has to answer it');

-- ------------------------------------------------ the assistant's turn
select is(public.agent_turn(t.g('a1')::uuid) #>> '{conversation,id}', t.g('a1.c'), 'the assistant gets its turn');
select is(jsonb_array_length(public.agent_turn(t.g('a1')::uuid) -> 'history'), 1, 'with what was said');
select is(t.write('a2', '201012345678', 'كشف القلب'), 'true', 'they write again before the answer');
select is(public.agent_turn(t.g('a1')::uuid), null, 'the first message has no turn any more');
select is(public.agent_reply(t.g('a1')::uuid, array['٣٠٠ جنيه'], true) ->> 'code', 'stale', 'and an answer to it is dropped');
select is(t.write('a3', '201012345678', 'تأكيد', 'whatsapp', true), 'true', 'a tap in between');
select isnt(public.agent_turn(t.g('a2')::uuid), null, 'does not take the turn away');
insert into public.notifications (clinic_id, type, recipient, body, dedupe_key, status, created_at)
  values (t.g('t-box')::uuid, 'reminder_24h', '+201012345678', 'بنفكرك بميعادك', 't:reminder', 'sent', now() - interval '1 hour'),
         (t.g('t-box')::uuid, 'reminder_24h', '+201099999999', 'لحد تاني', 't:reminder2', 'sent', now());
select is(public.agent_turn(t.g('a2')::uuid) #>> '{history,0,text}', 'بنفكرك بميعادك', 'it sees the reminder they may be answering');
select ok(not (public.agent_turn(t.g('a2')::uuid)::text like '%لحد تاني%'), 'and nothing sent to anyone else');
select is(public.agent_reply(t.g('a2')::uuid, array['كشف القلب ٣٠٠ جنيه.', 'تحب أحجزلك؟'], true) ->> 'ok', 'true', 'it answers in two parts');
select results_eq($$select body, status, channel::text from public.notifications where type = 'chat' and clinic_id = t.g('t-box')::uuid order by created_at$$,
  $$values ('كشف القلب ٣٠٠ جنيه.', 'queued', 'whatsapp'), ('تحب أحجزلك؟', 'queued', 'whatsapp')$$, 'both wait in the outbox, in order');
select is((t.c('a1')).waiting_since, null, 'the patient is no longer waiting');
select is(public.agent_turn(t.g('a2')::uuid), null, 'one answer per turn');
select is(public.agent_reply(t.g('a2')::uuid, array['تاني'], true) ->> 'code', 'stale', 'even if it answers twice');

-- ------------------------------------------------ booking from the chat
create function t.at(p_day int, p_time text) returns timestamptz language sql stable as $$
  select ((now() at time zone 'Africa/Cairo')::date + p_day + p_time::time) at time zone 'Africa/Cairo' $$;
select is((select count(distinct d ->> 'day')::int from jsonb_array_elements(public.doctor_openings(t.g('t-box')::uuid, t.g('doctor')::uuid)) d
  where d ->> 'day' > ((now() at time zone 'Africa/Cairo')::date)::text), 14, 'it can see every open day ahead');
select is(public.doctor_openings(t.g('t-other')::uuid, t.g('doctor')::uuid), '[]'::jsonb, 'of this clinic''s doctors only');
insert into t.v values ('req', gen_random_uuid()::text);
insert into t.v select 'booked', public.agent_book(t.g('ig1.c')::uuid, t.g('doctor')::uuid, t.at(1, '10:00'), 'محمد علي', '+201012345678', 40, null, true, t.g('req')::uuid) ->> 'id';
select isnt(t.g('booked'), null, 'the assistant books');
select results_eq($$select source::text, conversation_id::text from public.appointments where id = t.g('booked')::uuid$$,
  $$select 'agent', t.g('ig1.c')$$, 'and the booking says so, and from which conversation');
select is((t.c('ig1')).tags, array['booking'], 'the conversation is tagged');
select is(public.agent_book(t.g('ig1.c')::uuid, t.g('doctor')::uuid, t.at(1, '10:00'), 'محمد علي', '+201012345678', 40, null, true, t.g('req')::uuid) ->> 'repeat', 'true', 'the same call twice is one booking');
select is(public.agent_book(t.g('ig1.c')::uuid, t.g('doctor')::uuid, t.at(1, '11:00'), 'محمد علي', '+201012345678', 40, null, false, gen_random_uuid()) ->> 'code', 'invalid', 'never without the patient''s consent');
select is(jsonb_array_length(public.agent_turn(t.g('ig1')::uuid) -> 'bookings'), 1, 'it knows the booking made in this chat');
select is(t.write('a4', '201012345678', 'ميعادي امتى؟'), 'true', 'the same number asks on WhatsApp');
select is(jsonb_array_length(public.agent_turn(t.g('a4')::uuid) -> 'bookings'), 1, 'and hears about it: the number is theirs');
select is(jsonb_array_length(public.agent_turn(t.g('fb1')::uuid) -> 'bookings'), 0, 'a stranger on Messenger does not');

-- ------------------------------------------------ handing over
select is(public.hand_over(t.g('a4.c')::uuid, 'complaint', 'زعلان من التأخير', 'هيردوا عليك هنا', true) ->> 'ok', 'true', 'to a person');
select is((t.c('a4')).mode, 'human', 'the assistant is off this conversation');
select results_eq($$select tags @> array['complaint', 'from_assistant'], unread_count, waiting_since is not null from t.c('a4')$$,
  $$values (true, 1, true)$$, 'the desk sees it tagged, unread and waiting');
select is(public.agent_reply(t.g('a4')::uuid, array['لحظة'], true) ->> 'code', 'taken_over', 'whatever it was about to say is dropped');
select is(t.write('a5', '201012345678', 'فينكم؟'), 'true', 'the patient writes again');
select is(public.agent_turn(t.g('a5')::uuid), null, 'the assistant stays out');
select is((t.c('a4')).unread_count, 2, 'and it counts for the desk');
select is(public.agent_book(t.g('a4.c')::uuid, t.g('doctor')::uuid, t.at(1, '12:00'), 'محمد علي', '+201012345678', 40, null, true, gen_random_uuid()) ->> 'code', 'taken_over', 'it books nothing either');

-- ------------------------------------------------ the desk
grant execute on all functions in schema t to authenticated;
select t.as('secretary');
select is((select count(*)::int from public.conversations), 4, 'the secretary sees the clinic''s conversations');
select throws_ok($$update public.conversations set mode = 'bot'$$, '42501', null, 'but changes them only through the desk''s functions');
select throws_ok(format($$insert into public.messages (clinic_id, conversation_id, direction, author, staff_id, body) values (%L, %L, 'out', 'staff', %L, 'x')$$,
  t.g('t-box'), t.g('a4.c'), t.g('secretary')), '42501', null, 'a reply can''t skip the outbox');
select throws_ok($$select public.agent_reply(t.g('a5')::uuid, array['x'], true)$$, '42501', null, 'nor speak as the assistant');
select is(public.send_chat(t.g('a4.c')::uuid, array['حقك علينا، هكلمك دلوقتي'], true) ->> 'ok', 'true', 'the secretary answers');
select is(public.send_chat(t.g('a4.c')::uuid, array['  '], true) ->> 'code', 'invalid', 'not with nothing');
select results_eq($$select mode, unread_count, waiting_since is null, assigned_to::text, handover_reason from t.c('a4')$$,
  $$select 'human', 0, true, t.g('secretary'), null::text$$, 'and the conversation is theirs, answered');
select is(public.assign_conversation(t.g('a4.c')::uuid, t.g('second')::uuid) ->> 'ok', 'true', 'they pass it to a colleague');
select is(public.assign_conversation(t.g('a4.c')::uuid, t.g('doc')::uuid) ->> 'code', 'invalid', 'not to a doctor');
select is(public.assign_conversation(t.g('a4.c')::uuid, t.g('stranger')::uuid) ->> 'code', 'invalid', 'nor to another clinic');
select is(public.tag_conversation(t.g('a4.c')::uuid, 'lab', true) ->> 'ok', 'true', 'tags it');
select is(public.tag_conversation(t.g('a4.c')::uuid, 'vip', true) ->> 'code', 'invalid', 'with the clinic''s tags only');
select is(public.set_conversation_mode(t.g('fb1.c')::uuid, 'human') ->> 'ok', 'true', 'takes one from the assistant');
select is(public.set_conversation_mode(t.g('fb1.c')::uuid, 'bot') ->> 'answer', t.g('fb1'), 'gives it back, with the message still to answer');
select is(public.set_conversation_mode(t.g('a4.c')::uuid, 'closed') ->> 'ok', 'true', 'and closes one');
select is(public.save_assistant(false) ->> 'code', 'not_allowed', 'only the owner turns the assistant off');

select t.as('stranger');
select is((select count(*)::int from public.conversations) + (select count(*)::int from public.messages), 0, 'another clinic sees nothing');
select is(public.send_chat(t.g('fb1.c')::uuid, array['x'], true) ->> 'code', 'not_allowed', 'and can''t write');
select t.as('doc');
select is((select count(*)::int from public.conversations) + (select count(*)::int from public.messages), 0, 'nor does a doctor see the inbox');
select is(public.set_conversation_mode(t.g('fb1.c')::uuid, 'closed') ->> 'code', 'not_allowed', 'or touch it');
select t.as('lab');
select is((select count(*)::int from public.conversations) + (select count(*)::int from public.messages), 0, 'nor the lab');
reset role;

select is(t.write('a6', '201012345678', 'شكرًا'), 'true', 'they write after it was closed');
select is((t.c('a4')).mode, 'bot', 'and the assistant is back');

-- ------------------------------------------------ Meta's clock
update public.conversations set last_patient_at = now() - interval '25 hours' where id in (t.g('a4.c')::uuid, t.g('fb1.c')::uuid);
select is(public.agent_reply(t.g('a6')::uuid, array['العفو'], true) ->> 'code', 'window_closed', 'a day later WhatsApp refuses a plain reply');
select t.as('secretary');
select is(public.send_chat(t.g('a4.c')::uuid, array['العفو'], true) ->> 'code', 'window_closed', 'from a person as well');
select is(public.send_chat(t.g('fb1.c')::uuid, array['أهلًا بيك'], true) ->> 'ok', 'true', 'Messenger takes it from a person for a week');
reset role;
select is((select message ->> 'tag' from public.notifications where recipient = '1789' and channel = 'messenger'), 'HUMAN_AGENT', 'marked as one');

-- ------------------------------------------------ sending, and answers from outside the desk
insert into t.v select 'claimed', public.claim_messages(50)::text;
select results_eq($$select distinct m ->> 'channel', m ->> 'account' from jsonb_array_elements(t.g('claimed')::jsonb) m
  where m ->> 'account' like '9900000000%' order by 1$$, $$values ('messenger', '990000000012'), ('whatsapp', '990000000011')$$, 'each goes out from its own account');
select is(public.note_outside_reply('messenger', '990000000012', '1789', 'mid.ours', 'أهلًا بيك'), false, 'our own reply, reported back, is not a new one');
select public.message_result(id, true, 'mid.ours', null, false) from public.notifications where recipient = '1789' and channel = 'messenger';
select results_eq($$select status, external_id from public.messages where conversation_id = t.g('fb1.c')::uuid and direction = 'out'$$,
  $$values ('sent', 'mid.ours')$$, 'and the message in the inbox knows it was sent');
select is(public.note_outside_reply('instagram', '990000000013', '1789', 'mid.phone', 'معاك العيادة من الموبايل'), true, 'someone answers from the Instagram app');
select results_eq($$select mode, waiting_since is null, preview_author from t.c('ig1')$$, $$values ('human', true, 'staff')$$, 'the assistant leaves it to them');

-- ------------------------------------------------ nobody is forgotten
select t.write('b1', '201066666666', 'حد هنا؟') is not null;
select is((select count(*)::int from jsonb_array_elements(public.tend_conversations(t.g('t-box')::uuid))), 0, 'a message that just came is the assistant''s');
update public.conversations set waiting_since = now() - interval '4 minutes' where id = t.g('b1.c')::uuid;
update public.conversations set last_message_at = now() - interval '4 days' where id = t.g('ig1.c')::uuid;
select is(public.tend_conversations(t.g('t-box')::uuid) #>> '{0,id}', t.g('b1.c'), 'after three minutes without an answer it needs a person');
select is((t.c('ig1')).mode, 'closed', 'and one a person finished days ago is closed');

update public.clinics set settings = settings || '{"assistant": false}' where slug = 't-box';
select t.write('c1', '201077777777', 'مساء الخير') is not null;
select results_eq($$select mode, unread_count from t.c('c1')$$, $$values ('human', 1)$$, 'with the assistant off, everything is the desk''s');

-- ------------------------------------------------ trying it from the desk
insert into t.v select 'trial', public.receive_message('whatsapp', null, 'trial:1', 'trial.1', 'text', 'بكام الكشف؟', '+201000099900', null, null, false, t.g('t-other')::uuid) #>> '{conversation,id}';
select public.agent_reply((select id from public.messages where conversation_id = t.g('trial')::uuid), array['٣٠٠'], true);
select is((select status from public.messages where conversation_id = t.g('trial')::uuid and direction = 'out'), 'mock', 'a trial conversation is never sent');

select * from finish();
rollback;
