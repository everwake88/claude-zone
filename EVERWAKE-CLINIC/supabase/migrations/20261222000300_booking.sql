-- Free slots, booking and cancelling. Patients have no login: they reach the clinic only
-- through these functions, which never return anything about another patient.

-- Makes "أحمد" = "احمد", "فاطمة" = "فاطمه", "عبد الرحمن" = "عبدالرحمن".
create function private.name_key(p text) returns text
language sql immutable strict set search_path = '' as $$
  select translate(
    lower(regexp_replace(p, '[\s\u0640\u064B-\u065F\u0670]', '', 'g')),
    'أإآٱىةؤئ', 'اااايهوي')
$$;

create function private.setting(p_settings jsonb, p_key text, p_default int) returns int
language sql immutable set search_path = '' as $$
  select coalesce((p_settings ->> p_key)::int, p_default)
$$;

-- Every slot a doctor offers between two dates, from now on, with its state.
-- Weekly schedule, replaced by custom hours or removed by a closure, minus live bookings.
-- Times are the clinic's local times, so daylight saving is handled by the time zone.
create function private.doctor_slots(p_doctor uuid, p_from date, p_to date)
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
  from slots where slots.s >= slots.earliest
$$;

create function private.public_clinic(c public.clinics) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('slug', c.slug, 'name', c.name, 'about', c.about, 'address', c.address,
    'map_url', c.map_url, 'phone', c.phone, 'logo_url', c.logo_url, 'timezone', c.timezone)
$$;

create function private.today(c public.clinics) returns date
language sql stable set search_path = '' as $$ select (now() at time zone c.timezone)::date $$;

create function private.last_day(c public.clinics) returns date
language sql stable set search_path = '' as $$
  select private.today(c) + private.setting(c.settings, 'booking_days_ahead', 21)
$$;

-- Home page: the clinic, its specialties, their doctors, and each doctor's nearest free slot.
create function public.booking_clinic(p_slug text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'clinic', private.public_clinic(c),
    'today', private.today(c),
    'specialties', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', s.slug, 'name', s.name, 'keywords', s.keywords, 'doctors', docs.list) order by s.sort, s.name)
      from public.specialties s
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
          'id', d.id, 'name', d.name, 'title', d.title, 'photo_url', d.photo_url,
          'next_free', (select min(x.starts_at)
                        from private.doctor_slots(d.id, private.today(c), private.last_day(c)) x where x.free)
        ) order by d.sort, d.name) as list
        from public.doctors d where d.specialty_id = s.id and d.active
      ) docs
      where s.clinic_id = c.id and s.active and docs.list is not null), '[]'::jsonb))
  from public.clinics c where c.slug = p_slug and c.active
$$;

-- One specialty on one day: the days that can be booked, and every doctor with every slot,
-- free and booked. With no date, or one outside the window, opens the first day with room.
create function public.booking_day(p_slug text, p_specialty text, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.clinics;
  s public.specialties;
  v_day date;
  v_days jsonb;
begin
  select * into c from public.clinics where slug = p_slug and active;
  if not found then return null; end if;
  select * into s from public.specialties where clinic_id = c.id and slug = p_specialty and active;
  if not found then return null; end if;

  select jsonb_agg(jsonb_build_object('date', g.day, 'total', coalesce(n.total, 0), 'free', coalesce(n.free, 0))
                   order by g.day),
         min(g.day) filter (where n.free > 0)
    into v_days, v_day
  from (select x::date as day
        from generate_series(private.today(c)::timestamp, private.last_day(c)::timestamp, interval '1 day') x) g
  left join (
    select sl.day, count(*) as total, count(*) filter (where sl.free) as free
    from public.doctors d
    cross join lateral private.doctor_slots(d.id, private.today(c), private.last_day(c)) sl
    where d.specialty_id = s.id and d.active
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
        'id', d.id, 'name', d.name, 'title', d.title, 'bio', d.bio, 'photo_url', d.photo_url, 'fee', d.fee,
        'slots', coalesce((
          select jsonb_agg(jsonb_build_object('at', x.starts_at, 'free', x.free) order by x.starts_at)
          from private.doctor_slots(d.id, v_day, v_day) x), '[]'::jsonb),
        'next_free', (
          select min(x.starts_at)
          from private.doctor_slots(d.id, private.today(c), private.last_day(c)) x where x.free)
      ) order by d.sort, d.name)
      from public.doctors d where d.specialty_id = s.id and d.active), '[]'::jsonb));
end $$;

-- The booking form: one doctor and one slot.
create function public.booking_slot(p_slug text, p_doctor uuid, p_at timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'clinic', private.public_clinic(c),
    'today', private.today(c),
    'specialty', jsonb_build_object('slug', s.slug, 'name', s.name),
    'doctor', jsonb_build_object('id', d.id, 'name', d.name, 'title', d.title, 'photo_url', d.photo_url, 'fee', d.fee),
    'date', (p_at at time zone c.timezone)::date,
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object('at', x.starts_at, 'free', x.free) order by x.starts_at)
      from private.doctor_slots(d.id, (p_at at time zone c.timezone)::date, (p_at at time zone c.timezone)::date) x),
      '[]'::jsonb))
  from public.clinics c
  join public.doctors d on d.clinic_id = c.id and d.active
  join public.specialties s on s.id = d.specialty_id
  where c.slug = p_slug and c.active and d.id = p_doctor
    and (p_at at time zone c.timezone)::date between private.today(c) and private.last_day(c)
$$;

grant execute on function public.booking_clinic(text) to anon, authenticated, service_role;
grant execute on function public.booking_day(text, text, date) to anon, authenticated, service_role;
grant execute on function public.booking_slot(text, uuid, timestamptz) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- writing (server only)
-- These return {ok:false, code} instead of raising, so the attempt that was refused is
-- still counted for the rate limit.

create function public.book_appointment(
  p_slug text, p_doctor uuid, p_at timestamptz,
  p_name text, p_phone text, p_age int, p_complaint text, p_consent boolean,
  p_source public.booking_source, p_request uuid, p_ip_hash text, p_demo boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.clinics;
  d public.doctors;
  v_slot record;
  v_patient uuid;
  v_appointment uuid;
  v_token text;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_complaint text := nullif(btrim(coalesce(p_complaint, '')), '');
begin
  select * into c from public.clinics where slug = p_slug and active;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;

  -- The same tap arriving twice.
  select a.id, t.token into v_appointment, v_token
    from public.appointments a join public.appointment_tokens t on t.appointment_id = a.id
    where a.request_id = p_request and a.clinic_id = c.id;
  if found then
    return jsonb_build_object('ok', true, 'id', v_appointment, 'token', v_token, 'repeat', true);
  end if;

  -- Generous, because Egyptian mobile networks put many phones behind one address.
  if p_ip_hash is not null then
    delete from public.booking_attempts where created_at < now() - interval '1 day';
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
     or char_length(v_complaint) > 1000 then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;

  select * into d from public.doctors where id = p_doctor and clinic_id = c.id and active;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if (p_at at time zone c.timezone)::date > private.last_day(c) then
    return jsonb_build_object('ok', false, 'code', 'slot_unavailable');
  end if;

  select x.* into v_slot
    from private.doctor_slots(d.id, (p_at at time zone c.timezone)::date, (p_at at time zone c.timezone)::date) x
    where x.starts_at = p_at;
  if not found then return jsonb_build_object('ok', false, 'code', 'slot_unavailable'); end if;
  if not v_slot.free then return jsonb_build_object('ok', false, 'code', 'slot_taken'); end if;

  if p_source <> 'desk' and (
      select count(*) from public.appointments a join public.patients p on p.id = a.patient_id
      where p.clinic_id = c.id and p.phone = p_phone
        and a.starts_at > now() and a.status in ('booked', 'confirmed')) >= 5 then
    return jsonb_build_object('ok', false, 'code', 'too_many_bookings');
  end if;

  begin
    insert into public.patients as p (clinic_id, name, name_key, phone, birth_year, consent_at, is_demo)
      values (c.id, v_name, private.name_key(v_name), p_phone,
              extract(year from private.today(c))::int - p_age, now(), p_demo)
      on conflict (clinic_id, phone, name_key) do update
        set birth_year = coalesce(p.birth_year, excluded.birth_year), consent_at = now()
      returning p.id into v_patient;

    insert into public.appointments
        (clinic_id, doctor_id, patient_id, starts_at, ends_at, source, fee, request_id)
      values (c.id, d.id, v_patient, v_slot.starts_at, v_slot.ends_at, p_source, d.fee, p_request)
      returning id into v_appointment;

    if v_complaint is not null then
      insert into public.appointment_complaints values (v_appointment, c.id, v_complaint);
    end if;

    v_token := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
    insert into public.appointment_tokens values (v_appointment, c.id, v_token);
  exception
    when exclusion_violation then
      return jsonb_build_object('ok', false, 'code', 'slot_taken');
    when unique_violation then
      select a.id, t.token into v_appointment, v_token
        from public.appointments a join public.appointment_tokens t on t.appointment_id = a.id
        where a.request_id = p_request and a.clinic_id = c.id;
      if not found then raise; end if;
      return jsonb_build_object('ok', true, 'id', v_appointment, 'token', v_token, 'repeat', true);
  end;

  return jsonb_build_object('ok', true, 'id', v_appointment, 'token', v_token, 'repeat', false);
end $$;

create function public.booking_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', a.id, 'status', a.status, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'fee', a.fee,
    'upcoming', a.starts_at > now(),
    'clinic', private.public_clinic(c),
    'specialty', jsonb_build_object('slug', s.slug, 'name', s.name),
    'doctor', jsonb_build_object('id', d.id, 'name', d.name, 'title', d.title, 'photo_url', d.photo_url),
    'patient', jsonb_build_object('name', p.name))
  from public.appointment_tokens t
  join public.appointments a on a.id = t.appointment_id
  join public.clinics c on c.id = a.clinic_id
  join public.doctors d on d.id = a.doctor_id
  join public.specialties s on s.id = d.specialty_id
  join public.patients p on p.id = a.patient_id
  where t.token = p_token
$$;

create function public.cancel_booking_by_token(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.appointments a set status = 'cancelled', cancelled_at = now()
    from public.appointment_tokens t
    where t.appointment_id = a.id and t.token = p_token
      and a.status in ('booked', 'confirmed') and a.starts_at > now()
    returning a.id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'cannot_cancel'); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

grant execute on function public.book_appointment(text, uuid, timestamptz, text, text, int, text, boolean,
  public.booking_source, uuid, text, boolean) to service_role;
grant execute on function public.booking_by_token(text) to service_role;
grant execute on function public.cancel_booking_by_token(text) to service_role;

-- ---------------------------------------------------------------- the desk

create function public.set_appointment_status(p_id uuid, p_status public.appointment_status) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a public.appointments;
  v_today date;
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

  select private.today(c) into v_today from public.clinics c where c.id = a.clinic_id;
  if p_status = 'no_show' and a.starts_at > now()
     or p_status = 'arrived' and (a.starts_at at time zone
        (select timezone from public.clinics where id = a.clinic_id))::date > v_today then
    return jsonb_build_object('ok', false, 'code', 'too_early');
  end if;

  update public.appointments set
      status = p_status,
      confirmed_at = case when p_status = 'confirmed' then coalesce(confirmed_at, now()) else confirmed_at end,
      cancelled_at = case when p_status = 'cancelled' then now() else cancelled_at end
    where id = p_id;
  return jsonb_build_object('ok', true, 'changed', true);
exception when exclusion_violation then
  return jsonb_build_object('ok', false, 'code', 'slot_taken');
end $$;
grant execute on function public.set_appointment_status(uuid, public.appointment_status) to authenticated;
