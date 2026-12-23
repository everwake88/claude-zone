-- Phase 5: the consultation. «ابدأ» opens a visit and moves the line, the words are typed into it as
-- they are said, and the report joins the patient's file when the doctor saves it.
--
-- The visit, its words and its report were already readable by the treating doctor alone
-- (…000200_permissions.sql). Nothing here widens that.

-- ---------------------------------------------------------------- words, never sound

-- A turn is {id, voice, text}, and `speaker` once someone has said whose it is. The check is what makes
-- "no audio is ever stored" true of the table and not only of the code: no other field gets in, and
-- no text that isn't words with spaces between them.
create function private.is_talk(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) <> 'array' then false else not exists (
    select 1 from jsonb_array_elements(p) t
    where case when jsonb_typeof(t) <> 'object' then true else
      t - array['id', 'voice', 'text', 'speaker'] <> '{}'::jsonb
      or coalesce(t ->> 'id', '') !~ '^[a-z0-9]{1,12}-[0-9]{1,5}$'
      or coalesce(t ->> 'voice', '') !~ '^[a-z0-9]{1,12}:[a-z0-9]{1,8}$'
      or coalesce(jsonb_typeof(t -> 'text'), '') <> 'string'
      or length(t ->> 'text') not between 1 and 1200 or t ->> 'text' ~ '\S{60}'
      or (t ? 'speaker' and coalesce(t ->> 'speaker', '') not in ('doctor', 'patient')) end) end
$$;
grant execute on function private.is_talk(jsonb) to authenticated, service_role;

alter table public.visits
  -- Which voice is the doctor's, when the doctor has corrected the guess: {"a1b2:1": "doctor"}.
  add column voices jsonb not null default '{}'::jsonb check (jsonb_typeof(voices) = 'object'),
  add constraint words_only check (private.is_talk(transcript)),
  add constraint report_is_an_object check (report is null or jsonb_typeof(report) = 'object');
grant update (voices) on public.visits to authenticated;

-- A saved report points at the words it came from, so those stop changing.
create function private.keep_saved_visit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.report_status = 'saved' and new.report is null then
    raise exception 'nothing to save' using errcode = '23514';
  end if;
  if old.report_status = 'saved' and (new.report_status <> 'saved' or new.transcript is distinct from old.transcript) then
    raise exception 'a saved visit keeps its words' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger keep_saved_visit before update on public.visits
  for each row execute function private.keep_saved_visit();

-- ---------------------------------------------------------------- start, end, go on

-- «ابدأ»: the patient goes in, whoever was inside is done, and the visit is open. Pressed again, it
-- opens the same visit.
create function public.start_visit(p_appointment uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_doctor uuid := private.doctor_id();
  a public.appointments;
  c public.clinics;
  v_visit uuid;
begin
  perform 1 from public.doctors where id = v_doctor for update; -- one step at a time, as the line does
  select * into a from public.appointments where id = p_appointment and doctor_id = v_doctor for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  select id into v_visit from public.visits where appointment_id = a.id;
  if v_visit is not null and a.status in ('in_consultation', 'done') then
    return jsonb_build_object('ok', true, 'visit', v_visit);
  end if;
  if a.status = 'cancelled' then return jsonb_build_object('ok', false, 'code', 'cancelled'); end if;
  select x.* into c from public.clinics x where x.id = a.clinic_id;
  if private.queue_day(c, a.starts_at) <> private.queue_day(c) then
    return jsonb_build_object('ok', false, 'code', 'other_day');
  end if;

  -- Already marked done from the desk: the doctor is writing it up afterwards, and the line stays put.
  if a.status <> 'done' then
    update public.visits set ended_at = now() where doctor_id = v_doctor and ended_at is null and appointment_id <> a.id;
    update public.appointments set status = 'done',
        finished_at = case when private.queue_day(c, starts_at) = private.queue_day(c) then now() end
      where doctor_id = v_doctor and status = 'in_consultation' and id <> a.id;
    update public.appointments set status = 'in_consultation', called_at = case when a.status = 'in_consultation' then called_at else now() end,
        arrived_at = coalesce(arrived_at, now()), confirmed_at = coalesce(confirmed_at, now()), finished_at = null
      where id = a.id;
  end if;
  if v_visit is null then
    insert into public.visits (clinic_id, appointment_id, doctor_id, patient_id)
      values (a.clinic_id, a.id, v_doctor, a.patient_id) returning id into v_visit;
  else -- sent back to the waiting room, and in again
    update public.visits set ended_at = null where id = v_visit and report_status = 'draft';
  end if;
  return jsonb_build_object('ok', true, 'visit', v_visit);
end $$;
grant execute on function public.start_visit(uuid) to authenticated;

-- The patient leaves. The report can wait; the line can't.
create function public.end_visit(p_visit uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.visits;
begin
  update public.visits set ended_at = coalesce(ended_at, now())
    where id = p_visit and doctor_id = private.doctor_id() returning * into v;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  perform 1 from public.doctors where id = v.doctor_id for update;
  update public.appointments set status = 'done', finished_at = now() where id = v.appointment_id and status = 'in_consultation';
  return jsonb_build_object('ok', true, 'moved', found);
end $$;
grant execute on function public.end_visit(uuid) to authenticated;

-- Ended too early, or the patient came back in with one more question.
create function public.resume_visit(p_visit uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.visits;
  c public.clinics;
begin
  select * into v from public.visits where id = p_visit and doctor_id = private.doctor_id();
  if not found then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if v.report_status = 'saved' then return jsonb_build_object('ok', false, 'code', 'saved'); end if;
  select x.* into c from public.clinics x where x.id = v.clinic_id;
  if private.queue_day(c, v.started_at) <> private.queue_day(c) then return jsonb_build_object('ok', false, 'code', 'other_day'); end if;
  perform 1 from public.doctors where id = v.doctor_id for update;
  update public.visits set ended_at = null where id = v.id;
  -- Nobody else has gone in: this patient is inside again.
  update public.appointments a set status = 'in_consultation', finished_at = null
    where a.id = v.appointment_id and a.status = 'done'
      and not exists (select 1 from public.appointments x where x.doctor_id = v.doctor_id and x.status = 'in_consultation');
  return jsonb_build_object('ok', true, 'moved', found);
end $$;
grant execute on function public.resume_visit(uuid) to authenticated;

-- ---------------------------------------------------------------- the words, as they are said

-- Sent every couple of seconds by whichever device is listening. A turn that is still growing comes
-- again under the same id and replaces itself, so sending twice does no harm. False: stop listening.
create function public.put_turns(p_visit uuid, p_turns jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare v_talk jsonb;
begin
  select transcript into v_talk from public.visits
    where id = p_visit and report_status = 'draft' and (ended_at is null or ended_at > now() - interval '30 seconds')
    for update;
  if not found or jsonb_typeof(p_turns) <> 'array' then return false; end if;
  update public.visits set transcript = (
      select coalesce(jsonb_agg(coalesce(new.t, old.t) order by coalesce(old.i, 1000000 + new.i)), '[]'::jsonb)
      from jsonb_array_elements(v_talk) with ordinality old(t, i)
      full join (select distinct on (n.t ->> 'id') n.t, n.i from jsonb_array_elements(p_turns) with ordinality n(t, i) order by n.t ->> 'id', n.i desc) new
        on new.t ->> 'id' = old.t ->> 'id')
    where id = p_visit;
  return true;
end $$;
grant execute on function public.put_turns(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- the doctor's phone as the microphone

-- The desk shows the code as a QR. It works once, for two minutes, and only for the same doctor.
create table private.mic_codes (
  code_hash text primary key,
  visit_id uuid not null references public.visits (id) on delete cascade,
  doctor_id uuid not null,
  expires_at timestamptz not null default now() + interval '2 minutes'
);

create function public.mic_code(p_visit uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_code text := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
begin
  delete from private.mic_codes where expires_at < now() or doctor_id = private.doctor_id() and visit_id <> p_visit;
  insert into private.mic_codes (code_hash, visit_id, doctor_id)
    select encode(extensions.digest(v_code, 'sha256'), 'hex'), v.id, v.doctor_id from public.visits v
    where v.id = p_visit and v.doctor_id = private.doctor_id() and v.ended_at is null;
  return case when found then v_code end;
end $$;
grant execute on function public.mic_code(uuid) to authenticated;

create function public.mic_pair(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k private.mic_codes;
begin
  select * into k from private.mic_codes
    where code_hash = encode(extensions.digest(coalesce(p_code, ''), 'sha256'), 'hex') and expires_at > now() for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'expired'); end if;
  -- Left usable: the right doctor may still scan it.
  if k.doctor_id is distinct from private.doctor_id() then return jsonb_build_object('ok', false, 'code', 'other_doctor'); end if;
  delete from private.mic_codes where code_hash = k.code_hash;
  return jsonb_build_object('ok', true, 'visit', k.visit_id);
end $$;
grant execute on function public.mic_pair(text) to authenticated;

-- ---------------------------------------------------------------- phone to desk, live

-- One private channel per doctor, between that doctor's own screens. "broadcast" and nothing else:
-- Realtime keeps a copy of a message only where a policy allows the "persistence" extension, so the
-- words pass through and only public.visits holds them.
create policy "a doctor's own screens listen" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'doctor:' || (select private.doctor_id())::text);
create policy "a doctor's own screens speak" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and (select realtime.topic()) = 'doctor:' || (select private.doctor_id())::text);
