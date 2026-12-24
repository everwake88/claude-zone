-- Phase 8: a clinic's own data, brought in from one file. The owner downloads it with what is already
-- there, fills it in, and sees every change before any of it is made.

-- Bookings to come that no working hours cover any more: made before the hours changed, or with a
-- doctor who was hidden. They stay as they are, and the clinic calls these patients.
create function private.outside_hours(p_clinic uuid) returns table (doctor_id uuid, n bigint)
language sql stable security definer set search_path = '' as $$
  select a.doctor_id, count(*)
  from public.appointments a
  join public.clinics c on c.id = a.clinic_id
  join public.doctors d on d.id = a.doctor_id
  cross join lateral (select a.starts_at at time zone c.timezone as at) t
  where a.clinic_id = p_clinic and a.status in ('booked', 'confirmed') and a.starts_at > now()
    and (not d.active or not exists (
      select 1 from public.doctor_schedules s
      where s.doctor_id = a.doctor_id and s.weekday = extract(dow from t.at) and t.at::time >= s.start_time and t.at::time < s.end_time)
      and not exists (
      select 1 from public.schedule_exceptions e
      where e.doctor_id = a.doctor_id and not e.closed and e.date = t.at::date and t.at::time >= e.start_time and t.at::time < e.end_time))
  group by a.doctor_id
$$;

-- Everything the file holds, as it is now: one moment's picture, and only for the owner.
create function public.clinic_data() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'clinic', jsonb_build_object('name', c.name, 'about', c.about, 'address', c.address, 'map_url', c.map_url, 'phone', c.phone,
      'days', coalesce((c.settings ->> 'booking_days_ahead')::int, 21)),
    'specialties', (select coalesce(jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name, 'keywords', s.keywords) order by s.sort, s.name), '[]')
      from public.specialties s where s.clinic_id = c.id),
    'doctors', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'title', d.title, 'specialty', s.slug, 'bio', d.bio, 'fee', d.fee,
        'follow_up_fee', d.follow_up_fee, 'active', d.active) order by d.sort, d.name), '[]')
      from public.doctors d join public.specialties s on s.id = d.specialty_id where d.clinic_id = c.id),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('doctor', h.doctor_id, 'weekday', h.weekday, 'from', left(h.start_time::text, 5), 'to', left(h.end_time::text, 5),
        'slot', h.slot_minutes) order by (h.weekday + 1) % 7, h.start_time), '[]')
      from public.doctor_schedules h where h.clinic_id = c.id),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('name', v.name, 'description', v.description, 'price', v.price) order by v.name), '[]')
      from public.services v where v.clinic_id = c.id and v.active),
    'tests', (select coalesce(jsonb_agg(jsonb_build_object('code', l.code, 'name', l.name, 'price', l.price, 'prep', l.prep_instructions, 'hours', l.turnaround_hours,
        'sensitive', l.sensitive, 'active', l.active, 'fields', l.fields) order by l.code), '[]')
      from public.lab_tests l where l.clinic_id = c.id),
    'faqs', (select coalesce(jsonb_agg(jsonb_build_object('question', q.question, 'answer', q.answer) order by q.question), '[]')
      from public.faqs q where q.clinic_id = c.id and q.active))
  from public.clinics c where c.id = private.clinic_id() and private.is_owner()
$$;
grant execute on function public.clinic_data() to authenticated;

/*
 The whole file or none of it. p: any of
   clinic       {name, about, address, map_url, phone, days}
   specialties  [{slug, name, keywords}]                      by slug
   doctors      [{id, specialty (slug), name, title, bio, fee, follow_up_fee, active}]   by id; a new one brings its own
   hours        [{doctor, weekday, from, to, slot}]           the only hours of the doctors in hours_for
   services     [{name, description, price}]                  the only ones shown
   faqs         [{question, answer}]                          the only ones shown
   tests        [{code, name, price, prep, hours, sensitive, active, fields}]            by code
 What has a history (a doctor, a specialty, a test) is never taken out by being absent. With p_save false
 everything is done and undone again, so what the owner is shown is what the database would accept.
*/
create function public.import_clinic(p jsonb, p_save boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_clinic uuid := private.clinic_id();
  v_before jsonb;
  v_calls jsonb;
  v_n int;
begin
  if not private.is_owner() then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if coalesce(jsonb_typeof(p), '') <> 'object' or p_save is null then return jsonb_build_object('ok', false, 'code', 'invalid'); end if;
  -- One file at a time.
  perform 1 from public.clinics where id = v_clinic for update;
  select coalesce(jsonb_object_agg(o.doctor_id, o.n), '{}'::jsonb) into v_before from private.outside_hours(v_clinic) o;

  begin
    if jsonb_typeof(p -> 'clinic') = 'object' then
      if (p -> 'clinic' ->> 'days')::int not between 1 and 60 or length(btrim(p -> 'clinic' ->> 'name')) not between 1 and 80 then
        raise exception 'clinic';
      end if;
      update public.clinics set name = btrim(p -> 'clinic' ->> 'name'), about = p -> 'clinic' ->> 'about', address = p -> 'clinic' ->> 'address',
          map_url = p -> 'clinic' ->> 'map_url', phone = p -> 'clinic' ->> 'phone',
          settings = settings || jsonb_build_object('booking_days_ahead', (p -> 'clinic' ->> 'days')::int)
        where id = v_clinic;
    end if;

    if jsonb_typeof(p -> 'specialties') = 'array' then
      insert into public.specialties (clinic_id, slug, name, keywords, sort)
        select v_clinic, x.v ->> 'slug', x.v ->> 'name', array(select jsonb_array_elements_text(coalesce(x.v -> 'keywords', '[]'::jsonb))), x.n
        from jsonb_array_elements(p -> 'specialties') with ordinality x(v, n)
        on conflict (clinic_id, slug) do update set name = excluded.name, keywords = excluded.keywords, sort = excluded.sort, active = true;
    end if;

    if jsonb_typeof(p -> 'doctors') = 'array' then
      insert into public.doctors as d (id, clinic_id, specialty_id, name, title, bio, fee, follow_up_fee, sort, active)
        select (x.v ->> 'id')::uuid, v_clinic, s.id, x.v ->> 'name', x.v ->> 'title', coalesce(x.v ->> 'bio', ''), (x.v ->> 'fee')::int,
          (x.v ->> 'follow_up_fee')::int, x.n, coalesce((x.v ->> 'active')::boolean, true)
        from jsonb_array_elements(p -> 'doctors') with ordinality x(v, n)
        join public.specialties s on s.clinic_id = v_clinic and s.slug = x.v ->> 'specialty'
        on conflict (id) do update set specialty_id = excluded.specialty_id, name = excluded.name, title = excluded.title, bio = excluded.bio,
            fee = excluded.fee, follow_up_fee = excluded.follow_up_fee, sort = excluded.sort, active = excluded.active
          where d.clinic_id = v_clinic;
      get diagnostics v_n = row_count;
      -- A specialty that isn't there, or another clinic's doctor.
      if v_n <> jsonb_array_length(p -> 'doctors') then raise exception 'doctors'; end if;
    end if;

    if jsonb_typeof(p -> 'hours') = 'array' then
      delete from public.doctor_schedules s where s.clinic_id = v_clinic
        and s.doctor_id in (select x::uuid from jsonb_array_elements_text(p -> 'hours_for') x);
      insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
        select v_clinic, (x ->> 'doctor')::uuid, (x ->> 'weekday')::smallint, (x ->> 'from')::time, (x ->> 'to')::time, (x ->> 'slot')::smallint
        from jsonb_array_elements(p -> 'hours') x where p -> 'hours_for' ? (x ->> 'doctor');
      get diagnostics v_n = row_count;
      if v_n <> jsonb_array_length(p -> 'hours') then raise exception 'hours'; end if;
      -- Two overlapping lines would offer one doctor twice at the same time.
      if exists (select 1 from public.doctor_schedules a join public.doctor_schedules b
          on b.doctor_id = a.doctor_id and b.weekday = a.weekday and b.id > a.id and a.start_time < b.end_time and b.start_time < a.end_time
          where a.clinic_id = v_clinic) then raise exception 'overlap'; end if;
    end if;

    -- Past orders and old answers may point at these, so they are put away and not deleted.
    if jsonb_typeof(p -> 'services') = 'array' then
      update public.services set active = false where clinic_id = v_clinic and active
        and not exists (select 1 from jsonb_array_elements(p -> 'services') x where x ->> 'name' = services.name);
      insert into public.services (clinic_id, name, description, price)
        select v_clinic, x ->> 'name', x ->> 'description', (x ->> 'price')::int from jsonb_array_elements(p -> 'services') x
        on conflict (clinic_id, name) do update set description = excluded.description, price = excluded.price, active = true;
    end if;
    if jsonb_typeof(p -> 'faqs') = 'array' then
      update public.faqs set active = false where clinic_id = v_clinic and active
        and not exists (select 1 from jsonb_array_elements(p -> 'faqs') x where x ->> 'question' = faqs.question);
      insert into public.faqs (clinic_id, question, answer)
        select v_clinic, x ->> 'question', x ->> 'answer' from jsonb_array_elements(p -> 'faqs') x
        on conflict (clinic_id, question) do update set answer = excluded.answer, active = true;
    end if;

    if jsonb_typeof(p -> 'tests') = 'array' then
      insert into public.lab_tests (clinic_id, code, name, price, prep_instructions, turnaround_hours, sensitive, active, fields)
        select v_clinic, x ->> 'code', x ->> 'name', (x ->> 'price')::int, x ->> 'prep', (x ->> 'hours')::int, coalesce((x ->> 'sensitive')::boolean, false),
          coalesce((x ->> 'active')::boolean, true), coalesce(x -> 'fields', '[]'::jsonb)
        from jsonb_array_elements(p -> 'tests') x
        on conflict (clinic_id, code) do update set name = excluded.name, price = excluded.price, prep_instructions = excluded.prep_instructions,
          turnaround_hours = excluded.turnaround_hours, sensitive = excluded.sensitive, active = excluded.active, fields = excluded.fields;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('doctor', d.name, 'n', o.n - coalesce((v_before ->> o.doctor_id::text)::bigint, 0)) order by d.sort), '[]'::jsonb)
      into v_calls from private.outside_hours(v_clinic) o join public.doctors d on d.id = o.doctor_id
      where o.n > coalesce((v_before ->> o.doctor_id::text)::bigint, 0);
    if not p_save then raise exception using errcode = 'DRY00', message = 'undo'; end if;
  exception
    when sqlstate 'DRY00' then null; -- undone; what was found out is kept
    when raise_exception or integrity_constraint_violation or data_exception then
      return jsonb_build_object('ok', false, 'code', 'invalid', 'why', sqlerrm);
  end;
  return jsonb_build_object('ok', true, 'calls', v_calls);
end $$;
grant execute on function public.import_clinic(jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------- the clinic's logo and the doctors' photos

-- Anyone may see them: they are on the booking page. Only the server puts them there.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('clinic-media', 'clinic-media', true, 524288, array['image/webp', 'image/jpeg', 'image/png'])
  on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
