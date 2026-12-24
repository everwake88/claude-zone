-- Phase 7: the follow-up. The doctor writes its day in the report; a couple of days before it, the
-- patient is offered a time on that day and takes it with one tap. And the owner's numbers.
--
-- The day is the doctor's alone (SPEC rule 5). Nothing here ever makes one up or moves it: when that
-- day has no time left, the patient is asked to choose, and nothing is proposed in its place.

-- ---------------------------------------------------------------- prices

-- What the doctor charges when they asked the patient back. Null: the same as any consultation.
alter table public.doctors add column follow_up_fee integer check (follow_up_fee >= 0);
grant update (follow_up_fee) on public.doctors to authenticated; -- the owner, by the policy that covers `fee`

-- p_prices: [{"doctor": id, "fee": 300, "follow_up": 0 or null}]. Bookings already made keep the
-- price they were made at. p_days: how long after the consultation the follow-up price holds; 0, always.
create function public.save_prices(p_prices jsonb, p_days int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_wrong boolean;
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_days is null or p_days not in (0, 7, 14, 30) or coalesce(jsonb_typeof(p_prices), '') <> 'array' then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  select bool_or(coalesce(x ->> 'fee', '') !~ '^[0-9]{1,5}$' or coalesce(x ->> 'follow_up', '0') !~ '^[0-9]{1,5}$'
      or not exists (select 1 from public.doctors d where d.id::text = x ->> 'doctor' and d.clinic_id = private.clinic_id()))
    into v_wrong from jsonb_array_elements(p_prices) x;
  if v_wrong then return jsonb_build_object('ok', false, 'code', 'invalid'); end if;
  update public.doctors d set fee = (x ->> 'fee')::int, follow_up_fee = (x ->> 'follow_up')::int
    from jsonb_array_elements(p_prices) x where d.id::text = x ->> 'doctor' and d.clinic_id = private.clinic_id();
  update public.clinics set settings = settings || jsonb_build_object('follow_up_fee_days', p_days) where id = private.clinic_id();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.save_prices(jsonb, int) to authenticated;

-- ---------------------------------------------------------------- the follow-up

-- One for each visit whose doctor set a day. The visit stays the doctor's own; what is here is only
-- what it takes to bring the patient back: who, to whom, when.
create table public.follow_ups (
  visit_id uuid primary key,
  clinic_id uuid not null,
  doctor_id uuid not null,
  patient_id uuid not null,
  date date,                                  -- null once the doctor took it back
  set_at timestamptz not null default now(),
  token text not null unique,                 -- the patient's link
  slot_at timestamptz,                        -- the time offered to them
  slot_ends_at timestamptz,
  held_until timestamptz,                     -- nobody else can book it until then
  reminded_at timestamptz,
  appointment_id uuid references public.appointments (id) on delete set null,
  foreign key (clinic_id, visit_id) references public.visits (clinic_id, id) on delete cascade,
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id) on delete cascade,
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id) on delete cascade,
  check ((slot_at is null) = (slot_ends_at is null)),
  check (held_until is null or slot_at is not null) -- a hold on no time in particular would be a hold on every time
);
create index on public.follow_ups (date) where date is not null;
create index on public.follow_ups (doctor_id, slot_at) where held_until is not null;
create index on public.follow_ups (patient_id);

alter table public.follow_ups enable row level security;
grant all on public.follow_ups to service_role;
grant select (visit_id, clinic_id, doctor_id, patient_id, date, slot_at, held_until, reminded_at, appointment_id)
  on public.follow_ups to authenticated;
create policy "treating doctor reads" on public.follow_ups for select to authenticated
  using (doctor_id = (select private.doctor_id()));

-- The day follows the saved report. Saved again with the same day, nothing happens; with another,
-- the patient is reminded of that one.
create function private.after_report() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.report_status <> 'saved' or tg_op = 'UPDATE' and old.report_status = 'saved'
     and new.follow_up_date is not distinct from old.follow_up_date then
    return null;
  end if;
  update public.notifications set status = 'skipped', error = 'follow_up_changed'
    where clinic_id = new.clinic_id and status = 'queued' and dedupe_key like 'follow_up:' || new.id || ':%';
  if new.follow_up_date is null then
    update public.follow_ups set date = null, held_until = null where visit_id = new.id;
  else
    insert into public.follow_ups (visit_id, clinic_id, doctor_id, patient_id, date, token)
      values (new.id, new.clinic_id, new.doctor_id, new.patient_id, new.follow_up_date, private.new_token())
      on conflict (visit_id) do update set date = excluded.date, set_at = now(),
        slot_at = null, slot_ends_at = null, held_until = null, reminded_at = null;
  end if;
  return null;
end $$;
create trigger after_report after insert or update of report_status, follow_up_date on public.visits
  for each row execute function private.after_report();

-- Set before this existed, and still to come.
insert into public.follow_ups (visit_id, clinic_id, doctor_id, patient_id, date, token)
  select v.id, v.clinic_id, v.doctor_id, v.patient_id, v.follow_up_date, private.new_token()
  from public.visits v join public.clinics c on c.id = v.clinic_id
  where v.report_status = 'saved' and v.follow_up_date >= private.today(c);

-- The booking that answers it: one still to come with the same doctor, however it was made, or one
-- they already came to. Null: the patient is still to be brought back.
create function private.follow_up_met(f public.follow_ups) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.visits v
  join public.appointments a on a.doctor_id = f.doctor_id and a.patient_id = f.patient_id
  where v.id = f.visit_id and a.id <> v.appointment_id and a.starts_at > v.started_at
    and (a.status in ('arrived', 'in_consultation', 'done') or a.status in ('booked', 'confirmed') and a.starts_at > now())
  order by a.starts_at limit 1
$$;

-- "Come back in ten days" is not charged like a first visit, for as long as the clinic says (two weeks).
create function private.follow_up_fee(p_visit uuid, p_day date) returns integer
language sql stable security definer set search_path = '' as $$
  select case when private.setting(c.settings, 'follow_up_fee_days', 14) = 0
      or p_day <= (a.starts_at at time zone c.timezone)::date + private.setting(c.settings, 'follow_up_fee_days', 14)
    then coalesce(d.follow_up_fee, d.fee) else d.fee end
  from public.visits v join public.appointments a on a.id = v.appointment_id
  join public.doctors d on d.id = v.doctor_id join public.clinics c on c.id = v.clinic_id
  where v.id = p_visit
$$;

-- ---------------------------------------------------------------- a time that is being held

-- As before, and a time held for a follow-up is not free to anyone but the patient it is held for
-- (p_holder: their visit).
drop function private.doctor_slots(uuid, date, date);
create function private.doctor_slots(p_doctor uuid, p_from date, p_to date, p_holder uuid default null)
returns table (day date, starts_at timestamptz, ends_at timestamptz, free boolean)
language sql stable security definer set search_path = '' as $$
  with doc as (
    select d.id, d.clinic_id, c.timezone,
           now() + make_interval(mins => private.setting(c.settings, 'booking_lead_minutes', 30)) as earliest
    from public.doctors d join public.clinics c on c.id = d.clinic_id
    where d.id = p_doctor and d.active and c.active
  ),
  days as (
    select g::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
  ),
  hours as (
    select days.day, s.start_time, s.end_time, s.slot_minutes
    from days cross join doc
    join public.doctor_schedules s on s.doctor_id = doc.id and s.weekday = extract(dow from days.day)
    where not exists (
      select 1 from public.schedule_exceptions e
      where e.clinic_id = doc.clinic_id and e.date = days.day
        and (e.doctor_id = doc.id or e.doctor_id is null))
    union all
    select e.date, e.start_time, e.end_time, coalesce(e.slot_minutes, 20::smallint)
    from doc join public.schedule_exceptions e on e.doctor_id = doc.id and not e.closed
    where e.date between p_from and p_to
      and not exists (
        select 1 from public.schedule_exceptions x
        where x.clinic_id = doc.clinic_id and x.date = e.date and x.closed
          and (x.doctor_id = doc.id or x.doctor_id is null))
  ),
  slots as (
    select h.day,
           (h.day + h.start_time + make_interval(mins => n * h.slot_minutes)) at time zone doc.timezone as s,
           (h.day + h.start_time + make_interval(mins => (n + 1) * h.slot_minutes)) at time zone doc.timezone as e,
           doc.earliest
    from hours h cross join doc
    cross join lateral generate_series(
      0, floor(extract(epoch from h.end_time - h.start_time) / 60 / h.slot_minutes)::int - 1) n
  )
  select slots.day, slots.s, slots.e,
    not exists (
      select 1 from public.appointments a
      where a.doctor_id = p_doctor and a.status not in ('cancelled', 'no_show')
        and tstzrange(a.starts_at, a.ends_at) && tstzrange(slots.s, slots.e))
    and not exists (
      select 1 from public.follow_ups f
      where f.doctor_id = p_doctor and f.held_until > now() and f.visit_id is distinct from p_holder
        and tstzrange(f.slot_at, f.slot_ends_at) && tstzrange(slots.s, slots.e))
  from slots where slots.s >= slots.earliest
$$;

-- On the doctor's day and no other: the free time nearest to the hour they came at last. A time that
-- is being offered to the waiting list is left to it.
create function private.follow_up_slot(f public.follow_ups) returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.starts_at, s.ends_at
  from public.visits v
  join public.appointments a on a.id = v.appointment_id
  join public.clinics c on c.id = f.clinic_id
  cross join lateral private.doctor_slots(f.doctor_id, f.date, f.date, f.visit_id) s
  where v.id = f.visit_id and s.free and s.starts_at > now() + interval '2 hours'
    and not exists (select 1 from public.slot_openings o where o.doctor_id = f.doctor_id and o.starts_at = s.starts_at and o.closed_at is null)
  order by abs(extract(epoch from (s.starts_at at time zone c.timezone)::time - (a.starts_at at time zone c.timezone)::time)), s.starts_at
  limit 1
$$;

-- ---------------------------------------------------------------- the reminder

create function private.follow_up_key(f public.follow_ups) returns text
language sql immutable set search_path = '' as $$ select 'follow_up:' || f.visit_id || ':' || extract(epoch from f.set_at)::bigint $$;

-- Once, from the clinic's chosen number of days before the doctor's day, and not at night. A quarter
-- of an hour is left for a doctor who picked the wrong day.
create function private.due_follow_ups() returns setof jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  f public.follow_ups;
  v_slot record;
begin
  -- One at a time, or two patients could be promised the same time.
  if not pg_try_advisory_xact_lock(hashtextextended('follow_ups', 0)) then return; end if;
  for f in
    select x.* from public.follow_ups x join public.clinics c on c.id = x.clinic_id join public.doctors d on d.id = x.doctor_id
    where c.active and d.active and private.awake(c)
      and private.setting(c.settings, 'follow_up_days', 2) > 0
      and x.date between private.today(c) and private.today(c) + private.setting(c.settings, 'follow_up_days', 2)
      and x.set_at < now() - interval '15 minutes'
      and private.follow_up_met(x) is null
      and not exists (select 1 from public.notifications n where n.clinic_id = x.clinic_id and n.dedupe_key = private.follow_up_key(x))
    order by x.date, x.set_at for update of x
  loop
    -- Asked twice before the message was written down: the same time, not another.
    if f.held_until is null or f.held_until <= now() then
      select * into v_slot from private.follow_up_slot(f);
      update public.follow_ups x set slot_at = v_slot.starts_at, slot_ends_at = v_slot.ends_at, reminded_at = now(),
          held_until = case when v_slot.starts_at is not null
            then least(date_trunc('hour', now() + interval '1 day'), v_slot.starts_at - interval '1 hour') end
        where x.visit_id = f.visit_id returning x.* into f;
    end if;
    return next (
      select jsonb_build_object('type', case when f.slot_at is null then 'follow_up_open' else 'follow_up_reminder' end,
        'key', private.follow_up_key(f), 'clinic', private.message_clinic(c), 'doctor', d.name, 'patient', p.name, 'phone', p.phone,
        'is_demo', p.is_demo, 'token', f.token, 'date', f.date, 'starts_at', f.slot_at, 'held_until', f.held_until,
        'expires_at', coalesce(f.held_until, (f.date + 1)::timestamp at time zone c.timezone))
      from public.clinics c, public.doctors d, public.patients p where c.id = f.clinic_id and d.id = f.doctor_id and p.id = f.patient_id);
  end loop;
end $$;

create or replace function public.due_messages() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.offer_openings();
  -- Which tests, a link, a code: kept only until the message has left. The log keeps that it was sent.
  update public.notifications set message = null where order_id is not null and message is not null
    and (status in ('sent', 'delivered', 'read', 'failed', 'skipped') or expires_at < now() - interval '3 days');
  -- "Next" was never pressed after the last patient of the day.
  update public.appointments set status = 'done' where status = 'in_consultation' and called_at < now() - interval '12 hours';
  return coalesce((select jsonb_agg(m) from (
    select m from private.due_reminders() m
    union all select m from private.due_doctor_days() m
    union all select m from private.due_offers() m
    union all select m from private.due_turns() m
    union all select m from private.due_lab() m
    union all select m from private.due_follow_ups() m) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- the patient answers

-- What their link opens. "closed": the doctor took the day back, or it is long past.
create function public.follow_up_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'clinic', private.message_clinic(c), 'specialty', s.slug, 'doctor', d.name, 'doctor_id', d.id, 'patient', p.name, 'phone', p.phone,
    'is_demo', p.is_demo, 'token', f.token, 'date', f.date, 'today', private.today(c),
    'state', case when m.id is not null then 'booked' when f.date is null or not d.active or f.date < private.today(c) - 30 then 'closed' else 'open' end,
    'held', case when f.held_until > now() then jsonb_build_object('at', f.slot_at, 'until', f.held_until) end,
    'booking', (select t.token from public.appointment_tokens t where t.appointment_id = m.id))
  from public.follow_ups f
  join public.clinics c on c.id = f.clinic_id
  join public.doctors d on d.id = f.doctor_id
  join public.specialties s on s.id = d.specialty_id
  join public.patients p on p.id = f.patient_id
  cross join lateral (select private.follow_up_met(f) as id) m
  where f.token = p_token
$$;
grant execute on function public.follow_up_by_token(text) to service_role;

-- With p_tap, the button in the message: exactly the time the message named, or nothing. Without, a
-- time they chose in the booking app, on whatever day suits them. Always their own doctor.
create function public.book_follow_up(p_token text, p_at timestamptz, p_tap boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f public.follow_ups;
  c public.clinics;
  v_met uuid;
  v_day date;
  v_slot record;
  v_id uuid;
  v_token text;
begin
  select * into f from public.follow_ups where token = p_token for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;

  v_met := private.follow_up_met(f);
  if v_met is not null then
    select token into v_token from public.appointment_tokens where appointment_id = v_met;
    -- They booked for themselves first, and are now saying they are coming.
    if p_tap then
      update public.appointments set status = 'confirmed', confirmed_at = coalesce(confirmed_at, now())
        where id = v_met and status = 'booked' and starts_at > now();
    end if;
    return jsonb_build_object('ok', p_tap, 'code', 'already', 'id', v_met, 'token', v_token, 'repeat', true);
  end if;
  select * into c from public.clinics where id = f.clinic_id;
  if f.date is null or f.date < private.today(c) - 30 then return jsonb_build_object('ok', false, 'code', 'closed'); end if;
  if p_tap and p_at is distinct from f.slot_at then return jsonb_build_object('ok', false, 'code', 'changed'); end if;

  v_day := (p_at at time zone c.timezone)::date;
  if v_day is null or v_day > private.last_day(c) then return jsonb_build_object('ok', false, 'code', 'slot_unavailable'); end if;
  select x.* into v_slot from private.doctor_slots(f.doctor_id, v_day, v_day, f.visit_id) x where x.starts_at = p_at;
  if not found then return jsonb_build_object('ok', false, 'code', 'slot_unavailable'); end if;
  if not v_slot.free then return jsonb_build_object('ok', false, 'code', 'slot_taken'); end if;

  begin
    insert into public.appointments (clinic_id, doctor_id, patient_id, type, starts_at, ends_at, status, confirmed_at, source, fee)
      values (f.clinic_id, f.doctor_id, f.patient_id, 'follow_up', v_slot.starts_at, v_slot.ends_at, 'confirmed', now(), 'follow_up',
              private.follow_up_fee(f.visit_id, v_day))
      returning id into v_id;
  exception when exclusion_violation then
    return jsonb_build_object('ok', false, 'code', 'slot_taken');
  end;
  insert into public.appointment_tokens values (v_id, f.clinic_id, private.new_token()) returning token into v_token;
  update public.follow_ups set appointment_id = v_id, held_until = null where visit_id = f.visit_id;
  update public.notifications set status = 'skipped', error = 'booking_changed'
    where clinic_id = f.clinic_id and dedupe_key = private.follow_up_key(f) and status = 'queued';
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'repeat', false);
end $$;
grant execute on function public.book_follow_up(text, timestamptz, boolean) to service_role;

-- The booking app with a follow-up in hand: only their doctor, the time held for them open to them,
-- and what a follow-up costs. Without p_follow, as before.
create function private.follow_up_in_hand(p_token text, p_clinic uuid) returns public.follow_ups
language sql stable security definer set search_path = '' as $$
  select f from public.follow_ups f where f.token = p_token and f.clinic_id = p_clinic and f.date is not null
$$;

drop function public.booking_day(text, text, date);
create function public.booking_day(p_slug text, p_specialty text, p_date date default null, p_follow text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.clinics;
  s public.specialties;
  f public.follow_ups;
  v_day date;
  v_days jsonb;
begin
  select * into c from public.clinics where slug = p_slug and active;
  if not found then return null; end if;
  select * into s from public.specialties where clinic_id = c.id and slug = p_specialty and active;
  if not found then return null; end if;
  if p_follow is not null then f := private.follow_up_in_hand(p_follow, c.id); end if;

  select jsonb_agg(jsonb_build_object('date', g.day, 'total', coalesce(n.total, 0), 'free', coalesce(n.free, 0))
                   order by g.day),
         min(g.day) filter (where n.free > 0)
    into v_days, v_day
  from (select x::date as day
        from generate_series(private.today(c)::timestamp, private.last_day(c)::timestamp, interval '1 day') x) g
  left join (
    select sl.day, count(*) as total, count(*) filter (where sl.free) as free
    from public.doctors d
    cross join lateral private.doctor_slots(d.id, private.today(c), private.last_day(c), f.visit_id) sl
    where d.specialty_id = s.id and d.active and d.id = coalesce(f.doctor_id, d.id)
    group by sl.day) n on n.day = g.day;

  if p_date between private.today(c) and private.last_day(c) then v_day := p_date; end if;
  v_day := coalesce(v_day, private.today(c));

  return jsonb_build_object(
    'clinic', private.public_clinic(c),
    'specialty', jsonb_build_object('slug', s.slug, 'name', s.name),
    'today', private.today(c),
    'date', v_day,
    'days', v_days,
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'title', d.title, 'bio', d.bio, 'photo_url', d.photo_url,
        'fee', case when f.visit_id is null then d.fee else private.follow_up_fee(f.visit_id, v_day) end,
        'slots', coalesce((
          select jsonb_agg(jsonb_build_object('at', x.starts_at, 'free', x.free) order by x.starts_at)
          from private.doctor_slots(d.id, v_day, v_day, f.visit_id) x), '[]'::jsonb),
        'next_free', (
          select min(x.starts_at)
          from private.doctor_slots(d.id, private.today(c), private.last_day(c), f.visit_id) x where x.free)
      ) order by d.sort, d.name)
      from public.doctors d where d.specialty_id = s.id and d.active and d.id = coalesce(f.doctor_id, d.id)), '[]'::jsonb));
end $$;

drop function public.booking_slot(text, uuid, timestamptz);
create function public.booking_slot(p_slug text, p_doctor uuid, p_at timestamptz, p_follow text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'clinic', private.public_clinic(c),
    'today', private.today(c),
    'specialty', jsonb_build_object('slug', s.slug, 'name', s.name),
    'doctor', jsonb_build_object('id', d.id, 'name', d.name, 'title', d.title, 'photo_url', d.photo_url,
      'fee', case when f.visit_id is null then d.fee else private.follow_up_fee(f.visit_id, (p_at at time zone c.timezone)::date) end),
    'date', (p_at at time zone c.timezone)::date,
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object('at', x.starts_at, 'free', x.free) order by x.starts_at)
      from private.doctor_slots(d.id, (p_at at time zone c.timezone)::date, (p_at at time zone c.timezone)::date, f.visit_id) x),
      '[]'::jsonb))
  from public.clinics c
  join public.doctors d on d.clinic_id = c.id and d.active
  join public.specialties s on s.id = d.specialty_id
  left join public.follow_ups f on f.token = p_follow and f.clinic_id = c.id and f.doctor_id = d.id and f.date is not null
  where c.slug = p_slug and c.active and d.id = p_doctor
    and (p_at at time zone c.timezone)::date between private.today(c) and private.last_day(c)
$$;
grant execute on function public.booking_day(text, text, date, text) to anon, authenticated, service_role;
grant execute on function public.booking_slot(text, uuid, timestamptz, text) to anon, authenticated, service_role;

-- The page after booking says what kind of visit it is.
create or replace function public.booking_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'type', a.type, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'fee', a.fee,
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

-- For the assistant: follow-ups the person in this chat has yet to book. Only on the number the
-- clinic has for them, as with their bookings.
create function private.chat_follow_ups(v public.conversations) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('patient', p.name, 'doctor', d.name, 'date', f.date, 'token', f.token,
      'slot_at', case when f.held_until > now() then f.slot_at end) order by f.date), '[]'::jsonb)
  from public.follow_ups f
  join public.clinics c on c.id = f.clinic_id
  join public.patients p on p.id = f.patient_id
  join public.doctors d on d.id = f.doctor_id and d.active
  where v.channel = 'whatsapp' and f.clinic_id = v.clinic_id and p.phone = v.phone
    and f.date >= private.today(c) - 7 and private.follow_up_met(f) is null
$$;

create or replace function public.agent_turn(p_message uuid) returns jsonb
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
    'bookings', private.chat_bookings(v), 'follow_ups', private.chat_follow_ups(v));
end $$;

-- ---------------------------------------------------------------- settings

drop function public.save_message_settings(int, int, text, boolean);
create function public.save_message_settings(p_first int, p_second int, p_morning text, p_queue boolean default null,
  p_follow_up int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if p_first not in (24, 48) or p_second not in (1, 2, 3) or p_morning is null
     or p_morning !~ '^(0[5-9]|1[01]):[0-5][0-9]$' or p_follow_up not in (0, 1, 2, 3, 7) then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  update public.clinics set settings = settings || jsonb_build_object(
      'reminder_hours', to_jsonb(array_remove(array[p_first, p_second], null)),
      'doctor_schedule_time', p_morning)
      || case when p_queue is null then '{}'::jsonb else jsonb_build_object('queue_messages', p_queue) end
      || case when p_follow_up is null then '{}'::jsonb else jsonb_build_object('follow_up_days', p_follow_up) end
    where id = private.clinic_id();
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.save_message_settings(int, int, text, boolean, int) to authenticated;

-- ---------------------------------------------------------------- the owner's numbers

create index on public.lab_results (clinic_id, approved_at) where approved_at is not null;

-- One stretch of days, each booking counted on the day of the consultation. p_until: for the stretch
-- before, up to the same hour, so that half of today is not held against a whole day.
-- Came and went. Someone who arrived was seen, whether or not anybody pressed «التالي» before the day was over.
create function private.was_seen(c public.clinics, a public.appointments) returns boolean
language sql stable security definer set search_path = '' as $$
  select a.status = 'done'
    or (a.status in ('arrived', 'in_consultation') and a.starts_at < private.today(c)::timestamp at time zone c.timezone);
$$;

create function private.numbers(c public.clinics, p_from date, p_to date, p_until timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select a.facts || l.facts from (
    select jsonb_build_object(
      'bookings', count(*) filter (where x.status <> 'cancelled'),
      'cancelled', count(*) filter (where x.status = 'cancelled'),
      'came', count(*) filter (where x.status in ('arrived', 'in_consultation', 'done') and x.starts_at <= p_until),
      'missed', count(*) filter (where x.status = 'no_show' and x.starts_at <= p_until),
      -- The day is over and nobody said whether they came.
      'unmarked', count(*) filter (where x.status in ('booked', 'confirmed') and x.starts_at < private.today(c)::timestamp at time zone c.timezone),
      'unmarked_day', max((x.starts_at at time zone c.timezone)::date) filter (where x.status in ('booked', 'confirmed')
        and x.starts_at < private.today(c)::timestamp at time zone c.timezone),
      'consultations', coalesce(sum(x.fee) filter (where private.was_seen(c, x) and x.starts_at <= p_until), 0)) as facts
    from public.appointments x
    where x.clinic_id = c.id and x.starts_at >= p_from::timestamp at time zone c.timezone and x.starts_at < (p_to + 1)::timestamp at time zone c.timezone) a
  cross join (
    select jsonb_build_object(
      'lab', coalesce(sum(i.price), 0), 'results', count(*),
      'lab_minutes', round(avg(extract(epoch from r.approved_at - i.collected_at) / 60)),
      'lab_late', count(*) filter (where r.approved_at > i.expected_at)) as facts
    from public.lab_results r join public.lab_order_items i on i.id = r.item_id
    where r.clinic_id = c.id and r.approved_at >= p_from::timestamp at time zone c.timezone
      and r.approved_at < (p_to + 1)::timestamp at time zone c.timezone and r.approved_at <= p_until) l
$$;

-- Totals only. No patient, no complaint, no test is named, so there is nothing here to keep from an owner.
create function public.owner_dashboard(p_days int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.clinics;
  v_to date;
  v_from date;
  v_start timestamptz;
  v_end timestamptz;
begin
  if not private.is_owner() or p_days is null or p_days not in (1, 7, 30) then return null; end if;
  select x.* into c from public.clinics x where x.id = private.clinic_id();
  v_to := private.today(c);
  v_from := v_to - p_days + 1;
  v_start := v_from::timestamp at time zone c.timezone;
  v_end := (v_to + 1)::timestamp at time zone c.timezone;
  return jsonb_build_object('from', v_from, 'to', v_to, 'days', p_days,
    'now', private.numbers(c, v_from, v_to, 'infinity'),
    'before', case when p_days > 1 then private.numbers(c, v_from - p_days, v_to - p_days, now() - make_interval(days => p_days)) end,
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'specialty', s.name, 'bookings', n.bookings, 'came', n.came,
          'missed', n.missed, 'revenue', n.revenue) order by n.bookings desc, d.sort, d.name)
      from public.doctors d join public.specialties s on s.id = d.specialty_id
      cross join lateral (
        select count(*) filter (where a.status <> 'cancelled') as bookings,
          count(*) filter (where a.status in ('arrived', 'in_consultation', 'done')) as came,
          count(*) filter (where a.status = 'no_show') as missed,
          coalesce(sum(a.fee) filter (where private.was_seen(c, a)), 0) as revenue
        from public.appointments a where a.doctor_id = d.id and a.starts_at >= v_start and a.starts_at < v_end) n
      where d.clinic_id = c.id and (d.active or n.bookings > 0)), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object('source', x.source, 'bookings', x.n) order by x.n desc, x.source)
      from (select a.source, count(*) as n from public.appointments a
        where a.clinic_id = c.id and a.status <> 'cancelled' and a.starts_at >= v_start and a.starts_at < v_end group by a.source) x), '[]'::jsonb),
    'daily', case when p_days > 1 then (
      select jsonb_agg(jsonb_build_object('day', g.day, 'bookings', coalesce(n.bookings, 0), 'missed', coalesce(n.missed, 0)) order by g.day)
      from (select x::date as day from generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') x) g
      left join (
        select (a.starts_at at time zone c.timezone)::date as day, count(*) as bookings, count(*) filter (where a.status = 'no_show') as missed
        from public.appointments a where a.clinic_id = c.id and a.status <> 'cancelled' and a.starts_at >= v_start and a.starts_at < v_end
        group by 1) n on n.day = g.day) end,
    -- Made-up patients are counted too, and the page says so.
    'samples', exists (select 1 from public.appointments a join public.patients p on p.id = a.patient_id
      where a.clinic_id = c.id and p.is_demo and a.starts_at >= v_start and a.starts_at < v_end));
end $$;
grant execute on function public.owner_dashboard(int) to authenticated;
