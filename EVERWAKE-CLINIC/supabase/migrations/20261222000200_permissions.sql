-- Who may read and write what. The browser only ever holds the anon key plus a staff
-- session, so these policies are the real boundary; the UI only mirrors them.
--
--   owner, secretary   bookings, patient contact details, inbox. Never medical content.
--   doctor             own schedule, own patients, own visits and reports, own lab orders.
--   lab staff/doctor   lab orders, samples, results. Never consultation reports.
--   anon (patients)    nothing directly; only the booking functions in the next migration.

-- Start from nothing, whatever the project's default grants are.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges revoke execute on functions from public;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant usage on schema private to authenticated, service_role;

do $$
declare t regclass;
begin
  for t in select c.oid::regclass from pg_class c
           where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  loop
    execute format('alter table %s enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- who is asking
-- All return null for a stopped account, or one still on its one-time password, and every
-- policy below compares with them, so such an account sees nothing.

create function private.clinic_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.clinic_id from public.profiles p
  where p.id = (select auth.uid()) and p.active and not p.must_change_password
$$;

create function private.staff_role() returns public.staff_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = (select auth.uid()) and p.active and not p.must_change_password
$$;

create function private.doctor_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select d.id from public.doctors d
  join public.profiles p on p.id = d.profile_id
  where p.id = (select auth.uid()) and p.active and not p.must_change_password
$$;

create function private.is_front_desk() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.staff_role() in ('owner', 'secretary'), false)
$$;

create function private.is_lab() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.staff_role() in ('lab_staff', 'lab_doctor'), false)
$$;

create function private.is_owner() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.staff_role() = 'owner', false)
$$;

-- Definer, so a policy on patients can look at appointments without re-entering RLS.
create function private.is_my_patient(p_patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.appointments a
    where a.patient_id = p_patient and a.doctor_id = private.doctor_id()
  )
$$;

create function private.is_my_appointment(p_appointment uuid, p_patient uuid default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.appointments a
    where a.id = p_appointment and a.doctor_id = private.doctor_id()
      and (p_patient is null or a.patient_id = p_patient)
  )
$$;

create function private.is_my_order(p_order uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.lab_orders o
    where o.id = p_order and o.ordering_doctor_id = private.doctor_id()
  )
$$;

grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------- clinic and staff

grant select on public.clinics to authenticated;
grant update (name, about, address, map_url, phone, logo_url, settings) on public.clinics to authenticated;
create policy "staff read their clinic" on public.clinics for select to authenticated
  using (id = (select private.clinic_id()));
create policy "owner edits the clinic" on public.clinics for update to authenticated
  using (id = (select private.clinic_id()) and (select private.is_owner()))
  with check (id = (select private.clinic_id()));

-- Accounts are created and stopped through functions, never by writing the table.
grant select on public.profiles to authenticated;
create policy "read own profile" on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "front desk reads staff" on public.profiles for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));

grant select, delete on public.specialties, public.doctors, public.doctor_schedules,
  public.schedule_exceptions to authenticated;
grant insert, update on public.specialties, public.doctor_schedules, public.schedule_exceptions
  to authenticated;
-- profile_id is left out on purpose: see the trigger below.
grant insert (clinic_id, specialty_id, name, title, bio, photo_url, fee, avg_consult_minutes, sort, active),
      update (specialty_id, name, title, bio, photo_url, fee, avg_consult_minutes, sort, active)
  on public.doctors to authenticated;

do $$
declare t text;
begin
  foreach t in array array['specialties', 'doctors', 'doctor_schedules', 'schedule_exceptions'] loop
    execute format($p$create policy "staff read" on public.%I for select to authenticated
      using (clinic_id = (select private.clinic_id()))$p$, t);
    execute format($p$create policy "owner adds" on public.%I for insert to authenticated
      with check (clinic_id = (select private.clinic_id()) and (select private.is_owner()))$p$, t);
    execute format($p$create policy "owner edits" on public.%I for update to authenticated
      using (clinic_id = (select private.clinic_id()) and (select private.is_owner()))
      with check (clinic_id = (select private.clinic_id()))$p$, t);
    execute format($p$create policy "owner removes" on public.%I for delete to authenticated
      using (clinic_id = (select private.clinic_id()) and (select private.is_owner()))$p$, t);
  end loop;
end $$;

-- A doctor's reports are readable through doctors.profile_id. If that link could be moved,
-- whoever moved it could read them, so once set it stays, for every caller.
create function private.keep_doctor_account() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.profile_id is not null and new.profile_id is distinct from old.profile_id then
    raise exception 'doctor_account_is_permanent';
  end if;
  return new;
end $$;
create trigger keep_doctor_account before update of profile_id on public.doctors
  for each row execute function private.keep_doctor_account();

-- ---------------------------------------------------------------- patients and bookings

grant select on public.patients, public.appointments, public.appointment_complaints,
  public.waitlist_entries to authenticated;

create policy "front desk reads patients" on public.patients for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));
create policy "doctor reads own patients" on public.patients for select to authenticated
  using (clinic_id = (select private.clinic_id()) and private.is_my_patient(id));

create policy "front desk reads bookings" on public.appointments for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));
create policy "doctor reads own bookings" on public.appointments for select to authenticated
  using (doctor_id = (select private.doctor_id()));

create policy "treating doctor reads the complaint" on public.appointment_complaints
  for select to authenticated using (private.is_my_appointment(appointment_id));

create policy "front desk reads the waitlist" on public.waitlist_entries for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));

-- appointment_tokens, booking_attempts, result_links, access_log: no grants, server only.

-- ---------------------------------------------------------------- consultation

grant select on public.visits, public.patient_doctor_summaries to authenticated;
grant insert (clinic_id, appointment_id, doctor_id, patient_id) on public.visits to authenticated;
grant update (ended_at, transcript, report, report_status, follow_up_date, saved_at)
  on public.visits to authenticated;
grant insert, update on public.patient_doctor_summaries to authenticated;

create policy "treating doctor reads" on public.visits for select to authenticated
  using (doctor_id = (select private.doctor_id()));
create policy "treating doctor starts" on public.visits for insert to authenticated
  with check (doctor_id = (select private.doctor_id())
    and private.is_my_appointment(appointment_id, patient_id));
create policy "treating doctor writes" on public.visits for update to authenticated
  using (doctor_id = (select private.doctor_id()))
  with check (doctor_id = (select private.doctor_id()));

create policy "treating doctor reads" on public.patient_doctor_summaries for select to authenticated
  using (doctor_id = (select private.doctor_id()));
create policy "treating doctor adds" on public.patient_doctor_summaries for insert to authenticated
  with check (doctor_id = (select private.doctor_id()) and private.is_my_patient(patient_id));
create policy "treating doctor writes" on public.patient_doctor_summaries for update to authenticated
  using (doctor_id = (select private.doctor_id()))
  with check (doctor_id = (select private.doctor_id()) and private.is_my_patient(patient_id));

-- ---------------------------------------------------------------- lab

grant select, insert, update, delete on public.lab_tests to authenticated;
create policy "staff read the catalogue" on public.lab_tests for select to authenticated
  using (clinic_id = (select private.clinic_id()));
create policy "owner adds" on public.lab_tests for insert to authenticated
  with check (clinic_id = (select private.clinic_id()) and (select private.is_owner()));
create policy "owner edits" on public.lab_tests for update to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_owner()))
  with check (clinic_id = (select private.clinic_id()));
create policy "owner removes" on public.lab_tests for delete to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_owner()));

-- The order row holds only a status and who it is for, so the front desk may read it.
-- Which tests, and their values, are in the two tables below, which it may not.
grant select on public.lab_orders, public.lab_order_items, public.lab_results to authenticated;
grant insert (clinic_id, visit_id, patient_id, ordering_doctor_id) on public.lab_orders to authenticated;
grant update (status) on public.lab_orders to authenticated;
grant insert (clinic_id, order_id, test_id) on public.lab_order_items to authenticated;
grant update (sample_code, status, collected_at, expected_at) on public.lab_order_items to authenticated;
grant insert (item_id, clinic_id, values, file_path), update (values, file_path)
  on public.lab_results to authenticated;

create policy "lab and front desk read orders" on public.lab_orders for select to authenticated
  using (clinic_id = (select private.clinic_id())
    and ((select private.is_lab()) or (select private.is_front_desk())));
create policy "doctor reads own orders" on public.lab_orders for select to authenticated
  using (ordering_doctor_id = (select private.doctor_id()));
create policy "doctor orders for own visit" on public.lab_orders for insert to authenticated
  with check (ordering_doctor_id = (select private.doctor_id()) and exists (
    select 1 from public.visits v
    where v.id = visit_id and v.patient_id = lab_orders.patient_id
      and v.doctor_id = (select private.doctor_id())));
create policy "lab moves the order" on public.lab_orders for update to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_lab()))
  with check (clinic_id = (select private.clinic_id()));

create policy "lab reads items" on public.lab_order_items for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_lab()));
create policy "doctor reads own items" on public.lab_order_items for select to authenticated
  using (private.is_my_order(order_id));
create policy "doctor adds tests" on public.lab_order_items for insert to authenticated
  with check (private.is_my_order(order_id));
-- "ready" is reached only through approve_lab_item.
create policy "lab moves the sample" on public.lab_order_items for update to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_lab())
    and status not in ('ready', 'delivered'))
  with check (clinic_id = (select private.clinic_id()) and status not in ('ready', 'delivered'));

create policy "lab reads results" on public.lab_results for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_lab()));
create policy "doctor reads own approved results" on public.lab_results for select to authenticated
  using (approved_at is not null and exists (
    select 1 from public.lab_order_items i
    where i.id = item_id and private.is_my_order(i.order_id)));
create policy "lab enters values" on public.lab_results for insert to authenticated
  with check (clinic_id = (select private.clinic_id()) and (select private.is_lab()));
create policy "lab corrects values before approval" on public.lab_results for update to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_lab()) and approved_at is null)
  with check (clinic_id = (select private.clinic_id()));

create function private.stamp_lab_result() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select auth.uid()) is not null and new.approved_at is not distinct from old.approved_at then
    new.entered_by := (select auth.uid());
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger stamp_lab_result before insert or update on public.lab_results
  for each row execute function private.stamp_lab_result();

create function public.approve_lab_item(p_item uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.staff_role() is distinct from 'lab_doctor' then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;
  update public.lab_results r
    set approved_by = (select auth.uid()), approved_at = now()
    where r.item_id = p_item and r.clinic_id = private.clinic_id() and r.approved_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'nothing_to_approve');
  end if;
  update public.lab_order_items i set status = 'ready' where i.id = p_item;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.approve_lab_item(uuid) to authenticated;

-- The lab needs a name and an age for the sample label, not the patient's file or phone.
create function public.lab_order_patients()
returns table (order_id uuid, patient_name text, birth_year smallint)
language sql stable security definer set search_path = '' as $$
  select o.id, p.name, p.birth_year
  from public.lab_orders o join public.patients p on p.id = o.patient_id
  where o.clinic_id = private.clinic_id() and private.is_lab()
$$;
grant execute on function public.lab_order_patients() to authenticated;

-- ---------------------------------------------------------------- inbox, agent knowledge, log

grant select on public.conversations, public.messages, public.notifications to authenticated;
grant update (mode, assigned_to, tags, unread_count, patient_id) on public.conversations to authenticated;
grant insert (clinic_id, conversation_id, direction, author, staff_id, body, media) on public.messages
  to authenticated;

create policy "front desk reads" on public.conversations for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));
create policy "front desk handles" on public.conversations for update to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()))
  with check (clinic_id = (select private.clinic_id()));
create policy "front desk reads" on public.messages for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));
create policy "front desk replies" on public.messages for insert to authenticated
  with check (clinic_id = (select private.clinic_id()) and (select private.is_front_desk())
    and direction = 'out' and author = 'staff' and staff_id = (select auth.uid()));
create policy "front desk reads" on public.notifications for select to authenticated
  using (clinic_id = (select private.clinic_id()) and (select private.is_front_desk()));

grant select, insert, update, delete on public.services, public.faqs to authenticated;
do $$
declare t text;
begin
  foreach t in array array['services', 'faqs'] loop
    execute format($p$create policy "staff read" on public.%I for select to authenticated
      using (clinic_id = (select private.clinic_id()))$p$, t);
    execute format($p$create policy "owner writes" on public.%I for all to authenticated
      using (clinic_id = (select private.clinic_id()) and (select private.is_owner()))
      with check (clinic_id = (select private.clinic_id()) and (select private.is_owner()))$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- staff accounts

-- Called by the server right after it creates the auth user, so profile and doctor link
-- are made together or not at all.
create function public.attach_staff(
  p_user uuid, p_clinic uuid, p_role public.staff_role, p_name text, p_phone text, p_doctor uuid
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (p_role = 'doctor') <> (p_doctor is not null) then
    raise exception 'doctor_required';
  end if;
  insert into public.profiles (id, clinic_id, role, name, phone)
    values (p_user, p_clinic, p_role, p_name, p_phone);
  if p_doctor is not null then
    update public.doctors set profile_id = p_user
      where id = p_doctor and clinic_id = p_clinic and profile_id is null;
    if not found then raise exception 'doctor_already_has_account'; end if;
  end if;
end $$;
grant execute on function public.attach_staff(uuid, uuid, public.staff_role, text, text, uuid) to service_role;

create function public.set_staff_active(p_profile uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner() then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;
  if p_profile = (select auth.uid()) then
    return jsonb_build_object('ok', false, 'code', 'own_account');
  end if;
  update public.profiles set active = p_active
    where id = p_profile and clinic_id = private.clinic_id();
  return jsonb_build_object('ok', found);
end $$;
grant execute on function public.set_staff_active(uuid, boolean) to authenticated;
