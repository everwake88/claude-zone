-- Days off: a doctor who is away, or the whole clinic on a holiday. The calendar has always taken
-- them out (schedule_exceptions); here the front desk enters them, and the patients already booked
-- on such a day are told and choose another time.

-- A day is closed once for a doctor and once for the clinic.
delete from public.schedule_exceptions e using public.schedule_exceptions x
  where e.closed and x.closed and e.clinic_id = x.clinic_id and e.doctor_id is not distinct from x.doctor_id
    and e.date = x.date and e.ctid > x.ctid;
create unique index schedule_exceptions_closed on public.schedule_exceptions
  (clinic_id, coalesce(doctor_id, '00000000-0000-0000-0000-000000000000'::uuid), date) where closed;

-- Since when their time is on a closed day. They keep the booking, to move it, until it has passed.
alter table public.appointments add column away_at timestamptz;
create index on public.appointments (away_at) where away_at is not null;

create function private.is_closed(p_clinic uuid, p_doctor uuid, p_day date) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.schedule_exceptions e
    where e.clinic_id = p_clinic and e.date = p_day and e.closed and (e.doctor_id = p_doctor or e.doctor_id is null))
$$;

-- Every booking still to come on a closed day. Asked again with the messages: one that was being
-- made while the day was closed is found then.
create function private.mark_away() returns void
language sql security definer set search_path = '' as $$
  update public.appointments a set away_at = now()
    from public.schedule_exceptions e join public.clinics c on c.id = e.clinic_id
    where e.closed and e.date >= private.today(c)
      and a.clinic_id = e.clinic_id and (a.doctor_id = e.doctor_id or e.doctor_id is null)
      and a.starts_at >= e.date::timestamp at time zone c.timezone
      and a.starts_at < (e.date + 1)::timestamp at time zone c.timezone
      and a.starts_at > now() and a.status in ('booked', 'confirmed') and a.away_at is null
$$;

-- Another time, or here all the same: no longer in question.
create function private.before_moved() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.doctor_id, new.starts_at) is distinct from (old.doctor_id, old.starts_at) or new.status in ('arrived', 'in_consultation', 'done') then
    new.away_at := null;
  end if;
  return new;
end $$;
create trigger before_moved before update of status, starts_at, doctor_id on public.appointments
  for each row when (old.away_at is not null) execute function private.before_moved();

-- What was written and not yet sent, and is no longer true.
create function private.after_away() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.away_at is not null and new.status in ('booked', 'confirmed') then
    update public.notifications set status = 'skipped', error = 'day_closed'
      where appointment_id = new.id and status = 'queued' and (type in ('reminder_24h', 'reminder_2h') or about is not null);
  else
    update public.notifications set status = 'skipped', error = 'booking_changed'
      where appointment_id = new.id and status = 'queued' and type = 'doctor_away';
  end if;
  return null;
end $$;
create trigger after_away after update on public.appointments
  for each row when (new.away_at is distinct from old.away_at or new.away_at is not null and new.status <> old.status)
  execute function private.after_away();

-- One message for each time the day is closed under them.
create function private.away_key(p_id uuid, p_since timestamptz) returns text
language sql immutable set search_path = '' as $$ select 'doctor_away:' || p_id || ':' || extract(epoch from p_since)::bigint $$;

-- ---------------------------------------------------------------- the front desk

-- p_doctor null: the whole clinic. Without p_save nothing changes: it answers who is booked on those
-- days, for the desk to see before anyone is told.
create function public.close_days(p_doctor uuid, p_from date, p_to date, p_reason text, p_save boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  v_people jsonb;
begin
  if not private.is_front_desk() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  select * into c from public.clinics where id = private.clinic_id();
  if p_from is null or p_to is null or p_from < private.today(c) then return jsonb_build_object('ok', false, 'code', 'past'); end if;
  if p_to < p_from or p_to > p_from + 92 or p_to > private.today(c) + 400 then return jsonb_build_object('ok', false, 'code', 'range'); end if;
  if p_doctor is not null and not exists (select 1 from public.doctors where id = p_doctor and clinic_id = c.id) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'patient', p.name, 'doctor', d.name, 'starts_at', a.starts_at) order by a.starts_at), '[]'::jsonb)
    into v_people
    from public.appointments a join public.patients p on p.id = a.patient_id join public.doctors d on d.id = a.doctor_id
    where a.clinic_id = c.id and (a.doctor_id = p_doctor or p_doctor is null)
      and a.starts_at >= p_from::timestamp at time zone c.timezone and a.starts_at < (p_to + 1)::timestamp at time zone c.timezone
      and a.starts_at > now() and a.status in ('booked', 'confirmed') and a.away_at is null;
  if not p_save then return jsonb_build_object('ok', true, 'people', v_people); end if;

  insert into public.schedule_exceptions (clinic_id, doctor_id, date, closed, reason)
    select c.id, p_doctor, g::date, true, nullif(left(btrim(regexp_replace(coalesce(p_reason, ''), '\s+', ' ', 'g')), 80), '')
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
    on conflict (clinic_id, coalesce(doctor_id, '00000000-0000-0000-0000-000000000000'::uuid), date) where closed
      do update set reason = excluded.reason;
  perform private.mark_away();

  -- A time that was being kept for a follow-up is gone. Whoever was told of it is told again.
  update public.notifications n set status = 'skipped', error = 'day_closed'
    from public.follow_ups f
    where f.clinic_id = c.id and (f.doctor_id = p_doctor or p_doctor is null) and f.date between p_from and p_to
      and n.clinic_id = f.clinic_id and n.dedupe_key = private.follow_up_key(f) and n.status = 'queued';
  update public.follow_ups f set slot_at = null, slot_ends_at = null, held_until = null, reminded_at = null, set_at = now()
    where f.clinic_id = c.id and (f.doctor_id = p_doctor or p_doctor is null) and f.date between p_from and p_to and f.slot_at is not null;
  return jsonb_build_object('ok', true, 'people', v_people);
end $$;
grant execute on function public.close_days(uuid, date, date, text, boolean) to authenticated;

-- Open again. Bookings nobody has moved are good as they were; those already told that the day is
-- off come back, for the desk to call.
create function public.open_days(p_doctor uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  v_told jsonb;
begin
  if not private.is_front_desk() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  select * into c from public.clinics where id = private.clinic_id();
  delete from public.schedule_exceptions e
    where e.clinic_id = c.id and e.doctor_id is not distinct from p_doctor and e.closed and e.date between greatest(p_from, private.today(c)) and p_to;
  with back as (
    select a.id, a.away_at from public.appointments a
    where a.clinic_id = c.id and a.away_at is not null and a.status in ('booked', 'confirmed') and a.starts_at > now()
      and not private.is_closed(a.clinic_id, a.doctor_id, (a.starts_at at time zone c.timezone)::date)
    for update
  ), freed as (
    update public.appointments a set away_at = null from back where a.id = back.id
      returning a.id, a.patient_id, a.doctor_id, a.starts_at, back.away_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo,
      'doctor', d.name, 'starts_at', f.starts_at) order by f.starts_at), '[]'::jsonb) into v_told
    from freed f join public.patients p on p.id = f.patient_id join public.doctors d on d.id = f.doctor_id
    where exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = private.away_key(f.id, f.away_at)
      and n.status in ('sending', 'sent', 'delivered', 'read', 'mock'));
  return jsonb_build_object('ok', true, 'told', v_told);
end $$;
grant execute on function public.open_days(uuid, date, date) to authenticated;

-- The screen: what is closed from today on, days in a row as one line, and who still needs another time.
create function public.days_off() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.clinics;
begin
  if not private.is_front_desk() then return null; end if;
  select * into c from public.clinics where id = private.clinic_id();
  return jsonb_build_object(
    'off', coalesce((select jsonb_agg(jsonb_build_object('doctor_id', r.doctor_id, 'doctor', d.name, 'from', r.first, 'to', r.last, 'reason', r.reason)
        order by r.first, r.last, d.name nulls first)
      from (select g.doctor_id, g.reason, min(g.date) as first, max(g.date) as last
        from (select e.*, e.date - row_number() over (partition by e.doctor_id, e.reason order by e.date)::int as run
          from public.schedule_exceptions e where e.clinic_id = c.id and e.closed and e.date >= private.today(c)) g
        group by g.doctor_id, g.reason, g.run) r
      left join public.doctors d on d.id = r.doctor_id), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo,
          'doctor', d.name, 'starts_at', a.starts_at, 'token', t.token,
          'told', (select jsonb_build_object('status', n.status, 'error', n.error) from public.notifications n
            where n.clinic_id = c.id and n.dedupe_key = private.away_key(a.id, a.away_at)))
        order by a.starts_at)
      from public.appointments a
      join public.patients p on p.id = a.patient_id
      join public.doctors d on d.id = a.doctor_id
      join public.appointment_tokens t on t.appointment_id = a.id
      where a.clinic_id = c.id and a.away_at is not null and a.status in ('booked', 'confirmed') and a.starts_at > now()), '[]'::jsonb));
end $$;
grant execute on function public.days_off() to authenticated;

-- ---------------------------------------------------------------- telling the patient

-- At once, except at night: then in the morning, unless the visit is before they would have read it.
create function private.due_away() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select public.appointment_facts(a.id) || jsonb_build_object('type', 'doctor_away', 'key', private.away_key(a.id, a.away_at), 'expires_at', a.starts_at)
  from public.appointments a join public.clinics c on c.id = a.clinic_id
  where c.active and a.away_at is not null and a.status in ('booked', 'confirmed') and a.starts_at > now()
    and (private.awake(c) or a.starts_at < now() + interval '12 hours')
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = private.away_key(a.id, a.away_at))
$$;

create or replace function public.due_messages() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.mark_away();
  perform private.offer_openings();
  -- Which tests, a link, a code: kept only until the message has left. The log keeps that it was sent.
  update public.notifications set message = null where order_id is not null and message is not null
    and (status in ('sent', 'delivered', 'read', 'failed', 'skipped') or expires_at < now() - interval '3 days');
  -- "Next" was never pressed after the last patient of the day.
  update public.appointments set status = 'done' where status = 'in_consultation' and called_at < now() - interval '12 hours';
  -- The day went by and they never chose another time. A while is left for one who comes anyway.
  update public.appointments set status = 'cancelled', cancelled_at = now()
    where away_at is not null and status in ('booked', 'confirmed') and starts_at < now() - interval '3 hours';
  return coalesce((select jsonb_agg(m) from (
    select m from private.due_reminders() m
    union all select m from private.due_away() m
    union all select m from private.due_doctor_days() m
    union all select m from private.due_offers() m
    union all select m from private.due_turns() m
    union all select m from private.due_lab() m
    union all select m from private.due_follow_ups() m) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- everything else that reads a booking

-- As before, and a booking on a closed day is not reminded of, not in the line, not on the doctor's
-- list, and cannot be confirmed; and whoever shows it can say so.
create or replace function private.due_reminders() returns setof jsonb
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
  where c.active and a.status in ('booked', 'confirmed') and a.away_at is null
    and a.starts_at > now() and a.starts_at <= now() + make_interval(hours => h.hours)
    and a.starts_at > now() + make_interval(mins => h.hours * 30)
    and coalesce(a.moved_at, a.created_at) < a.starts_at - make_interval(hours => h.hours + 1)
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.key)
$$;

create or replace function private.due_doctor_days() returns setof jsonb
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
    where a.doctor_id = d.id and a.status in ('booked', 'confirmed', 'arrived') and a.away_at is null
      and (a.starts_at at time zone c.timezone)::date = t.today) day
  where c.active and t.clock >= t.due and t.clock < t.due + interval '3 hours'
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.key)
    and (day.list <> '[]'::jsonb or exists (select 1 from private.doctor_slots(d.id, t.today, t.today)))
$$;

create or replace function private.queue_line(p_doctor uuid)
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
    where x.doctor_id = p_doctor and x.status in ('booked', 'confirmed', 'arrived', 'in_consultation') and x.away_at is null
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

create or replace function public.queue_board() returns jsonb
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
    join public.appointments a on a.doctor_id = d.id and a.status <> 'cancelled' and a.away_at is null
      and a.starts_at between now() - interval '2 days' and now() + interval '2 days'
      and private.queue_day(c, a.starts_at) = private.queue_day(c)
    join public.patients p on p.id = a.patient_id
    left join public.appointment_tokens t on t.appointment_id = a.id
    left join line l on l.id = a.id
    where d.clinic_id = c.id and (v_own is null or d.id = v_own)
    group by d.id, d.name) lane), '[]'::jsonb);
end $$;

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

  if p_status = 'confirmed' and a.away_at is not null then return jsonb_build_object('ok', false, 'code', 'away'); end if;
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

create or replace function public.appointment_facts(p_id uuid default null, p_token text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('clinic', private.message_clinic(c), 'appointment_id', a.id, 'status', a.status,
    'starts_at', a.starts_at, 'doctor', d.name, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo,
    'token', t.token, 'away', a.away_at is not null)
  from public.appointments a
  join public.appointment_tokens t on t.appointment_id = a.id
  join public.clinics c on c.id = a.clinic_id
  join public.doctors d on d.id = a.doctor_id
  join public.patients p on p.id = a.patient_id
  where a.id = p_id or t.token = p_token
$$;

create or replace function public.confirm_booking_by_token(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.appointments a set status = 'confirmed', confirmed_at = coalesce(a.confirmed_at, now())
    from public.appointment_tokens t
    where t.appointment_id = a.id and t.token = p_token
      and a.status in ('booked', 'confirmed') and a.starts_at > now() and a.away_at is null
    returning a.id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'cannot_confirm'); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.booking_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'type', a.type, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'fee', a.fee,
    'upcoming', a.starts_at > now(),
    'turn', private.turn_of(a), 'away', a.away_at is not null,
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

create or replace function private.chat_bookings(v public.conversations) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'doctor', d.name, 'patient', p.name,
      'status', a.status, 'token', t.token, 'open', a.starts_at > now() and a.status <> 'arrived', 'turn', private.turn_of(a),
      'away', a.away_at is not null)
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
