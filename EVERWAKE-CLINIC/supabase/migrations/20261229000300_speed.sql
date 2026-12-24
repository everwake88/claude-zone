-- Measured on three clinics with two years behind them (scripts/load/fill.sql).

-- A doctor's own bookings by time: the line, the free times, the owner's numbers and the
-- doctor's day all ask for them, and read every booking there is without this.
create index appointments_doctor_id_starts_at_idx on public.appointments (doctor_id, starts_at);

-- Same answers as before, asked in a way that index can serve.
CREATE OR REPLACE FUNCTION private.doctor_slots(p_doctor uuid, p_from date, p_to date, p_holder uuid DEFAULT NULL::uuid)
 RETURNS TABLE(day date, starts_at timestamp with time zone, ends_at timestamp with time zone, free boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        -- No booking is longer than four hours (slot_minutes), so the index has little to read.
        and a.starts_at > slots.s - interval '4 hours' and a.starts_at < slots.e and a.ends_at > slots.s)
    and not exists (
      select 1 from public.follow_ups f
      where f.doctor_id = p_doctor and f.held_until > now() and f.visit_id is distinct from p_holder
        and tstzrange(f.slot_at, f.slot_ends_at) && tstzrange(slots.s, slots.e))
  from slots where slots.s >= slots.earliest
$function$;

CREATE OR REPLACE FUNCTION private.due_doctor_days()
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      and a.starts_at >= t.today::timestamp at time zone c.timezone
      and a.starts_at < (t.today + 1)::timestamp at time zone c.timezone) day
  where c.active and t.clock >= t.due and t.clock < t.due + interval '3 hours'
    and not exists (select 1 from public.notifications n where n.clinic_id = c.id and n.dedupe_key = k.key)
    and (day.list <> '[]'::jsonb or exists (select 1 from private.doctor_slots(d.id, t.today, t.today)))
$function$;

-- One booking, found by its id or by its link. Asking for both in one condition read every link
-- in the database, once for each message.
CREATE OR REPLACE FUNCTION public.appointment_facts(p_id uuid DEFAULT NULL::uuid, p_token text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('clinic', private.message_clinic(c), 'appointment_id', a.id, 'status', a.status,
    'starts_at', a.starts_at, 'doctor', d.name, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo,
    'token', t.token, 'away', a.away_at is not null)
  from public.appointments a
  join public.appointment_tokens t on t.appointment_id = a.id
  join public.clinics c on c.id = a.clinic_id
  join public.doctors d on d.id = a.doctor_id
  join public.patients p on p.id = a.patient_id
  where a.id = coalesce(p_id, (select x.appointment_id from public.appointment_tokens x where x.token = p_token))
$function$;

-- A doctor's nearest free time. Nearly always within three days, so those are looked at first;
-- the whole calendar only when they are full.
create function private.next_free(p_doctor uuid, p_from date, p_to date, p_holder uuid default null) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select min(x.starts_at) from private.doctor_slots(p_doctor, p_from, least(p_from + 2, p_to), p_holder) x where x.free),
    (select min(x.starts_at) from private.doctor_slots(p_doctor, p_from + 3, p_to, p_holder) x where x.free))
$$;

CREATE OR REPLACE FUNCTION public.booking_clinic(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          'next_free', private.next_free(d.id, private.today(c), private.last_day(c))
        ) order by d.sort, d.name) as list
        from public.doctors d where d.specialty_id = s.id and d.active
      ) docs
      where s.clinic_id = c.id and s.active and docs.list is not null), '[]'::jsonb))
  from public.clinics c where c.slug = p_slug and c.active
$function$;

CREATE OR REPLACE FUNCTION public.booking_day(p_slug text, p_specialty text, p_date date DEFAULT NULL::date, p_follow text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'next_free', private.next_free(d.id, private.today(c), private.last_day(c), f.visit_id)
      ) order by d.sort, d.name)
      from public.doctors d where d.specialty_id = s.id and d.active and d.id = coalesce(f.doctor_id, d.id)), '[]'::jsonb));
end $function$;

-- For the title of every page a patient opens; the whole of booking_clinic was asked for it.
create function public.clinic_name(p_slug text) returns text
language sql stable security definer set search_path = '' as $$
  select name from public.clinics where slug = p_slug and active
$$;
grant execute on function public.clinic_name(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- many phones, one address
-- Mobile networks put many phones behind one address. The limit on attempts from an address is
-- now each clinic's own, so a busy day at one doesn't stop another's patients.
CREATE OR REPLACE FUNCTION public.book_appointment(p_slug text, p_doctor uuid, p_at timestamp with time zone, p_name text, p_phone text, p_age integer, p_complaint text, p_consent boolean, p_source booking_source, p_request uuid, p_ip_hash text, p_demo boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        where b.clinic_id = c.id and b.ip_hash = p_ip_hash and b.created_at > now() - interval '1 hour') >= 40 then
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
end $function$;

CREATE OR REPLACE FUNCTION public.join_waitlist(p_slug text, p_doctor uuid, p_from date, p_to date, p_preference text, p_name text, p_phone text, p_age integer, p_consent boolean, p_source booking_source, p_ip_hash text, p_demo boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        where b.clinic_id = c.id and b.ip_hash = p_ip_hash and b.created_at > now() - interval '1 hour') >= 40 then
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
end $function$;
