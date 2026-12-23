-- =====================================================================
-- Everwake Travel · 007 · what n8n calls
--
--   intake            a message from any channel → customer, conversation, who answers it
--   media_understood  what a voice note said, what a picture showed
--   claim_turn, still_newest   three quick messages get one reply
--   turn_context      everything the agent reads before it answers
--   agent_tool        every tool the agent has, behind one door, for this conversation only
--   log_reply         what was sent, which tools ran, what it cost
--   outbox_claim/done messages from people and from the system
--   clock             once a minute: follow-ups, reminders, expiries, trip days, campaigns
-- =====================================================================

-- what the agent showed in this chat, under a short name it can point at ("H1", "F2"): the exact thing that
-- was priced, so an offer is never built from an id or a price the model wrote down
create table if not exists travel.agent_refs (
  conversation_id uuid not null references travel.conversations (id) on delete cascade,
  ref        text not null,
  agency_id  uuid not null references travel.agencies (id) on delete cascade,
  spec       jsonb not null,
  label      text not null,
  price      numeric(12,2),
  currency   text,
  created_at timestamptz not null default now(),
  primary key (conversation_id, ref)
);
-- what the clock has already done, once each
create table if not exists travel.clock_log (key text primary key, at timestamptz not null default now());
create or replace function travel.once(p_key text) returns boolean language plpgsql as $$
begin insert into travel.clock_log (key) values (p_key) on conflict do nothing; return found; end $$;

-- ---- who is writing ---------------------------------------------------------------------------------------
create or replace function travel.merge_customers(p_keep uuid, p_merge uuid) returns boolean
language plpgsql as $$
declare k travel.customers%rowtype; m travel.customers%rowtype; r record;
begin
  select * into k from travel.customers where id = p_keep for update; select * into m from travel.customers where id = p_merge for update;
  if k.id is null or m.id is null or k.id = m.id or k.agency_id <> m.agency_id then return false; end if;
  update travel.customer_identities set customer_id = k.id where customer_id = m.id;
  update travel.conversations set customer_id = k.id where customer_id = m.id;
  update travel.leads set customer_id = k.id where customer_id = m.id;
  update travel.quotes set customer_id = k.id where customer_id = m.id;
  update travel.bookings set customer_id = k.id where customer_id = m.id;
  update travel.payments set customer_id = k.id where customer_id = m.id;
  update travel.documents set customer_id = k.id where customer_id = m.id;
  update travel.special_requests set customer_id = k.id where customer_id = m.id;
  update travel.customer_notes set customer_id = k.id where customer_id = m.id;
  update travel.events set customer_id = k.id where customer_id = m.id;
  update travel.tasks set customer_id = k.id where customer_id = m.id;
  -- a fact the customer stated or staff confirmed wins over one the AI inferred
  for r in select * from travel.customer_facts where customer_id = m.id loop
    insert into travel.customer_facts (agency_id, customer_id, key, value, source, confidence, set_by, updated_at) values (r.agency_id, k.id, r.key, r.value, r.source, r.confidence, r.set_by, r.updated_at)
    on conflict (customer_id, key) do update set value = excluded.value, source = excluded.source, confidence = excluded.confidence, updated_at = excluded.updated_at
     where array_position('{confirmed,stated,imported,inferred}', excluded.source) < array_position('{confirmed,stated,imported,inferred}', travel.customer_facts.source);
  end loop;
  update travel.customers set name = coalesce(nullif(k.name, ''), m.name), phone = coalesce(k.phone, m.phone), email = coalesce(k.email, m.email), nationality = coalesce(k.nationality, m.nationality),
         tags = array(select distinct unnest(k.tags || m.tags)), opted_out = k.opted_out or m.opted_out, kind = case when 'vip' in (k.kind, m.kind) then 'vip' when 'customer' in (k.kind, m.kind) then 'customer' else k.kind end,
         first_seen_at = least(k.first_seen_at, m.first_seen_at), last_seen_at = greatest(k.last_seen_at, m.last_seen_at) where id = k.id;
  update travel.customers set merged_into = k.id, phone = null, email = null where id = m.id;
  update travel.merge_suggestions set status = 'merged' where (keep_id, merge_id) in ((k.id, m.id), (m.id, k.id));
  return true;
end $$;
-- the same person on another channel: at once when the agency allows it, otherwise suggested to staff
create or replace function travel.same_person(p_agency uuid, p_a uuid, p_b uuid, p_reason text) returns uuid
language plpgsql as $$
declare a travel.customers%rowtype; b travel.customers%rowtype;
begin
  if p_a = p_b then return p_a; end if;
  select * into a from travel.customers where id = p_a; select * into b from travel.customers where id = p_b;
  if b.first_seen_at < a.first_seen_at then select * into b from travel.customers where id = p_a; select * into a from travel.customers where id = p_b; end if;
  if (select auto_merge_identities from travel.agencies where id = p_agency) then perform travel.merge_customers(a.id, b.id); return a.id; end if;
  insert into travel.merge_suggestions (agency_id, keep_id, merge_id, reason) values (p_agency, a.id, b.id, p_reason) on conflict do nothing;
  return p_a;
end $$;

-- a phone number as WhatsApp writes it (Egyptian numbers without the country code included)
create or replace function travel.phone(p text) returns text language sql immutable as $$
  select case when d ~ '^00' then nullif(substr(d, 3), '') when d ~ '^01[0125]\d{8}$' then '2' || d when length(d) between 8 and 15 then d end
    from (select regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '\D', '', 'g') as d) x $$;

-- p: {provider, token, external_key, identities: [{"kind", "value"}], thread_key, reply_to, name, text, kind, external_id, from_me, lang, about}
create or replace function travel.intake(p jsonb) returns jsonb
language plpgsql as $$
declare
  ch travel.channels%rowtype; ag travel.agencies%rowtype; cu uuid; other uuid; typed uuid; c travel.conversations%rowtype; x jsonb; mid bigint; txt text := left(coalesce(p ->> 'text', ''), 8000); route text; v text; nm text := left(btrim(coalesce(p ->> 'name', '')), 120);
  mine boolean := coalesce((p ->> 'from_me')::boolean, false); pf jsonb; tel text; newc boolean := false; typed_elsewhere boolean := false;
begin
  if coalesce(p ->> 'token', '') = '' then return '{"route": "bad_token"}'; end if;
  select * into ch from travel.channels where webhook_token = p ->> 'token' and active;
  if not found or (ch.external_key <> '' and coalesce(p ->> 'external_key', '') <> '' and ch.external_key <> p ->> 'external_key') then return '{"route": "bad_token"}'; end if;
  -- the website chat's token is on the agency's own page for anyone to read: it must not pass for a WhatsApp message
  if p ->> 'provider' <> 'wake' and p ->> 'provider' <> (case ch.provider when 'smtp' then 'email' else ch.provider end) then return '{"route": "bad_token"}'; end if;
  select * into ag from travel.agencies where id = ch.agency_id;
  select jsonb_build_object('dashboard_url', dashboard_url, 'n8n_url', n8n_url, 'engine_secret', engine_secret) into pf from travel.platform;

  -- the team answered the agent's question: she takes the chat up again
  if p ->> 'provider' = 'wake' then
    select * into c from travel.conversations where id = (p ->> 'conversation_id')::uuid and agency_id = ag.id and channel_id = ch.id;
    if not found or c.mode <> 'ai' or not exists (select 1 from travel.team_questions where conversation_id = c.id and answer is not null and not told_customer) then return '{"route": "nothing_to_say"}'; end if;
    insert into travel.messages (agency_id, conversation_id, direction, author, kind, text) values (ag.id, c.id, 'in', 'system', 'wake', '[the team answered: see TEAM ANSWERS in NOW, and tell the customer]') returning id into mid;
    return jsonb_build_object('route', 'agent', 'agency_id', ag.id, 'conversation_id', c.id, 'customer_id', c.customer_id, 'message_id', mid, 'reply_to', c.reply_to, 'channel', jsonb_build_object('id', ch.id, 'kind', ch.kind, 'provider', ch.provider, 'config', ch.config), 'platform', pf);
  end if;

  if coalesce(p ->> 'thread_key', '') = '' then return '{"route": "no_sender"}'; end if;
  -- the customer: by any identity we know, then by the phone or email on file (an imported customer)
  for x in select * from jsonb_array_elements(coalesce(p -> 'identities', '[]')) loop
    v := case when x ->> 'kind' = 'phone' then travel.phone(x ->> 'value') when x ->> 'kind' = 'email' then lower(btrim(x ->> 'value')) else x ->> 'value' end;
    continue when coalesce(v, '') = '';
    if x ->> 'kind' = 'phone' then tel := v; end if;
    select customer_id into other from travel.customer_identities where agency_id = ag.id and kind = x ->> 'kind' and value = v;
    if other is null and x ->> 'kind' in ('phone', 'email') then
      -- on file from an import, a form or staff: theirs. Typed by somebody in another chat: only a hint, so staff decide
      select k.id, exists (select 1 from travel.conversations z join travel.channels h on h.id = z.channel_id where z.customer_id = k.id and h.kind <> case x ->> 'kind' when 'phone' then 'whatsapp' else 'email' end) into other, typed_elsewhere
        from travel.customers k where k.agency_id = ag.id and k.merged_into is null and (case x ->> 'kind' when 'phone' then k.phone when 'email' then k.email end) = v order by 2, k.first_seen_at limit 1;
      if typed_elsewhere then typed := other; other := null; end if;
    end if;
    if other is not null then cu := case when cu is null then other else travel.same_person(ag.id, cu, other, 'the same person wrote with both') end; end if;
    other := null;
  end loop;
  if cu is null then
    insert into travel.customers (agency_id, name, phone, lang, preferred_channel) values (ag.id, case when mine then '' else nm end, tel, case when coalesce(p ->> 'lang', '') = 'en' or (txt ~ '[a-zA-Z]{3}' and txt !~ '[\u0621-\u064A]') then 'en' else 'ar' end, ch.kind) returning id into cu;
    newc := true;
  else
    update travel.customers set last_seen_at = case when mine then last_seen_at else now() end, name = case when name = '' and not mine then nm else name end, phone = coalesce(phone, tel) where id = cu;
  end if;
  for x in select * from jsonb_array_elements(coalesce(p -> 'identities', '[]')) loop
    v := case when x ->> 'kind' = 'phone' then travel.phone(x ->> 'value') when x ->> 'kind' = 'email' then lower(btrim(x ->> 'value')) else x ->> 'value' end;
    if coalesce(v, '') <> '' then insert into travel.customer_identities (agency_id, customer_id, kind, value) values (ag.id, cu, x ->> 'kind', v) on conflict do nothing; end if;
  end loop;

  if typed is not null and typed <> cu then insert into travel.merge_suggestions (agency_id, keep_id, merge_id, reason) values (ag.id, typed, cu, 'gave the same phone number') on conflict do nothing; end if;

  insert into travel.conversations (agency_id, customer_id, channel_id, thread_key, reply_to) values (ag.id, cu, ch.id, p ->> 'thread_key', coalesce(p ->> 'reply_to', p ->> 'thread_key'))
  on conflict (channel_id, thread_key) do update set reply_to = coalesce(nullif(excluded.reply_to, ''), conversations.reply_to), customer_id = excluded.customer_id returning * into c;

  -- typed on the agency's own phone: logged as the team, and the chat is theirs now (unless it is our own message coming back)
  if mine then
    if exists (select 1 from travel.messages m where m.conversation_id = c.id and m.direction = 'out' and (m.external_id = p ->> 'external_id' or (m.created_at > now() - interval '2 minutes' and travel.norm(m.text) = travel.norm(txt))))
       or exists (select 1 from travel.outbox o where o.conversation_id = c.id and o.status in ('sending', 'sent') and o.created_at > now() - interval '10 minutes' and (o.external_id = p ->> 'external_id' or travel.norm(o.body) = travel.norm(txt))) then return '{"route": "own_echo"}'; end if;
    insert into travel.messages (agency_id, conversation_id, direction, author, kind, text, external_id, answered) values (ag.id, c.id, 'out', 'staff', coalesce(p ->> 'kind', 'text'), txt, p ->> 'external_id', true) on conflict do nothing;
    update travel.conversations set mode = 'human', human_since = now(), last_outbound_at = now(), attention = null where id = c.id;
    update travel.messages set answered = true where conversation_id = c.id and direction = 'in' and not answered;
    return jsonb_build_object('route', 'from_me', 'conversation_id', c.id);
  end if;

  insert into travel.messages (agency_id, conversation_id, direction, author, kind, text, external_id, meta) values (ag.id, c.id, 'in', 'customer', coalesce(p ->> 'kind', 'text'), txt, p ->> 'external_id', case when p ->> 'about' is not null then jsonb_build_object('about', p ->> 'about') end)
  on conflict do nothing returning id into mid;
  if mid is null then return '{"route": "duplicate"}'; end if;
  -- a person took the chat and then went quiet: the agent takes it back
  if c.mode = 'human' and ag.takeover_idle_minutes > 0 and greatest(c.human_since, coalesce(c.last_outbound_at, c.human_since)) < now() - make_interval(mins => ag.takeover_idle_minutes) then
    update travel.conversations set mode = 'ai', human_user_id = null, human_since = null where id = c.id returning * into c;
  end if;
  update travel.conversations set last_inbound_at = now(), status = 'open', follow_ups_sent = 0, signals = array_remove(signals, 'gone_quiet') where id = c.id;
  update travel.campaign_recipients set replied_at = now() where customer_id = cu and replied_at is null and campaign_id in (select id from travel.campaigns where sent_at > now() - interval '14 days');
  if newc or not exists (select 1 from travel.messages where conversation_id = c.id and id < mid and created_at > now() - interval '12 hours') then
    perform travel.log_event(ag.id, 'message_in', 'customer', coalesce(nullif(nm, ''), tel, 'New customer') || ' · ' || left(txt, 140), jsonb_build_object('customer_id', cu, 'conversation_id', c.id, 'channel', ch.kind, 'new', newc));
  end if;
  -- "stop": no more follow-ups or campaigns
  if travel.norm(txt) in ('stop', 'unsubscribe', 'الغاء الاشتراك', 'ايقاف الرسايل', 'ايقاف الرسائل') then update travel.customers set opted_out = true where id = cu; end if;

  route := case when (select kind from travel.customers where id = cu) = 'blocked' then 'blocked'
                -- nobody types sixty messages in an hour: a loop, or somebody spending the agency's money
                when (select count(*) from travel.messages where conversation_id = c.id and direction = 'in' and created_at > now() - interval '1 hour') > 60 then 'too_many'
                when ag.status = 'closed' then 'closed' when c.mode = 'human' then 'human' when not ag.agent_enabled or ag.status = 'paused' then 'agent_off'
                when ag.status = 'onboarding' and ch.kind <> 'web' and not coalesce(tel, p ->> 'thread_key') = any (array(select travel.phone(t) from unnest(ch.test_numbers) t)) then 'not_live' else 'agent' end;
  if route in ('human', 'agent_off') then perform travel.notify_team(ag.id, 'message', coalesce(nullif(nm, ''), tel, '') || ': ' || left(txt, 120), '/inbox/' || c.id, case when route = 'human' then coalesce(c.human_user_id, c.assigned_to) end); end if;
  return jsonb_build_object('route', route, 'agency_id', ag.id, 'conversation_id', c.id, 'customer_id', cu, 'message_id', mid, 'reply_to', c.reply_to, 'channel', jsonb_build_object('id', ch.id, 'kind', ch.kind, 'provider', ch.provider, 'config', ch.config), 'platform', pf);
end $$;

-- one webhook can carry several messages: all are saved, the last one for the agent is answered.
-- ids: each message's own id here, by the provider's id (a photo is understood by its own row)
create or replace function travel.intake_all(p jsonb) returns jsonb
language plpgsql as $$
declare x jsonb; r jsonb; best jsonb; ids jsonb := '{}';
begin
  for x in select * from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else jsonb_build_array(p) end) loop
    r := travel.intake(x);
    if r ? 'message_id' and x ->> 'external_id' is not null then ids := ids || jsonb_build_object(x ->> 'external_id', r -> 'message_id'); end if;
    if best is null or r ->> 'route' = 'agent' or best ->> 'route' <> 'agent' then best := r; end if;
  end loop;
  return coalesce(best, '{"route": "no_sender"}') || jsonb_build_object('ids', ids);
end $$;

create or replace function travel.media_understood(p_message bigint, p_text text, p_media jsonb default null) returns void
language sql as $$ update travel.messages set text = coalesce(nullif(p_text, ''), text), media = coalesce(p_media, media) where id = p_message $$;

create or replace function travel.claim_turn(p_conv uuid, p_message bigint) returns jsonb
language plpgsql as $$
declare newest bigint; m text;
begin
  select mode into m from travel.conversations where id = p_conv for update;
  select max(id) into newest from travel.messages where conversation_id = p_conv and direction = 'in';
  if newest is distinct from p_message or m <> 'ai' then return '{"go": false}'; end if;
  update travel.conversations set turn_message_id = p_message where id = p_conv;
  return '{"go": true}';
end $$;
create or replace function travel.still_newest(p_conv uuid, p_message bigint) returns jsonb
language sql stable as $$
  select jsonb_build_object('go', c.mode = 'ai' and not exists (select 1 from travel.messages m where m.conversation_id = p_conv and m.direction = 'in' and m.id > p_message)) from travel.conversations c where c.id = p_conv $$;

-- ---- what the agent reads -------------------------------------------------------------------------------------
create or replace function travel.lead_missing(l travel.leads) returns text[] language sql immutable as $$
  select array_remove(array[case when l.destination = '' then 'destination' end, case when l.start_date is null then 'travel date' end, case when l.nights is null then 'number of nights' end,
    case when l.adults is null then 'how many travelers (adults and children)' end, case when l.children_unknown > 0 then 'the children''s ages' end, case when l.budget is null then 'approximate budget' end], null) $$;

create or replace function travel.quote_line(q travel.quotes) returns jsonb language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('offer', q.number, 'version', case when q.version > 1 then q.version end, 'title', q.title, 'status', case when q.valid_until < now() and q.status in ('draft', 'sent', 'viewed') then 'expired' else q.status end, 'total', q.total, 'currency', q.currency,
    'before_discount', case when q.discount > 0 then q.list_price end, 'deposit', q.deposit, 'dates', q.start_date || ' → ' || q.end_date, 'valid_until', to_char(q.valid_until at time zone (select timezone from travel.agencies where id = q.agency_id), 'YYYY-MM-DD HH24:MI'), 'to_confirm', case when q.to_confirm then true end, 'link', travel.link('/q/' || q.token),
    'opened_by_customer', case when q.viewed_at is not null then true end,
    'lines', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('what', i.title, 'dates', i.start_date || case when i.end_date > i.start_date then ' → ' || i.end_date else '' end, 'price', i.price, 'optional', case when i.optional then true end)) order by i.position) from travel.quote_items i where i.quote_id = q.id))) $$;

create or replace function travel.turn_context(p_conv uuid, p_message bigint) returns jsonb
language plpgsql stable as $$
declare c travel.conversations%rowtype; ag travel.agencies%rowtype; cu travel.customers%rowtype; l travel.leads%rowtype; ch travel.channels%rowtype; tz text; last_out bigint;
begin
  select * into c from travel.conversations where id = p_conv; select * into ag from travel.agencies where id = c.agency_id; select * into cu from travel.customers where id = c.customer_id; select * into ch from travel.channels where id = c.channel_id;
  select * into l from travel.leads where id = c.lead_id; tz := ag.timezone;
  return jsonb_build_object(
    'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'kind', ag.kind, 'agent_name', ag.agent_name, 'agent_name_ar', ag.agent_name_ar, 'languages', to_jsonb(ag.agent_languages), 'currency', ag.quote_currency, 'currencies', (select jsonb_agg(x) from (select ag.base_currency as x union select currency from travel.fx_rates where agency_id = ag.id) y),
      'about', ag.profile ->> 'about', 'tone', ag.profile ->> 'tone', 'phone', ag.profile ->> 'phone', 'address', ag.profile ->> 'address', 'website', ag.profile ->> 'website', 'hours', ag.profile ->> 'hours', 'emergency_phone', ag.profile ->> 'emergency_phone', 'license', ag.profile ->> 'license',
      'deposit_pct', ag.deposit_pct, 'confirm_requires', ag.confirm_requires, 'quote_valid_hours', ag.quote_valid_hours,
      'places', (select jsonb_agg(d.name || case when d.name_ar <> '' then ' (' || d.name_ar || ')' else '' end order by d.name) from travel.destinations d where d.agency_id = ag.id and d.active and (exists (select 1 from travel.products p where p.destination_id = d.id and p.kind = 'hotel' and p.active) or exists (select 1 from travel.packages k where k.destination_id = d.id and k.status = 'published'))),
      'package_types', (select jsonb_agg(distinct type) from travel.packages where agency_id = ag.id and status = 'published'),
      'services', (select jsonb_agg(distinct kind) from travel.products where agency_id = ag.id and active)),
    'channel', ch.kind, 'now', to_char(now() at time zone tz, 'YYYY-MM-DD HH24:MI'), 'weekday', trim(to_char(now() at time zone tz, 'Day')),
    'customer', jsonb_strip_nulls(jsonb_build_object('name', case when cu.name_given then nullif(cu.name, '') end, 'display_name', case when not cu.name_given then nullif(cu.name, '') end, 'phone_known', cu.phone is not null, 'email', cu.email, 'nationality', cu.nationality, 'kind', cu.kind,
      'facts', (select jsonb_agg(f.key || ': ' || f.value || case f.source when 'inferred' then ' (our guess — do not state it as fact)' else '' end order by f.updated_at desc) from (select * from travel.customer_facts where customer_id = cu.id order by updated_at desc limit 15) f),
      'past_trips', (select jsonb_agg(b.title || ' (' || to_char(b.start_date, 'Mon YYYY') || case when b.rating is not null then ', rated ' || b.rating || '/5' else '' end || ')' order by b.start_date desc) from travel.bookings b where b.customer_id = cu.id and b.status = 'completed'))),
    'trip', case when l.id is not null and l.stage not in ('won', 'lost') then jsonb_strip_nulls(jsonb_build_object('type', l.trip_type, 'destination', nullif(l.destination, ''), 'origin', nullif(l.origin, ''), 'start_date', l.start_date, 'date_note', nullif(l.date_note, ''), 'nights', l.nights, 'adults', l.adults, 'child_ages', nullif(to_jsonb(l.child_ages), '[]'),
      'rooms', l.rooms, 'budget', l.budget, 'budget_currency', l.budget_currency, 'budget_scope', l.budget_scope, 'meal_plan', l.meal_plan, 'min_stars', l.hotel_stars, 'needs', nullif(to_jsonb(l.needs), '[]'), 'occasion', l.occasion, 'notes', nullif(l.notes, ''), 'still_unknown', to_jsonb(travel.lead_missing(l)))) end,
    'refs', (select jsonb_agg(r.ref || ' = ' || r.label order by r.created_at, r.ref) from (select * from travel.agent_refs where conversation_id = p_conv and created_at > now() - interval '3 days' order by created_at desc, ref limit 14) r),
    'offers', (select jsonb_agg(travel.quote_line(q)) from (select * from travel.quotes where customer_id = cu.id and status in ('draft', 'sent', 'viewed', 'expired') and created_at > now() - interval '45 days' order by created_at desc limit 3) q),
    'bookings', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('booking', b.number, 'title', b.title, 'status', b.status, 'dates', b.start_date || ' → ' || b.end_date, 'money', travel.booking_money(b.id) - array['cost', 'profit', 'supplier_paid', 'supplier_owed'], 'trip_page', travel.link('/t/' || b.token),
        'services', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('what', i.title, 'when', i.start_date || case when i.end_date > i.start_date then ' → ' || i.end_date else '' end, 'details', nullif(i.details, ''), 'status', i.status, 'reference', case when i.status = 'confirmed' then nullif(i.confirmation_ref, '') end, 'driver', nullif(i.driver, ''), 'pickup', nullif(i.pickup, ''), 'address', p.attributes ->> 'address')) order by i.start_date, i.position)
                       from travel.booking_items i left join travel.products p on p.id = i.product_id where i.booking_id = b.id and i.status <> 'cancelled'),
        'itinerary', case when b.start_date <= (now() at time zone tz)::date + 14 then nullif(b.itinerary, '[]') end, 'emergency', nullif(b.emergency_contact, ''), 'documents_missing', (select nullif(jsonb_agg((x ->> 'kind') || ' — ' || (x ->> 'traveler')), '[]') from jsonb_array_elements(travel.doc_checklist(b.id) -> 'items') x where x ->> 'status' in ('missing', 'rejected')),
        'special_requests', (select jsonb_agg(s.request || ' (' || case s.status when 'new' then 'noted, not confirmed' when 'asked' then 'asked the supplier, no answer yet' else s.status end || case when s.answer <> '' then ': ' || s.answer else '' end || ')') from travel.special_requests s where s.booking_id = b.id))) order by b.start_date)
        from travel.bookings b where b.customer_id = cu.id and b.status not in ('cancelled', 'completed') and b.end_date >= (now() at time zone tz)::date - 1),
    'payment_methods', case when exists (select 1 from travel.bookings b where b.customer_id = cu.id and b.status not in ('cancelled', 'completed')) then jsonb_strip_nulls(jsonb_build_object('bank', ag.profile -> 'bank', 'instapay', ag.profile -> 'instapay', 'office', ag.profile ->> 'address', 'card', 'on the trip page')) end,
    'special_noted', (select jsonb_agg(s.request || ' (noted, not confirmed)') from travel.special_requests s where s.customer_id = cu.id and s.booking_id is null and s.created_at > now() - interval '60 days'),
    'team', jsonb_build_object('answers', (select jsonb_agg(jsonb_build_object('question', question, 'answer', answer)) from travel.team_questions where conversation_id = p_conv and answer is not null and not told_customer),
                               'waiting', (select jsonb_agg(question) from travel.team_questions where conversation_id = p_conv and answer is null), 'handed_over', c.attention),
    'history', (select jsonb_agg(jsonb_build_object('at', to_char(m.created_at at time zone tz, 'MM-DD HH24:MI'), 'who', m.author, 'text', case when m.author = 'customer' then left(m.text, 2500) else left(m.text, 1500) end || coalesce(' (about: ' || (m.meta ->> 'about') || ')', ''), 'new', m.direction = 'in' and not m.answered) order by m.id)
                  from (select * from travel.messages where conversation_id = p_conv and id <= greatest(p_message, 0) + 0 order by id desc limit 28) m));
end $$;

-- ---- the agent's tools ------------------------------------------------------------------------------------------------
create or replace function travel.add_ref(p_conv uuid, p_agency uuid, p_prefix text, p_spec jsonb, p_label text, p_price numeric, p_currency text) returns text
language plpgsql as $$
declare r text;
begin
  -- the same thing found again keeps its name
  select ref into r from travel.agent_refs where conversation_id = p_conv and spec = p_spec limit 1;
  if r is null then
    select p_prefix || (coalesce(max(substr(ref, 2)::int), 0) + 1) into r from travel.agent_refs where conversation_id = p_conv and ref like p_prefix || '%';
    insert into travel.agent_refs (conversation_id, ref, agency_id, spec, label, price, currency) values (p_conv, r, p_agency, p_spec, p_label, p_price, p_currency);
  else update travel.agent_refs set price = p_price, currency = p_currency, label = p_label, created_at = now() where conversation_id = p_conv and ref = r; end if;
  return r;
end $$;

-- the trip being talked about: the open one, or a new one
create or replace function travel.open_lead(p_conv uuid, p_new boolean default false) returns uuid
language plpgsql as $$
declare c travel.conversations%rowtype; l travel.leads%rowtype; lid uuid;
begin
  select * into c from travel.conversations where id = p_conv for update;
  select * into l from travel.leads where id = c.lead_id;
  if l.id is not null and l.stage not in ('won', 'lost') and not p_new then return l.id; end if;
  if not p_new then select id into lid from travel.leads where customer_id = c.customer_id and stage not in ('won', 'lost') and updated_at > now() - interval '45 days' order by updated_at desc limit 1; end if;
  if lid is null then
    insert into travel.leads (agency_id, customer_id, conversation_id, source, stage, assigned_to)
    values (c.agency_id, c.customer_id, c.id, (select kind from travel.channels where id = c.channel_id), 'new', coalesce(c.assigned_to, travel.pick_assignee(c.agency_id, '{sales,manager,owner}'))) returning id into lid;
    perform travel.log_event(c.agency_id, 'lead_created', 'agent', coalesce(nullif((select name from travel.customers where id = c.customer_id), ''), 'New customer'), jsonb_build_object('customer_id', c.customer_id, 'conversation_id', c.id, 'lead_id', lid));
    perform travel.queue_sync(c.agency_id, 'lead', lid);
  end if;
  update travel.conversations set lead_id = lid where id = p_conv;
  return lid;
end $$;

-- how close they are to booking: from what they did, by arithmetic
create or replace function travel.score_lead(p_lead uuid) returns int
language plpgsql as $$
declare l travel.leads%rowtype; s int := 10; why text[] := '{}'; q record; c travel.conversations%rowtype; known int;
begin
  select * into l from travel.leads where id = p_lead; if not found or l.stage in ('won', 'lost') then return coalesce(l.score, 0); end if;
  select * into c from travel.conversations where id = l.conversation_id;
  known := 6 - cardinality(travel.lead_missing(l)) - case when l.children_unknown > 0 then 0 else 1 end; s := s + known * 6; if known >= 4 then why := why || 'clear_request'::text; end if;
  select count(*) as n, max(views) as views, bool_or(viewed_at is not null) as seen into q from travel.quotes where lead_id = l.id;
  if q.n > 0 then s := s + 10; why := why || 'has_offer'::text; end if;
  if q.seen then s := s + 10; why := why || 'opened_offer'::text; end if;
  if coalesce(q.views, 0) >= 3 then s := s + 10; why := why || 'came_back_to_offer'::text; end if;
  if 'ready_to_book' = any (c.signals) then s := s + 20; why := why || 'ready_to_book'::text; end if;
  if exists (select 1 from travel.bookings where customer_id = l.customer_id and status = 'completed') then s := s + 10; why := why || 'returning_customer'::text; end if;
  if l.start_date is not null and l.start_date - current_date between 0 and 45 then s := s + 6; why := why || 'travels_soon'::text; end if;
  if 'comparing' = any (c.signals) then s := s - 5; why := why || 'comparing'::text; end if;
  if 'unhappy' = any (c.signals) then s := s - 15; why := why || 'unhappy'::text; end if;
  if c.last_inbound_at < now() - interval '3 days' then s := s - 15; why := why || 'quiet_3_days'::text; end if;
  if c.last_inbound_at < now() - interval '10 days' then s := s - 20; end if;
  s := greatest(0, least(100, s));
  update travel.leads set score = s, score_reasons = why where id = p_lead; return s;
end $$;

create or replace function travel.tool_update_trip(c travel.conversations, a jsonb) returns jsonb
language plpgsql as $$
declare lid uuid; l travel.leads%rowtype; f jsonb; n text; em text; ph text; other uuid; sig text[];
begin
  n := nullif(btrim(a ->> 'customer_name'), ''); em := lower(nullif(btrim(a ->> 'email'), '')); ph := travel.phone(a ->> 'phone');
  update travel.customers set name = coalesce(n, name), name_given = name_given or n is not null, email = case when em ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then em else email end, phone = coalesce(phone, ph), nationality = coalesce(nullif(btrim(a ->> 'nationality'), ''), nationality), lang = case when a ->> 'language' in ('ar', 'en') then a ->> 'language' else lang end where id = c.customer_id;
  if ph is not null then
    select customer_id into other from travel.customer_identities where agency_id = c.agency_id and kind = 'phone' and value = ph and customer_id <> c.customer_id;
    if other is null then select id into other from travel.customers where agency_id = c.agency_id and phone = ph and id <> c.customer_id and merged_into is null limit 1; end if;
    -- a number somebody typed is a hint, not proof: always left to staff
    if other is not null then insert into travel.merge_suggestions (agency_id, keep_id, merge_id, reason) values (c.agency_id, other, c.customer_id, 'gave the same phone number') on conflict do nothing;
    -- and it never becomes an identity here: whoever writes from that number later must not be joined to this chat unseen
    end if;
  end if;
  for f in select * from jsonb_array_elements(case when jsonb_typeof(a -> 'about_customer') = 'array' then a -> 'about_customer' else '[]' end) loop
    continue when coalesce(btrim(f ->> 'key'), '') = '' or coalesce(btrim(f ->> 'value'), '') = '';
    insert into travel.customer_facts (agency_id, customer_id, key, value, source, confidence) values (c.agency_id, c.customer_id, left(lower(btrim(f ->> 'key')), 60), left(btrim(f ->> 'value'), 300), case when (f ->> 'stated')::boolean then 'stated' else 'inferred' end, case when (f ->> 'stated')::boolean then 1 else 0.6 end)
    on conflict (customer_id, key) do update set value = excluded.value, source = excluded.source, confidence = excluded.confidence, updated_at = now() where travel.customer_facts.source <> 'confirmed' and not (travel.customer_facts.source = 'stated' and excluded.source = 'inferred');
  end loop;
  sig := array(select x from unnest(travel.texts(a -> 'signals')) x where x in ('ready_to_book', 'price_sensitive', 'comparing', 'unhappy', 'needs_human'));
  if cardinality(sig) > 0 then update travel.conversations set signals = array(select distinct unnest(signals || sig)) where id = c.id; end if;
  -- only a name or an email so far is not a trip yet
  if not exists (select 1 from jsonb_each(a) e where e.key in ('destination', 'origin', 'start_date', 'nights', 'adults', 'child_ages', 'budget', 'trip_type', 'needs', 'occasion', 'rooms', 'date_note', 'notes') and e.value not in ('null', '[]', '""')) then return '{"ok": true, "saved": "customer"}'; end if;
  lid := travel.open_lead(c.id, coalesce((a ->> 'another_trip')::boolean, false));
  update travel.leads set
    destination = coalesce(nullif(btrim(a ->> 'destination'), ''), destination), destination_id = case when nullif(btrim(a ->> 'destination'), '') is not null then travel.find_destination(agency_id, a ->> 'destination') else destination_id end, origin = coalesce(nullif(btrim(a ->> 'origin'), ''), origin),
    start_date = coalesce(travel.as_date(a ->> 'start_date'), start_date), date_note = coalesce(nullif(btrim(a ->> 'date_note'), ''), date_note), nights = coalesce(case when travel.as_num(a ->> 'nights') between 1 and 120 then travel.as_num(a ->> 'nights')::int end, nights),
    adults = coalesce(case when travel.as_num(a ->> 'adults') between 1 and 200 then travel.as_num(a ->> 'adults')::int end, adults), child_ages = case when jsonb_typeof(a -> 'child_ages') = 'array' then travel.ints(a -> 'child_ages') else child_ages end,
    children_unknown = coalesce(least(greatest(travel.as_num(a ->> 'children_without_age')::int, 0), 50), children_unknown), rooms = coalesce(case when travel.as_num(a ->> 'rooms') between 1 and 100 then travel.as_num(a ->> 'rooms')::int end, rooms),
    budget = coalesce(travel.as_num(a ->> 'budget'), budget), budget_currency = coalesce(upper(nullif(a ->> 'budget_currency', '')), budget_currency), budget_scope = coalesce(case when a ->> 'budget_scope' in ('total', 'person', 'night') then a ->> 'budget_scope' end, budget_scope),
    trip_type = coalesce(nullif(a ->> 'trip_type', ''), trip_type), meal_plan = coalesce(nullif(a ->> 'meal_plan', ''), meal_plan), hotel_stars = coalesce(travel.as_num(a ->> 'min_stars')::int, hotel_stars), needs = array(select distinct unnest(needs || travel.texts(a -> 'needs'))), occasion = coalesce(nullif(a ->> 'occasion', ''), occasion),
    notes = coalesce(nullif(btrim(a ->> 'notes'), ''), notes), stage = case when stage = 'new' then 'collecting' else stage end, updated_at = now() where id = lid returning * into l;
  update travel.leads set title = coalesce(nullif(concat_ws(' · ', nullif(l.destination, ''), nullif(l.trip_type, ''), case when l.start_date is not null then to_char(l.start_date, 'Mon YYYY') end), ''), title) where id = lid;
  perform travel.queue_sync(c.agency_id, 'lead', lid);
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'still_unknown', to_jsonb(travel.lead_missing(l)), 'we_sell_this_destination', case when l.destination <> '' then l.destination_id is not null end));
end $$;

create or replace function travel.agent_tool(p_conv uuid, p_name text, a jsonb) returns jsonb
language plpgsql as $$
declare c travel.conversations%rowtype; ag travel.agencies%rowtype; r jsonb; x jsonb; o jsonb; out_ jsonb; spec jsonb; ref text; specs jsonb := '[]'; party jsonb; q travel.quotes%rowtype; b travel.bookings%rowtype; cu travel.customers%rowtype; l travel.leads%rowtype; rr travel.agent_refs%rowtype; t text; n int := 0; img text; imgs text[]; tid bigint; k text; opts jsonb; lab text;
begin
  select * into c from travel.conversations where id = p_conv; if not found then return '{"error": "no such conversation"}'; end if;
  select * into ag from travel.agencies where id = c.agency_id;
  -- blank strings mean "not given"
  a := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(a, '{}')) e where e.value not in ('null', '""')), '{}');
  case p_name
  when 'update_trip' then return travel.tool_update_trip(c, a);

  when 'search_hotels' then
    r := travel.search_hotels(ag.id, a); if not (r ->> 'ok')::boolean then return r; end if;
    party := jsonb_build_object('adults', r -> 'adults', 'child_ages', coalesce(r -> 'child_ages', '[]')); out_ := '[]';
    for x in select * from jsonb_array_elements(r -> 'hotels') loop
      opts := '[]';
      for o in select * from jsonb_array_elements(x -> 'options') loop
        spec := party || jsonb_build_object('kind', 'hotel', 'product_id', o -> 'product_id', 'room_type_id', o -> 'room_type_id', 'meal_plan', o -> 'meal_plan', 'check_in', r -> 'check_in', 'nights', r -> 'nights', 'rooms', o -> 'qty');
        lab := (x ->> 'hotel') || ' · ' || (o ->> 'room') || coalesce(' · ' || (o ->> 'meal_plan'), '') || ' · ' || (r ->> 'check_in') || ' × ' || (r ->> 'nights') || ' nights · ' || (o ->> 'price') || ' ' || (r ->> 'currency');
        opts := opts || jsonb_build_array(jsonb_build_object('ref', travel.add_ref(p_conv, ag.id, 'H', spec, lab, (o ->> 'price')::numeric, r ->> 'currency')) || jsonb_strip_nulls(jsonb_build_object('room', o -> 'room', 'view', o -> 'view', 'beds', o -> 'beds', 'meal_plan', o -> 'meal_plan', 'rooms', o -> 'qty', 'total', o -> 'price', 'per_night', o -> 'per_night', 'includes', nullif(o -> 'details', '""'), 'to_confirm', o -> 'to_confirm', 'rooms_left', o -> 'left', 'refundable', o -> 'refundable', 'cancellation', o -> 'cancellation')));
      end loop;
      out_ := out_ || jsonb_build_array((x - array['product_id', 'options', 'from']) || jsonb_build_object('options', opts));
    end loop;
    return (r - array['hotels', 'ok']) || jsonb_build_object('hotels', out_);

  when 'search_flights' then
    r := travel.search_flights(ag.id, a); if not (r ->> 'ok')::boolean then return r; end if;
    party := jsonb_build_object('adults', coalesce((travel.as_num(a ->> 'adults'))::int, 1), 'child_ages', to_jsonb(travel.ints(a -> 'child_ages')));
    foreach k in array '{outbound,return}'::text[] loop
      continue when not r ? k; out_ := '[]';
      for x in select * from jsonb_array_elements(r -> k) loop
        spec := party || jsonb_build_object('kind', 'flight', 'fare_id', x -> 'fare_id');
        lab := concat_ws(' ', x ->> 'airline', x ->> 'flight', x ->> 'from', '→', x ->> 'to', x ->> 'departs', '·', x ->> 'price', r ->> 'currency');
        out_ := out_ || jsonb_build_array(jsonb_build_object('ref', travel.add_ref(p_conv, ag.id, 'F', spec, lab, (x ->> 'price')::numeric, r ->> 'currency')) || jsonb_strip_nulls(jsonb_build_object('airline', x -> 'airline', 'flight', x -> 'flight', 'from', x -> 'from', 'to', x -> 'to', 'departs', x -> 'departs', 'arrives', x -> 'arrives', 'minutes', x -> 'minutes', 'stops', x -> 'stops', 'baggage', x -> 'baggage', 'cabin', x -> 'cabin', 'total_for_everyone', x -> 'price', 'seats_left', x -> 'left', 'to_confirm', x -> 'to_confirm', 'refundable', x -> 'refundable')));
      end loop;
      r := r || jsonb_build_object(k, out_);
    end loop;
    return r - 'ok';

  when 'search_packages' then
    r := travel.search_packages(ag.id, a); if not (r ->> 'ok')::boolean then return r; end if;
    party := jsonb_build_object('adults', r -> 'adults', 'child_ages', coalesce(r -> 'child_ages', '[]')); out_ := '[]';
    for x in select * from jsonb_array_elements(r -> 'packages') loop
      opts := '[]';
      for o in select * from jsonb_array_elements(x -> 'options') loop
        if o ? 'not_priced' then opts := opts || jsonb_build_array(o - 'departure_id'); continue; end if;
        spec := party || jsonb_strip_nulls(jsonb_build_object('kind', 'package', 'package_id', x -> 'package_id', 'departure_id', o -> 'departure_id', 'start_date', o -> 'start_date', 'sharing', coalesce(o -> 'sharing', a -> 'sharing'), 'origin', a -> 'origin', 'rooms', a -> 'rooms'));
        lab := (x ->> 'package') || ' · ' || (o ->> 'start_date') || coalesce(' · ' || (o ->> 'sharing') || ' room', '') || ' · ' || (o ->> 'total') || ' ' || (r ->> 'currency');
        opts := opts || jsonb_build_array(jsonb_build_object('ref', travel.add_ref(p_conv, ag.id, 'P', spec, lab, (o ->> 'total')::numeric, r ->> 'currency')) || (o - 'departure_id'));
      end loop;
      out_ := out_ || jsonb_build_array((x - array['package_id', 'options']) || jsonb_build_object('options', opts));
    end loop;
    return (r - array['packages', 'ok']) || jsonb_build_object('packages', out_, 'note', case when jsonb_array_length(out_) = 0 then 'nothing on file for this: search hotels, flights and services separately, or ask the team' when a ->> 'start_date' is null and a ->> 'month' is null then 'no date given: options are the next departures' end);

  when 'search_services' then
    r := travel.search_services(ag.id, a); if not (r ->> 'ok')::boolean then return r; end if;
    party := jsonb_build_object('adults', coalesce((travel.as_num(a ->> 'adults'))::int, 2), 'child_ages', to_jsonb(travel.ints(a -> 'child_ages'))); out_ := '[]';
    for x in select * from jsonb_array_elements(r -> 'services') loop
      if x ? 'price' and (r ->> 'date_given')::boolean then
        spec := party || jsonb_strip_nulls(jsonb_build_object('kind', x -> 'kind', 'product_id', x -> 'product_id', 'date', r -> 'priced_for', 'qty', a -> 'qty', 'days', a -> 'days'));
        x := jsonb_build_object('ref', travel.add_ref(p_conv, ag.id, 'S', spec, (x ->> 'name') || ' · ' || (r ->> 'priced_for') || ' · ' || (x ->> 'price') || ' ' || (r ->> 'currency'), (x ->> 'price')::numeric, r ->> 'currency')) || x;
      end if;
      out_ := out_ || jsonb_build_array((x - array['product_id', 'currency']) - 'price' || case when x ? 'price' then jsonb_build_object('total', x -> 'price') else '{}' end);
    end loop;
    return jsonb_build_object('currency', r -> 'currency', 'priced_for', r -> 'priced_for', 'services', out_, 'note', case when not (r ->> 'date_given')::boolean then 'prices are for an example date: give a date to be able to add one to an offer' end);

  when 'build_offer' then
    for t in select upper(btrim(v)) from jsonb_array_elements_text(coalesce(a -> 'options', '[]') || coalesce(a -> 'extras', '[]')) v loop
      select * into rr from travel.agent_refs where conversation_id = p_conv and agent_refs.ref = t;
      if not found then return jsonb_build_object('error', 'there is no option ' || t || ' in this chat: search first, then use the ref it gives'); end if;
      if rr.created_at < now() - interval '3 days' then return jsonb_build_object('error', t || ' is older than 3 days: search again'); end if;
      if party is null then party := jsonb_build_object('adults', rr.spec -> 'adults', 'child_ages', rr.spec -> 'child_ages');
      elsif party <> jsonb_build_object('adults', rr.spec -> 'adults', 'child_ages', rr.spec -> 'child_ages') then return jsonb_build_object('error', t || ' was priced for a different number of travelers: search it again for the same party'); end if;
      specs := specs || jsonb_build_array(rr.spec || jsonb_build_object('ref', t, 'optional', coalesce(a -> 'extras', '[]') ? t));
    end loop;
    if jsonb_array_length(specs) = 0 then return '{"error": "options is empty"}'; end if;
    perform travel.open_lead(p_conv); select * into c from travel.conversations where id = p_conv;
    if a ->> 'replaces' is not null then select id into q.id from travel.quotes where customer_id = c.customer_id and number = split_part(upper(a ->> 'replaces'), ' ', 1) order by version desc limit 1; end if;
    r := travel.create_quote(ag.id, party || jsonb_strip_nulls(jsonb_build_object('customer_id', c.customer_id, 'conversation_id', c.id, 'lead_id', c.lead_id, 'title', a -> 'title', 'currency', a -> 'currency', 'items', specs, 'itinerary', a -> 'itinerary', 'replaces', q.id)), 'agent');
    if not (r ->> 'ok')::boolean then return r; end if;
    select * into q from travel.quotes where id = (r ->> 'quote_id')::uuid;
    return travel.quote_line(q) || jsonb_strip_nulls(jsonb_build_object('not_included', nullif(r -> 'not_priced', '[]'), 'note', case when q.to_confirm then 'availability is confirmed by the team after the customer books: say so' end));

  when 'ask_better_price' then
    select * into q from travel.quotes where customer_id = c.customer_id and number = split_part(upper(coalesce(a ->> 'offer', '')), ' ', 1) order by version desc limit 1;
    if not found then return '{"error": "no such offer: build one first"}'; end if;
    update travel.conversations set signals = array(select distinct unnest(signals || 'price_sensitive'::text)) where id = p_conv;
    return travel.ask_discount(q.id, travel.as_num(a ->> 'customer_wants_total'), a ->> 'reason') || jsonb_build_object('link', travel.link('/q/' || q.token));

  when 'book_offer' then
    select * into q from travel.quotes where customer_id = c.customer_id and number = split_part(upper(coalesce(a ->> 'offer', '')), ' ', 1) order by version desc limit 1;
    if not found then return '{"error": "no such offer: build one first"}'; end if;
    if not coalesce((a ->> 'customer_said_yes')::boolean, false) then return '{"error": "the customer has to agree to the offer and its total first"}'; end if;
    select * into cu from travel.customers where id = c.customer_id;
    if cu.name = '' or not cu.name_given and jsonb_array_length(coalesce(a -> 'travelers', '[]')) = 0 then return '{"ok": false, "reason": "need_name", "ask": "the full name of the lead traveler as in the passport (then update_trip)"}'; end if;
    if cu.phone is null and cu.email is null then return '{"ok": false, "reason": "need_contact", "ask": "a phone number (then update_trip)"}'; end if;
    r := travel.book_quote(q.id, 'agent', null, '{}', coalesce(a -> 'travelers', '[]'));
    if not (r ->> 'ok')::boolean then return r; end if;
    return jsonb_build_object('ok', true, 'booking', r -> 'number', 'already_booked', coalesce(r -> 'already', 'false'), 'status', 'requested — NOT confirmed yet: the team checks with the suppliers first', 'total', q.total, 'currency', q.currency, 'deposit', q.deposit, 'trip_page', travel.link('/t/' || (r ->> 'token')),
      'documents_needed', (select jsonb_agg(distinct x2 ->> 'kind') from jsonb_array_elements(travel.doc_checklist((r ->> 'booking_id')::uuid) -> 'items') x2 where x2 ->> 'status' = 'missing'));

  when 'note_special_request' then
    select * into b from travel.bookings where customer_id = c.customer_id and status not in ('cancelled', 'completed') and (a ->> 'booking' is null or number = upper(a ->> 'booking')) order by start_date limit 1;
    if b.id is null then perform travel.open_lead(p_conv); select * into c from travel.conversations where id = p_conv; end if;
    return travel.add_special(ag.id, a || jsonb_build_object('customer_id', c.customer_id, 'conversation_id', c.id, 'booking_id', b.id, 'lead_id', case when b.id is null then c.lead_id end), 'agent');

  when 'send_photos' then
    t := upper(btrim(coalesce(a ->> 'ref', ''))); select * into rr from travel.agent_refs where conversation_id = p_conv and agent_refs.ref = t;
    if not found then return jsonb_build_object('error', 'there is no option ' || t || ' in this chat'); end if;
    if rr.spec ->> 'package_id' is not null then select images into imgs from travel.packages where id = (rr.spec ->> 'package_id')::uuid;
    else select coalesce((select images from travel.room_types where id = (rr.spec ->> 'room_type_id')::uuid), '{}') || images into imgs from travel.products where id = (rr.spec ->> 'product_id')::uuid; end if;
    foreach img in array coalesce(imgs, '{}') loop exit when n >= 3; perform travel.queue_message(p_conv, '', 'photo', jsonb_build_object('ref', t), null, now(), case when img like '/%' then travel.link(img) else img end, 'image'); n := n + 1; end loop;
    return case when n = 0 then '{"ok": false, "reason": "no_photos_on_file"}'::jsonb else jsonb_build_object('ok', true, 'sending', n) end;

  when 'search_knowledge' then
    r := travel.search_knowledge(ag.id, a ->> 'question');
    return jsonb_build_object('found', r, 'note', case when r = '[]' then 'nothing on file: do not guess; ask_team if it matters' end);

  when 'ask_team' then
    if coalesce(btrim(a ->> 'question'), '') = '' then return '{"error": "question is empty"}'; end if;
    if (select count(*) from travel.team_questions where conversation_id = p_conv and answer is null) >= 3 then return '{"ok": false, "reason": "three questions are already waiting"}'; end if;
    if exists (select 1 from travel.team_questions where conversation_id = p_conv and answer is null and travel.norm(question) = travel.norm(a ->> 'question')) then return '{"ok": true, "already_asked": true}'; end if;
    insert into travel.team_questions (agency_id, conversation_id, question) values (ag.id, p_conv, left(btrim(a ->> 'question'), 500)) returning id into tid;
    update travel.conversations set attention = 'question' where id = p_conv;
    perform travel.add_task(ag.id, 'team_question', 'The agent asks: ' || left(a ->> 'question', 150), '', jsonb_build_object('conversation_id', p_conv, 'customer_id', c.customer_id, 'question_id', tid), now() + interval '30 minutes', 'high', c.assigned_to, 'agent');
    perform travel.log_event(ag.id, 'team_question', 'agent', a ->> 'question', jsonb_build_object('conversation_id', p_conv, 'customer_id', c.customer_id));
    return '{"ok": true, "status": "asked: the answer comes to this chat"}';

  when 'handoff' then
    update travel.conversations set attention = 'handoff', signals = array(select distinct unnest(signals || 'needs_human'::text)), assigned_to = coalesce(assigned_to, travel.pick_assignee(ag.id, '{sales,operations,manager,owner}')) where id = p_conv returning * into c;
    perform travel.add_task(ag.id, 'handoff', 'Take over a chat: ' || left(coalesce(a ->> 'reason', ''), 150), '', jsonb_build_object('conversation_id', p_conv, 'customer_id', c.customer_id), now() + interval '15 minutes', case when (a ->> 'urgent')::boolean then 'urgent' else 'high' end, c.assigned_to, 'agent');
    perform travel.log_event(ag.id, 'handoff', 'agent', coalesce(a ->> 'reason', ''), jsonb_build_object('conversation_id', p_conv, 'customer_id', c.customer_id));
    return jsonb_build_object('ok', true, 'team_hours', ag.profile ->> 'hours');
  else return jsonb_build_object('error', 'there is no tool called ' || p_name);
  end case;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range or check_violation or string_data_right_truncation then
  return jsonb_build_object('error', 'the arguments do not fit: ' || sqlerrm);
end $$;

-- the tool calls of one round, in order: [{call_id, name, args}] → [{call_id, name, output, ms}]. One that fails says so and the rest go on
create or replace function travel.agent_tools(p_conv uuid, p_calls jsonb) returns jsonb
language plpgsql as $$
declare x jsonb; r jsonb; out_ jsonb := '[]'; t0 timestamptz; why text;
begin
  for x in select * from jsonb_array_elements(case when jsonb_typeof(p_calls) = 'array' then p_calls else '[]' end) loop
    t0 := clock_timestamp();
    begin r := travel.agent_tool(p_conv, x ->> 'name', case when jsonb_typeof(x -> 'args') = 'object' then x -> 'args' else '{}' end);
    exception when others then get stacked diagnostics why = message_text; r := jsonb_build_object('error', 'the tool failed: ' || left(why, 200)); end;
    out_ := out_ || jsonb_build_array(jsonb_build_object('call_id', x -> 'call_id', 'name', x -> 'name', 'output', jsonb_strip_nulls(coalesce(r, '{"error": "no answer"}')), 'ms', (extract(epoch from clock_timestamp() - t0) * 1000)::int));
  end loop;
  return out_;
end $$;

-- ---- after the reply ----------------------------------------------------------------------------------------------------------
create or replace function travel.record_ai_usage(p_agency uuid, p_conv uuid, p_calls jsonb) returns numeric
language plpgsql as $$
declare x jsonb; pr travel.model_prices%rowtype; total numeric := 0; c numeric; inn int; ca int; wr int; ot int;
begin
  for x in select * from jsonb_array_elements(case when jsonb_typeof(p_calls) = 'array' then p_calls else '[]' end) loop
    pr := null; select * into pr from travel.model_prices where lower(coalesce(x ->> 'model', '')) like lower(model) || '%' order by length(model) desc limit 1;
    inn := coalesce(travel.as_num(x ->> 'input'), 0); ca := least(coalesce(travel.as_num(x ->> 'cached'), 0), inn); wr := least(coalesce(travel.as_num(x ->> 'written'), 0), inn - ca); ot := coalesce(travel.as_num(x ->> 'output'), 0);
    c := coalesce(((inn - ca - wr) * pr.usd_in_per_m + ca * pr.usd_cached_per_m + wr * coalesce(pr.usd_write_per_m, pr.usd_in_per_m) + ot * pr.usd_out_per_m) / 1e6 + coalesce(travel.as_num(x ->> 'seconds'), 0) / 60 * pr.usd_per_minute, 0);
    insert into travel.ai_usage (agency_id, step, model, input, cached, written, output, thinking, seconds, status, ms, error, conversation_id, cost_usd)
    values (p_agency, coalesce(x ->> 'step', 'other'), x ->> 'model', inn, ca, wr, ot, coalesce(travel.as_num(x ->> 'thinking'), 0), travel.as_num(x ->> 'seconds'), travel.as_num(x ->> 'status'), travel.as_num(x ->> 'ms'), left(x ->> 'error', 300), p_conv, c);
    total := total + c;
  end loop;
  return total;
end $$;

-- {conversation_id, upto_message_id, text, external_id, error, tools, rounds, violations, repaired, ms, ai}
create or replace function travel.log_reply(p jsonb) returns jsonb
language plpgsql as $$
declare c travel.conversations%rowtype; upto bigint := (p ->> 'upto_message_id')::bigint; q uuid; spent numeric; ag travel.agencies%rowtype; mid bigint; oid bigint;
begin
  select * into c from travel.conversations where id = (p ->> 'conversation_id')::uuid; if not found then return '{"ok": false}'; end if;
  select * into ag from travel.agencies where id = c.agency_id;
  if coalesce(p ->> 'text', '') <> '' then
    insert into travel.messages (agency_id, conversation_id, direction, author, text, external_id, send_error, answered, meta)
    values (c.agency_id, c.id, 'out', 'agent', p ->> 'text', nullif(p ->> 'external_id', ''), nullif(p ->> 'error', ''), true, jsonb_build_object('tools', coalesce(p -> 'tools', '[]'), 'violations', coalesce(p -> 'violations', '[]'))) returning id into mid;
    update travel.messages set answered = true where conversation_id = c.id and direction = 'in' and id <= upto and not answered;
    update travel.conversations set last_outbound_at = now(), turn_message_id = null where id = c.id;
    -- an email is sent by the outbox (SMTP)
    if (select provider from travel.channels where id = c.channel_id) = 'smtp' then oid := travel.queue_message(c.id, p ->> 'text', 'staff'); update travel.outbox set message_id = mid where id = oid; end if;
    update travel.team_questions set told_customer = true where conversation_id = c.id and answer is not null and not told_customer;
    -- an offer counts as sent when its link went out
    for q in select id from travel.quotes where customer_id = c.customer_id and status = 'draft' and position(token in p ->> 'text') > 0 loop perform travel.quote_sent(q, 'agent'); end loop;
  end if;
  insert into travel.agent_turns (agency_id, conversation_id, message_id, tools, rounds, violations, repaired, error, ms)
  values (c.agency_id, c.id, upto, coalesce(p -> 'tools', '[]'), coalesce((p ->> 'rounds')::int, 0), coalesce(p -> 'violations', '[]'), coalesce((p ->> 'repaired')::boolean, false), nullif(p ->> 'error', ''), (p ->> 'ms')::int);
  perform travel.record_ai_usage(c.agency_id, c.id, p -> 'ai');
  -- it could not answer properly and said "one moment": a person must follow
  if (p ->> 'fallback')::boolean then perform travel.agent_tool(c.id, 'handoff', '{"reason": "The agent could not give a safe answer: please read the chat", "urgent": true}'); end if;
  if c.lead_id is not null then perform travel.score_lead(c.lead_id); end if;
  if nullif(p ->> 'error', '') is not null then perform travel.notify_team(c.agency_id, 'agent_error', 'The agent had a problem: ' || left(p ->> 'error', 200), '/inbox/' || c.id); end if;
  if ag.ai_budget_usd > 0 then
    select sum(cost_usd) into spent from travel.ai_usage where agency_id = c.agency_id and at >= date_trunc('month', now());
    if spent > ag.ai_budget_usd and travel.once('ai-budget:' || c.agency_id || ':' || to_char(now(), 'YYYY-MM')) then perform travel.notify_team(c.agency_id, 'ai_budget', 'AI spending this month passed ' || ag.ai_budget_usd || ' USD', '/agent'); end if;
  end if;
  return jsonb_build_object('ok', true, 'ping', exists (select 1 from travel.outbox where conversation_id = c.id and status = 'queued' and not_before <= now()));
end $$;

-- ---- people in the chat --------------------------------------------------------------------------------------------------------
create or replace function travel.take_over(p_conv uuid, p_user uuid) returns void language plpgsql as $$
declare c travel.conversations%rowtype; begin
  update travel.conversations set mode = 'human', human_user_id = p_user, human_since = now(), assigned_to = p_user, attention = null where id = p_conv returning * into c;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where conversation_id = p_conv and kind = 'handoff' and status = 'open';
  perform travel.log_event(c.agency_id, 'taken_over', 'staff', coalesce((select name from travel.customers where id = c.customer_id), ''), jsonb_build_object('conversation_id', c.id, 'customer_id', c.customer_id), p_user);
end $$;
create or replace function travel.hand_back(p_conv uuid, p_user uuid) returns void language plpgsql as $$
declare c travel.conversations%rowtype; begin
  update travel.conversations set mode = 'ai', human_user_id = null, human_since = null, attention = null, signals = array_remove(signals, 'needs_human') where id = p_conv returning * into c;
  perform travel.log_event(c.agency_id, 'handed_back', 'staff', coalesce((select name from travel.customers where id = c.customer_id), ''), jsonb_build_object('conversation_id', c.id, 'customer_id', c.customer_id), p_user);
end $$;
create or replace function travel.staff_send(p_conv uuid, p_text text, p_user uuid, p_media_url text default null, p_kind text default 'text', p_file_name text default null) returns bigint
language plpgsql as $$
declare c travel.conversations%rowtype; mid bigint; oid bigint; q uuid;
begin
  select * into c from travel.conversations where id = p_conv; if not found then return null; end if;
  if c.mode <> 'human' then perform travel.take_over(p_conv, p_user); end if;
  insert into travel.messages (agency_id, conversation_id, direction, author, kind, text, media, user_id, answered) values (c.agency_id, c.id, 'out', 'staff', p_kind, p_text, case when p_media_url is not null then jsonb_build_object('url', p_media_url, 'name', p_file_name) end, p_user, true) returning id into mid;
  oid := travel.queue_message(p_conv, p_text, 'staff', '{}', p_user, now(), p_media_url, p_kind, p_file_name);
  update travel.outbox set message_id = mid where id = oid;
  update travel.messages set answered = true where conversation_id = p_conv and direction = 'in' and not answered;
  update travel.conversations set last_outbound_at = now(), human_since = now() where id = p_conv;
  for q in select id from travel.quotes where customer_id = c.customer_id and status = 'draft' and position(token in p_text) > 0 loop perform travel.quote_sent(q, 'staff', p_user); end loop;
  return oid;
end $$;
create or replace function travel.answer_question(p_question bigint, p_answer text, p_user uuid) returns jsonb language plpgsql as $$
declare t travel.team_questions%rowtype; c travel.conversations%rowtype; begin
  update travel.team_questions set answer = left(btrim(p_answer), 1500), answered_by = p_user, answered_at = now() where id = p_question and answer is null returning * into t;
  if not found or btrim(p_answer) = '' then return '{"ok": false}'; end if;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = t.agency_id and kind = 'team_question' and status = 'open' and ref ->> 'question_id' = t.id::text;
  update travel.conversations set attention = case when exists (select 1 from travel.team_questions x where x.conversation_id = t.conversation_id and x.answer is null) then attention when attention = 'question' then null else attention end where id = t.conversation_id returning * into c;
  return jsonb_build_object('ok', true, 'wake', c.mode = 'ai', 'conversation_id', c.id, 'token', (select webhook_token from travel.channels where id = c.channel_id));
end $$;

-- ---- the outbox -------------------------------------------------------------------------------------------------------------------
create or replace function travel.outbox_claim(p_limit int default 20) returns setof jsonb
language plpgsql as $$
declare o travel.outbox%rowtype; ch travel.channels%rowtype; c travel.conversations%rowtype; tp jsonb;
begin
  -- a run that died while sending: tried again after five minutes
  update travel.outbox set status = 'queued', not_before = now() where status = 'sending' and coalesce(sent_at, created_at) < now() - interval '5 minutes';
  for o in with due as (select id from travel.outbox where status = 'queued' and not_before <= now() order by (source = 'staff') desc, not_before, id limit p_limit for update skip locked),
                claimed as (update travel.outbox x set status = 'sending', attempts = attempts + 1, sent_at = now() from due where x.id = due.id returning x.*)
           select * from claimed order by (source = 'staff') desc, not_before, id loop
    ch := null; c := null; tp := null;
    select * into ch from travel.channels where id = o.channel_id; select * into c from travel.conversations where id = o.conversation_id;
    -- the official WhatsApp and Meta channels: outside 24 hours only an approved template may go
    if ch.provider in ('cloud', 'meta') and (c.id is null or c.last_inbound_at is null or c.last_inbound_at < now() - interval '24 hours') then
      tp := coalesce(ch.config -> 'templates' -> (o.ref ->> 'key'), ch.config -> 'templates' -> o.source);
      if tp is null then perform travel.outbox_done(o.id, false, null, 'outside WhatsApp''s 24-hour window and no approved template is set for it (Settings → Channels)', true); continue; end if;
    end if;
    return next jsonb_strip_nulls(jsonb_build_object('id', o.id, 'agency_id', o.agency_id, 'to', o.to_address, 'kind', o.kind, 'subject', o.subject, 'text', o.body, 'media_url', o.media_url, 'file_name', o.file_name, 'source', o.source, 'template', tp,
      'provider', case when o.kind = 'email' then 'smtp' else coalesce(ch.provider, 'none') end, 'config', ch.config, 'from_name', (select name from travel.agencies where id = o.agency_id), 'reply_to', (select profile ->> 'email' from travel.agencies where id = o.agency_id)));
  end loop;
end $$;
-- the outbox workflow: from its own schedule, or woken by a ping that knows the engine secret
create or replace function travel.outbox_due(p_secret text, p_schedule boolean) returns setof jsonb
language plpgsql as $$ begin
  if p_schedule or exists (select 1 from travel.platform where engine_secret = p_secret) then return query select * from travel.outbox_claim(20); end if;
end $$;
create or replace function travel.outbox_done(p_id bigint, p_ok boolean, p_external text, p_error text, p_final boolean default false) returns void
language plpgsql as $$
declare o travel.outbox%rowtype; mid bigint;
begin
  select * into o from travel.outbox where id = p_id; if not found then return; end if;
  if not p_ok and not p_final and o.attempts < 3 then update travel.outbox set status = 'queued', not_before = now() + make_interval(mins => o.attempts * 2), error = left(p_error, 300) where id = p_id; return; end if;
  mid := o.message_id;
  if o.conversation_id is not null and mid is null then
    insert into travel.messages (agency_id, conversation_id, direction, author, kind, text, media, external_id, send_error, answered, user_id, meta)
    values (o.agency_id, o.conversation_id, 'out', case when o.source in ('photo', 'wake') then 'agent' when o.source = 'staff' then 'staff' else 'system' end, case when o.kind = 'email' then 'text' else o.kind end, o.body, case when o.media_url is not null then jsonb_build_object('url', o.media_url, 'name', o.file_name) end, p_external, case when not p_ok then left(p_error, 300) end, true, o.user_id, jsonb_build_object('source', o.source))
    on conflict do nothing returning id into mid;
    if o.source <> 'photo' then update travel.conversations set last_outbound_at = now() where id = o.conversation_id; end if;
  elsif mid is not null then update travel.messages set external_id = coalesce(p_external, external_id), send_error = case when not p_ok then left(p_error, 300) end where id = mid; end if;
  update travel.outbox set status = case when p_ok then 'sent' else 'failed' end, sent_at = now(), external_id = p_external, error = case when p_ok then null else left(p_error, 300) end, message_id = mid where id = p_id;
  if not p_ok then perform travel.notify_team(o.agency_id, 'send_failed', 'A message could not be sent: ' || left(coalesce(p_error, ''), 150), case when o.conversation_id is not null then '/inbox/' || o.conversation_id end, o.user_id); end if;
end $$;

-- ---- the clock ----------------------------------------------------------------------------------------------------------------------
-- now, or the end of the quiet hours when it is night at the agency
create or replace function travel.polite_time(p_agency uuid) returns timestamptz language sql stable as $$
  select case when quiet_from = quiet_to then now()
              when (quiet_from > quiet_to and (t >= quiet_from or t < quiet_to)) or (quiet_from < quiet_to and t >= quiet_from and t < quiet_to)
              then ((case when t >= quiet_to then d + 1 else d end) + quiet_to) at time zone timezone else now() end
    from (select a.*, (now() at time zone timezone)::time as t, (now() at time zone timezone)::date as d from travel.agencies a where id = p_agency) x $$;

create or replace function travel.send_campaign(p_campaign uuid) returns int
language plpgsql as $$
declare k travel.campaigns%rowtype; cu record; n int := 0; oid bigint; t0 timestamptz; s jsonb;
begin
  update travel.campaigns set status = 'sending' where id = p_campaign and status = 'draft' returning * into k; if not found then return 0; end if;
  t0 := travel.polite_time(k.agency_id);
  for cu in select x.id, x.name, x.conv from travel.campaign_audience(k.agency_id, k.segment) x loop
    -- one every six seconds: a burst is what gets a number blocked
    oid := travel.queue_message(cu.conv, replace(k.message, '{name}', coalesce(nullif(split_part(cu.name, ' ', 1), ''), '')), 'campaign', jsonb_build_object('campaign_id', k.id), k.user_id, t0 + n * interval '6 seconds');
    insert into travel.campaign_recipients (campaign_id, customer_id, agency_id, outbox_id) values (k.id, cu.id, k.agency_id, oid) on conflict do nothing; n := n + 1;
  end loop;
  update travel.campaigns set status = 'sent', recipients = n, sent_at = now() where id = k.id;
  perform travel.log_event(k.agency_id, 'campaign_sent', 'staff', k.name || ' · ' || n, jsonb_build_object('campaign_id', k.id, 'count', n), k.user_id);
  return n;
end $$;
-- {"destination_id", "trip_type", "kind", "booked": true|false, "quiet_days", "lang", "tag"}: never someone who opted out
create or replace function travel.campaign_audience(p_agency uuid, s jsonb) returns table (id uuid, name text, conv uuid)
language sql stable as $$
  select c.id, c.name, travel.latest_conversation(c.id) from travel.customers c
   where c.agency_id = p_agency and c.merged_into is null and not c.opted_out and c.kind <> 'blocked' and travel.latest_conversation(c.id) is not null
     and (nullif(s ->> 'kind', '') is null or c.kind = s ->> 'kind') and (nullif(s ->> 'lang', '') is null or c.lang = s ->> 'lang') and (nullif(s ->> 'tag', '') is null or s ->> 'tag' = any (c.tags))
     and (nullif(s ->> 'destination_id', '') is null or exists (select 1 from travel.leads l where l.customer_id = c.id and l.destination_id = any (travel.within_destination((s ->> 'destination_id')::uuid))))
     and (nullif(s ->> 'trip_type', '') is null or exists (select 1 from travel.leads l where l.customer_id = c.id and l.trip_type = s ->> 'trip_type') or exists (select 1 from travel.bookings b where b.customer_id = c.id and b.trip_type = s ->> 'trip_type'))
     and (s -> 'booked' is null or s -> 'booked' = 'null' or (s ->> 'booked')::boolean = exists (select 1 from travel.bookings b where b.customer_id = c.id and b.status <> 'cancelled'))
     and (travel.as_num(s ->> 'quiet_days') is null or c.last_seen_at < now() - make_interval(days => travel.as_num(s ->> 'quiet_days')::int)) $$;

create or replace function travel.clock() returns jsonb
language plpgsql as $$
declare q travel.quotes%rowtype; b travel.bookings%rowtype; c record; r record; lang text; n jsonb := '{}'; k int; today date; tid uuid;
begin
  if not pg_try_advisory_xact_lock(724601) then return '{"busy": true}'; end if;
  update travel.platform set clock_at = now();
  -- offers: expired, or about to be
  update travel.quotes set status = 'expired' where status in ('draft', 'sent', 'viewed') and valid_until < now(); get diagnostics k = row_count; n := n || jsonb_build_object('expired', k); k := 0;
  for q in select x.* from travel.quotes x join travel.customers cu on cu.id = x.customer_id where x.status in ('sent', 'viewed') and not cu.opted_out and x.valid_until between now() + interval '2 hours' and now() + interval '24 hours' and x.sent_at < now() - interval '12 hours' loop
    continue when not travel.once('quote-expiring:' || q.id);
    select cu.lang into lang from travel.customers cu where cu.id = q.customer_id;
    perform travel.queue_message(coalesce(q.conversation_id, travel.open_chat(q.customer_id)), travel.tpl(q.agency_id, 'quote_expiring', lang, jsonb_build_object('title', q.title, 'number', q.number, 'total', travel.money(q.total, q.currency, lang), 'until', to_char(q.valid_until at time zone (select timezone from travel.agencies where id = q.agency_id), 'DD/MM HH24:MI'), 'link', travel.link('/q/' || q.token))), 'reminder', jsonb_build_object('quote_id', q.id, 'key', 'quote_expiring'), null, travel.polite_time(q.agency_id));
    -- the reminder is this turn's follow-up
    update travel.conversations set follow_ups_sent = follow_ups_sent + 1 where id = q.conversation_id; k := k + 1;
  end loop; n := n || jsonb_build_object('expiring', k); k := 0;
  -- a customer who stopped answering in the middle of a sale
  for c in select v.id, v.follow_ups_sent, v.agency_id, cu.name, cu.lang, l.destination, l.id as lead_id, (select x.title from travel.quotes x where x.lead_id = l.id order by x.created_at desc limit 1) as qtitle
             from travel.conversations v join travel.agencies a on a.id = v.agency_id join travel.customers cu on cu.id = v.customer_id join travel.leads l on l.id = v.lead_id
            where a.status = 'live' and a.agent_enabled and a.follow_up_hours > 0 and v.mode = 'ai' and v.attention is null and not cu.opted_out and cu.kind <> 'blocked' and l.stage in ('collecting', 'options', 'quoted', 'negotiating')
              and v.follow_ups_sent < a.max_follow_ups and v.last_outbound_at > v.last_inbound_at and v.last_inbound_at > now() - interval '14 days' and v.last_outbound_at < now() - make_interval(hours => a.follow_up_hours * (v.follow_ups_sent + 1)) and (l.destination <> '' or exists (select 1 from travel.quotes x where x.lead_id = l.id)) loop
    perform travel.queue_message(c.id, travel.tpl(c.agency_id, case when c.follow_ups_sent = 0 then 'follow_up_1' else 'follow_up_2' end, c.lang, jsonb_build_object('name', split_part(c.name, ' ', 1), 'title', coalesce(c.qtitle, case when c.lang = 'ar' then 'رحلة ' else 'your trip to ' end || c.destination))), 'follow_up', jsonb_build_object('lead_id', c.lead_id, 'key', 'follow_up'), null, travel.polite_time(c.agency_id));
    update travel.conversations set follow_ups_sent = follow_ups_sent + 1, last_outbound_at = now(), signals = array(select distinct unnest(signals || 'gone_quiet'::text)) where id = c.id;
    perform travel.score_lead(c.lead_id); perform travel.log_event(c.agency_id, 'follow_up_sent', 'system', c.name, jsonb_build_object('conversation_id', c.id, 'lead_id', c.lead_id)); k := k + 1;
  end loop; n := n || jsonb_build_object('follow_ups', k); k := 0;
  -- bookings: money, papers, and the days of the trip
  for b in select * from travel.bookings where status not in ('cancelled', 'completed') and start_date is not null loop
    today := travel.today(b.agency_id); select cu.lang into lang from travel.customers cu where cu.id = b.customer_id;
    if b.balance_due_on is not null and b.balance_due_on - today in (7, 2, 0) and b.status in ('awaiting_payment', 'confirmed', 'documents_issued') and (travel.booking_money(b.id) ->> 'balance')::numeric > 0 and travel.once('balance:' || b.id || ':' || (b.balance_due_on - today)) then
      perform travel.tell_booking(b.id, 'balance_due', jsonb_build_object('balance', travel.money((travel.booking_money(b.id) ->> 'balance')::numeric, b.currency, lang), 'due', to_char(b.balance_due_on, 'DD/MM/YYYY')), 'reminder', travel.polite_time(b.agency_id)); k := k + 1;
    end if;
    if b.status in ('awaiting_payment', 'confirmed') and b.start_date - today between 3 and 45 and (travel.doc_checklist(b.id) ->> 'missing')::int > 0 and travel.once('docs:' || b.id || ':' || ((b.start_date - today) / 5)) then
      perform travel.tell_booking(b.id, 'documents_needed', jsonb_build_object('missing', travel.missing_docs_text(b.id, lang)), 'reminder', travel.polite_time(b.agency_id)); k := k + 1;
    end if;
    if b.status in ('confirmed', 'documents_issued') then
      if b.start_date - today = 7 and travel.once('soon:' || b.id) then perform travel.tell_booking(b.id, 'trip_soon', '{}', 'concierge', travel.polite_time(b.agency_id)); k := k + 1; end if;
      if b.start_date <= today then perform travel.set_booking_status(b.id, 'travelling'); end if;
    end if;
    if b.status in ('confirmed', 'documents_issued', 'travelling') then
      for r in select i.id, i.kind, coalesce(f.airline || ' ' || f.flight_no || ' · ' || f.origin || ' → ' || f.destination || ' · ' || to_char(f.depart_at at time zone (select timezone from travel.agencies where id = b.agency_id), 'DD/MM HH24:MI'), i.title) as txt, i.start_date, i.title, i.pickup, i.product_id
                 from travel.booking_items i left join travel.flight_fares f on f.id = i.fare_id where i.booking_id = b.id and i.status = 'confirmed' and ((i.kind = 'flight' and i.start_date = today + 1) or (i.kind = 'hotel' and i.start_date = today)) loop
        continue when not travel.once(r.kind || ':' || r.id);
        if r.kind = 'flight' then perform travel.tell_booking(b.id, 'flight_tomorrow', jsonb_build_object('flight', r.txt), 'concierge', travel.polite_time(b.agency_id));
        else perform travel.tell_booking(b.id, 'checkin_today', jsonb_build_object('hotel', coalesce((select case when lang = 'ar' then coalesce(nullif(name_ar, ''), name) else name end || coalesce(' — ' || nullif(attributes ->> 'address', ''), '') from travel.products where id = r.product_id), r.title),
               'pickup', coalesce((select case when lang = 'ar' then E'\nالاستقبال: ' else E'\nPickup: ' end || concat_ws(' · ', nullif(i.pickup, ''), nullif(i.driver, '')) from travel.booking_items i where i.booking_id = b.id and i.kind = 'transfer' and i.start_date = today and (i.pickup <> '' or i.driver <> '') limit 1), '')), 'concierge', travel.polite_time(b.agency_id)); end if;
        k := k + 1;
      end loop;
    end if;
    if b.status = 'travelling' and b.end_date < today then
      perform travel.set_booking_status(b.id, 'completed');
      -- the papers go when they are no longer needed
      update travel.files f set delete_after = b.end_date + coalesce((select (profile ->> 'keep_documents_days')::int from travel.agencies where id = b.agency_id), 90) from travel.documents d where d.file_id = f.id and d.booking_id = b.id and f.delete_after is null;
    end if;
    if b.status in ('requested', 'confirming', 'awaiting_payment') and b.start_date < today and travel.once('late:' || b.id) then perform travel.add_task(b.agency_id, 'verify_booking', 'Trip date passed, still not confirmed: ' || b.number, '', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now(), 'urgent', b.assigned_to); end if;
  end loop; n := n || jsonb_build_object('booking_messages', k); k := 0;
  -- suppliers who have not answered in a day: one reminder
  for r in select x.*, s.whatsapp from travel.supplier_requests x join travel.suppliers s on s.id = x.supplier_id where x.status in ('sent', 'viewed') and x.reminded_at is null and x.sent_at < now() - interval '24 hours' and x.via = 'whatsapp' loop
    insert into travel.outbox (agency_id, channel_id, to_address, body, source, ref, not_before) select r.agency_id, (select id from travel.channels where agency_id = r.agency_id and kind = 'whatsapp' and active order by created_at limit 1), regexp_replace(r.whatsapp, '\D', '', 'g'), r.message, 'supplier', jsonb_build_object('booking_id', r.booking_id), travel.polite_time(r.agency_id);
    update travel.supplier_requests set reminded_at = now() where id = r.id; k := k + 1;
  end loop; n := n || jsonb_build_object('supplier_reminders', k); k := 0;
  for tid in select id from travel.campaigns where status = 'draft' and send_at <= now() loop k := k + travel.send_campaign(tid); end loop; n := n || jsonb_build_object('campaign_messages', k);
  update travel.departures set status = 'departed' where status in ('open', 'full', 'closed') and start_date < current_date;
  update travel.files set bytes = null, iv = null, tag = null where delete_after < current_date and bytes is not null; get diagnostics k = row_count; n := n || jsonb_build_object('files_purged', k);
  delete from travel.agent_refs where created_at < now() - interval '14 days';
  return n;
end $$;
