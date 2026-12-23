-- WhatsApp messages: reminders, the doctor's morning list, and one outbox for all of them.
--
-- The database decides who is due a message, the app writes the words, n8n does the sending.
-- Every message is a row in `notifications` first. Its dedupe_key is unique per clinic, so
-- the same reminder can be found due twice and still go out once.

-- ---------------------------------------------------------------- settings

-- The clinic's number on Meta ("Phone number ID", not a secret). Empty: messages are only
-- written down, never sent. Set by Everwake, not from the desk.
alter table public.clinics add column wa_phone_id text unique check (wa_phone_id ~ '^[0-9]{5,20}$');

-- One run reads every clinic's settings, so they are only ever saved after being checked.
revoke update (settings) on public.clinics from authenticated;

create function public.save_message_settings(p_first int, p_second int, p_morning text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_first not in (24, 48) or p_second not in (1, 2, 3) or p_morning is null
     or p_morning !~ '^(0[5-9]|1[01]):[0-5][0-9]$' then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  update public.clinics set settings = settings || jsonb_build_object(
      'reminder_hours', to_jsonb(array_remove(array[p_first, p_second], null)),
      'doctor_schedule_time', p_morning)
    where id = private.clinic_id();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.save_message_settings(int, int, text) to authenticated;

-- Where a doctor's morning list goes.
create function public.set_staff_phone(p_profile uuid, p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_phone !~ '^\+201[0125][0-9]{8}$' then return jsonb_build_object('ok', false, 'code', 'invalid'); end if;
  update public.profiles set phone = p_phone where id = p_profile and clinic_id = private.clinic_id();
  return jsonb_build_object('ok', found);
end $$;
grant execute on function public.set_staff_phone(uuid, text) to authenticated;

-- The patient's pages say "we sent it on WhatsApp" only when that is true.
create or replace function private.public_clinic(c public.clinics) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('slug', c.slug, 'name', c.name, 'about', c.about, 'address', c.address,
    'map_url', c.map_url, 'phone', c.phone, 'logo_url', c.logo_url, 'timezone', c.timezone,
    'whatsapp', c.wa_phone_id is not null)
$$;

-- ---------------------------------------------------------------- the outbox

-- What was sent is in `notifications`; these two never described more than two fixed times.
alter table public.appointments
  drop column reminder_24h_at,
  drop column reminder_2h_at,
  add column moved_at timestamptz;

alter table public.notifications
  alter column template drop not null, -- a plain reply to something the patient sent has none
  add column recipient_name text,
  add column message jsonb,            -- the template's values and the buttons
  add column expires_at timestamptz not null default now() + interval '1 day',
  add column attempts smallint not null default 0,
  add column claimed_at timestamptz,
  drop constraint notifications_status_check,
  add constraint notifications_status_check check
    (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'mock'));
create index on public.notifications (created_at) where status in ('queued', 'sending');
create index on public.notifications (clinic_id, created_at desc);
-- The desk reads what was said. The codes behind the buttons stay on the server: whoever has
-- one can answer for the patient.
revoke select on public.notifications from authenticated;
grant select (id, clinic_id, type, recipient, recipient_name, body, status, error, appointment_id, created_at, sent_at)
  on public.notifications to authenticated;

create function private.message_clinic(c public.clinics) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'timezone', c.timezone,
    'phone', c.phone, 'wa_phone_id', c.wa_phone_id)
$$;

-- Everything a message about one booking can mention. Never the complaint.
create function public.appointment_facts(p_id uuid default null, p_token text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('clinic', private.message_clinic(c), 'appointment_id', a.id, 'status', a.status,
    'starts_at', a.starts_at, 'doctor', d.name, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo,
    'token', t.token)
  from public.appointments a
  join public.appointment_tokens t on t.appointment_id = a.id
  join public.clinics c on c.id = a.clinic_id
  join public.doctors d on d.id = a.doctor_id
  join public.patients p on p.id = a.patient_id
  where a.id = p_id or t.token = p_token
$$;
grant execute on function public.appointment_facts(uuid, text) to service_role;

-- Reminders that should go out now. A late one still goes until half its time is left, so a
-- short outage loses nothing and nobody is told "tomorrow" on the way to the clinic.
-- Someone who booked or moved less than an hour before it was due has just had a message.
create function private.due_reminders() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select public.appointment_facts(a.id) || jsonb_build_object('type', k.type, 'key', k.key, 'expires_at', a.starts_at)
  from public.clinics c
  cross join lateral (
    select value::int as hours
    from jsonb_array_elements_text(coalesce(c.settings -> 'reminder_hours', '[24, 2]'::jsonb))) h
  join public.appointments a on a.clinic_id = c.id
  cross join lateral (select case when h.hours >= 12 then 'reminder_24h' else 'reminder_2h' end as type) y
  -- The time is in the key: a moved booking gets reminders for its new time.
  cross join lateral (select y.type, y.type || ':' || a.id || ':' || extract(epoch from a.starts_at)::bigint as key) k
  where c.active and a.status in ('booked', 'confirmed')
    and a.starts_at > now() and a.starts_at <= now() + make_interval(hours => h.hours)
    and a.starts_at > now() + make_interval(mins => h.hours * 30)
    and coalesce(a.moved_at, a.created_at) < a.starts_at - make_interval(hours => h.hours + 1)
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.key)
$$;

-- Each doctor who is in today, from the clinic's chosen time until three hours after it.
create function private.due_doctor_days() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('type', 'doctor_day_schedule', 'key', k.key, 'clinic', private.message_clinic(c),
    'doctor', d.name, 'phone', p.phone, 'expires_at', now() + interval '3 hours', 'list', day.list)
  from public.clinics c
  cross join lateral (
    select private.today(c) as today, (now() at time zone c.timezone)::time as clock,
           coalesce(c.settings ->> 'doctor_schedule_time', '08:00')::time as due) t
  join public.doctors d on d.clinic_id = c.id and d.active
  left join public.profiles p on p.id = d.profile_id and p.active
  cross join lateral (select 'doctor_day_schedule:' || d.id || ':' || t.today as key) k
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('at', a.starts_at, 'patient', pt.name) order by a.starts_at), '[]'::jsonb) as list
    from public.appointments a join public.patients pt on pt.id = a.patient_id
    where a.doctor_id = d.id and a.status in ('booked', 'confirmed', 'arrived')
      and (a.starts_at at time zone c.timezone)::date = t.today) day
  where c.active and t.clock >= t.due and t.clock < t.due + interval '3 hours'
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.key)
    and (day.list <> '[]'::jsonb or exists (select 1 from private.doctor_slots(d.id, t.today, t.today)))
$$;

-- Hands waiting messages to the sender, each to one caller only.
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
    where n.status = 'queued' and c.wa_phone_id is not null
      and (n.claimed_at is null or n.claimed_at < now() - interval '4 minutes')
    order by n.created_at limit least(greatest(p_limit, 1), 50)
    for update of n skip locked
  ), taken as (
    update public.notifications n set status = 'sending', claimed_at = now(), attempts = attempts + 1
    from picked where n.id = picked.id returning n.*
  )
  select jsonb_agg(jsonb_build_object('id', t.id, 'to', t.recipient, 'body', t.body, 'message', t.message,
           'wa_phone_id', c.wa_phone_id) order by t.created_at)
    into v_list
  from taken t join public.clinics c on c.id = t.clinic_id;
  return coalesce(v_list, '[]'::jsonb);
end $$;
grant execute on function public.claim_messages(int) to service_role;

-- What Meta said to the sender. p_retry: Meta refused it for now (busy), so it surely didn't go.
create function public.message_result(p_id uuid, p_ok boolean, p_external_id text, p_error text, p_retry boolean)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set
      status = case when status <> 'sending' then status -- the receipt got here first
                    when p_ok then 'sent'
                    when p_retry and attempts < 3 then 'queued'
                    else 'failed' end,
      external_id = coalesce(p_external_id, external_id),
      error = left(p_error, 500),
      sent_at = case when p_ok then coalesce(sent_at, now()) else sent_at end
    where id = p_id
$$;
grant execute on function public.message_result(uuid, boolean, text, text, boolean) to service_role;

-- Delivered, read, or refused later. They can arrive in any order, so it only moves forward.
create function public.message_receipt(p_id uuid, p_status text, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.notifications set status = p_status, error = coalesce(left(p_error, 500), error),
      sent_at = coalesce(sent_at, now())
    where id = p_id and status = any (case p_status
      when 'delivered' then array['sending', 'sent']
      when 'read' then array['sending', 'sent', 'delivered']
      when 'failed' then array['sending', 'sent'] end)
$$;
grant execute on function public.message_receipt(uuid, text, text) to service_role;

-- Keeps what patients write, for the inbox. {new: false} when Meta delivers the same one again.
create function public.receive_message(p_phone_id text, p_thread text, p_phone text, p_external_id text,
  p_kind text, p_body text, p_needs_staff boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  v_conversation uuid;
  v_patients uuid[];
begin
  select * into c from public.clinics where wa_phone_id = p_phone_id and active;
  if not found then return null; end if;

  insert into public.conversations (clinic_id, channel, external_thread_id) values (c.id, 'whatsapp', p_thread)
    on conflict (clinic_id, channel, external_thread_id) do nothing;
  select id into v_conversation from public.conversations
    where clinic_id = c.id and channel = 'whatsapp' and external_thread_id = p_thread;

  insert into public.messages (clinic_id, conversation_id, direction, author, body, media, external_id, status)
    values (c.id, v_conversation, 'in', 'patient', left(p_body, 4000),
            case when p_kind <> 'text' then jsonb_build_object('type', p_kind) end, p_external_id, 'received')
    on conflict (clinic_id, external_id) do nothing;
  if not found then return jsonb_build_object('new', false, 'clinic', private.message_clinic(c)); end if;

  -- One mobile can belong to a whole family; then nobody is guessed.
  select array_agg(id) into v_patients from public.patients where clinic_id = c.id and phone = p_phone;
  update public.conversations set last_message_at = now(),
      unread_count = unread_count + case when p_needs_staff then 1 else 0 end,
      patient_id = coalesce(patient_id, case when cardinality(v_patients) = 1 then v_patients[1] end)
    where id = v_conversation;
  return jsonb_build_object('new', true, 'clinic', private.message_clinic(c));
end $$;
grant execute on function public.receive_message(text, text, text, text, text, text, boolean) to service_role;

-- ---------------------------------------------------------------- the patient answers

create function public.confirm_booking_by_token(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.appointments a set status = 'confirmed', confirmed_at = coalesce(a.confirmed_at, now())
    from public.appointment_tokens t
    where t.appointment_id = a.id and t.token = p_token
      and a.status in ('booked', 'confirmed') and a.starts_at > now()
    returning a.id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'cannot_confirm'); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
grant execute on function public.confirm_booking_by_token(text) to service_role;

-- A new time on the same booking: the new slot is taken and the old one freed in one step,
-- and the patient's link stays the same.
create function public.move_booking(p_token text, p_doctor uuid, p_at timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.appointments;
  c public.clinics;
  d public.doctors;
  v_slot record;
begin
  select x.* into a from public.appointments x join public.appointment_tokens t on t.appointment_id = x.id
    where t.token = p_token for update of x;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if a.status not in ('booked', 'confirmed') or a.starts_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'cannot_move');
  end if;
  select * into c from public.clinics where id = a.clinic_id;
  select * into d from public.doctors where id = p_doctor and clinic_id = a.clinic_id and active
    and specialty_id = (select specialty_id from public.doctors where id = a.doctor_id);
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if a.doctor_id = d.id and a.starts_at = p_at then
    return jsonb_build_object('ok', true, 'id', a.id, 'changed', false);
  end if;
  if (p_at at time zone c.timezone)::date > private.last_day(c) then
    return jsonb_build_object('ok', false, 'code', 'slot_unavailable');
  end if;

  select x.* into v_slot
    from private.doctor_slots(d.id, (p_at at time zone c.timezone)::date, (p_at at time zone c.timezone)::date) x
    where x.starts_at = p_at;
  if not found then return jsonb_build_object('ok', false, 'code', 'slot_unavailable'); end if;
  if not v_slot.free then return jsonb_build_object('ok', false, 'code', 'slot_taken'); end if;

  update public.appointments set doctor_id = d.id, starts_at = v_slot.starts_at, ends_at = v_slot.ends_at,
      fee = case when a.doctor_id = d.id then a.fee else d.fee end, moved_at = now()
    where id = a.id;
  return jsonb_build_object('ok', true, 'id', a.id, 'changed', true);
exception when exclusion_violation then
  return jsonb_build_object('ok', false, 'code', 'slot_taken');
end $$;
grant execute on function public.move_booking(text, uuid, timestamptz) to service_role;
