-- =====================================================================
-- Everwake Travel · 012 · pages anyone may open
--
--   landing_view   a package's web page: words, pictures, the starting price and the dates with seats left
--   landing_lead   somebody left their number there: one customer, one lead, one call to make
--
-- Both take names that are public anyway (the agency's and the package's address) and give back only what
-- the agency chose to show: never a cost, a supplier, another customer or the bank details.
-- =====================================================================
alter table travel.leads add column if not exists package_id uuid references travel.packages on delete set null;
create index if not exists leads_package on travel.leads (package_id) where package_id is not null;
comment on column travel.leads.package_id is 'The package whose web page brought them.';

create or replace function travel.landing_view(p_agency text, p_package text) returns jsonb language sql stable security definer set search_path = travel, public, pg_temp as $$
  select jsonb_build_object('name', k.name, 'name_ar', coalesce(nullif(k.name_ar, ''), k.name), 'type', k.type, 'nights', k.nights, 'summary', k.summary, 'summary_ar', coalesce(nullif(k.summary_ar, ''), k.summary),
      'images', to_jsonb(k.images), 'highlights', to_jsonb(k.highlights), 'inclusions', to_jsonb(k.inclusions), 'exclusions', to_jsonb(k.exclusions), 'itinerary', k.itinerary, 'religious', k.religious, 'landing', k.landing,
      'destination', (select jsonb_build_object('name', d.name, 'name_ar', d.name_ar, 'country', d.country) from travel.destinations d where d.id = k.destination_id),
      -- the lowest price a person pays; only when the agency shows prices on this page
      'from', case when coalesce((k.landing ->> 'show_price')::boolean, true) and k.pricing_mode = 'per_person' then (select min(v::numeric) from jsonb_each_text(k.person_prices) e(s, v) where s in ('quad', 'triple', 'double', 'single')) end,
      'prices', case when coalesce((k.landing ->> 'show_price')::boolean, true) and k.pricing_mode = 'per_person' then k.person_prices end, 'currency', k.currency,
      'departures', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'start', x.start_date, 'end', coalesce(x.end_date, x.start_date + k.nights), 'left', greatest(0, x.seats_total - x.seats_sold)) order by x.start_date), '[]') from travel.departures x where x.package_id = k.id and x.status = 'open' and x.start_date > travel.today(a.id) and x.seats_sold < x.seats_total),
      'agency', jsonb_build_object('name', a.name, 'name_ar', a.name_ar, 'slug', a.slug, 'profile', a.profile - array['bank', 'instapay', 'quick_replies', 'permissions', 'tone']))
    from travel.packages k join travel.agencies a on a.id = k.agency_id
   where a.slug = lower(p_agency) and k.slug = lower(p_package) and k.status = 'published' and coalesce((k.landing ->> 'on')::boolean, false) and a.status in ('live', 'onboarding')
$$;

create or replace function travel.landing_lead(p_agency text, p_package text, p jsonb) returns jsonb language plpgsql security definer set search_path = travel, public, pg_temp as $$
declare a travel.agencies%rowtype; k travel.packages%rowtype; tel text := travel.phone(p ->> 'phone'); nm text := left(btrim(coalesce(p ->> 'name', '')), 120); cu uuid; lid uuid; dep travel.departures%rowtype; people int := least(200, greatest(1, coalesce(travel.as_num(p ->> 'adults')::int, 2)));
begin
  select x.* into a from travel.agencies x where x.slug = lower(p_agency) and x.status in ('live', 'onboarding'); if not found then return '{"ok": false, "reason": "no_such_page"}'; end if;
  select x.* into k from travel.packages x where x.agency_id = a.id and x.slug = lower(p_package) and x.status = 'published' and coalesce((x.landing ->> 'on')::boolean, false); if not found then return '{"ok": false, "reason": "no_such_page"}'; end if;
  if nm = '' then return '{"ok": false, "reason": "name_missing"}'; end if; if tel is null then return '{"ok": false, "reason": "bad_phone"}'; end if;
  select * into dep from travel.departures where id = (nullif(p ->> 'departure_id', ''))::uuid and package_id = k.id;
  select id into cu from travel.customers where agency_id = a.id and phone = tel and merged_into is null order by created_at limit 1;
  if cu is null then select i.customer_id into cu from travel.customer_identities i where i.agency_id = a.id and i.kind = 'phone' and i.value = tel limit 1; end if;
  -- a known customer keeps the name the agency has for them: anyone can type a number here
  if cu is null then
    insert into travel.customers (agency_id, name, phone, lang) values (a.id, nm, tel, case when p ->> 'lang' = 'en' then 'en' else 'ar' end) returning id into cu;
    insert into travel.customer_identities (agency_id, customer_id, kind, value) values (a.id, cu, 'phone', tel) on conflict do nothing;
  end if;
  -- pressing the button twice is still one request
  select id into lid from travel.leads where customer_id = cu and package_id = k.id and created_at > now() - interval '1 day' limit 1;
  if lid is not null then return '{"ok": true, "again": true}'; end if;
  insert into travel.leads (agency_id, customer_id, source, title, trip_type, destination_id, start_date, date_note, nights, adults, notes, created_by, package_id)
  values (a.id, cu, 'landing', k.name, k.type, k.destination_id, dep.start_date, left(coalesce(p ->> 'when', ''), 120), greatest(1, k.nights), people, left(btrim(coalesce(p ->> 'note', '')), 600), 'system', k.id) returning id into lid;
  perform travel.log_event(a.id, 'lead_created', 'customer', k.name, jsonb_build_object('customer_id', cu, 'lead_id', lid, 'source', 'landing'));
  perform travel.add_task(a.id, 'follow_up', 'Contact ' || nm || ' about ' || k.name, 'They left their number on the package page.' || case when btrim(coalesce(p ->> 'note', '')) <> '' then ' ' || left(p ->> 'note', 400) else '' end, jsonb_build_object('customer_id', cu, 'lead_id', lid), now() + interval '2 hours', 'high');
  perform travel.queue_sync(a.id, 'lead', lid);
  return '{"ok": true}';
end $$;
revoke all on function travel.landing_view(text, text), travel.landing_lead(text, text, jsonb) from public;
grant execute on function travel.landing_view(text, text), travel.landing_lead(text, text, jsonb) to travel_app;

-- ---- the website chat ----------------------------------------------------------------------------------------------------------
-- p_visitor is a long random number their browser made and keeps: whoever has it sees that one chat, nothing else
create or replace function travel.chat_view(p_token text, p_visitor text default '', p_after bigint default 0) returns jsonb
language sql stable security definer set search_path = travel, pg_temp as $$
  select jsonb_build_object('channel', ch.id, 'agency_id', a.id, 'agency', jsonb_build_object('name', a.name, 'name_ar', a.name_ar, 'profile', a.profile - array['bank', 'instapay', 'permissions', 'quick_replies', 'tone', 'about']),
      'agent', a.agent_name, 'agent_ar', a.agent_name_ar, 'origins', coalesce(ch.config -> 'allowed_origins', '[]'), 'agent_on', a.agent_enabled and a.status in ('live', 'onboarding'), 'timezone', a.timezone,
      'sells', (select coalesce(jsonb_agg(distinct k.type), '[]') from travel.packages k where k.agency_id = a.id and k.status = 'published'),
      'mode', c.mode, 'person', (select split_part(u.name, ' ', 1) from travel.users u where u.id = c.human_user_id),
      -- the agent is reading or writing: she takes seconds, so two quiet minutes mean something went wrong and the dots stop
      'busy', coalesce(c.mode = 'ai' and (select m.direction = 'in' and not m.answered and m.created_at > now() - interval '2 minutes' from travel.messages m where m.conversation_id = c.id order by m.id desc limit 1), false),
      'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'by', case when x.direction = 'in' then 'me' else x.author end, 'kind', x.kind, 'text', x.text, 'ext', case when x.direction = 'in' then x.external_id end, 'at', x.created_at,
                                                   'file', case when x.direction = 'out' then x.media ->> 'url' end, 'file_name', x.media ->> 'name') order by x.id), '[]')
                     from (select m.* from travel.messages m where m.conversation_id = c.id and m.id > p_after and m.kind <> 'wake' and m.send_error is null order by m.id desc limit 80) x))
    from travel.channels ch join travel.agencies a on a.id = ch.agency_id and a.status <> 'closed'
    left join travel.conversations c on c.channel_id = ch.id and c.thread_key = p_visitor and length(p_visitor) >= 24
   where ch.webhook_token = p_token and ch.kind = 'web' and ch.active
$$;
comment on function travel.chat_view(text, text, bigint) is 'public: /chat/<token>';
revoke all on function travel.chat_view(text, text, bigint) from public;
grant execute on function travel.chat_view(text, text, bigint) to travel_app;

-- ---- a new agency on the platform -------------------------------------------------------------------------------------------
-- opened ready to work: a website chat, the usual passport rule, and the places most agencies in the region sell
create or replace function travel.open_agency(p jsonb) returns uuid
language plpgsql security invoker as $$
declare a uuid; s text := lower(regexp_replace(btrim(coalesce(p ->> 'slug', '')), '[^a-z0-9-]+', '-', 'g'));
begin
  if s !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' then raise exception 'slug'; end if; if btrim(coalesce(p ->> 'name', '')) = '' then raise exception 'name'; end if;
  insert into travel.agencies (slug, name, name_ar, kind, status, base_currency, quote_currency, timezone) values (s, btrim(p ->> 'name'), btrim(coalesce(p ->> 'name_ar', '')), coalesce(nullif(p ->> 'kind', ''), 'general'), 'onboarding', upper(coalesce(nullif(p ->> 'currency', ''), 'USD')), upper(coalesce(nullif(p ->> 'currency', ''), 'USD')), coalesce(nullif(p ->> 'timezone', ''), 'Africa/Cairo')) returning id into a;
  insert into travel.channels (agency_id, kind, provider, name, webhook_token) values (a, 'web', 'web', 'Website chat', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
  insert into travel.doc_requirements (agency_id, trip_type, doc_kind, applies_to, note, days_before) values (a, null, 'passport', 'all', 'Valid at least 6 months after the return date', 21);
  if p ->> 'kind' = 'umrah' then insert into travel.doc_requirements (agency_id, trip_type, doc_kind, applies_to, note, days_before) values (a, 'umrah', 'photo', 'all', 'White background, 4 × 6 cm', 30), (a, 'hajj', 'photo', 'all', 'White background, 4 × 6 cm', 60), (a, 'hajj', 'vaccination', 'all', 'Meningitis certificate', 60); end if;
  insert into travel.destinations (agency_id, name, name_ar, country, kind, airport_codes) select a, x.n, x.r, x.c, 'city', x.k from (values ('Makkah', 'مكة المكرمة', 'SA', '{JED}'::text[]), ('Madinah', 'المدينة المنورة', 'SA', '{MED}'), ('Istanbul', 'إسطنبول', 'TR', '{IST,SAW}'), ('Antalya', 'أنطاليا', 'TR', '{AYT}'), ('Dubai', 'دبي', 'AE', '{DXB,DWC}'), ('Sharm El Sheikh', 'شرم الشيخ', 'EG', '{SSH}'), ('Hurghada', 'الغردقة', 'EG', '{HRG}'), ('Cairo', 'القاهرة', 'EG', '{CAI,SPX}')) x(n, r, c, k);
  return a;
end $$;
revoke execute on function travel.open_agency(jsonb) from public;
do $$ begin if exists (select 1 from pg_roles where rolname = 'travel_app') then revoke execute on function travel.open_agency(jsonb) from travel_app; end if; end $$;

-- the language a page opened by a link is written in: the customer's own, unless they switch it on the page
create or replace function travel.public_lang(p_kind text, p_token text) returns text
language sql stable security definer set search_path = travel, pg_temp as $$
  select case p_kind
    when 'q' then (select q.lang from travel.quotes q where q.token = p_token)
    when 't' then (select c.lang from travel.bookings b join travel.customers c on c.id = b.customer_id where b.token = p_token)
    when 'u' then (select c.lang from travel.bookings b join travel.customers c on c.id = b.customer_id where b.token = p_token)
    when 'i' then (select c.lang from travel.invoices i join travel.bookings b on b.id = i.booking_id join travel.customers c on c.id = b.customer_id where i.token = p_token)
    when 'p' then (select nullif(k.landing ->> 'lang', '') from travel.packages k join travel.agencies a on a.id = k.agency_id where a.slug = split_part(lower(p_token), '/', 1) and k.slug = split_part(lower(p_token), '/', 2))
    -- a supplier abroad reads English; one in an Arab country reads Arabic
    when 'c' then (select case when s.country ~* '^(eg|sa|ae|jo|kw|qa|bh|om|lb|ma|tn|dz|iq|egypt|saudi|uae|united arab|jordan|kuwait|qatar|bahrain|oman|lebanon|morocco|tunisia)' then 'ar' else 'en' end from travel.supplier_requests r join travel.suppliers s on s.id = r.supplier_id where r.token = p_token)
    when 'sp' then (select case when s.country ~* '^(eg|sa|ae|jo|kw|qa|bh|om|lb|ma|tn|dz|iq|egypt|saudi|uae|united arab|jordan|kuwait|qatar|bahrain|oman|lebanon|morocco|tunisia)' then 'ar' else 'en' end from travel.suppliers s where s.portal_token = p_token) end
$$;
comment on function travel.public_lang(text, text) is 'public: the language of a page opened by its link';

create or replace function travel.invoice_view(p_token text) returns jsonb
language sql stable security definer set search_path = travel, pg_temp as $$
  select jsonb_build_object('number', i.number, 'issued_on', i.issued_on, 'due_on', i.due_on, 'currency', i.currency, 'total', i.total, 'lines', i.lines, 'bill_to', i.bill_to, 'status', i.status, 'booking', b.number, 'title', b.title, 'start_date', b.start_date, 'end_date', b.end_date,
      'money', travel.booking_money(b.id) - array['cost', 'profit', 'supplier_paid', 'supplier_owed'],
      'paid', (select coalesce(jsonb_agg(jsonb_build_object('on', y.paid_at::date, 'method', y.method, 'amount', y.amount_booking, 'refund', y.direction = 'refund') order by y.paid_at), '[]') from travel.payments y where y.booking_id = b.id and y.status = 'received' and y.direction in ('in', 'refund')),
      'agency', jsonb_build_object('name', a.name, 'name_ar', a.name_ar, 'profile', a.profile - array['permissions', 'quick_replies', 'tone', 'about']))
    from travel.invoices i join travel.bookings b on b.id = i.booking_id join travel.agencies a on a.id = i.agency_id where i.token = p_token
$$;
comment on function travel.invoice_view(text) is 'public: /i/<token>';
