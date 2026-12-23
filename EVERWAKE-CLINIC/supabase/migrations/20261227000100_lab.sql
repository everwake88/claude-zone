-- Phase 6: the lab. The doctor orders from the consultation, every sample is known by its code, the
-- lab doctor approves, and the result reaches the doctor who asked and the patient, who may open it
-- from WhatsApp with a link that expires and a code sent to their own number.
--
-- An order moves only through the functions below. Until now the lab and the doctor could write
-- these tables directly, which allowed steps that make no sense (a result with no sample, an order
-- marked ready with nothing in it).

-- ---------------------------------------------------------------- what is kept

-- {"items": [{label, value, unit, range, flag}]}. Text only, so nothing else is ever drawn from it.
create function private.is_result(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p = '{}'::jsonb then true
    when jsonb_typeof(p) <> 'object' or p - 'items' <> '{}'::jsonb or jsonb_typeof(p -> 'items') <> 'array' then false
    when jsonb_array_length(p -> 'items') > 60 then false
    else not exists (
      select 1 from jsonb_array_elements(p -> 'items') i
      where case when jsonb_typeof(i) <> 'object' then true else
        i - array['label', 'value', 'unit', 'range', 'flag'] <> '{}'::jsonb
        or coalesce(jsonb_typeof(i -> 'value'), '') <> 'string' or length(i ->> 'value') not between 1 and 200
        or coalesce(jsonb_typeof(i -> 'label'), 'string') <> 'string' or length(i ->> 'label') > 80
        or coalesce(jsonb_typeof(i -> 'unit'), 'string') <> 'string' or length(i ->> 'unit') > 30
        or coalesce(jsonb_typeof(i -> 'range'), 'string') <> 'string' or length(i ->> 'range') > 60
        or (i ? 'flag' and coalesce(i ->> 'flag', '') not in ('high', 'low')) end) end
$$;

-- The lines of a test's result, so that the lab types numbers and nothing else: [{label, unit, range}].
create function private.is_fields(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) <> 'array' then false when jsonb_array_length(p) > 60 then false else not exists (
    select 1 from jsonb_array_elements(p) i
    where case when jsonb_typeof(i) <> 'object' then true else
      i - array['label', 'unit', 'range'] <> '{}'::jsonb
      or coalesce(jsonb_typeof(i -> 'label'), '') <> 'string' or length(i ->> 'label') > 80
      or coalesce(jsonb_typeof(i -> 'unit'), 'string') <> 'string' or length(i ->> 'unit') > 30
      or coalesce(jsonb_typeof(i -> 'range'), 'string') <> 'string' or length(i ->> 'range') > 60 end) end
$$;
grant execute on function private.is_result(jsonb), private.is_fields(jsonb) to authenticated, service_role;

alter table public.lab_tests
  add column fields jsonb not null default '[]'::jsonb check (private.is_fields(fields)),
  add constraint lab_tests_words check (length(name) between 2 and 80 and length(code) between 1 and 20 and length(prep_instructions) <= 200);

alter table public.lab_orders
  add column code integer,                              -- what the lab calls it, and what is on the labels
  add column samples smallint not null default 0,       -- how many sample codes it has given out
  add column changed_at timestamptz not null default now(), -- the doctor's last change of the tests
  add column prep_no smallint not null default 1,       -- one message of instructions for each change
  add column ready_at timestamptz,
  add column ready_no smallint not null default 0,      -- one "ready" for each time it became ready
  add column seen_at timestamptz;                       -- the doctor who asked last looked
update public.lab_orders o set code = 1000 + x.n, changed_at = o.created_at
  from (select id, row_number() over (partition by clinic_id order by created_at, id) as n from public.lab_orders) x where x.id = o.id;
alter table public.lab_orders alter column code set not null, add unique (clinic_id, code);
create index on public.lab_orders (patient_id);
create index on public.lab_orders (clinic_id, changed_at) where status in ('ordered', 'in_progress');
create index on public.lab_orders (clinic_id, ready_at) where status = 'ready';

alter table public.lab_order_items add column price integer check (price >= 0); -- as it was on the day
update public.lab_order_items i set price = t.price from public.lab_tests t where t.id = i.test_id;
create index on public.lab_order_items (test_id);

alter table public.lab_results
  add column note text check (length(note) <= 300), -- why the lab doctor sent it back
  add constraint result_words check (private.is_result(values));

-- The code in the message and the page opened with it are two secrets: the code works once and
-- buys the page for half an hour, on that phone.
alter table public.result_links
  add column otp_expires_at timestamptz,
  add column codes smallint not null default 0 check (codes <= 5),
  add column code_sent_at timestamptz,
  add column view_hash text,
  add column view_expires_at timestamptz;
create index on public.result_links (order_id, created_at);
create index on public.notifications (order_id) where order_id is not null;
create index on public.notifications (expires_at) where order_id is not null and message is not null;

-- ---------------------------------------------------------------- codes

create function private.number_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.code is null then
    perform pg_advisory_xact_lock(hashtextextended('lab:' || new.clinic_id, 0));
    select coalesce(max(o.code), 1000) + 1 into new.code from public.lab_orders o where o.clinic_id = new.clinic_id;
  end if;
  return new;
end $$;
create trigger number_order before insert on public.lab_orders for each row execute function private.number_order();

-- "1042-2": the order, and which of its samples. A number is never given twice, so a label that was
-- printed for a test the doctor then took off can't come to mean another one.
create function private.next_sample(p_order uuid) returns text
language sql volatile security definer set search_path = '' as $$
  update public.lab_orders set samples = samples + 1 where id = p_order returning code || '-' || samples
$$;
create function private.number_sample() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.sample_code := coalesce(new.sample_code, private.next_sample(new.order_id));
  new.price := coalesce(new.price, (select t.price from public.lab_tests t where t.id = new.test_id));
  return new;
end $$;
create trigger number_sample before insert on public.lab_order_items for each row execute function private.number_sample();
do $$
declare i record;
begin
  for i in select x.id, x.order_id from public.lab_order_items x where x.sample_code is null order by x.id loop
    update public.lab_order_items set sample_code = private.next_sample(i.order_id) where id = i.id;
  end loop;
end $$;
alter table public.lab_order_items alter column sample_code set not null;

-- ---------------------------------------------------------------- who may do what

revoke insert, update, delete on public.lab_orders, public.lab_order_items, public.lab_results, public.lab_tests from authenticated;
-- Column grants outlive a table revoke.
revoke insert (clinic_id, visit_id, patient_id, ordering_doctor_id), update (status) on public.lab_orders from authenticated;
revoke insert (clinic_id, order_id, test_id), update (sample_code, status, collected_at, expected_at) on public.lab_order_items from authenticated;
revoke insert (item_id, clinic_id, values, file_path), update (values, file_path) on public.lab_results from authenticated;
drop policy "doctor orders for own visit" on public.lab_orders;
drop policy "lab moves the order" on public.lab_orders;
drop policy "doctor adds tests" on public.lab_order_items;
drop policy "lab moves the sample" on public.lab_order_items;
drop policy "lab enters values" on public.lab_results;
drop policy "lab corrects values before approval" on public.lab_results;
drop policy "owner adds" on public.lab_tests;
drop policy "owner edits" on public.lab_tests;
drop policy "owner removes" on public.lab_tests;
drop trigger stamp_lab_result on public.lab_results;
drop function private.stamp_lab_result();
drop function public.approve_lab_item(uuid);
drop function public.lab_order_patients();

-- Live boards. The row policies above decide who hears about which row, as in a normal read.
alter publication supabase_realtime add table public.lab_orders, public.lab_order_items;

-- Files go straight between the browser and here, each with a permission the server gives for that
-- one file. No policy on purpose: nobody can list or open anything with their own account.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('lab-results', 'lab-results', false, 10485760, array['application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------- the catalogue

-- The owner sets the prices; the lab doctor knows the preparation and the normal ranges.
create function public.save_lab_test(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_clinic uuid := private.clinic_id(); v_id uuid;
begin
  if private.staff_role() is null or private.staff_role() not in ('owner', 'lab_doctor') then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;
  if p_id is null then
    insert into public.lab_tests (clinic_id, code, name, price, prep_instructions, turnaround_hours, sensitive, fields)
      values (v_clinic, upper(btrim(p ->> 'code')), btrim(p ->> 'name'), (p ->> 'price')::int, nullif(btrim(p ->> 'prep'), ''),
        (p ->> 'hours')::int, coalesce((p ->> 'sensitive')::boolean, false), coalesce(p -> 'fields', '[]'::jsonb))
      returning id into v_id;
  else
    update public.lab_tests set code = upper(btrim(p ->> 'code')), name = btrim(p ->> 'name'), price = (p ->> 'price')::int,
        prep_instructions = nullif(btrim(p ->> 'prep'), ''), turnaround_hours = (p ->> 'hours')::int,
        sensitive = coalesce((p ->> 'sensitive')::boolean, false), fields = coalesce(p -> 'fields', '[]'::jsonb)
      where id = p_id and clinic_id = v_clinic returning id into v_id;
    if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
exception
  when unique_violation then return jsonb_build_object('ok', false, 'code', 'same_code');
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'code', 'invalid');
end $$;
grant execute on function public.save_lab_test(uuid, jsonb) to authenticated;

-- Past orders keep pointing at it, so a test is put away rather than deleted.
create function public.show_lab_test(p_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.staff_role() is null or private.staff_role() not in ('owner', 'lab_doctor') then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;
  update public.lab_tests set active = p_active where id = p_id and clinic_id = private.clinic_id();
  return jsonb_build_object('ok', found);
end $$;
grant execute on function public.show_lab_test(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- the doctor orders

-- Whatever the samples say, the order says too: waiting, in the lab, or all of it ready.
create function private.settle_order(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_was text; v_now text;
begin
  select status into v_was from public.lab_orders where id = p_order;
  select case when count(*) = 0 then 'cancelled'
      when bool_and(status in ('ready', 'delivered')) then 'ready'
      when bool_and(status = 'ordered') then 'ordered' else 'in_progress' end
    into v_now from public.lab_order_items where order_id = p_order;
  if v_now = v_was then return; end if;
  update public.lab_orders set status = v_now,
      ready_at = case when v_now = 'ready' then now() end,
      ready_no = ready_no + case when v_now = 'ready' then 1 else 0 end
    where id = p_order;
  if v_was = 'ready' then -- not any more, and the patient hasn't been told yet
    update public.notifications set status = 'skipped', error = 'result_changed'
      where order_id = p_order and status = 'queued' and type in ('lab_result_ready', 'lab_result_pickup');
  end if;
end $$;

-- One order per visit: this is the whole list, each time. What has been drawn stays in it.
create function public.order_tests(p_visit uuid, p_tests uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.visits;
  v_order uuid;
  v_wanted uuid[] := array(select distinct unnest(coalesce(p_tests, '{}')));
  v_changed int;
begin
  select * into v from public.visits where id = p_visit and doctor_id = private.doctor_id() for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if v.started_at < now() - interval '3 days' then return jsonb_build_object('ok', false, 'code', 'old_visit'); end if;
  if cardinality(v_wanted) > 25 then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
  select id into v_order from public.lab_orders where visit_id = v.id for update;
  -- A test put away after it was ordered may stay; it can't be added.
  if exists (select 1 from unnest(v_wanted) w where not exists (select 1 from public.lab_tests t where t.id = w and t.clinic_id = v.clinic_id and t.active)
      and not exists (select 1 from public.lab_order_items i where i.order_id = v_order and i.test_id = w)) then
    return jsonb_build_object('ok', false, 'code', 'unknown_test');
  end if;
  if exists (select 1 from public.lab_order_items i where i.order_id = v_order and i.status <> 'ordered' and i.test_id <> all (v_wanted)) then
    return jsonb_build_object('ok', false, 'code', 'already_drawn');
  end if;
  if v_order is null then
    if cardinality(v_wanted) = 0 then return jsonb_build_object('ok', false, 'code', 'empty'); end if;
    insert into public.lab_orders (clinic_id, visit_id, patient_id, ordering_doctor_id)
      values (v.clinic_id, v.id, v.patient_id, v.doctor_id) returning id into v_order;
  end if;

  delete from public.lab_order_items where order_id = v_order and test_id <> all (v_wanted);
  get diagnostics v_changed = row_count;
  insert into public.lab_order_items (clinic_id, order_id, test_id)
    select v.clinic_id, v_order, t.id from public.lab_tests t where t.id = any (v_wanted)
      -- Not "on conflict": that would use up a sample number for every test already there.
      and not exists (select 1 from public.lab_order_items i where i.order_id = v_order and i.test_id = t.id) order by t.name;
  if not found and v_changed = 0 then return jsonb_build_object('ok', true, 'order', v_order, 'changed', false); end if;

  -- Told already: this is another message. Not told yet: still the first.
  update public.lab_orders o set changed_at = now(), prep_no = prep_no + case when exists (
      select 1 from public.notifications n where n.order_id = o.id and n.type = 'lab_prep') then 1 else 0 end
    where o.id = v_order;
  -- Instructions for the list as it was, not collected yet: the new ones replace them.
  update public.notifications set status = 'skipped', error = 'order_changed' where order_id = v_order and status = 'queued' and type = 'lab_prep';
  perform private.settle_order(v_order);
  return jsonb_build_object('ok', true, 'order', v_order, 'changed', true);
end $$;
grant execute on function public.order_tests(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------- the lab works

create function private.lab_order_for_update(p_order uuid) returns public.lab_orders
language plpgsql security definer set search_path = '' as $$
declare o public.lab_orders;
begin
  if not private.is_lab() then return null; end if;
  select * into o from public.lab_orders where id = p_order and clinic_id = private.clinic_id() for update;
  return o;
end $$;

-- Moves samples one step. Without a list: all those that are waiting for exactly this step.
-- Back is allowed too: a wrong press, a sample to be drawn again, a result sent back with a reason.
create function public.move_samples(p_order uuid, p_to public.lab_item_status, p_items uuid[] default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.lab_orders := private.lab_order_for_update(p_order);
  v_from public.lab_item_status[];
  i record;
  v_moved int := 0;
  v_files text[] := '{}';
  v_file text;
begin
  if o.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  v_from := case p_to
    when 'collected' then case when p_items is null then array['ordered'] else array['ordered', 'processing'] end
    when 'processing' then case when p_items is null then array['collected'] else array['collected', 'review'] end
    when 'ordered' then case when p_items is null then '{}' else array['collected', 'processing'] end
    else '{}' end::public.lab_item_status[];
  for i in select x.id, x.status, t.turnaround_hours from public.lab_order_items x join public.lab_tests t on t.id = x.test_id
    where x.order_id = o.id and x.status = any (v_from) and (p_items is null or x.id = any (p_items)) order by x.id for update of x
  loop
    v_moved := v_moved + 1;
    update public.lab_order_items set status = p_to,
        collected_at = case when p_to = 'ordered' then null when i.status = 'ordered' then now() else collected_at end,
        expected_at = case when p_to = 'ordered' then null when i.status = 'ordered' then now() + i.turnaround_hours * interval '1 hour' else expected_at end,
        -- It is drawn again: a new tube, so a new code. The old label is on the old tube.
        sample_code = case when p_to = 'ordered' and i.status = 'processing' then private.next_sample(o.id) else sample_code end
      where id = i.id;
    if p_to = 'ordered' then
      delete from public.lab_results where item_id = i.id returning file_path into v_file;
      if v_file is not null then v_files := v_files || v_file; end if;
    elsif i.status = 'review' then
      update public.lab_results set note = nullif(btrim(left(p_note, 300)), ''), updated_at = now() where item_id = i.id;
    end if;
  end loop;
  if v_moved = 0 then return jsonb_build_object('ok', false, 'code', 'changed'); end if;
  perform private.settle_order(o.id);
  return jsonb_build_object('ok', true, 'moved', v_moved, 'files', to_jsonb(v_files));
end $$;
grant execute on function public.move_samples(uuid, public.lab_item_status, uuid[], text) to authenticated;

-- Typed in or uploaded. p_send: finished, over to the lab doctor.
create function public.save_result(p_order uuid, p_item uuid, p_values jsonb, p_file text, p_send boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.lab_orders := private.lab_order_for_update(p_order);
  i public.lab_order_items;
  v_old text;
begin
  if o.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  select * into i from public.lab_order_items where id = p_item and order_id = o.id for update;
  -- In front of the lab doctor it is the lab doctor's; the others can take it back first.
  if not found or not (i.status in ('collected', 'processing') or (i.status = 'review' and private.staff_role() = 'lab_doctor')) then
    return jsonb_build_object('ok', false, 'code', 'changed');
  end if;
  if not coalesce(private.is_result(p_values), false) then return jsonb_build_object('ok', false, 'code', 'invalid'); end if;
  if p_file is not null and (p_file !~ ('^' || o.clinic_id || '/' || i.id || '/[a-z0-9-]{8,40}\.pdf$')
      or not exists (select 1 from storage.objects x where x.bucket_id = 'lab-results' and x.name = p_file)) then
    return jsonb_build_object('ok', false, 'code', 'no_file');
  end if;
  if p_send and p_file is null and coalesce(jsonb_array_length(p_values -> 'items'), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'empty');
  end if;
  select file_path into v_old from public.lab_results where item_id = i.id;
  insert into public.lab_results as r (item_id, clinic_id, values, file_path, entered_by)
    values (i.id, o.clinic_id, p_values, p_file, (select auth.uid()))
    on conflict (item_id) do update set values = excluded.values, file_path = excluded.file_path, entered_by = excluded.entered_by,
      note = case when p_send then null else r.note end, updated_at = now();
  update public.lab_order_items set status = case when p_send or i.status = 'review' then 'review' else 'processing' end::public.lab_item_status where id = i.id;
  perform private.settle_order(o.id);
  return jsonb_build_object('ok', true, 'replaced', case when v_old is distinct from p_file then v_old end);
end $$;
grant execute on function public.save_result(uuid, uuid, jsonb, text, boolean) to authenticated;

-- Only the lab doctor, and only what is in front of them for review. `ready`: that was the last one.
create function public.approve_results(p_order uuid, p_items uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.lab_orders; v_done uuid[];
begin
  if private.staff_role() is distinct from 'lab_doctor' then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  o := private.lab_order_for_update(p_order);
  if o.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  with approved as (
    update public.lab_results r set approved_by = (select auth.uid()), approved_at = now(), note = null
    from public.lab_order_items i
    where i.id = r.item_id and i.order_id = o.id and i.id = any (p_items) and i.status = 'review'
      and (r.file_path is not null or coalesce(jsonb_array_length(r.values -> 'items'), 0) > 0)
    returning r.item_id)
  select array_agg(item_id) into v_done from approved;
  if v_done is null then return jsonb_build_object('ok', false, 'code', 'changed'); end if;
  update public.lab_order_items set status = 'ready' where id = any (v_done);
  perform private.settle_order(o.id);
  return jsonb_build_object('ok', true, 'approved', cardinality(v_done), 'ready', (select status = 'ready' from public.lab_orders where id = o.id));
end $$;
grant execute on function public.approve_results(uuid, uuid[]) to authenticated;

-- Approved by mistake. It leaves the doctor's screen and the patient's page until it is approved again,
-- and then both hear about it again.
create function public.reopen_result(p_order uuid, p_item uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.lab_orders;
begin
  if private.staff_role() is distinct from 'lab_doctor' then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  o := private.lab_order_for_update(p_order);
  update public.lab_order_items set status = 'review' where id = p_item and order_id = o.id and status in ('ready', 'delivered');
  if not found then return jsonb_build_object('ok', false, 'code', 'changed'); end if;
  update public.lab_results set approved_by = null, approved_at = null, updated_at = now() where item_id = p_item;
  perform private.settle_order(o.id);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.reopen_result(uuid, uuid) to authenticated;

-- The patient took the paper.
create function public.hand_over(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.lab_orders := private.lab_order_for_update(p_order);
begin
  if o.id is null then return jsonb_build_object('ok', false, 'code', 'not_allowed'); end if;
  if o.status <> 'ready' then return jsonb_build_object('ok', false, 'code', 'changed'); end if;
  update public.lab_order_items set status = 'delivered' where order_id = o.id and status = 'ready';
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.hand_over(uuid) to authenticated;

-- ---------------------------------------------------------------- what the lab sees

-- A name and an age for the label, and who asked. Not the phone, not the file, not the report.
create function private.lab_order_json(o public.lab_orders, p_full boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'code', o.code, 'status', o.status, 'ordered_at', o.created_at, 'ready_at', o.ready_at,
    'patient', p.name, 'birth_year', p.birth_year, 'is_demo', p.is_demo, 'doctor', d.name,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', t.name, 'code', t.code, 'sample', i.sample_code, 'status', i.status,
        'collected_at', i.collected_at, 'expected_at', i.expected_at, 'hours', t.turnaround_hours, 'sensitive', t.sensitive, 'prep', t.prep_instructions,
        'note', r.note, 'approved_at', r.approved_at) || case when not p_full then '{}'::jsonb else jsonb_build_object('fields', t.fields,
        'values', coalesce(r.values, '{}'::jsonb), 'file', r.file_path, 'entered_by', e.name, 'approved_by', a.name) end order by t.name), '[]'::jsonb)
      from public.lab_order_items i join public.lab_tests t on t.id = i.test_id left join public.lab_results r on r.item_id = i.id
      left join public.profiles e on e.id = r.entered_by left join public.profiles a on a.id = r.approved_by
      where i.order_id = o.id))
  from public.patients p, public.doctors d where p.id = o.patient_id and d.id = o.ordering_doctor_id
$$;

-- Everything still being worked on, and what is ready and not handed over yet. With words: any order, by name or code.
create function public.lab_board(p_find text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.lab_order_json(x.o, false) order by (x.o).created_at), '[]'::jsonb) from (
    select o from public.lab_orders o join public.patients p on p.id = o.patient_id
    where private.is_lab() and o.clinic_id = private.clinic_id() and o.status <> 'cancelled' and case
      when nullif(btrim(p_find), '') is null then o.status <> 'ready' and o.created_at > now() - interval '60 days'
        or o.status = 'ready' and o.ready_at > now() - interval '14 days'
          and exists (select 1 from public.lab_order_items i where i.order_id = o.id and i.status = 'ready')
      when btrim(p_find) ~ '^[0-9]{1,9}(-[0-9]{1,4})?$' then o.code = split_part(btrim(p_find), '-', 1)::int
      else p.name_key like '%' || replace(replace(private.name_key(left(p_find, 60)), '%', ''), '_', '') || '%' end
    order by o.created_at desc limit case when nullif(btrim(p_find), '') is null then 300 else 30 end) x
$$;
grant execute on function public.lab_board(text) to authenticated;

create function public.lab_order(p_order uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.lab_order_json(o, true) from public.lab_orders o
  where o.id = p_order and private.is_lab() and o.clinic_id = private.clinic_id() and o.status <> 'cancelled'
$$;
grant execute on function public.lab_order(uuid) to authenticated;

-- ---------------------------------------------------------------- what the doctor who asked sees

-- Approved since they last opened that patient.
create function public.new_results() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('visit', x.visit_id, 'patient', x.name, 'at', x.at, 'tests', x.tests, 'left', x.waiting) order by x.at desc), '[]'::jsonb) from (
    select o.visit_id, p.name, max(r.approved_at) as at, jsonb_agg(t.name order by t.name) as tests,
      (select count(*) from public.lab_order_items w where w.order_id = o.id and w.status not in ('ready', 'delivered')) as waiting
    from public.lab_orders o join public.patients p on p.id = o.patient_id
    join public.lab_order_items i on i.order_id = o.id join public.lab_tests t on t.id = i.test_id join public.lab_results r on r.item_id = i.id
    where o.ordering_doctor_id = private.doctor_id() and o.status <> 'cancelled'
      and r.approved_at > coalesce(o.seen_at, '-infinity') and r.approved_at > now() - interval '30 days'
    group by o.id, p.name order by max(r.approved_at) desc limit 50) x
$$;
grant execute on function public.new_results() to authenticated;

create function public.saw_results(p_patient uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update public.lab_orders o set seen_at = now() where o.patient_id = p_patient and o.ordering_doctor_id = private.doctor_id()
    and exists (select 1 from public.lab_order_items i join public.lab_results r on r.item_id = i.id
      where i.order_id = o.id and r.approved_at > coalesce(o.seen_at, '-infinity'))
$$;
grant execute on function public.saw_results(uuid) to authenticated;

-- ---------------------------------------------------------------- the patient's messages

-- What may leave the lab on a phone: approved, and not one of the tests that are only handed over in person.
create function private.sendable(p_order uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lab_order_items i join public.lab_tests t on t.id = i.test_id join public.lab_results r on r.item_id = i.id
    where i.order_id = p_order and i.status in ('ready', 'delivered') and r.approved_at is not null and not t.sensitive)
$$;

create function private.lab_facts(o public.lab_orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('clinic', private.message_clinic(c), 'order_id', o.id, 'patient', p.name, 'phone', p.phone, 'is_demo', p.is_demo, 'doctor', d.name)
  from public.clinics c, public.patients p, public.doctors d where c.id = o.clinic_id and p.id = o.patient_id and d.id = o.ordering_doctor_id
$$;

-- A new link, good for three days. Only its hash is kept here.
create function private.new_result_link(o public.lab_orders) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text := private.new_token();
begin
  insert into public.result_links (clinic_id, order_id, token_hash, expires_at)
    values (o.clinic_id, o.id, encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '3 days');
  return v_token;
end $$;

create function private.due_lab() returns setof jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare o public.lab_orders; v_key text;
begin
  -- How to prepare: at once, whatever the hour. They are on their way home, and may be going to eat.
  for o in select x.* from public.lab_orders x join public.clinics c on c.id = x.clinic_id
    where c.active and x.status in ('ordered', 'in_progress') and x.changed_at > now() - interval '12 hours'
      and exists (select 1 from public.lab_order_items i where i.order_id = x.id and i.status = 'ordered')
      and not exists (select 1 from public.notifications n where n.clinic_id = x.clinic_id and n.dedupe_key = 'lab_prep:' || x.id || ':' || x.prep_no)
    for update of x skip locked
  loop
    return next private.lab_facts(o) || jsonb_build_object('type', 'lab_prep', 'key', 'lab_prep:' || o.id || ':' || o.prep_no, 'expires_at', o.changed_at + interval '12 hours',
      'tests', (select jsonb_agg(jsonb_build_object('name', t.name, 'prep', t.prep_instructions, 'sensitive', t.sensitive) order by t.name)
        from public.lab_order_items i join public.lab_tests t on t.id = i.test_id where i.order_id = o.id and i.status = 'ordered'));
  end loop;
  -- Ready: once, when all of it is, and not in the middle of the night.
  for o in select x.* from public.lab_orders x join public.clinics c on c.id = x.clinic_id
    where c.active and x.status = 'ready' and x.ready_no > 0 and x.ready_at > now() - interval '3 days' and private.awake(c)
      and exists (select 1 from public.lab_order_items i where i.order_id = x.id and i.status = 'ready')
      and not exists (select 1 from public.notifications n where n.clinic_id = x.clinic_id and n.dedupe_key = 'lab_ready:' || x.id || ':' || x.ready_no)
    for update of x skip locked
  loop
    v_key := 'lab_ready:' || o.id || ':' || o.ready_no;
    return next private.lab_facts(o) || jsonb_build_object('key', v_key, 'expires_at', now() + interval '1 day')
      || case when private.sendable(o.id) then jsonb_build_object('type', 'lab_result_ready', 'token', private.new_result_link(o))
         else jsonb_build_object('type', 'lab_result_pickup') end;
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
    union all select m from private.due_lab() m) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- the patient opens it

create function private.result_link(p_token text) returns public.result_links
language sql stable security definer set search_path = '' as $$
  select l from public.result_links l where l.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
$$;
create function private.code_hash(p_link uuid, p_code text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(p_link || ':' || coalesce(p_code, ''), 'sha256'), 'hex')
$$;

-- What the page shows: nothing of the result until the code that went to the patient's own number
-- comes back, and then only on the phone that typed it.
create function public.result_by_token(p_token text, p_view text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('clinic', private.public_clinic(c), 'is_demo', p.is_demo, 'phone_end', right(p.phone, 2), 'state', s.state) || case s.state
    when 'code' then jsonb_build_object('code_sent', l.otp_hash is not null and l.otp_expires_at > now() and l.attempts < 5, 'codes_left', 5 - l.codes)
    when 'open' then jsonb_build_object('patient', p.name, 'code', o.code, 'ordered_at', o.created_at, 'doctor', d.name,
      -- Another part is waiting at the lab, or was taken back to be checked. Which tests, the page doesn't say.
      'pickup', exists (select 1 from public.lab_order_items i join public.lab_tests t on t.id = i.test_id where i.order_id = o.id and t.sensitive),
      'checking', exists (select 1 from public.lab_order_items i join public.lab_tests t on t.id = i.test_id where i.order_id = o.id and not t.sensitive and i.status not in ('ready', 'delivered')),
      'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'name', t.name, 'values', r.values, 'file', r.file_path is not null, 'approved_at', r.approved_at, 'approved_by', a.name) order by t.name)
        from public.lab_order_items i join public.lab_tests t on t.id = i.test_id join public.lab_results r on r.item_id = i.id
        left join public.profiles a on a.id = r.approved_by
        where i.order_id = o.id and i.status in ('ready', 'delivered') and r.approved_at is not null and not t.sensitive))
    else '{}'::jsonb end
  from private.result_link(p_token) l
  join public.lab_orders o on o.id = l.order_id join public.clinics c on c.id = l.clinic_id
  join public.patients p on p.id = o.patient_id join public.doctors d on d.id = o.ordering_doctor_id
  cross join lateral (select case
    when not private.sendable(o.id) then 'being_checked'
    when p_view is not null and l.view_hash = private.code_hash(l.id, p_view) and l.view_expires_at > now() then 'open'
    when l.expires_at <= now() then 'expired' else 'code' end as state) s
  where l.id is not null and c.active
$$;

-- Six digits to the patient's own number. At most five to a link, a minute apart, each good for ten minutes.
create function public.ask_result_code(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.result_links;
  o public.lab_orders;
  v_code text;
begin
  select x.* into l from public.result_links x where x.id = (private.result_link(p_token)).id for update;
  if l.id is null then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if l.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'expired'); end if;
  if l.code_sent_at > now() - interval '1 minute' then return jsonb_build_object('ok', false, 'code', 'too_soon'); end if;
  if l.codes >= 5 then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
  if not private.sendable(l.order_id) then return jsonb_build_object('ok', false, 'code', 'being_checked'); end if;
  -- Six bytes over a million: no digit is likelier than another in any way that matters.
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint) % 1000000)::text, 6, '0');
  update public.result_links set otp_hash = private.code_hash(l.id, v_code), otp_expires_at = now() + interval '10 minutes', attempts = 0,
      codes = codes + 1, code_sent_at = now() where id = l.id;
  select * into o from public.lab_orders where id = l.order_id;
  return private.lab_facts(o) || jsonb_build_object('ok', true, 'type', 'result_link_code', 'key', 'result_code:' || l.id || ':' || l.codes + 1,
    'expires_at', now() + interval '10 minutes', 'otp', v_code);
end $$;

create function public.open_result(p_token text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.result_links;
  v_view text := private.new_token();
begin
  select x.* into l from public.result_links x where x.id = (private.result_link(p_token)).id for update;
  if l.id is null then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if l.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'expired'); end if;
  if l.otp_hash is null or l.otp_expires_at <= now() or l.attempts >= 5 then return jsonb_build_object('ok', false, 'code', 'code_over'); end if;
  if l.otp_hash <> private.code_hash(l.id, p_code) then
    update public.result_links set attempts = attempts + 1 where id = l.id;
    return jsonb_build_object('ok', false, 'code', case when l.attempts + 1 >= 5 then 'code_over' else 'wrong' end);
  end if;
  update public.result_links set otp_hash = null, otp_expires_at = null, attempts = 0, used_at = coalesce(used_at, now()),
      view_hash = private.code_hash(id, v_view), view_expires_at = now() + interval '30 minutes' where id = l.id;
  return jsonb_build_object('ok', true, 'view', v_view);
end $$;

-- The old link ran out. The new one goes to the patient's own number, whoever asked for it.
create function public.renew_result_link(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.result_links;
  o public.lab_orders;
begin
  select * into l from private.result_link(p_token);
  if l.id is null then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  select * into o from public.lab_orders where id = l.order_id for update;
  if l.expires_at > now() then return jsonb_build_object('ok', false, 'code', 'still_good'); end if;
  if not private.sendable(o.id) then return jsonb_build_object('ok', false, 'code', 'being_checked'); end if;
  if (select count(*) from public.result_links x where x.order_id = o.id and x.created_at > now() - interval '1 day') >= 2 then
    return jsonb_build_object('ok', false, 'code', 'too_many');
  end if;
  return private.lab_facts(o) || jsonb_build_object('ok', true, 'type', 'lab_result_ready', 'key', 'lab_link:' || gen_random_uuid(),
    'expires_at', now() + interval '1 day', 'token', private.new_result_link(o));
end $$;

-- One file, for whoever just proved they may see it. The server turns the path into an address that lasts a minute.
create function public.result_file(p_token text, p_view text, p_item uuid) returns text
language sql stable security definer set search_path = '' as $$
  select r.file_path from private.result_link(p_token) l
  join public.lab_order_items i on i.order_id = l.order_id and i.id = p_item and i.status in ('ready', 'delivered')
  join public.lab_tests t on t.id = i.test_id and not t.sensitive
  join public.lab_results r on r.item_id = i.id and r.approved_at is not null
  where l.view_hash = private.code_hash(l.id, p_view) and l.view_expires_at > now()
$$;
grant execute on function public.result_by_token(text, text), public.ask_result_code(text), public.open_result(text, text),
  public.renew_result_link(text), public.result_file(text, text, uuid) to service_role;
