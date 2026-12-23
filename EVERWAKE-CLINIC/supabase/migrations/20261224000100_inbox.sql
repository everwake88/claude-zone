-- One inbox for WhatsApp, Instagram and Messenger, and the assistant that answers first.
--
-- A conversation is in one of three modes: the assistant answers ("bot"), a person does
-- ("human"), or it is finished ("closed", until the patient writes again). The mode lives here
-- and is checked in the same step that writes a reply, so the assistant can never talk over
-- the secretary, however long it took to think.

-- ---------------------------------------------------------------- settings

-- The clinic's Facebook Page and Instagram account on Meta (ids, not secrets). Instagram
-- messages are sent through the Page it is linked to. Set by Everwake, like wa_phone_id.
alter table public.clinics
  add column fb_page_id text unique check (fb_page_id ~ '^[0-9]{5,25}$'),
  add column ig_account_id text unique check (ig_account_id ~ '^[0-9]{5,25}$');

create or replace function private.message_clinic(c public.clinics) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'timezone', c.timezone,
    'phone', c.phone, 'wa_phone_id', c.wa_phone_id, 'fb_page_id', c.fb_page_id, 'ig_account_id', c.ig_account_id)
$$;

create function private.assistant_on(c public.clinics) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((c.settings ->> 'assistant')::boolean, true)
$$;

create function public.save_assistant(p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  update public.clinics set settings = settings || jsonb_build_object('assistant', coalesce(p_on, true))
    where id = private.clinic_id();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.save_assistant(boolean) to authenticated;

-- ---------------------------------------------------------------- conversations

alter table public.conversations
  add column name text,              -- as the patient calls themselves on that app
  add column phone text,             -- WhatsApp only, and only when they don't hide it
  add column last_patient_at timestamptz, -- Meta lets the clinic answer for a day after this
  add column waiting_since timestamptz,   -- the first thing they wrote that nobody has answered
  add column preview text,
  add column preview_author text,
  add column handover_reason text check (handover_reason in
    ('complaint', 'medical', 'emergency', 'asked_for_person', 'unknown', 'confused', 'no_answer', 'other')),
  add column handover_note text,
  add column handed_over_at timestamptz,
  -- Written from the desk to try the assistant, or by the demo script. Never sent anywhere.
  add column is_demo boolean not null default false,
  add constraint conversations_tags_check check
    (tags <@ array['new_booking', 'from_assistant', 'question', 'booking', 'lab', 'complaint']);
create index on public.conversations (clinic_id, last_message_at desc);
create index on public.conversations (waiting_since) where mode = 'bot' and waiting_since is not null;
create index on public.conversations (clinic_id, phone);

alter table public.messages
  -- A button the app answered by itself ("تأكيد"), so nobody else needs to.
  add column handled boolean not null default false,
  -- Two messages can be saved in one step and still have an order.
  alter column created_at set default clock_timestamp(),
  drop constraint messages_status_check,
  add constraint messages_status_check check
    (status in ('queued', 'sent', 'delivered', 'read', 'failed', 'received', 'mock'));

-- Replies go out through the same outbox as everything else.
alter table public.notifications add column message_id uuid unique references public.messages (id) on delete cascade;
create index on public.notifications (clinic_id, recipient);
grant select (channel, message_id) on public.notifications to authenticated;

-- A booking the assistant made keeps the conversation it came from: that is its channel.
alter table public.appointments
  add column conversation_id uuid,
  add foreign key (clinic_id, conversation_id) references public.conversations (clinic_id, id)
    on delete set null (conversation_id);
create index on public.appointments (conversation_id);

-- Staff no longer write these tables directly: a reply that isn't in the outbox is never sent,
-- and changing the mode has consequences. The functions below do both.
drop policy "front desk replies" on public.messages;
revoke insert on public.messages from authenticated;
drop policy "front desk handles" on public.conversations;
revoke update on public.conversations from authenticated;

create function private.sync_message_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.messages set external_id = coalesce(new.external_id, external_id),
      status = case new.status when 'sending' then 'queued' when 'skipped' then 'failed' else new.status end
    where id = new.message_id;
  return new;
end $$;
create trigger sync_message_status after update of status, external_id on public.notifications
  for each row when (new.message_id is not null) execute function private.sync_message_status();

-- How the clinic may still write to them. WhatsApp: a day after they last wrote, then only an
-- approved template. Instagram and Messenger: a day, then a person (not the assistant) for a week.
create function private.reply_window(v public.conversations) returns text
language sql stable set search_path = '' as $$
  select case
    when v.last_patient_at > now() - interval '24 hours' then 'open'
    when v.channel <> 'whatsapp' and v.last_patient_at > now() - interval '7 days' then 'person'
    else 'closed' end
$$;

-- What the server needs to know to act in one conversation.
create function private.conversation_facts(v public.conversations) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'channel', v.channel, 'thread', v.external_thread_id, 'mode', v.mode,
    'name', v.name, 'phone', v.phone, 'is_demo', v.is_demo, 'window', private.reply_window(v),
    'last_patient_at', v.last_patient_at, 'clinic', private.message_clinic(c))
  from public.clinics c where c.id = v.clinic_id
$$;

-- Writes one reply, in parts where the channel limits how long a message may be, and puts it
-- in the outbox. p_live is the app's answer to "is this channel connected"; a sample
-- conversation is never sent, whatever it says.
create function private.say(v public.conversations, p_author text, p_staff uuid, p_parts text[], p_live boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_part text;
  v_message uuid;
  v_status text := case when p_live and not v.is_demo then 'queued' else 'mock' end;
begin
  foreach v_part in array p_parts loop
    insert into public.messages (clinic_id, conversation_id, direction, author, staff_id, body, status)
      values (v.clinic_id, v.id, 'out', p_author, p_staff, v_part, v_status) returning id into v_message;
    insert into public.notifications (created_at, clinic_id, type, channel, recipient, recipient_name, body, message, dedupe_key,
        status, expires_at, message_id)
      values (clock_timestamp(), v.clinic_id, 'chat', v.channel, coalesce(v.phone, v.external_thread_id), v.name, v_part,
        jsonb_build_object('buttons', '[]'::jsonb) || case when private.reply_window(v) = 'person'
          then jsonb_build_object('tag', 'HUMAN_AGENT') else '{}'::jsonb end,
        'chat:' || v_message, v_status,
        v.last_patient_at + case when private.reply_window(v) = 'person' then interval '7 days' else interval '24 hours' end,
        v_message);
  end loop;
  update public.conversations set waiting_since = null, last_message_at = clock_timestamp(),
      preview = left(p_parts[cardinality(p_parts)], 160), preview_author = p_author
    where id = v.id;
end $$;

-- ---------------------------------------------------------------- what patients write

drop function public.receive_message(text, text, text, text, text, text, boolean);

-- Keeps one message. {new: false} when Meta delivers the same one again, null for an account
-- that belongs to no clinic. p_clinic instead of p_account: written from the desk as a trial.
create function public.receive_message(p_channel public.channel, p_account text, p_thread text, p_external_id text,
  p_kind text, p_body text, p_phone text default null, p_name text default null, p_media jsonb default null,
  p_handled boolean default false, p_clinic uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  v public.conversations;
  v_message uuid;
  v_patients uuid[];
  v_new boolean;
begin
  select * into c from public.clinics x where x.active and case
    when p_clinic is not null then x.id = p_clinic
    when p_channel = 'whatsapp' then x.wa_phone_id = p_account
    when p_channel = 'messenger' then x.fb_page_id = p_account
    else x.ig_account_id = p_account end;
  if not found then return null; end if;

  insert into public.conversations (clinic_id, channel, external_thread_id, is_demo)
    values (c.id, p_channel, p_thread, p_clinic is not null)
    on conflict (clinic_id, channel, external_thread_id) do nothing;
  select * into v from public.conversations
    where clinic_id = c.id and channel = p_channel and external_thread_id = p_thread for update;

  insert into public.messages (clinic_id, conversation_id, direction, author, body, media, external_id, status, handled)
    values (c.id, v.id, 'in', 'patient', left(p_body, 4000),
            case when p_kind <> 'text' then jsonb_strip_nulls(coalesce(p_media, '{}'::jsonb)) || jsonb_build_object('type', p_kind) end,
            p_external_id, 'received', p_handled)
    on conflict (clinic_id, external_id) do nothing returning id into v_message;
  v_new := found;

  if v_new then
    -- One mobile can belong to a whole family; then nobody is guessed.
    select array_agg(id) into v_patients from public.patients where clinic_id = c.id and phone = p_phone;
    update public.conversations set
        name = coalesce(nullif(btrim(p_name), ''), name),
        phone = coalesce(p_phone, phone),
        patient_id = coalesce(patient_id, case when cardinality(v_patients) = 1 then v_patients[1] end),
        last_patient_at = clock_timestamp(), last_message_at = clock_timestamp(),
        preview = left(coalesce(p_body, ''), 160), preview_author = 'patient',
        waiting_since = case when p_handled then waiting_since else coalesce(waiting_since, clock_timestamp()) end,
        mode = case when p_handled then mode
                    when not private.assistant_on(c) then 'human'
                    when mode = 'closed' then 'bot' else mode end,
        -- Counted only for a person: what the assistant is dealing with is not unread.
        unread_count = case when not p_handled and (mode = 'human' or not private.assistant_on(c))
                            then unread_count + 1 else unread_count end
      where id = v.id returning * into v;
  end if;
  return jsonb_build_object('new', v_new, 'message_id', v_message, 'conversation', private.conversation_facts(v));
end $$;
grant execute on function public.receive_message(public.channel, text, text, text, text, text, text, text, jsonb, boolean, uuid)
  to service_role;

-- Someone answered from the Instagram or Facebook app instead of the desk. Meta reports our own
-- replies the same way, sometimes before the sender has reported back, so those are told apart
-- by their id, and then by their words.
create function public.note_outside_reply(p_channel public.channel, p_account text, p_thread text, p_external_id text, p_body text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v public.conversations;
begin
  select x.* into v from public.conversations x join public.clinics c on c.id = x.clinic_id
    where x.channel = p_channel and x.external_thread_id = p_thread and not x.is_demo
      and p_account = case when p_channel = 'messenger' then c.fb_page_id else c.ig_account_id end
    for update of x;
  if not found or exists (
      select 1 from public.messages m left join public.notifications n on n.message_id = m.id
      where m.conversation_id = v.id and m.direction = 'out'
        and (m.external_id = p_external_id
          or n.status in ('sending', 'sent') and n.claimed_at > now() - interval '15 minutes'
            and btrim(m.body) = btrim(coalesce(p_body, '')))) then
    return false;
  end if;
  insert into public.messages (clinic_id, conversation_id, direction, author, body, external_id, status)
    values (v.clinic_id, v.id, 'out', 'staff', left(p_body, 4000), p_external_id, 'sent')
    on conflict (clinic_id, external_id) do nothing;
  if not found then return false; end if;
  update public.conversations set mode = 'human', waiting_since = null, unread_count = 0,
      last_message_at = clock_timestamp(), preview = left(coalesce(p_body, ''), 160), preview_author = 'staff'
    where id = v.id;
  return true;
end $$;
grant execute on function public.note_outside_reply(public.channel, text, text, text, text) to service_role;

-- ---------------------------------------------------------------- the assistant's turn

-- True while a reply to this message is still wanted: the assistant is on the conversation and
-- the patient hasn't written anything since. Their newer message gets a turn of its own.
create function private.is_its_turn(v public.conversations, m public.messages) returns boolean
language sql stable set search_path = '' as $$
  select v.mode = 'bot' and v.waiting_since is not null and not exists (
    select 1 from public.messages x where x.conversation_id = v.id and x.direction = 'in' and not x.handled
      and (x.created_at, x.id) > (m.created_at, m.id))
$$;

-- What was said lately, oldest first: the chat itself, and the reminders and confirmations the
-- clinic sent to the same number, because "مش هقدر آجي" usually answers one of those.
create function private.transcript(v public.conversations, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.at), '[]'::jsonb) from (
    select * from (
      select m.created_at as at, case when m.author = 'staff' then 'secretary' when m.author = 'bot' then 'assistant'
          else 'patient' end as "from", m.body as text, m.media ->> 'type' as kind
        from public.messages m where m.conversation_id = v.id
      union all
      select n.created_at, 'clinic', n.body, null from public.notifications n
        where n.clinic_id = v.clinic_id and v.channel = 'whatsapp' and n.channel = 'whatsapp' and n.type <> 'chat'
          and n.recipient = coalesce(v.phone, v.external_thread_id) and n.status <> 'skipped'
    ) y where y.at > now() - interval '7 days'
    order by y.at desc limit p_limit) x
$$;

-- Bookings the person in this chat may hear about: made from this very chat, or on the WhatsApp
-- number they are writing from. A phone number somebody typed proves nothing.
create function private.chat_bookings(v public.conversations) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'doctor', d.name, 'patient', p.name,
      'status', a.status, 'token', t.token) order by a.starts_at), '[]'::jsonb)
  from public.appointments a
  join public.patients p on p.id = a.patient_id
  join public.doctors d on d.id = a.doctor_id
  join public.appointment_tokens t on t.appointment_id = a.id
  where a.clinic_id = v.clinic_id and a.starts_at > now() and a.status in ('booked', 'confirmed')
    and (a.conversation_id = v.id or v.channel = 'whatsapp' and p.phone = v.phone)
$$;

-- Everything one turn needs, or null when there is nothing to answer any more.
create function public.agent_turn(p_message uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.messages;
  v public.conversations;
begin
  select * into m from public.messages where id = p_message and direction = 'in';
  if not found then return null; end if;
  select * into v from public.conversations where id = m.conversation_id;
  if not private.is_its_turn(v, m) then return null; end if;
  return jsonb_build_object('conversation', private.conversation_facts(v), 'history', private.transcript(v, 40),
    'bookings', private.chat_bookings(v));
end $$;
grant execute on function public.agent_turn(uuid) to service_role;

-- The reply, if it is still wanted. "stale": they wrote again. "taken_over": a person has it now.
create function public.agent_reply(p_message uuid, p_parts text[], p_live boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.messages;
  v public.conversations;
begin
  select * into m from public.messages where id = p_message and direction = 'in';
  if not found or coalesce(cardinality(p_parts), 0) = 0 then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  select * into v from public.conversations where id = m.conversation_id for update;
  if v.mode <> 'bot' then return jsonb_build_object('ok', false, 'code', 'taken_over'); end if;
  if not private.is_its_turn(v, m) then return jsonb_build_object('ok', false, 'code', 'stale'); end if;
  if private.reply_window(v) <> 'open' then return jsonb_build_object('ok', false, 'code', 'window_closed'); end if;
  perform private.say(v, 'bot', null, p_parts, p_live);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.agent_reply(uuid, text[], boolean) to service_role;

-- To a person, now. The patient is told in the same step (p_say); from then on the assistant is
-- silent here until someone at the desk hands the conversation back.
create function public.hand_over(p_conversation uuid, p_reason text, p_note text, p_say text, p_live boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.conversations;
  v_unread int;
begin
  select * into v from public.conversations where id = p_conversation for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if v.mode <> 'bot' then return jsonb_build_object('ok', false, 'code', 'taken_over'); end if;
  select count(*) into v_unread from public.messages
    where conversation_id = v.id and direction = 'in' and not handled and created_at >= v.waiting_since;
  if p_say is not null and private.reply_window(v) = 'open' then
    perform private.say(v, 'bot', null, array[p_say], p_live);
  end if;
  -- Told that someone will answer is not answered: they are still waiting.
  update public.conversations set mode = 'human', handover_reason = p_reason, handover_note = left(p_note, 600),
      handed_over_at = now(), unread_count = greatest(v_unread, 1), waiting_since = coalesce(v.waiting_since, now()),
      tags = array(select distinct unnest(tags || 'from_assistant'::text || case when p_reason = 'complaint' then array['complaint'] else '{}' end))
    where id = v.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.hand_over(uuid, text, text, text, boolean) to service_role;

create function public.tag_conversation_for(p_conversation uuid, p_tag text) returns void
language sql security definer set search_path = '' as $$
  update public.conversations set tags = tags || p_tag where id = p_conversation and not p_tag = any (tags)
$$;
grant execute on function public.tag_conversation_for(uuid, text) to service_role;

-- A doctor's open days, each with its free times.
create function public.doctor_openings(p_clinic uuid, p_doctor uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'times', x.times) order by x.day), '[]'::jsonb) from (
    select s.day, jsonb_agg(s.starts_at order by s.starts_at) as times
    from public.doctors d join public.clinics c on c.id = d.clinic_id
    cross join lateral private.doctor_slots(d.id, private.today(c), private.last_day(c)) s
    where d.id = p_doctor and c.id = p_clinic and s.free group by s.day) x
$$;
grant execute on function public.doctor_openings(uuid, uuid) to service_role;

-- The same booking as on the website, tied to its conversation.
create function public.agent_book(p_conversation uuid, p_doctor uuid, p_at timestamptz, p_name text, p_phone text,
  p_age int, p_complaint text, p_consent boolean, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.conversations;
  v_slug text;
  r jsonb;
begin
  select * into v from public.conversations where id = p_conversation for update;
  if not found or v.mode <> 'bot' then return jsonb_build_object('ok', false, 'code', 'taken_over'); end if;
  if (select count(*) from public.appointments where conversation_id = v.id and starts_at > now()
        and status in ('booked', 'confirmed') and request_id is distinct from p_request) >= 5 then
    return jsonb_build_object('ok', false, 'code', 'too_many_bookings');
  end if;
  select slug into v_slug from public.clinics where id = v.clinic_id;
  r := public.book_appointment(v_slug, p_doctor, p_at, p_name, p_phone, p_age, p_complaint, p_consent, 'agent', p_request, null, v.is_demo);
  if (r ->> 'ok')::boolean then
    update public.appointments set conversation_id = v.id where id = (r ->> 'id')::uuid;
    update public.conversations set tags = array(select distinct unnest(tags || 'booking'::text)),
        patient_id = coalesce(patient_id, (select patient_id from public.appointments where id = (r ->> 'id')::uuid))
      where id = v.id;
  end if;
  return r;
end $$;
grant execute on function public.agent_book(uuid, uuid, timestamptz, text, text, int, text, boolean, uuid) to service_role;

-- Run every few minutes and when the inbox is opened. Whoever the assistant has left without an
-- answer (it broke, or n8n is down) is returned, for a person to take. And a conversation a
-- person finished with three days ago is closed, so the patient's next question is answered
-- at any hour again.
create function public.tend_conversations(p_clinic uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set mode = 'closed', handover_reason = null, handover_note = null, assigned_to = null, unread_count = 0
    where mode = 'human' and waiting_since is null and last_message_at < now() - interval '3 days'
      and (p_clinic is null or clinic_id = p_clinic);
  return coalesce((select jsonb_agg(private.conversation_facts(v)) from public.conversations v
    where v.mode = 'bot' and v.waiting_since < now() - interval '3 minutes'
      and (p_clinic is null or v.clinic_id = p_clinic)), '[]'::jsonb);
end $$;
grant execute on function public.tend_conversations(uuid) to service_role;

-- ---------------------------------------------------------------- the desk answers

create function private.my_conversation(p_id uuid) returns public.conversations
language sql security definer set search_path = '' as $$
  select * from public.conversations where id = p_id and clinic_id = private.clinic_id() and private.is_front_desk() for update
$$;

-- Replying takes the conversation: from here the assistant leaves it alone.
create function public.send_chat(p_conversation uuid, p_parts text[], p_live boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.conversations := private.my_conversation(p_conversation);
begin
  if v.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if coalesce(cardinality(p_parts), 0) not between 1 and 10
     or exists (select 1 from unnest(p_parts) x where char_length(btrim(x)) not between 1 and 4000) then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  if private.reply_window(v) = 'closed' then return jsonb_build_object('ok', false, 'code', 'window_closed'); end if;
  perform private.say(v, 'staff', (select auth.uid()), p_parts, p_live);
  update public.conversations set mode = 'human', unread_count = 0, handover_reason = null, handover_note = null,
      assigned_to = coalesce(assigned_to, (select auth.uid()))
    where id = v.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.send_chat(uuid, text[], boolean) to authenticated;

-- "human": I'll take it. "bot": back to the assistant, which answers whatever is still open;
-- the message it should answer is returned. "closed": done.
create function public.set_conversation_mode(p_conversation uuid, p_mode text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.conversations := private.my_conversation(p_conversation);
  v_message uuid;
begin
  if v.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_mode is null or p_mode not in ('bot', 'human', 'closed') then return jsonb_build_object('ok', false, 'code', 'invalid'); end if;
  if p_mode = 'bot' and not (select private.assistant_on(c) from public.clinics c where c.id = v.clinic_id) then
    return jsonb_build_object('ok', false, 'code', 'assistant_off');
  end if;
  update public.conversations set mode = p_mode,
      assigned_to = case when p_mode = 'human' then coalesce(assigned_to, (select auth.uid())) end,
      handover_reason = case when p_mode = 'human' then handover_reason end,
      handover_note = case when p_mode = 'human' then handover_note end,
      unread_count = 0,
      -- Handed back, it is a fresh wait: the three minutes start now.
      waiting_since = case when p_mode = 'closed' then null when p_mode = 'bot' and waiting_since is not null then now()
                           else waiting_since end
    where id = v.id;
  if p_mode = 'bot' and v.waiting_since is not null and private.reply_window(v) = 'open' then
    select id into v_message from public.messages where conversation_id = v.id and direction = 'in' and not handled
      order by created_at desc, id desc limit 1;
  elsif p_mode = 'bot' then
    update public.conversations set waiting_since = null where id = v.id;
  end if;
  return jsonb_build_object('ok', true, 'answer', v_message);
end $$;
grant execute on function public.set_conversation_mode(uuid, text) to authenticated;

create function public.read_conversation(p_conversation uuid) returns void
language sql security definer set search_path = '' as $$
  update public.conversations set unread_count = 0
    where id = p_conversation and unread_count > 0 and clinic_id = private.clinic_id() and private.is_front_desk()
$$;
grant execute on function public.read_conversation(uuid) to authenticated;

create function public.assign_conversation(p_conversation uuid, p_to uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.conversations := private.my_conversation(p_conversation);
begin
  if v.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_to is not null and not exists (select 1 from public.profiles
      where id = p_to and clinic_id = v.clinic_id and active and role in ('owner', 'secretary')) then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  -- Someone is on it, so the assistant is not.
  update public.conversations set assigned_to = p_to, mode = case when p_to is not null then 'human' else mode end where id = v.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.assign_conversation(uuid, uuid) to authenticated;

create function public.tag_conversation(p_conversation uuid, p_tag text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.conversations := private.my_conversation(p_conversation);
begin
  if v.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_tag is null or p_tag <> all (array['question', 'booking', 'lab', 'complaint']) then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  update public.conversations set tags = case when p_on then array_append(array_remove(tags, p_tag), p_tag) else array_remove(tags, p_tag) end
    where id = v.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.tag_conversation(uuid, text, boolean) to authenticated;

-- The desk refreshes by itself when a conversation changes.
alter publication supabase_realtime add table public.conversations;

-- ---------------------------------------------------------------- the outbox learns the channels

drop function public.claim_messages(int);
create function public.claim_messages(p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list jsonb;
begin
  -- Handed over and never reported back: it may have arrived, so it is not sent again.
  update public.notifications set status = 'failed', error = 'no_report'
    where status = 'sending' and claimed_at < now() - interval '15 minutes';
  update public.notifications set status = 'skipped', error = 'too_late'
    where status = 'queued' and expires_at <= now();

  with picked as (
    select n.id from public.notifications n join public.clinics c on c.id = n.clinic_id
    where n.status = 'queued' and case when n.channel = 'whatsapp' then c.wa_phone_id else c.fb_page_id end is not null
      and (n.claimed_at is null or n.claimed_at < now() - interval '4 minutes')
    order by n.created_at, n.id limit least(greatest(p_limit, 1), 50)
    for update of n skip locked
  ), taken as (
    update public.notifications n set status = 'sending', claimed_at = now(), attempts = attempts + 1
    from picked where n.id = picked.id returning n.*
  )
  select jsonb_agg(jsonb_build_object('id', t.id, 'channel', t.channel, 'to', t.recipient, 'body', t.body, 'message', t.message,
           'account', case when t.channel = 'whatsapp' then c.wa_phone_id else c.fb_page_id end)
           order by t.created_at, t.id)
    into v_list
  from taken t join public.clinics c on c.id = t.clinic_id;
  return coalesce(v_list, '[]'::jsonb);
end $$;
grant execute on function public.claim_messages(int) to service_role;
