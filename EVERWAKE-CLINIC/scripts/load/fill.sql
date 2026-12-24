-- Clinics that have been open for two years, to see what is slow before a real one is. Local only:
--
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f scripts/load/fill.sql
--   (add -v days=30 for a quick, smaller one)
--
-- Three clinics (load-1 to load-3), twelve doctors each, about 90,000 bookings each with their messages,
-- visits, lab orders and chats. Everybody in them is made up, and marked as a sample patient. To
-- take them out again:  delete from clinics where slug like 'load-%'  (or start the database afresh).
\set ON_ERROR_STOP on
\if :{?days} \else \set days 730 \endif
begin;
do $$ begin
  if exists (select 1 from public.clinics where slug like 'load-%') then raise exception 'The load clinics are here already.'; end if;
  if inet_server_addr() is not null and not inet_server_addr() <<= any (array['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']::inet[])
    then raise exception 'This is not a local database.'; end if;
end $$;
-- Two years at once: what the triggers and checks do for one booking would take an hour here.
set local session_replication_role = replica;
set local synchronous_commit = off;
set local work_mem = '128MB';
do $$ begin perform setseed(0.42); end $$;

insert into public.clinics (slug, name, address, phone, settings)
  select 'load-' || n, 'عيادة تجربة ' || n, 'القاهرة', '+201000000000', '{"reminder_hours": [24, 2], "doctor_schedule_time": "08:00", "booking_days_ahead": 21, "booking_lead_minutes": 30}'
  from generate_series(1, 3) n;
create temp table c on commit drop as select id, slug, row_number() over (order by slug)::int as n from public.clinics where slug like 'load-%';
insert into public.specialties (clinic_id, slug, name, sort) select c.id, 's' || s, 'تخصص ' || s, s from c, generate_series(1, 4) s;
insert into public.doctors (clinic_id, specialty_id, name, title, fee, sort)
  select s.clinic_id, s.id, 'د. تجربة ' || ((s.sort - 1) * 3 + d), 'استشاري', 400, (s.sort - 1) * 3 + d
  from public.specialties s join c on c.id = s.clinic_id, generate_series(1, 3) d;
create temp table d on commit drop as select d.id, d.clinic_id, d.sort::int as sort, (d.sort % 2)::int as late from public.doctors d join c on c.id = d.clinic_id;
insert into public.doctor_schedules (clinic_id, doctor_id, weekday, start_time, end_time, slot_minutes)
  select clinic_id, id, w, case late when 0 then '10:00'::time else '16:00' end, case late when 0 then '15:00'::time else '21:00' end, 15
  from d, generate_series(0, 6) w where w <> 5 and (w + sort) % 5 <> 0;
insert into public.lab_tests (clinic_id, name, code, price, turnaround_hours, prep_instructions) select c.id, 'تحليل ' || t, 'T' || t, 150, 24, case when t % 3 = 0 then 'صايم ٨ ساعات' end from c, generate_series(1, 40) t;

create temp table names on commit drop as select row_number() over ()::int as n, a || ' ' || b || ' ' || z as name
  from unnest(array['محمد','أحمد','منى','سعاد','كريم','ليلى','يوسف','هدى','مروة','طارق','نادية','سامي']) a,
       unnest(array['علي','حسن','إبراهيم','محمود','عبد الله','فؤاد','سيد','جورج','نبيل','عادل']) b, unnest(array['السيد','فهمي','عوض','رزق','حمدي','منصور','زكي','شوقي','الشافعي','خليل']) z;
insert into public.patients (clinic_id, name, name_key, phone, birth_year, consent_at, is_demo, created_at)
  select c.id, x.name, private.name_key(x.name), '+2010' || lpad((c.n * 1000000 + p)::text, 8, '0'), 1940 + p % 80, now(), true, now() - interval '2 years'
  from c, generate_series(1, 12000) p join names x on x.n = 1 + p % 1200;
create temp table p on commit drop as select id, clinic_id, row_number() over (partition by clinic_id order by phone)::int as n from public.patients where clinic_id in (select id from c);
create index on p (clinic_id, n);

-- Three quarters full behind us, and emptier the further ahead.
create temp table a on commit drop as
  select gen_random_uuid() as id, gen_random_uuid() as visit, d.clinic_id, d.id as doctor_id, g.day, s.weekday,
    (g.day + s.start_time + make_interval(mins => n * 15)) at time zone 'Africa/Cairo' as at, random() as r, 1 + floor(random() * 12000)::int as pn
  from d join public.doctor_schedules s on s.doctor_id = d.id
  join (select (current_date + x)::date as day, x from generate_series(-:days, 21) x) g on extract(dow from g.day) = s.weekday
  cross join generate_series(0, 19) n
  where random() < case when g.x <= 0 then 0.75 else greatest(0.08, 0.7 - g.x * 0.04) end;
create index on a (id);
insert into public.appointments (id, clinic_id, doctor_id, patient_id, starts_at, ends_at, status, source, fee, created_at, confirmed_at, arrived_at, called_at, finished_at)
  select a.id, a.clinic_id, a.doctor_id, p.id, a.at, a.at + interval '15 minutes', st.s::public.appointment_status,
    (array['web', 'qr', 'instagram', 'facebook', 'agent', 'desk'])[1 + floor(a.r * 6)::int]::public.booking_source, 400,
    a.at - interval '3 days', a.at - interval '2 days',
    case when st.s = 'done' then a.at end, case when st.s = 'done' then a.at end, case when st.s = 'done' then a.at + interval '12 minutes' end
  from a join p on p.clinic_id = a.clinic_id and p.n = a.pn
  cross join lateral (select case when a.at > now() then case when a.r < 0.3 then 'booked' when a.r < 0.93 then 'confirmed' else 'cancelled' end
    when a.r < 0.85 then 'done' when a.r < 0.93 then 'no_show' else 'cancelled' end as s) st;
insert into public.appointment_tokens (appointment_id, clinic_id, token) select id, clinic_id, left(translate(encode(extensions.digest(id::text, 'sha256'), 'base64'), '+/', '-_'), 24) from a;
insert into public.appointment_complaints select id, clinic_id, 'صداع وتعب من كام يوم ومش بينام كويس' from a where r > 0.4;

insert into public.notifications (clinic_id, type, template, appointment_id, recipient, recipient_name, body, dedupe_key, status, created_at, sent_at, expires_at)
  select a.clinic_id, t.type, t.type, a.id, '+2010' || lpad(a.pn::text, 8, '0'), 'مريض', 'أهلًا، بنفكرك بميعادك في العيادة مع الدكتور. أكّد إنك جاي، ولو الميعاد مش مناسب غيّره أو الغيه من الأزرار دي.',
    case t.type when 'reminder_24h' then 'reminder_24h:' || a.id || ':' || extract(epoch from a.at)::bigint else t.type || ':' || a.id end, 'delivered', a.at - t.before, a.at - t.before, a.at
  from a cross join (values ('booking_confirmed', interval '2 days'), ('reminder_24h', interval '1 day')) t(type, before) where a.at - t.before < now();

-- A third of the doctors keep their notes here.
create temp table v on commit drop as select a.* from a join d on d.id = a.doctor_id where d.sort % 3 = 0 and a.at < now() - interval '1 hour' and a.r < 0.85;
insert into public.visits (id, clinic_id, appointment_id, doctor_id, patient_id, started_at, ended_at, transcript, report, report_status, saved_at, follow_up_date)
  select v.visit, v.clinic_id, v.id, v.doctor_id, p.id, v.at, v.at + interval '12 minutes',
    (select jsonb_agg(jsonb_build_object('id', 'load-' || i, 'voice', 'load:' || (1 + i % 2), 'text', 'كلام المريض والدكتور في الكشف رقم ' || i || ' ' || md5(v.id::text || i))) from generate_series(1, 25) i),
    '{"complaint": [{"text": "صداع من أسبوع", "turns": []}], "plan": [{"text": "يقلل الملح", "turns": []}]}', 'saved', v.at + interval '15 minutes',
    case when v.r < 0.35 then v.day + 14 end
  from v join p on p.clinic_id = v.clinic_id and p.n = v.pn;
insert into public.follow_ups (visit_id, clinic_id, doctor_id, patient_id, date, set_at, token)
  select v.visit, v.clinic_id, v.doctor_id, p.id, v.day + 14, v.at, private.new_token() from v join p on p.clinic_id = v.clinic_id and p.n = v.pn where v.r < 0.35;

create temp table o on commit drop as select gen_random_uuid() as id, v.visit, v.clinic_id, v.doctor_id, v.pn, v.at, row_number() over (partition by v.clinic_id order by v.at)::int as code from v where v.r between 0.2 and 0.6;
insert into public.lab_orders (id, clinic_id, visit_id, patient_id, ordering_doctor_id, status, created_at, code, samples, changed_at, ready_at, ready_no)
  select o.id, o.clinic_id, o.visit, p.id, o.doctor_id, case when o.at < now() - interval '2 days' then 'ready' else 'ordered' end, o.at, o.code, 2, o.at, case when o.at < now() - interval '2 days' then o.at + interval '1 day' end, 1
  from o join p on p.clinic_id = o.clinic_id and p.n = o.pn;
insert into public.lab_order_items (clinic_id, order_id, test_id, sample_code, status, price)
  select o.clinic_id, o.id, t.id, o.code || '-' || t.code, case when o.at < now() - interval '2 days' then 'ready' else 'ordered' end::public.lab_item_status, 150
  from o join public.lab_tests t on t.clinic_id = o.clinic_id and t.code in ('T' || (1 + o.code % 20), 'T' || (21 + o.code % 20));
insert into public.lab_results (item_id, clinic_id, "values", approved_at, approved_by, updated_at)
  select i.id, i.clinic_id, '{"items": [{"label": "النتيجة", "value": "5.4", "unit": "mg", "range": "4-6"}]}', o.at + interval '1 day', gen_random_uuid(), o.at from public.lab_order_items i join o on o.id = i.order_id where i.status = 'ready';

insert into public.conversations (clinic_id, channel, external_thread_id, phone, name, mode, unread_count, last_message_at, last_patient_at, created_at, preview, preview_author, is_demo)
  select c.id, 'whatsapp', '+2010' || lpad((c.n * 1000000 + k)::text, 8, '0'), '+2010' || lpad((c.n * 1000000 + k)::text, 8, '0'), 'مريض ' || k, case when k % 40 = 0 then 'human' else 'bot' end,
    case when k % 40 = 0 then 1 else 0 end, now() - make_interval(hours => k * 4), now() - make_interval(hours => k * 4), now() - make_interval(hours => k * 4 + 1), 'شكرًا', 'patient', true
  from c, generate_series(1, 4000) k;
insert into public.messages (clinic_id, conversation_id, direction, author, body, status, created_at, handled)
  select v.clinic_id, v.id, case when i % 2 = 1 then 'in' else 'out' end, case when i % 2 = 1 then 'patient' else 'bot' end, 'عايز أعرف مواعيد الدكتور وسعر الكشف كام لو سمحت', case when i % 2 = 1 then 'received' else 'delivered' end,
    v.last_message_at - make_interval(mins => 10 - i), true
  from public.conversations v join c on c.id = v.clinic_id, generate_series(1, 8) i;
insert into public.waitlist_entries (clinic_id, doctor_id, patient_id, from_date, to_date, status, token, created_at)
  select d.clinic_id, d.id, p.id, current_date + 1, current_date + 7, 'waiting', private.new_token(), now() - interval '1 hour' from d join p on p.clinic_id = d.clinic_id and p.n between d.sort * 10 and d.sort * 10 + 4;
commit;
analyze;
select c.slug, (select count(*) from public.appointments a where a.clinic_id = c.id) as bookings, (select count(*) from public.visits v where v.clinic_id = c.id) as visits,
  (select count(*) from public.notifications n where n.clinic_id = c.id) as messages, (select count(*) from public.lab_orders l where l.clinic_id = c.id) as lab_orders
  from public.clinics c where slug like 'load-%' order by 1;
select pg_size_pretty(pg_database_size(current_database())) as size;
