-- The live queue: whose turn it is, who is before you, and roughly when you go in.
--
-- The line holds everyone expected today, not only those already in the waiting room: a patient
-- hears "two before you, about 6:40" while there is still time to leave home for it.

alter table public.appointments
  drop column queue_position,
  add column arrived_at timestamptz,
  add column finished_at timestamptz,
  -- Their place, when it isn't their own time: they came late, or let the next one in first.
  add column turn_at timestamptz;
create index on public.appointments (doctor_id, finished_at desc) where finished_at is not null;
create unique index one_patient_inside on public.appointments (doctor_id) where status = 'in_consultation';

-- Measured from real consultations instead (private.consult_time).
alter table public.doctors drop column avg_consult_minutes;

-- What a queue message told them: {ahead, turn_at}. They planned around it, so the line does too.
alter table public.notifications add column about jsonb;

-- ---------------------------------------------------------------- the line

-- An evening clinic that runs past midnight is still on the same day, until four in the morning.
create function private.queue_day(c public.clinics, p_at timestamptz default now()) returns date
language sql stable set search_path = '' as $$ select ((p_at at time zone c.timezone) - interval '4 hours')::date $$;

-- The average of the doctor's last twenty consultations; the length of a slot until there are
-- five. A few seconds is a mis-tap and two hours is a "next" nobody pressed: neither counts.
create function private.consult_time(p_doctor uuid) returns interval
language sql stable set search_path = '' as $$
  select coalesce(
    (select avg(x.took) from (
       select a.finished_at - a.called_at as took from public.appointments a
       where a.doctor_id = p_doctor and a.status = 'done'
         and a.finished_at - a.called_at between interval '2 minutes' and interval '90 minutes'
       order by a.finished_at desc limit 20) x
     having count(*) >= 5),
    (select avg(a.ends_at - a.starts_at) from public.appointments a
     where a.doctor_id = p_doctor and a.starts_at between now() - interval '1 day' and now() + interval '1 day'),
    interval '15 minutes')
$$;

-- Someone has been going in and out lately. When nobody presses "next" for a long while the
-- estimates mean nothing, so none are given and no messages go out.
create function private.queue_running(p_doctor uuid, p_took interval) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.appointments a
    where a.doctor_id = p_doctor
      and (a.status = 'in_consultation' and a.called_at > now() - greatest(p_took * 3, interval '45 minutes')
           or a.finished_at > now() - greatest(p_took * 3, interval '45 minutes')))
$$;

-- The last thing they heard about their turn.
create function private.told(p_appointment uuid) returns table (type text, ahead int, turn_at timestamptz)
language sql stable set search_path = '' as $$
  select n.type, (n.about ->> 'ahead')::int, (n.about ->> 'turn_at')::timestamptz
  from public.notifications n
  where n.appointment_id = p_appointment and n.about is not null and n.status <> 'skipped'
  order by n.created_at desc limit 1
$$;

-- Not here a quarter of an hour after their time, or after the time we told them to expect.
create function private.is_late(a public.appointments) returns boolean
language sql stable set search_path = '' as $$
  select now() > greatest(a.starts_at, (select t.turn_at from private.told(a.id) t)) + interval '15 minutes'
$$;

-- Today's line for one doctor, in the order they will probably go in.
--   ahead    how many before them, whoever is inside included. Null: late, and not in the line now
--   turn_at  about when
--   next     nobody but the person inside is before them
-- Whenever the doctor is free, the first in line who is there goes in. So someone who came early
-- can go before a person who isn't here yet, but not once that person's own time is near.
create function private.queue_line(p_doctor uuid)
returns table (id uuid, place int, ahead int, turn_at timestamptz, next boolean, running boolean)
language plpgsql stable set search_path = '' as $$
#variable_conflict use_column
declare
  c public.clinics;
  a public.appointments;
  v_rest public.appointments[];
  v_took interval := private.consult_time(p_doctor);
  v_running boolean := private.queue_running(p_doctor, v_took);
  v_inside boolean := false;
  v_free timestamptz := now(); -- when the doctor can take the next one
  v_from timestamptz;
  v_pick int;
  v_pick_from timestamptz;
  v_place int := 0;
begin
  select x.* into c from public.clinics x join public.doctors d on d.clinic_id = x.id where d.id = p_doctor;
  v_rest := array(
    select x from public.appointments x
    where x.doctor_id = p_doctor and x.status in ('booked', 'confirmed', 'arrived', 'in_consultation')
      and x.starts_at between now() - interval '2 days' and now() + interval '2 days'
      and private.queue_day(c, x.starts_at) = private.queue_day(c)
    order by x.status <> 'in_consultation', coalesce(x.turn_at, x.starts_at), x.starts_at, x.created_at);

  while cardinality(v_rest) > 0 loop
    v_pick := null;
    for i in 1 .. cardinality(v_rest) loop
      a := v_rest[i];
      if a.status = 'in_consultation' then
        v_pick := i; v_pick_from := a.called_at;
      elsif a.status <> 'arrived' and private.is_late(a) then
        v_pick := i; v_pick_from := null;
      else
        v_from := case when a.status = 'arrived' and v_running then v_free
                       when a.status = 'arrived' then coalesce(a.turn_at, a.starts_at)
                       else a.starts_at - interval '10 minutes' end;
        if v_pick is null or v_from < v_pick_from then v_pick := i; v_pick_from := v_from; end if;
        if v_from > v_free then continue; end if;
        v_pick := i; v_pick_from := v_from;
      end if;
      exit;
    end loop;

    a := v_rest[v_pick];
    v_rest := v_rest[: v_pick - 1] || v_rest[v_pick + 1 :];
    id := a.id; running := v_running;
    if a.status = 'in_consultation' then
      place := 0; ahead := 0; turn_at := a.called_at; next := false;
      v_inside := true;
      v_free := greatest(a.called_at + v_took, now() + v_took / 4);
    elsif v_pick_from is null then
      place := null; ahead := null; turn_at := null; next := false;
    else
      v_place := v_place + 1;
      place := v_place;
      ahead := v_place - 1 + case when v_inside then 1 else 0 end;
      next := v_place = 1;
      -- Someone still on the way is never told to come before the time they booked.
      turn_at := case when a.status = 'arrived' then greatest(v_free, v_pick_from) else greatest(v_free, a.starts_at) end;
      v_free := turn_at + v_took;
    end if;
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------- the desk moves it

-- The front desk runs every line, a doctor only their own.
create function private.my_line(p_doctor uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.doctor_id() = p_doctor, false) or private.is_front_desk()
    and exists (select 1 from public.doctors d where d.id = p_doctor and d.clinic_id = private.clinic_id())
$$;

-- Whoever is inside is done, and p_next goes in (null: nobody yet). p_inside is who the screen
-- showed inside: when that has changed, someone else pressed first and nothing happens.
create function public.queue_next(p_doctor uuid, p_inside uuid, p_next uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  v_inside uuid;
begin
  if not private.my_line(p_doctor) then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  perform 1 from public.doctors where id = p_doctor for update; -- one step at a time
  select x.* into c from public.clinics x where x.id = private.clinic_id();
  -- Left open on another day: over, and nobody knows when.
  update public.appointments set status = 'done'
    where doctor_id = p_doctor and status = 'in_consultation' and private.queue_day(c, starts_at) <> private.queue_day(c);

  select id into v_inside from public.appointments where doctor_id = p_doctor and status = 'in_consultation';
  if v_inside is distinct from p_inside or p_inside is null and p_next is null
     or p_next is not null and not exists (select 1 from public.appointments a where a.id = p_next and a.doctor_id = p_doctor
          and a.status = 'arrived' and private.queue_day(c, a.starts_at) = private.queue_day(c)) then
    return jsonb_build_object('ok', false, 'code', 'changed');
  end if;
  -- The same instant for both: queue_back finds the pair by it.
  update public.appointments set status = 'done', finished_at = now() where id = p_inside;
  update public.appointments set status = 'in_consultation', called_at = now(), finished_at = null where id = p_next;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.queue_next(uuid, uuid, uuid) to authenticated;

-- Takes the last step back: whoever went in waits again, whoever came out is inside again.
create function public.queue_back(p_doctor uuid, p_inside uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inside public.appointments;
  v_out uuid;
begin
  if not private.my_line(p_doctor) then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  perform 1 from public.doctors where id = p_doctor for update;
  select * into v_inside from public.appointments where doctor_id = p_doctor and status = 'in_consultation';
  if v_inside.id is distinct from p_inside then return jsonb_build_object('ok', false, 'code', 'changed'); end if;
  select id into v_out from public.appointments
    where doctor_id = p_doctor and status = 'done' and finished_at > now() - interval '30 minutes'
      and (p_inside is null or finished_at = v_inside.called_at)
    order by finished_at desc limit 1;
  if v_out is null and (p_inside is null or v_inside.called_at < now() - interval '30 minutes') then
    return jsonb_build_object('ok', false, 'code', 'too_late');
  end if;
  update public.appointments set status = 'arrived', called_at = null where id = p_inside;
  update public.appointments set status = 'in_consultation', finished_at = null where id = v_out;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.queue_back(uuid, uuid) to authenticated;

-- Not in the room when their turn came: the next one who is here goes first.
create function public.queue_skip(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.appointments;
  c public.clinics;
  v_after timestamptz;
begin
  select * into a from public.appointments where id = p_id;
  if not found or not private.my_line(a.doctor_id) then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  perform 1 from public.doctors where id = a.doctor_id for update;
  select * into a from public.appointments where id = p_id for update;
  if a.status not in ('arrived', 'in_consultation') then return jsonb_build_object('ok', false, 'code', 'changed'); end if;
  select x.* into c from public.clinics x where x.id = a.clinic_id;
  select min(coalesce(x.turn_at, x.starts_at)) into v_after from public.appointments x
    where x.doctor_id = a.doctor_id and x.id <> a.id and x.status = 'arrived'
      and private.queue_day(c, x.starts_at) = private.queue_day(c)
      and (coalesce(x.turn_at, x.starts_at), x.starts_at, x.created_at) > (coalesce(a.turn_at, a.starts_at), a.starts_at, a.created_at);
  if v_after is null then return jsonb_build_object('ok', false, 'code', 'nobody_after'); end if;
  update public.appointments set status = 'arrived', called_at = null, turn_at = v_after + interval '1 microsecond' where id = a.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.queue_skip(uuid) to authenticated;

-- As before, and now it also gives the person who arrives their place: their own time, or behind
-- those already due when they are late.
create or replace function public.set_appointment_status(p_id uuid, p_status public.appointment_status) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.appointments;
  c public.clinics;
begin
  if not private.is_front_desk() then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;
  select * into a from public.appointments where id = p_id and clinic_id = private.clinic_id() for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if a.status = p_status then return jsonb_build_object('ok', true, 'changed', false); end if;

  if not (case a.status
      when 'booked' then p_status in ('confirmed', 'cancelled', 'arrived', 'no_show')
      when 'confirmed' then p_status in ('cancelled', 'arrived', 'no_show')
      when 'arrived' then p_status in ('confirmed', 'no_show')
      when 'no_show' then p_status = 'arrived'
      else false end) then
    return jsonb_build_object('ok', false, 'code', 'not_possible');
  end if;

  select * into c from public.clinics where id = a.clinic_id;
  if p_status = 'no_show' and a.starts_at > now()
     or p_status = 'arrived' and private.queue_day(c, a.starts_at) > private.queue_day(c) then
    return jsonb_build_object('ok', false, 'code', 'too_early');
  end if;

  update public.appointments set
      status = p_status,
      confirmed_at = case when p_status = 'confirmed' then coalesce(confirmed_at, now()) else confirmed_at end,
      cancelled_at = case when p_status = 'cancelled' then now() else cancelled_at end,
      arrived_at = case when p_status = 'arrived' then now() when p_status = 'confirmed' then null else arrived_at end,
      turn_at = case when p_status = 'arrived' and private.is_late(a) then now() end
    where id = p_id;
  return jsonb_build_object('ok', true, 'changed', true);
exception when exclusion_violation then
  return jsonb_build_object('ok', false, 'code', 'slot_taken');
end $$;

-- Everything the queue screen shows, in one read: each doctor who has patients today.
create function public.queue_board() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.clinics;
  v_own uuid := private.doctor_id();
begin
  if v_own is null and not private.is_front_desk() then return '[]'::jsonb; end if;
  select * into c from public.clinics where id = private.clinic_id();
  return coalesce((
    with line as materialized (
      select q.* from public.doctors d cross join lateral private.queue_line(d.id) q
      where d.clinic_id = c.id and (v_own is null or d.id = v_own))
    select jsonb_agg(lane.j order by lane.first, lane.name) from (
    select d.name, min(a.starts_at) as first, jsonb_build_object(
      'doctor', jsonb_build_object('id', d.id, 'name', d.name),
      'minutes', round(extract(epoch from private.consult_time(d.id)) / 60),
      'running', private.queue_running(d.id, private.consult_time(d.id)),
      'people', jsonb_agg(jsonb_build_object(
          'id', a.id, 'status', a.status, 'starts_at', a.starts_at, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo,
          'arrived_at', a.arrived_at, 'called_at', a.called_at, 'finished_at', a.finished_at,
          'place', l.place, 'ahead', l.ahead, 'turn_at', l.turn_at, 'next', coalesce(l.next, false),
          -- The patient's own link: the desk can open what they see. Not for the doctor's screen.
          'token', case when v_own is null then t.token end,
          'told', case when v_own is null then (
            select jsonb_build_object('body', n.body, 'status', n.status, 'error', n.error) from public.notifications n
            where n.appointment_id = a.id and n.about is not null order by n.created_at desc limit 1) end)
        order by l.place nulls last, coalesce(a.finished_at, a.starts_at))) as j
    from public.doctors d
    join public.appointments a on a.doctor_id = d.id and a.status <> 'cancelled'
      and a.starts_at between now() - interval '2 days' and now() + interval '2 days'
      and private.queue_day(c, a.starts_at) = private.queue_day(c)
    join public.patients p on p.id = a.patient_id
    left join public.appointment_tokens t on t.appointment_id = a.id
    left join line l on l.id = a.id
    where d.clinic_id = c.id and (v_own is null or d.id = v_own)
    group by d.id, d.name) lane), '[]'::jsonb);
end $$;
grant execute on function public.queue_board() to authenticated;

-- ---------------------------------------------------------------- telling the patient

-- Meta charges for each of these, so they are few: about an hour before, when only two are left,
-- when the time moves by a quarter of an hour, and when they are next. The page behind the
-- button is the live one.
create function private.due_turns() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select public.appointment_facts(a.id) || jsonb_build_object('type', y.type, 'key', k.key, 'ahead', l.ahead, 'turn_at', l.turn_at,
    -- Ten minutes later it is no longer true.
    'expires_at', now() + interval '10 minutes')
  from public.clinics c
  join public.doctors d on d.clinic_id = c.id
  cross join lateral private.queue_line(d.id) l
  join public.appointments a on a.id = l.id
  left join lateral private.told(a.id) told on true
  cross join lateral (select case when l.next then 'your_turn_next' else 'queue_update' end as type) y
  -- "Next" is said once for each place in the line, the others by number.
  cross join lateral (select y.type || ':' || a.id || ':' || case when l.next then coalesce(extract(epoch from a.turn_at)::bigint, 0)
    else (select count(*) from public.notifications n where n.appointment_id = a.id and n.type = 'queue_update') end as key) k
  where c.active and coalesce((c.settings ->> 'queue_messages')::boolean, true)
    and exists (select 1 from public.appointments x where x.doctor_id = d.id
      and (x.status = 'in_consultation' or x.finished_at > now() - interval '5 hours'))
    and l.running and l.place > 0
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.key)
    and case when l.next then a.status = 'arrived' or l.turn_at <= now() + interval '30 minutes'
      else (a.status = 'arrived' or least(l.turn_at, a.starts_at) <= now() + interval '1 hour')
        and (told.type is null or told.ahead > 2 and l.ahead <= 2
             or l.turn_at not between told.turn_at - interval '15 minutes' and told.turn_at + interval '15 minutes')
        -- Not on top of another message about the same booking, and never more than four.
        and not exists (select 1 from public.notifications n where n.appointment_id = a.id and n.status <> 'skipped'
          and n.created_at > now() - interval '10 minutes')
        and (select count(*) from public.notifications n where n.appointment_id = a.id and n.type = 'queue_update'
          and n.status <> 'skipped') < 4
      end
$$;

create or replace function public.due_messages() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.offer_openings();
  -- "Next" was never pressed after the last patient of the day.
  update public.appointments set status = 'done' where status = 'in_consultation' and called_at < now() - interval '12 hours';
  return coalesce((select jsonb_agg(m) from (
    select m from private.due_reminders() m
    union all select m from private.due_doctor_days() m
    union all select m from private.due_offers() m
    union all select m from private.due_turns() m) x), '[]'::jsonb);
end $$;

-- They went in, cancelled or moved before n8n collected it: "two before you" is no longer true.
create function private.after_turn() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set status = 'skipped', error = 'turn_passed'
    where appointment_id = new.id and status = 'queued' and about is not null;
  return null;
end $$;
create trigger after_turn after update of status, starts_at, doctor_id on public.appointments
  for each row when (new.status not in ('booked', 'confirmed', 'arrived') or new.starts_at <> old.starts_at or new.doctor_id <> old.doctor_id)
  execute function private.after_turn();

drop function public.save_message_settings(int, int, text);
create function public.save_message_settings(p_first int, p_second int, p_morning text, p_queue boolean default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_first not in (24, 48) or p_second not in (1, 2, 3) or p_morning is null
     or p_morning !~ '^(0[5-9]|1[01]):[0-5][0-9]$' then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  update public.clinics set settings = settings || jsonb_build_object(
      'reminder_hours', to_jsonb(array_remove(array[p_first, p_second], null)),
      'doctor_schedule_time', p_morning) || case when p_queue is null then '{}'::jsonb else jsonb_build_object('queue_messages', p_queue) end
    where id = private.clinic_id();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.save_message_settings(int, int, text, boolean) to authenticated;

-- ---------------------------------------------------------------- the patient asks

-- Their place, on the day itself. Null on any other day and once it is their turn.
create function private.turn_of(a public.appointments) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ahead', l.ahead, 'at', l.turn_at, 'next', l.next, 'running', l.running)
  from private.queue_line(a.doctor_id) l where l.id = a.id and l.place is distinct from 0
$$;

create or replace function public.booking_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'fee', a.fee,
    'upcoming', a.starts_at > now(),
    'turn', private.turn_of(a),
    'clinic', private.public_clinic(c),
    'today', private.today(c),
    'specialty', jsonb_build_object('slug', s.slug, 'name', s.name),
    'doctor', jsonb_build_object('id', d.id, 'name', d.name, 'title', d.title, 'photo_url', d.photo_url),
    'patient', jsonb_build_object('name', p.name),
    'waitlist', (select e.token from public.waitlist_entries e where e.appointment_id = a.id and e.status = 'waiting'
                 order by e.created_at limit 1))
  from public.appointment_tokens t
  join public.appointments a on a.id = t.appointment_id
  join public.clinics c on c.id = a.clinic_id
  join public.doctors d on d.id = a.doctor_id
  join public.specialties s on s.id = d.specialty_id
  join public.patients p on p.id = a.patient_id
  where t.token = p_token
$$;

-- For the assistant: "how many before me?" is asked in the chat too. Today's booking stays until
-- they have been in, even when its time has passed.
create or replace function private.chat_bookings(v public.conversations) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'doctor', d.name, 'patient', p.name,
      'status', a.status, 'token', t.token, 'open', a.starts_at > now() and a.status <> 'arrived', 'turn', private.turn_of(a))
      order by a.starts_at), '[]'::jsonb)
  from public.appointments a
  join public.clinics c on c.id = a.clinic_id
  join public.patients p on p.id = a.patient_id
  join public.doctors d on d.id = a.doctor_id
  join public.appointment_tokens t on t.appointment_id = a.id
  where a.clinic_id = v.clinic_id and a.status in ('booked', 'confirmed', 'arrived')
    and (a.starts_at > now() or private.queue_day(c, a.starts_at) = private.queue_day(c))
    and (a.conversation_id = v.id or v.channel = 'whatsapp' and p.phone = v.phone)
$$;
