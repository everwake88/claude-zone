-- The waitlist. When a booked time frees up, the first three people waiting for it are
-- offered it; the first to accept gets it. No answer in half an hour, and the next three
-- are offered it too. The time stays open in the booking app the whole while.

alter table public.waitlist_entries
  drop column offered_at,
  add column token text not null unique,
  add column source public.booking_source not null default 'web',
  -- The booking this person already holds with the doctor: accepting an offer moves it.
  add column appointment_id uuid references public.appointments (id) on delete set null,
  alter column from_date set not null,
  alter column to_date set not null,
  alter column preference set default 'any',
  alter column preference set not null,
  add check (preference in ('any', 'morning', 'afternoon', 'evening')),
  add check (to_date >= from_date),
  add unique (clinic_id, id),
  drop constraint waitlist_entries_status_check,
  add constraint waitlist_entries_status_check check (status in ('waiting', 'booked', 'cancelled', 'missed'));
create unique index waitlist_one_place on public.waitlist_entries (doctor_id, patient_id) where status = 'waiting';

-- A booked time that became free while someone was waiting for it.
create table public.slot_openings (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  doctor_id uuid not null,
  starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  offered_at timestamptz, -- last round of offers
  closed_at timestamptz,
  unique (clinic_id, id),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id) on delete cascade
);
create index on public.slot_openings (starts_at) where closed_at is null;

create table public.waitlist_offers (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  opening_id uuid not null,
  entry_id uuid not null,
  status text not null default 'open' check (status in ('open', 'accepted', 'declined', 'taken')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  unique (opening_id, entry_id),
  foreign key (clinic_id, opening_id) references public.slot_openings (clinic_id, id) on delete cascade,
  foreign key (clinic_id, entry_id) references public.waitlist_entries (clinic_id, id) on delete cascade
);
create index on public.waitlist_offers (entry_id);

alter table public.notifications add column waitlist_entry_id uuid,
  add foreign key (clinic_id, waitlist_entry_id) references public.waitlist_entries (clinic_id, id) on delete cascade;

alter table public.slot_openings enable row level security;
alter table public.waitlist_offers enable row level security;
grant all on public.slot_openings, public.waitlist_offers to service_role;
grant select on public.slot_openings, public.waitlist_offers to authenticated;
create policy "front desk reads" on public.slot_openings for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));
create policy "front desk reads" on public.waitlist_offers for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));
-- The desk shows who is waiting, not the patient's private link.
revoke select on public.waitlist_entries from authenticated;
grant select (id, clinic_id, doctor_id, patient_id, preference, from_date, to_date, status, source, appointment_id, created_at)
  on public.waitlist_entries to authenticated;

create function private.new_token() returns text
language sql volatile set search_path = '' as $$
  select translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
$$;

-- The same three parts the booking app groups the day into.
create function private.part_of_day(p timestamp) returns text
language sql immutable set search_path = '' as $$
  select case when extract(hour from p) < 12 then 'morning' when extract(hour from p) < 17 then 'afternoon' else 'evening' end
$$;

-- ---------------------------------------------------------------- when a booking changes

-- However it changed (the patient, the desk, a WhatsApp button), this is where the freed
-- time is noticed.
create function private.after_appointment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_day date;
begin
  select (new.starts_at at time zone c.timezone)::date into v_day from public.clinics c where c.id = new.clinic_id;

  -- Someone waiting booked for themselves: on a day they asked for, they are done waiting;
  -- on another, they still want the earlier one and this booking is the one to move.
  if tg_op = 'INSERT' then
    update public.waitlist_entries e set appointment_id = new.id,
        status = case when v_day between e.from_date and e.to_date then 'booked' else e.status end
      where e.doctor_id = new.doctor_id and e.patient_id = new.patient_id
        and e.status = 'waiting' and e.appointment_id is null;
    return null;
  end if;

  if new.status in ('booked', 'confirmed') and new.starts_at <> old.starts_at then
    update public.waitlist_entries e set status = 'booked'
      where e.appointment_id = new.id and e.doctor_id = new.doctor_id and e.status = 'waiting'
        and v_day between e.from_date and e.to_date;
  end if;

  if old.status in ('booked', 'confirmed') and old.starts_at > now()
     and (new.status = 'cancelled' or (new.doctor_id, new.starts_at) is distinct from (old.doctor_id, old.starts_at)) then
    update public.notifications set status = 'skipped', error = 'booking_changed'
      where appointment_id = new.id and status = 'queued' and type in ('reminder_24h', 'reminder_2h');
    insert into public.slot_openings (clinic_id, doctor_id, starts_at)
      select old.clinic_id, old.doctor_id, old.starts_at
      where exists (
        select 1 from public.waitlist_entries e join public.clinics c on c.id = e.clinic_id
        where e.doctor_id = old.doctor_id and e.status = 'waiting'
          and (old.starts_at at time zone c.timezone)::date between e.from_date and e.to_date);
  end if;
  return null;
end $$;
create trigger after_insert after insert on public.appointments
  for each row execute function private.after_appointment();
create trigger after_change after update of status, starts_at, doctor_id on public.appointments
  for each row execute function private.after_appointment();

-- ---------------------------------------------------------------- offering a freed time

create function private.close_opening(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.slot_openings set closed_at = now() where id = p_id and closed_at is null;
  update public.notifications n set status = 'skipped', error = 'slot_taken'
    from public.waitlist_offers o
    where o.opening_id = p_id and o.status = 'open' and n.clinic_id = o.clinic_id
      and n.dedupe_key = 'waitlist_slot_offer:' || o.id and n.status = 'queued';
  update public.waitlist_offers set status = 'taken' where opening_id = p_id and status = 'open';
$$;

-- Offers are not worth waking anyone for. The patient's own reminders are not held back.
create function private.awake(c public.clinics) returns boolean
language sql stable set search_path = '' as $$
  select extract(hour from now() at time zone c.timezone) between private.setting(c.settings, 'offers_from_hour', 9)
    and private.setting(c.settings, 'offers_to_hour', 22) - 1
$$;

create function private.offer_openings() returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_day date;
begin
  update public.waitlist_entries e set status = 'missed' from public.clinics c
    where c.id = e.clinic_id and e.status = 'waiting' and e.to_date < private.today(c);

  for r in
    select o.*, c.timezone, private.awake(c) as awake
    from public.slot_openings o join public.clinics c on c.id = o.clinic_id
    where o.closed_at is null order by o.starts_at
    for update of o skip locked
  loop
    v_day := (r.starts_at at time zone r.timezone)::date;
    if not exists (select 1 from private.doctor_slots(r.doctor_id, v_day, v_day) s
                   where s.starts_at = r.starts_at and s.free) then
      perform private.close_opening(r.id);
      continue;
    end if;
    continue when not r.awake or r.offered_at > now() - interval '30 minutes';

    insert into public.waitlist_offers (clinic_id, opening_id, entry_id)
      select e.clinic_id, r.id, e.id
      from public.waitlist_entries e
      left join public.appointments a on a.id = e.appointment_id and a.status in ('booked', 'confirmed') and a.starts_at > now()
      where e.doctor_id = r.doctor_id and e.status = 'waiting'
        -- Anyone who joined later saw this time free in the booking app.
        and e.created_at <= r.created_at
        and v_day between e.from_date and e.to_date
        and e.preference in ('any', private.part_of_day(r.starts_at at time zone r.timezone))
        -- On the day of the booking they already hold, only something earlier.
        and (a.id is null or a.starts_at > r.starts_at or (a.starts_at at time zone r.timezone)::date <> v_day)
        and not exists (select 1 from public.waitlist_offers o where o.entry_id = e.id
          and (o.opening_id = r.id or o.status = 'open' and o.created_at > now() - interval '30 minutes'))
      order by e.created_at limit 3;
    if found then update public.slot_openings set offered_at = now() where id = r.id; end if;
  end loop;
end $$;

create function private.offer_facts(p_offer uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('clinic', private.message_clinic(c), 'starts_at', op.starts_at, 'doctor', d.name,
    'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo, 'token', e.token, 'entry_id', e.id,
    'opening_id', op.id, 'expires_at', op.starts_at)
  from public.waitlist_offers o
  join public.slot_openings op on op.id = o.opening_id
  join public.waitlist_entries e on e.id = o.entry_id
  join public.clinics c on c.id = o.clinic_id
  join public.doctors d on d.id = op.doctor_id
  join public.patients p on p.id = e.patient_id
  where o.id = p_offer
$$;

create function private.due_offers() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select private.offer_facts(o.id) || jsonb_build_object('type', k.type, 'key', k.type || ':' || o.id)
  from public.waitlist_offers o
  join public.slot_openings op on op.id = o.opening_id
  join public.clinics c on c.id = o.clinic_id
  cross join lateral (select case o.status when 'open' then 'waitlist_slot_offer' else 'waitlist_slot_taken' end as type) k
  where c.active and op.starts_at > now() and private.awake(c)
    -- "It's taken" only makes sense to someone who got the offer and hasn't answered it.
    and (o.status = 'open' or o.status = 'taken' and o.answered_at is null and exists (
      select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = 'waitlist_slot_offer:' || o.id
        and n.status in ('sending', 'sent', 'delivered', 'read', 'mock')))
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.type || ':' || o.id)
$$;

-- Everything to send now, as facts for the app to write from. Safe to call as often as you like.
create function public.due_messages() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.offer_openings();
  return coalesce((select jsonb_agg(m) from (
    select m from private.due_reminders() m
    union all select m from private.due_doctor_days() m
    union all select m from private.due_offers() m) x), '[]'::jsonb);
end $$;
grant execute on function public.due_messages() to service_role;

-- ---------------------------------------------------------------- joining, answering, leaving

create function public.join_waitlist(p_slug text, p_doctor uuid, p_from date, p_to date, p_preference text,
  p_name text, p_phone text, p_age int, p_consent boolean, p_source public.booking_source, p_ip_hash text,
  p_demo boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  v_patient uuid;
  v_token text;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  select * into c from public.clinics where slug = p_slug and active;
  if not found or not exists (select 1 from public.doctors where id = p_doctor and clinic_id = c.id and active) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if p_ip_hash is not null then
    if (select count(*) from public.booking_attempts b
        where b.ip_hash = p_ip_hash and b.created_at > now() - interval '1 hour') >= 40 then
      return jsonb_build_object('ok', false, 'code', 'too_many_attempts');
    end if;
    insert into public.booking_attempts (clinic_id, ip_hash) values (c.id, p_ip_hash);
  end if;
  if char_length(v_name) not between 3 and 80
     or p_phone is null or p_phone !~ '^\+201[0125][0-9]{8}$'
     or p_age is null or p_age not between 0 and 120
     or p_consent is not true
     or p_preference is null or p_preference not in ('any', 'morning', 'afternoon', 'evening')
     or p_from is null or p_to is null or p_to < p_from
     or p_from < private.today(c) or p_to > private.last_day(c) then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  -- A time came free on the one day they want while they were typing.
  if p_from = p_to and exists (select 1 from private.doctor_slots(p_doctor, p_from, p_to) s where s.free
      and p_preference in ('any', private.part_of_day(s.starts_at at time zone c.timezone))) then
    return jsonb_build_object('ok', false, 'code', 'free_now');
  end if;
  if (select count(*) from public.waitlist_entries e join public.patients p on p.id = e.patient_id
      where p.clinic_id = c.id and p.phone = p_phone and e.status = 'waiting') >= 5 then
    return jsonb_build_object('ok', false, 'code', 'too_many');
  end if;

  insert into public.patients as p (clinic_id, name, name_key, phone, birth_year, consent_at, is_demo)
    values (c.id, v_name, private.name_key(v_name), p_phone, extract(year from private.today(c))::int - p_age, now(), p_demo)
    on conflict (clinic_id, phone, name_key) do update
      set birth_year = coalesce(p.birth_year, excluded.birth_year), consent_at = now()
    returning p.id into v_patient;
  insert into public.waitlist_entries
      (clinic_id, doctor_id, patient_id, preference, from_date, to_date, token, source, appointment_id)
    values (c.id, p_doctor, v_patient, p_preference, p_from, p_to, private.new_token(), p_source, (
      -- Already booked with this doctor on another day: accepting moves that one, so nobody
      -- ends up holding two times and turning up for one.
      select a.id from public.appointments a
      where a.patient_id = v_patient and a.doctor_id = p_doctor and a.type = 'new'
        and a.status in ('booked', 'confirmed') and a.starts_at > now() order by a.starts_at limit 1))
    on conflict (doctor_id, patient_id) where status = 'waiting' do update
      set preference = excluded.preference, from_date = excluded.from_date, to_date = excluded.to_date,
          appointment_id = excluded.appointment_id
    returning token into v_token;
  return jsonb_build_object('ok', true, 'token', v_token);
end $$;
grant execute on function public.join_waitlist(text, uuid, date, date, text, text, text, int, boolean,
  public.booking_source, text, boolean) to service_role;

-- For someone who already has a booking, so there is nothing to fill in. With only the
-- token: "tell me if something earlier comes up" with the same doctor.
create function public.join_waitlist_for_booking(p_token text, p_doctor uuid default null,
  p_from date default null, p_to date default null, p_preference text default 'any') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.appointments;
  c public.clinics;
  v_doctor uuid;
  v_from date;
  v_to date;
  v_token text;
begin
  select x.* into a from public.appointments x join public.appointment_tokens t on t.appointment_id = x.id
    where t.token = p_token and x.status in ('booked', 'confirmed') and x.starts_at > now();
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  select * into c from public.clinics where id = a.clinic_id;
  select d.id into v_doctor from public.doctors d
    where d.id = coalesce(p_doctor, a.doctor_id) and d.clinic_id = a.clinic_id and d.active
      and d.specialty_id = (select specialty_id from public.doctors where id = a.doctor_id);
  v_from := coalesce(p_from, private.today(c));
  v_to := coalesce(p_to, (a.starts_at at time zone c.timezone)::date);
  if v_doctor is null or v_to < v_from or v_from < private.today(c) or v_to > private.last_day(c)
     or p_preference is null or p_preference not in ('any', 'morning', 'afternoon', 'evening') then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  insert into public.waitlist_entries
      (clinic_id, doctor_id, patient_id, preference, from_date, to_date, token, source, appointment_id)
    values (a.clinic_id, v_doctor, a.patient_id, p_preference, v_from, v_to, private.new_token(), a.source, a.id)
    on conflict (doctor_id, patient_id) where status = 'waiting' do update
      set preference = excluded.preference, from_date = excluded.from_date, to_date = excluded.to_date,
          appointment_id = excluded.appointment_id
    returning token into v_token;
  return jsonb_build_object('ok', true, 'token', v_token);
end $$;
grant execute on function public.join_waitlist_for_booking(text, uuid, date, date, text) to service_role;

create function public.waitlist_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'status', e.status, 'from', e.from_date, 'to', e.to_date, 'preference', e.preference,
    'clinic', private.public_clinic(c),
    'today', private.today(c),
    'specialty', jsonb_build_object('slug', s.slug, 'name', s.name),
    'doctor', jsonb_build_object('id', d.id, 'name', d.name, 'title', d.title, 'photo_url', d.photo_url, 'fee', d.fee),
    'patient', jsonb_build_object('name', p.name),
    'booking', (select jsonb_build_object('token', t.token, 'starts_at', a.starts_at)
                from public.appointments a join public.appointment_tokens t on t.appointment_id = a.id
                where a.id = e.appointment_id and a.status in ('booked', 'confirmed') and a.starts_at > now()),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('opening', op.id, 'starts_at', op.starts_at) order by op.starts_at)
      from public.waitlist_offers o join public.slot_openings op on op.id = o.opening_id
      where o.entry_id = e.id and o.status = 'open' and op.closed_at is null and op.starts_at > now()), '[]'::jsonb))
  from public.waitlist_entries e
  join public.clinics c on c.id = e.clinic_id
  join public.doctors d on d.id = e.doctor_id
  join public.specialties s on s.id = d.specialty_id
  join public.patients p on p.id = e.patient_id
  where e.token = p_token
$$;
grant execute on function public.waitlist_by_token(text) to service_role;

-- Tapped too late. The tap is answered on the spot, so no separate notice follows.
create function private.missed_offer(p_opening uuid, p_entry uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.close_opening(p_opening);
  update public.waitlist_offers set answered_at = now()
    where opening_id = p_opening and entry_id = p_entry and status = 'taken';
  return jsonb_build_object('ok', false, 'code', 'taken');
end $$;

-- First to accept gets it. Both locks and the no-overlap rule stand behind that.
create function public.accept_offer(p_token text, p_opening uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  e public.waitlist_entries;
  op public.slot_openings;
  d public.doctors;
  v_offer text;
  v_slot record;
  v_day date;
  v_appointment uuid;
begin
  select * into e from public.waitlist_entries where token = p_token for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  select status into v_offer from public.waitlist_offers where entry_id = e.id and opening_id = p_opening;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if v_offer = 'accepted' then
    return jsonb_build_object('ok', true, 'id', e.appointment_id, 'repeat', true);
  end if;
  if e.status <> 'waiting' then return jsonb_build_object('ok', false, 'code', 'closed'); end if;

  select * into op from public.slot_openings where id = p_opening for update;
  select * into d from public.doctors where id = op.doctor_id;
  select (op.starts_at at time zone c.timezone)::date into v_day from public.clinics c where c.id = op.clinic_id;
  select x.* into v_slot from private.doctor_slots(op.doctor_id, v_day, v_day) x where x.starts_at = op.starts_at and x.free;
  if op.closed_at is not null or v_slot is null then
    return private.missed_offer(op.id, e.id);
  end if;

  begin
    update public.appointments set doctor_id = op.doctor_id, starts_at = v_slot.starts_at, ends_at = v_slot.ends_at,
        fee = case when doctor_id = op.doctor_id then fee else d.fee end, status = 'confirmed', confirmed_at = coalesce(confirmed_at, now()), moved_at = now()
      where id = e.appointment_id and status in ('booked', 'confirmed') and starts_at > now()
      returning id into v_appointment;
    if v_appointment is null then
      insert into public.appointments (clinic_id, doctor_id, patient_id, starts_at, ends_at, status, confirmed_at, source, fee)
        values (e.clinic_id, op.doctor_id, e.patient_id, v_slot.starts_at, v_slot.ends_at, 'confirmed', now(), e.source, d.fee)
        returning id into v_appointment;
      insert into public.appointment_tokens values (v_appointment, e.clinic_id, private.new_token());
    end if;
  exception when exclusion_violation then
    return private.missed_offer(op.id, e.id);
  end;

  update public.waitlist_entries set status = 'booked', appointment_id = v_appointment where id = e.id;
  update public.waitlist_offers set status = 'accepted', answered_at = now() where entry_id = e.id and opening_id = op.id;
  perform private.close_opening(op.id);
  return jsonb_build_object('ok', true, 'id', v_appointment, 'repeat', false);
end $$;
grant execute on function public.accept_offer(text, uuid) to service_role;

-- "Not this one": still on the list. If nobody else is thinking about it, the next in line
-- doesn't have to wait out the half hour.
create function public.decline_offer(p_token text, p_opening uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  update public.waitlist_offers o set status = 'declined', answered_at = now()
    from public.waitlist_entries e where e.id = o.entry_id and e.token = p_token
      and o.opening_id = p_opening and o.status = 'open';
  if not found then return jsonb_build_object('ok', false, 'code', 'closed'); end if;
  update public.slot_openings set offered_at = null where id = p_opening
    and not exists (select 1 from public.waitlist_offers where opening_id = p_opening and status = 'open');
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.decline_offer(text, uuid) to service_role;

create function private.leave_waitlist(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.waitlist_entries set status = 'cancelled' where id = p_id and status = 'waiting';
  update public.waitlist_offers set status = 'declined', answered_at = now() where entry_id = p_id and status = 'open';
$$;

create function public.leave_waitlist(p_token text) returns void
language sql security definer set search_path = '' as $$
  select private.leave_waitlist(id) from public.waitlist_entries where token = p_token
$$;
grant execute on function public.leave_waitlist(text) to service_role;

create function public.remove_from_waitlist(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_front_desk() or not exists (
      select 1 from public.waitlist_entries where id = p_id and clinic_id = private.clinic_id()) then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;
  perform private.leave_waitlist(p_id);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.remove_from_waitlist(uuid) to authenticated;

-- The booking page now also knows whether the patient is waiting for something earlier.
create or replace function public.booking_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'fee', a.fee,
    'upcoming', a.starts_at > now(),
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
