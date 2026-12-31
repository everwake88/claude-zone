-- =====================================================================
-- Everwake Orders · patch 2026-12-31 · supermarkets
-- A supermarket as its own type of business: the stock per branch and
-- everything that moves it (online orders, the till, deliveries, counts),
-- the till with the phone's camera, products in thousands, and stock, sales
-- and prices from Foodics, Odoo and Loyverse or over the API. Migration 021,
-- plus the functions it changes:
-- (assign_item_code, intake, housekeeping, create_tenant, my_tenants,
-- onboarding_checklist, report_text, qr_menu, qr_pricing_context,
-- qr_checkout_create, qr_checkout_paid, qr_status, qr_link_whatsapp,
-- api_set_stock, api_menu, network_open, network_card,
-- online_checkout_create, pos_view, pos_save, pos_connection, pos_match,
-- pos_nudge, pos_stock).
-- Run once in the Supabase SQL editor, after 2026-12-24_network_pos.sql.
-- Safe to run again. Restaurants stay exactly as they are: only a business
-- created as a supermarket gets the new pages.
-- =====================================================================

-- these two take more now; the old forms would stay beside the new ones
drop function if exists everwake.create_tenant(text, text, text, text, text, text, text);
drop function if exists everwake.qr_pricing_context(text, text, text);

-- from 002_helpers.sql ---------------------------------------------------

create or replace function everwake.assign_item_code()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare s int;
begin
  if new.code is null or btrim(new.code) = '' then
    loop
      update everwake.tenants set item_seq = item_seq + 1 where id = new.tenant_id returning item_seq into s;
      new.code := 'M' || lpad(s::text, greatest(3, length(s::text)), '0');      -- lpad alone cuts 1000 to 100
      exit when not exists (select 1 from everwake.menu_items where tenant_id = new.tenant_id and code = new.code);
    end loop;
  end if;
  new.code := upper(btrim(new.code));
  return new;
end $$;


-- from 004_engine.sql ----------------------------------------------------

-- ---------------------------------------------------------------------
-- Intake: one inbound WhatsApp message.
-- Finds the restaurant from the WhatsApp instance, the customer from any
-- of their identities, logs the message once, and decides the route:
--   agent      → buffered for the debounce window; the agent answers
--   human      → a person took over; the message waits in the dashboard
--   paused     → the agent is OFF; apologise once, remember them
--   not_live   → restaurant still onboarding and this is not a test number
--   duplicate / ignore
-- ---------------------------------------------------------------------
create or replace function everwake.intake(p jsonb)
returns jsonb language plpgsql as $$
declare
  ch        everwake.whatsapp_channels%rowtype;
  t         everwake.tenants%rowtype;
  s         jsonb;
  cust      everwake.customers%rowtype;
  conv      everwake.conversations%rowtype;
  v_phone   text := nullif(everwake.digits(p ->> 'phone'), '');
  v_lid     text := nullif(everwake.digits(p ->> 'lid'), '');
  v_wa      text := nullif(btrim(p ->> 'wa_id'), '');
  v_reply   text := nullif(btrim(p ->> 'reply_to'), '');
  v_text    text := coalesce(p ->> 'text', '');
  v_cid     bigint;
  v_msg     bigint;
  v_buf     bigint;
  v_lang    text;
  v_release int;
  v_pc      everwake.pause_contacts%rowtype;
  v_pause   bigint;
  v_send    boolean := false;
  v_apology text;
  base      jsonb;
  v_q       everwake.messages%rowtype;
  v_quote   text;
  v_link    jsonb;
begin
  select * into ch from everwake.whatsapp_channels
   where provider = coalesce(nullif(p ->> 'provider', ''), 'evolution')
     and instance_name = p ->> 'instance' and is_active;
  if not found then
    return jsonb_build_object('route', 'ignore', 'reason', 'unknown_channel');
  end if;
  if coalesce(p ->> 'token', '') <> ch.webhook_token then
    return jsonb_build_object('route', 'ignore', 'reason', 'bad_token');
  end if;
  select * into t from everwake.tenants where id = ch.tenant_id;
  if t.status in ('suspended', 'cancelled') then
    return jsonb_build_object('route', 'ignore', 'reason', 'tenant_' || t.status);
  end if;
  update everwake.whatsapp_channels
     set last_inbound_at = now(), status = 'connected', connected_at = coalesce(connected_at, now())
   where id = ch.id;
  s := everwake.merged_settings(t.settings);

  base := jsonb_build_object(
    'tenant_id', t.id, 'tenant_slug', t.slug, 'tenant_status', t.status,
    'channel', jsonb_build_object('id', ch.id, 'provider', ch.provider, 'base_url', rtrim(ch.base_url, '/'),
                                  'instance', ch.instance_name, 'api_key', ch.api_key));

  if coalesce((p ->> 'from_me')::boolean, false) then
    return base || jsonb_build_object('route', 'from_me');
  end if;
  if v_wa is null then
    return base || jsonb_build_object('route', 'ignore', 'reason', 'no_sender');
  end if;

  -- the team answered a question the agent asked (014): no customer message, the agent passes the answer on
  if p ->> 'kind' = 'team_answer' then
    select * into conv from everwake.conversations where tenant_id = t.id and wa_id = v_wa;
    if not found or not exists (select 1 from everwake.team_questions q
                                 where q.tenant_id = t.id and q.wa_id = v_wa and q.status = 'answered' and q.told_at is null) then
      return base || jsonb_build_object('route', 'ignore', 'reason', 'no_new_answer');
    end if;
    select * into cust from everwake.customers where id = conv.customer_id;
    base := base || jsonb_build_object(
      'customer_id', cust.id, 'conversation_id', conv.id, 'wa_id', cust.wa_id, 'reply_to', cust.reply_to,
      'phone_hidden', cust.phone_hidden, 'team_answer', true);
    if cust.is_blocked or conv.mode = 'human' or not t.agent_enabled then
      return base || jsonb_build_object('route', 'ignore', 'reason', 'agent_not_answering');
    end if;
    insert into everwake.inbound_buffer (tenant_id, wa_id, message_text) values (t.id, cust.wa_id, '')
    returning id into v_buf;
    return base || jsonb_build_object('route', 'agent', 'buffer_id', v_buf);
  end if;

  -- the customer, by any identity -----------------------------------------
  select ci.customer_id into v_cid
    from everwake.customer_identities ci
   where ci.tenant_id = t.id
     and ((ci.kind = 'phone' and ci.value = v_phone) or (ci.kind = 'lid' and ci.value = v_lid))
   order by (ci.kind = 'phone') desc
   limit 1;
  if v_cid is null then
    select id into v_cid from everwake.customers where tenant_id = t.id and wa_id = v_wa;
  end if;
  if v_cid is null then
    insert into everwake.customers (tenant_id, wa_id, reply_to, phone, lid, phone_hidden, display_name)
    values (t.id, v_wa, coalesce(v_reply, v_wa), v_phone, v_lid, v_phone is null,
            nullif(btrim(p ->> 'push_name'), ''))
    on conflict (tenant_id, wa_id) do update set last_seen_at = now()
    returning id into v_cid;
  end if;
  update everwake.customers c
     set phone        = coalesce(c.phone, v_phone),
         lid          = coalesce(c.lid, v_lid),
         phone_hidden = coalesce(c.phone, v_phone) is null,
         -- a real number is the safest place to reply to
         reply_to     = case when v_phone is not null then v_phone else coalesce(v_reply, c.reply_to) end,
         display_name = coalesce(nullif(btrim(p ->> 'push_name'), ''), c.display_name),
         last_seen_at = now()
   where c.id = v_cid
  returning * into cust;
  if v_phone is not null then
    insert into everwake.customer_identities (tenant_id, kind, value, customer_id)
    values (t.id, 'phone', v_phone, v_cid) on conflict do nothing;
  end if;
  if v_lid is not null then
    insert into everwake.customer_identities (tenant_id, kind, value, customer_id)
    values (t.id, 'lid', v_lid, v_cid) on conflict do nothing;
  end if;

  -- a swipe-reply: what they replied to, in words the agent reads like any other marker
  if jsonb_typeof(p -> 'quoted') = 'object' then
    select * into v_q from everwake.messages m
     where m.tenant_id = t.id and m.external_id = nullif(p -> 'quoted' ->> 'id', '') limit 1;
    v_quote := case
      when v_q.id is null then
        case when coalesce(p -> 'quoted' ->> 'text', '') <> '' then 'replying to: "' || left(p -> 'quoted' ->> 'text', 300) || '"'
             when coalesce(p -> 'quoted' ->> 'kind', '') <> '' then 'replying to a ' || (p -> 'quoted' ->> 'kind') end
      when v_q.direction = 'inbound' then 'replying to their own earlier message: "' || left(coalesce(v_q.body, '[' || v_q.kind || ']'), 300) || '"'
      when v_q.body like '[photo: %]' then 'replying to the photo of ' || substring(v_q.body from '^\[photo: (.*)\]$')
      when v_q.body like '[menu %]' then 'replying to the ' || btrim(v_q.body, '[]')
      when v_q.kind <> 'text' then 'replying to ' || case v_q.sender when 'agent' then 'your ' else 'a ' end || v_q.kind
      else 'replying to ' || case v_q.sender when 'agent' then 'your message' when 'staff' then 'the team''s message'
                                           when 'driver' then 'the driver''s message' else 'the automatic message' end
           || ': "' || left(coalesce(v_q.body, ''), 300) || '"' end;
  end if;

  -- the message, exactly once (Evolution can deliver twice) ---------------
  insert into everwake.messages (tenant_id, wa_id, direction, sender, kind, body, external_id, raw_payload, meta)
  values (t.id, cust.wa_id, 'inbound', 'customer', coalesce(nullif(p ->> 'message_type', ''), 'text'), v_text,
          nullif(p ->> 'external_id', ''), p -> 'raw',
          jsonb_strip_nulls(jsonb_build_object('location', p -> 'location', 'push_name', p ->> 'push_name',
                                               'channel_id', ch.id, 'reply_to', v_quote)))
  on conflict (tenant_id, external_id) where external_id is not null do nothing
  returning id into v_msg;
  if v_msg is null then
    return base || jsonb_build_object('route', 'duplicate', 'wa_id', cust.wa_id);
  end if;

  insert into everwake.conversations as c
    (tenant_id, customer_id, wa_id, state, last_message_at, last_inbound_at, unread_count, last_message_preview)
  values (t.id, v_cid, cust.wa_id,
          jsonb_build_object('contact', jsonb_build_object('reply_to', cust.reply_to, 'phone_hidden', cust.phone_hidden,
                                                           'channel_id', ch.id)),
          now(), now(), 1, left(v_text, 160))
  on conflict (tenant_id, wa_id) do update
    set state = c.state || jsonb_build_object('contact', coalesce(c.state -> 'contact', '{}'::jsonb) || (excluded.state -> 'contact')),
        customer_id = coalesce(c.customer_id, excluded.customer_id),
        last_message_at = now(), last_inbound_at = now(),
        unread_count = c.unread_count + 1,
        last_message_preview = excluded.last_message_preview
  returning * into conv;
  update everwake.messages set conversation_id = conv.id where id = v_msg;

  base := base || jsonb_build_object(
    'customer_id', cust.id, 'conversation_id', conv.id, 'message_id', v_msg,
    'wa_id', cust.wa_id, 'reply_to', cust.reply_to, 'phone_hidden', cust.phone_hidden);

  -- "tell me on WhatsApp when it's ready", from a QR order's waiting page (016): the message carries
  -- the order's code; this chat is linked to it and answered here, no agent needed
  if v_text ~* 'Q-[0-9a-f]{10}' then
    v_link := everwake.qr_link_whatsapp(t.id, cust.id, cust.wa_id, conv.id, v_text);
    if v_link is not null then return base || v_link; end if;
  end if;

  -- "STOP" / "START": no more offers on WhatsApp, or offers again (019); answered here, no agent
  if v_text ~* '^\s*(stop|unsubscribe|إيقاف|ايقاف|وقف العروض|إلغاء الاشتراك|الغاء الاشتراك)\s*[.!]*\s*$' then
    return base || everwake.marketing_reply(t.id, cust.id, cust.wa_id, true);
  end if;
  if v_text ~* '^\s*(start|subscribe)\s*[.!]*\s*$' and cust.marketing_opt_out then
    return base || everwake.marketing_reply(t.id, cust.id, cust.wa_id, false);
  end if;

  if cust.is_blocked then
    return base || jsonb_build_object('route', 'ignore', 'reason', 'blocked');
  end if;

  -- a person took over: the agent stays quiet unless the person went idle -
  if conv.mode = 'human' then
    v_release := coalesce((s ->> 'human_auto_release_minutes')::int, 0);
    if v_release > 0 and coalesce(conv.human_last_activity_at, conv.human_since, now())
                         < now() - make_interval(mins => v_release) then
      update everwake.conversations
         set mode = 'agent', assigned_user_id = null, human_since = null, human_reason = null,
             state = state || jsonb_build_object('handback', jsonb_build_object(
                       'at', now(), 'by', 'auto', 'human_since', conv.human_since))
       where id = conv.id;
    else
      return base || jsonb_build_object('route', 'human');
    end if;
  end if;

  -- the agent is OFF ---------------------------------------------------------
  if not t.agent_enabled then
    -- a supermarket has no agent (021): the link to its ordering page, and the team answers on the phone
    if t.kind = 'supermarket' then return base || everwake.shop_reply(t, conv.id, cust.id, v_text); end if;
    v_pause := t.current_pause_id;
    if v_pause is null then
      insert into everwake.agent_pauses (tenant_id, reason) values (t.id, 'switched off') returning id into v_pause;
      update everwake.tenants set current_pause_id = v_pause where id = t.id;
    end if;
    insert into everwake.pause_contacts as pc (pause_id, tenant_id, wa_id, reply_to, channel_id, customer_id)
    values (v_pause, t.id, cust.wa_id, cust.reply_to, ch.id, cust.id)
    on conflict (pause_id, wa_id) do update
      set last_message_at = now(), messages_count = pc.messages_count + 1, reply_to = excluded.reply_to,
          channel_id = excluded.channel_id
    returning * into v_pc;
    if v_pc.apologized_at is null then
      update everwake.pause_contacts set apologized_at = now()
       where pause_id = v_pc.pause_id and wa_id = v_pc.wa_id;
      update everwake.agent_pauses set contacts_count = contacts_count + 1 where id = v_pause;
      v_lang := case when v_text ~ '[ء-ي]' then 'ar'
                     when v_text ~ '[A-Za-z]' then 'en'
                     else coalesce(cust.language, t.default_language) end;
      v_apology := everwake.render_template(
                     s -> 'templates' ->> ('pause_apology_' || v_lang),
                     jsonb_build_object('name', everwake.first_name(cust.full_name, cust.display_name),
                                        'restaurant', case when v_lang = 'en' then coalesce(nullif(t.name_en, ''), t.name_ar) else t.name_ar end));
      v_send := true;
    end if;
    return base || jsonb_build_object('route', 'paused', 'send_apology', v_send, 'apology_text', v_apology,
                                      'pause_id', v_pause);
  end if;

  -- still onboarding: only the restaurant's test numbers (and the Test
  -- Runner's pretend number, 013) reach the agent ----
  if t.status = 'onboarding'
     and not (coalesce((p ->> 'test_run')::boolean, false) and everwake.is_test_number(cust.wa_id))
     and not (coalesce(s -> 'test_numbers', '[]'::jsonb) ? cust.wa_id
              or (cust.phone is not null and coalesce(s -> 'test_numbers', '[]'::jsonb) ? cust.phone)) then
    return base || jsonb_build_object('route', 'not_live');
  end if;

  insert into everwake.inbound_buffer (tenant_id, wa_id, message_text, has_location, location, media_pending)
  values (t.id, cust.wa_id, case when v_quote is not null then '[' || v_quote || '] ' || v_text else v_text end,
          coalesce((p ->> 'has_location')::boolean, false), p -> 'location',
          -- a photo or a voice note (015): the agent waits until it is understood
          coalesce(jsonb_typeof(p -> 'media') = 'object', false) and not coalesce((p ->> 'test_run')::boolean, false))
  returning id into v_buf;

  return base || jsonb_build_object('route', 'agent', 'buffer_id', v_buf);
end $$;


-- from 005_operations.sql ------------------------------------------------

-- ---------------------------------------------------------------------
-- Housekeeping (every minute, from the n8n outbox workflow)
-- ---------------------------------------------------------------------
create or replace function everwake.housekeeping()
returns jsonb language plpgsql as $$
declare
  n_release int; n_locks int; n_stuck int; n_buf int; n_snap int := 0; n_busy int; n_rep int; n_pay int; n_qr int; n_fu int;
  r record;
begin
  -- a takeover nobody touched for a while goes back to the agent
  with idle as (
    select c.id, c.human_since
      from everwake.conversations c
      join everwake.tenants t on t.id = c.tenant_id
     where c.mode = 'human'
       and coalesce((everwake.merged_settings(t.settings) ->> 'human_auto_release_minutes')::int, 0) > 0
       and coalesce(c.human_last_activity_at, c.human_since, c.updated_at)
           < now() - make_interval(mins => (everwake.merged_settings(t.settings) ->> 'human_auto_release_minutes')::int)
  )
  update everwake.conversations c
     set mode = 'agent', assigned_user_id = null, human_reason = null, human_last_activity_at = null, human_since = null,
         state = c.state || jsonb_build_object('handback', jsonb_build_object('at', now(), 'by', 'auto', 'human_since', idle.human_since))
    from idle where c.id = idle.id;
  get diagnostics n_release = row_count;

  delete from everwake.conversation_locks where expires_at < now() - interval '1 minute';
  get diagnostics n_locks = row_count;

  update everwake.outbox set status = 'queued', not_before = now()
   where status = 'sending' and claimed_at < now() - interval '5 minutes';
  get diagnostics n_stuck = row_count;

  delete from everwake.inbound_buffer
   where (claimed_by_run_id is not null and received_at < now() - interval '1 hour')
      or (claimed_by_run_id is null and received_at < now() - interval '15 minutes');
  get diagnostics n_buf = row_count;

  update everwake.branches set busy_until = null, busy_reason = null where busy_until < now();
  get diagnostics n_busy = row_count;

  for r in select s.tenant_id from everwake.menu_snapshot s
            where s.scope = 'all' and s.valid_until is not null and s.valid_until <= now() loop
    perform everwake.rebuild_snapshot(r.tenant_id, false);
    n_snap := n_snap + 1;
  end loop;

  -- each restaurant's daily report on the owner's WhatsApp, at its hour (009)
  n_rep := everwake.send_due_reports();

  -- online payments: one reminder, then the link expires and the branch is told (011)
  n_pay := everwake.payment_due();

  -- QR carts nobody paid for in time (016): gone from the cashier's list, their links closed
  with gone as (
    update everwake.qr_checkouts set status = 'expired'
     where status = 'awaiting_payment' and expires_at < now() returning id)
  update everwake.payments p set status = 'expired', updated_at = now()
    from gone where p.checkout_id = gone.id and p.status in ('creating', 'pending');
  get diagnostics n_qr = row_count;

  -- a supermarket's products that ran low (021): the branch is told, once each
  perform everwake.stock_alerts();

  -- guests who come back (019): WhatsApp follow-ups, paced; pushes and phones from the last days forgotten
  n_fu := everwake.retention_followups();
  delete from everwake.push_queue where created_at < now() - interval '2 days';
  delete from everwake.push_subscriptions where created_at < now() - interval '2 days';
  -- carts an assistant made (020), a week later
  delete from everwake.web_carts where created_at < now() - interval '7 days';

  return jsonb_build_object('takeovers_released', n_release, 'locks_cleared', n_locks, 'outbox_requeued', n_stuck,
                            'buffer_cleared', n_buf, 'busy_cleared', n_busy, 'snapshots_rebuilt', n_snap,
                            'reports_queued', n_rep, 'payments_due', n_pay, 'qr_payments_expired', n_qr,
                            'followups_queued', n_fu,
                            -- dashboards with "ready" pushes (019) or cashier-system work (020) waiting: the outbox workflow wakes them
                            'push_origins', everwake.push_due_origins());
end $$;


-- from 006_dashboard.sql -------------------------------------------------

-- ---------------------------------------------------------------------
-- Sign a restaurant up. The caller becomes its owner.
-- ---------------------------------------------------------------------
create or replace function everwake.create_tenant(p_name_ar text, p_name_en text, p_slug text default null,
                                                  p_country text default 'EG', p_timezone text default 'Africa/Cairo',
                                                  p_currency text default 'EGP', p_language text default 'ar',
                                                  p_kind text default 'restaurant')
returns uuid language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  v_uid   uuid := everwake.current_user_id();
  v_slug  text;
  v_base  text;
  v_i     int := 1;
  v_id    uuid;
  v_email text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email';
begin
  if coalesce(btrim(p_name_ar), '') = '' and coalesce(btrim(p_name_en), '') = '' then
    raise exception 'it needs a name';
  end if;
  v_base := coalesce(nullif(everwake.slugify(p_slug), ''), nullif(everwake.slugify(p_name_en), ''),
                     case when p_kind = 'supermarket' then 'shop_' else 'restaurant_' end || substr(md5(random()::text), 1, 6));
  if length(v_base) < 2 or v_base !~ '^[a-z]' then v_base := 'r_' || v_base; end if;
  v_slug := v_base;
  while exists (select 1 from everwake.tenants where slug = v_slug) loop
    v_i := v_i + 1;
    v_slug := left(v_base, 36) || '_' || v_i;
  end loop;

  insert into everwake.tenants (slug, name_ar, name_en, country, timezone, currency, currency_symbol_ar,
                                default_language, order_no_prefix, profile)
  values (v_slug, coalesce(nullif(btrim(p_name_ar), ''), btrim(p_name_en)), coalesce(nullif(btrim(p_name_en), ''), btrim(p_name_ar)),
          upper(coalesce(p_country, 'EG')), coalesce(p_timezone, 'Africa/Cairo'), upper(coalesce(p_currency, 'EGP')),
          everwake.currency_symbol(coalesce(p_currency, 'EGP')), case when p_language = 'en' then 'en' else 'ar' end,
          coalesce(nullif(upper(left(regexp_replace(v_slug, '[^a-z]', '', 'g'), 3)), ''), 'EW'),
          jsonb_build_object('brand_facts', jsonb_build_array()))
  returning id into v_id;
  -- a supermarket (021): no agent, a counted stock, its own words for the customers
  if p_kind = 'supermarket' then
    update everwake.tenants set kind = 'supermarket', agent_enabled = false, settings = everwake.shop_settings() where id = v_id;
  end if;

  if v_uid is not null then
    insert into everwake.tenant_members (tenant_id, user_id, role, email, display_name)
    values (v_id, v_uid, 'owner', v_email, split_part(coalesce(v_email, ''), '@', 1));
  end if;
  perform everwake.provision_tenant_views(v_id);
  perform everwake.rebuild_snapshot(v_id);
  return v_id;
end $$;

create or replace function everwake.my_tenants()
returns jsonb language sql stable security definer set search_path = everwake, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'slug', t.slug, 'kind', coalesce(to_jsonb(t) ->> 'kind', 'restaurant'), 'name_ar', t.name_ar, 'name_en', t.name_en, 'status', t.status,
           'agent_enabled', t.agent_enabled, 'currency', t.currency, 'currency_symbol', t.currency_symbol_ar,
           'timezone', t.timezone, 'default_language', t.default_language,
           'role', everwake.member_role(t.id)) order by t.name_en), '[]'::jsonb)
    from everwake.tenants t
   where everwake.member_role(t.id) is not null
$$;

-- ---------------------------------------------------------------------
-- What still stands between the restaurant and going live
-- ---------------------------------------------------------------------
create or replace function everwake.onboarding_checklist(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare
  t   everwake.tenants%rowtype;
  s   jsonb;
  pr  jsonb;
  n_br int; n_br_ok int; n_br_deliv int; n_br_zoned int; n_items int; n_priced int; n_photos int;
  n_pages int; n_ch int; n_ch_ok int; n_test int; n_cat int; n_know int;
  items jsonb := '[]'::jsonb;
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager', 'staff']);
  select * into t from everwake.tenants where id = p_tenant;
  if t.kind = 'supermarket' then return everwake.shop_checklist(p_tenant); end if;
  s := everwake.merged_settings(t.settings);
  pr := everwake.merged_profile(t.profile);

  select count(*), count(*) filter (where coalesce(address_ar, '') <> '' and hours <> '{}'::jsonb),
         count(*) filter (where delivery_enabled),
         count(*) filter (where delivery_enabled and (exists (select 1 from everwake.delivery_zones z where z.branch_id = b.id and z.is_active)
                                                     or (lat is not null and lng is not null)))
    into n_br, n_br_ok, n_br_deliv, n_br_zoned
    from everwake.branches b where b.tenant_id = p_tenant and b.is_active;
  select count(*), count(*) filter (where price is not null) into n_items, n_priced
    from everwake.menu_items where tenant_id = p_tenant and is_active;
  select count(*) into n_cat from everwake.menu_categories where tenant_id = p_tenant and is_active;
  select count(distinct i.id) into n_photos from everwake.menu_items i join everwake.item_media m on m.item_id = i.id
   where i.tenant_id = p_tenant and i.is_active;
  select count(*) into n_pages from everwake.menu_media where tenant_id = p_tenant and is_active;
  select count(*), count(*) filter (where status = 'connected') into n_ch, n_ch_ok
    from everwake.whatsapp_channels where tenant_id = p_tenant and is_active;
  select count(*) into n_test from everwake.orders where tenant_id = p_tenant and status <> 'draft';
  select count(*) into n_know from everwake.knowledge_entries where tenant_id = p_tenant and is_active;

  items := jsonb_build_array(
    jsonb_build_object('key', 'profile', 'label', 'Restaurant profile and the agent''s name', 'required', true,
                       'done', coalesce(pr ->> 'about_ar', '') <> '' or coalesce(pr ->> 'about_en', '') <> '',
                       'detail', 'Tell the agent what the restaurant is, its tone and its key facts.', 'href', 'settings/agent'),
    jsonb_build_object('key', 'branches', 'label', 'Branches with address and opening hours', 'required', true,
                       'done', n_br > 0 and n_br_ok = n_br,
                       'detail', n_br_ok || ' of ' || n_br || ' branches complete', 'href', 'branches'),
    jsonb_build_object('key', 'zones', 'label', 'Delivery zones', 'required', n_br_deliv > 0,
                       'done', n_br > 0 and (n_br_deliv = 0 or n_br_zoned = n_br_deliv),
                       'detail', n_br_zoned || ' of ' || n_br_deliv || ' delivering branches have a zone or a map pin', 'href', 'zones'),
    jsonb_build_object('key', 'menu', 'label', 'Menu with prices', 'required', true,
                       'done', n_cat > 0 and n_priced >= 3,
                       'detail', n_priced || ' of ' || n_items || ' dishes have a price', 'href', 'menu'),
    jsonb_build_object('key', 'photos', 'label', 'Dish photos', 'required', false,
                       'done', n_items > 0 and n_photos * 2 >= n_items,
                       'detail', n_photos || ' of ' || n_items || ' dishes have a photo', 'href', 'menu'),
    jsonb_build_object('key', 'menu_pages', 'label', 'Full menu pictures or PDF', 'required', false,
                       'done', n_pages > 0, 'detail', n_pages || ' pages', 'href', 'menu/pages'),
    jsonb_build_object('key', 'payment', 'label', 'Payment methods', 'required', true,
                       'done', jsonb_array_length(coalesce(s -> 'payment_methods', '[]'::jsonb)) > 0,
                       'detail', coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(s -> 'payment_methods') x), ''),
                       'href', 'settings/ordering'),
    jsonb_build_object('key', 'knowledge', 'label', 'Answers to common questions', 'required', false,
                       'done', n_know > 0, 'detail', n_know || ' answers', 'href', 'settings/knowledge'),
    jsonb_build_object('key', 'whatsapp', 'label', 'WhatsApp number connected', 'required', true,
                       'done', n_ch_ok > 0, 'detail', n_ch_ok || ' of ' || n_ch || ' numbers connected', 'href', 'settings/whatsapp'),
    jsonb_build_object('key', 'test_order', 'label', 'A test order placed from a test number', 'required', false,
                       'done', n_test > 0, 'detail', n_test || ' orders so far', 'href', 'settings/ordering'));

  return jsonb_build_object(
    'status', t.status, 'live_at', t.live_at, 'items', items,
    'ready', not exists (select 1 from jsonb_array_elements(items) i
                          where (i ->> 'required')::boolean and not (i ->> 'done')::boolean));
end $$;


-- from 007_security.sql --------------------------------------------------

-- functions the dashboard calls
grant execute on function
  everwake.current_user_id(), everwake.member_role(uuid), everwake.is_platform_admin(), everwake.my_tenant_ids(),
  everwake.my_editor_tenant_ids(), everwake.can_see_branch(uuid, uuid),
  everwake.norm(text), everwake.digits(text), everwake.fmt_money(numeric), everwake.haversine_km(double precision, double precision, double precision, double precision),
  everwake.point_in_polygon(double precision, double precision, jsonb), everwake.day_windows(jsonb, int),
  everwake.is_open_at(jsonb, timestamp), everwake.branch_state(uuid), everwake.zones_at(uuid, double precision, double precision),
  everwake.match_area(uuid, text), everwake.default_settings(), everwake.default_profile(), everwake.merged_settings(jsonb),
  everwake.merged_profile(jsonb), everwake.render_template(text, jsonb),
  everwake.create_tenant(text, text, text, text, text, text, text, text), everwake.my_tenants(),
  everwake.onboarding_checklist(uuid), everwake.go_live(uuid, boolean),
  everwake.publish_menu(uuid, jsonb, text, uuid, uuid), everwake.save_item_choices(uuid, jsonb),
  everwake.analytics(uuid, timestamptz, timestamptz),
  everwake.save_channel(uuid, jsonb), everwake.remove_channel(uuid), everwake.channel_webhook_token(uuid),
  everwake.invite_member(uuid, text, text, uuid[]), everwake.accept_invites(),
  everwake.update_member(uuid, uuid, text, uuid[], text), everwake.remove_member(uuid, uuid),
  everwake.set_agent_enabled(uuid, boolean, text, boolean), everwake.pause_status(uuid),
  everwake.take_over(bigint, text), everwake.hand_back(bigint),
  everwake.send_staff_message(bigint, text, text, text, text, text),
  everwake.mark_read(bigint), everwake.resolve_attention(bigint),
  everwake.set_order_status(bigint, text, text, boolean, text),
  everwake.set_item_availability(uuid, boolean, uuid, timestamptz), everwake.set_option_availability(uuid, boolean),
  everwake.set_branch_busy(uuid, int, text), everwake.set_branch_accepting(uuid, boolean)
  to authenticated;


-- from 009_growth.sql ----------------------------------------------------

-- ---------------------------------------------------------------------
-- The daily report on the owner's WhatsApp
-- settings.daily_report = { enabled, numbers: ["010…"], time: "10:00" }
-- It covers the 24 hours before it is sent.
-- ---------------------------------------------------------------------
create or replace function everwake.report_text(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns text language plpgsql stable as $$
declare
  t   everwake.tenants%rowtype;
  s   jsonb;
  v_pct numeric;
  a   record;
  l   jsonb;
  v   text;
  x   text;
  sym text;
begin
  select * into t from everwake.tenants where id = p_tenant;
  if t.kind = 'supermarket' then return everwake.shop_report_text(p_tenant, p_from, p_to); end if;      -- 021
  s := everwake.merged_settings(t.settings);
  v_pct := coalesce((s ->> 'aggregator_commission_percent')::numeric, 25);
  sym := ' ' || coalesce(nullif(t.currency_symbol_ar, ''), 'ج');
  select count(*) filter (where status not in ('rejected', 'cancelled')) as orders,
         count(*) filter (where status in ('rejected', 'cancelled')) as refused,
         count(*) filter (where status not in ('rejected', 'cancelled') and delivery_method = 'delivery') as delivery,
         coalesce(sum(total) filter (where status not in ('rejected', 'cancelled')), 0) as revenue
    into a
    from everwake.orders where tenant_id = p_tenant and status <> 'draft' and placed_at >= p_from and placed_at < p_to;
  l := everwake.lost_sales_data(p_tenant, p_from, p_to);

  v := '📊 تقرير ' || coalesce(nullif(t.name_ar, ''), t.name_en) || E'\n'
       || 'من ' || to_char(p_from at time zone t.timezone, 'DD/MM HH24:MI') || ' لـ ' || to_char(p_to at time zone t.timezone, 'DD/MM HH24:MI')
       || E'\n\n'
       || '🧾 الطلبات: ' || a.orders || case when a.orders > 0 then ' (' || a.delivery || ' توصيل · ' || (a.orders - a.delivery) || ' استلام)' else '' end
       || case when a.refused > 0 then ' · اتلغى/اترفض ' || a.refused else '' end || E'\n'
       || '💰 المبيعات: ' || everwake.fmt_int(a.revenue) || sym
       || case when a.orders > 0 then ' · متوسط الطلب ' || everwake.fmt_int(a.revenue / a.orders) || sym else '' end || E'\n'
       || '💸 وفّرت عمولة: ' || everwake.fmt_int(a.revenue * v_pct / 100) || sym || ' (مقارنة بـ ' || trim_scale(v_pct) || '% عمولة التطبيقات)';

  select string_agg(i || '. ' || name || ' (' || trim_scale(q) || ')', ' · ' order by i) into x
    from (select row_number() over (order by sum(oi.quantity) desc) as i, oi.name, sum(oi.quantity) as q
            from everwake.order_items oi join everwake.orders o on o.id = oi.order_id
           where o.tenant_id = p_tenant and o.status not in ('draft', 'rejected', 'cancelled')
             and o.placed_at >= p_from and o.placed_at < p_to and not oi.is_gift
           group by oi.name order by sum(oi.quantity) desc limit 3) q;
  if x is not null then v := v || E'\n' || '🔥 الأكتر طلباً: ' || x; end if;

  if (select count(*) from everwake.branches where tenant_id = p_tenant and is_active) > 1 then
    select string_agg(coalesce(b.name_ar, '—') || ' ' || n || ' · ' || everwake.fmt_int(r) || sym, ' | ' order by r desc) into x
      from (select branch_id, count(*) as n, sum(total) as r from everwake.orders
             where tenant_id = p_tenant and status not in ('draft', 'rejected', 'cancelled') and placed_at >= p_from and placed_at < p_to
             group by branch_id) q left join everwake.branches b on b.id = q.branch_id;
    if x is not null then v := v || E'\n' || '🏪 الفروع: ' || x; end if;
  end if;

  v := v || E'\n' || '👥 عملاء جداد: ' || (select count(*) from everwake.customers where tenant_id = p_tenant and first_seen_at >= p_from and first_seen_at < p_to);

  select string_agg(d.name || ' ' || n || ' طلب' || case when c > 0 then ' (كاش ' || everwake.fmt_int(c) || sym || ')' else '' end, ' · ' order by n desc) into x
    from (select driver_id, count(*) as n,
                 coalesce(sum(total) filter (where coalesce(payment_method, 'cash') ilike '%cash%' or payment_method ilike '%كاش%'), 0) as c
            from everwake.orders where tenant_id = p_tenant and status = 'delivered' and driver_id is not null
             and completed_at >= p_from and completed_at < p_to group by driver_id) q
    join everwake.drivers d on d.id = q.driver_id;
  if x is not null then v := v || E'\n' || '🛵 الطيارين: ' || x; end if;

  -- table bookings (010): asked for in the period, and what still waits for the team
  select case when count(*) = 0 and count(*) filter (where status = 'requested') = 0 then null
              else count(*) || ' طلب حجز' || case when count(*) filter (where status = 'requested') > 0
                                                 then ' · مستنيين تأكيد: ' || count(*) filter (where status = 'requested') else '' end end
    into x
    from everwake.reservations where tenant_id = p_tenant and status <> 'draft' and requested_at >= p_from and requested_at < p_to;
  if x is not null then v := v || E'\n' || '🍽 الحجوزات: ' || x; end if;

  v := v || E'\n\n' || '⚠️ فرص ضايعة:'
       || E'\n' || '• سلات مكملتش: ' || (l -> 'abandoned' ->> 'count')
       || case when (l -> 'abandoned' ->> 'value')::numeric > 0 then ' (بقيمة ' || everwake.fmt_int((l -> 'abandoned' ->> 'value')::numeric) || sym || ')' else '' end
       || E'\n' || '• برّه مناطق التوصيل: ' || (l -> 'out_of_area' ->> 'count')
       || coalesce(' — أكتر منطقة: ' || (select ar ->> 'area' from jsonb_array_elements(l -> 'out_of_area' -> 'areas') ar
                                        where ar ->> 'area' <> '—' limit 1), '')
       || E'\n' || '• كتبوا والفروع مقفولة: ' || (l -> 'while_closed' ->> 'count')
       || case when (l ->> 'handoffs')::int > 0 then E'\n' || '🙋 محادثات محتاجة حد من الفريق: ' || (l ->> 'handoffs') else '' end;
  return v;
end $$;


-- from 016_qr_ordering.sql -----------------------------------------------

-- ---------------------------------------------------------------------
-- The menu a QR code opens (public: the code is the key)
-- ---------------------------------------------------------------------
create or replace function everwake.qr_menu(p_code text)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  q  everwake.qr_codes%rowtype;
  t  everwake.tenants%rowtype;
  b  everwake.branches%rowtype;
  s  jsonb;
  lk jsonb;
  qs jsonb;
  acct boolean;
begin
  select * into q from everwake.qr_codes where code = p_code and is_active;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  select * into b from everwake.branches where id = q.branch_id;
  if t.status in ('suspended', 'cancelled') or not b.is_active then return jsonb_build_object('ok', false, 'error', 'CLOSED'); end if;
  update everwake.qr_codes set scans = scans + 1 where id = q.id;
  perform everwake.ensure_snapshot(t.id);
  select lookup into lk from everwake.menu_snapshot where tenant_id = t.id and scope = b.id::text;
  s := everwake.merged_settings(t.settings);
  qs := coalesce(s -> 'qr_ordering', '{}'::jsonb);
  select coalesce(a.enabled and a.public_key is not null and a.secret_key_id is not null, false) into acct
    from everwake.payment_accounts a where a.tenant_id = t.id;

  return jsonb_build_object(
    'ok', true,
    'restaurant', jsonb_build_object('kind', t.kind, 'name_ar', t.name_ar, 'name_en', t.name_en, 'currency', t.currency,
                                     'currency_symbol', t.currency_symbol_ar, 'language', t.default_language,
                                     'logo_url', t.profile -> 'brand' ->> 'logo_url', 'color', t.profile -> 'brand' ->> 'color'),
    'branch', jsonb_build_object('id', b.id, 'code', b.code, 'name_ar', b.name_ar, 'name_en', b.name_en,
                                 'state', everwake.branch_state(b.id), 'busy_reason', b.busy_reason,
                                 'hours_text_ar', b.hours_text_ar, 'prep_minutes', coalesce(b.prep_minutes, 15),
                                 'vat_percent', b.vat_percent, 'price_note_ar', b.price_note_ar),
    'table', q.table_label,
    'pay', jsonb_build_object('card', coalesce(acct, false) and coalesce((qs ->> 'card')::boolean, true),
                              'cash', coalesce((qs ->> 'cash')::boolean, true)),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name_ar', c.name_ar, 'name_en', c.name_en, 'items', c.items)
                       order by c.sort, c.name_ar)
        from (select cat.id, cat.name_ar, cat.name_en, cat.sort,
                     jsonb_agg(jsonb_build_object(
                       'code', e.key, 'name', e.value ->> 'name', 'name_en', e.value ->> 'name_en', 'desc', e.value ->> 'desc',
                       'price', (e.value ->> 'price')::numeric, 'unit', e.value ->> 'unit',
                       'qty_step', (e.value ->> 'qty_step')::numeric, 'min_qty', (e.value ->> 'min_qty')::numeric,
                       'signature', coalesce((e.value ->> 'signature')::boolean, false) or coalesce((e.value ->> 'featured')::boolean, false),
                       -- a counted product (021) can be bought while there is enough of it; how many is said when few are left
                       'available', coalesce((e.value ->> 'available')::boolean, true) and (e.value ->> 'sold_out_until') is null
                                    and (sl.qty is null or sl.qty >= everwake.stock_least(mi.unit, mi.qty_step, mi.min_qty)),
                       'left', case when sl.qty <= 20 then greatest(sl.qty, 0) end,
                       'photo', (select m.url from everwake.item_media m where m.item_id = (e.value ->> 'id')::uuid
                                  order by m.is_primary desc, m.sort limit 1),
                       'levels', coalesce(lk -> 'choices' -> e.key -> 'levels', '[]'::jsonb))
                       order by mi.sort, e.value ->> 'name') as items
                from jsonb_each(coalesce(lk -> 'items', '{}'::jsonb)) e
                join everwake.menu_items mi on mi.id = (e.value ->> 'id')::uuid
                left join everwake.menu_categories cat on cat.id = (e.value ->> 'category_id')::uuid
                left join everwake.stock_levels sl on t.kind = 'supermarket' and sl.item_id = mi.id and sl.branch_id = b.id
               where coalesce((e.value ->> 'orderable')::boolean, true) or q.table_label is not null
               group by cat.id, cat.name_ar, cat.name_en, cat.sort) c), '[]'::jsonb),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object('title_ar', o.title_ar, 'title_en', o.title_en, 'description_ar', o.description_ar,
                                          'every_nth_order', o.every_nth_order, 'kind', o.kind) order by o.priority)
        from everwake.offers o
       where o.tenant_id = t.id and o.is_active and o.promo_code is null
         and (o.ends_at is null or o.ends_at > now()) and (o.starts_at is null or o.starts_at <= now())
         and (cardinality(o.branch_ids) = 0 or b.id = any (o.branch_ids))), '[]'::jsonb),
    'pairs', everwake.item_pairs(t.id),
    'retention', everwake.retention_public(t.id));    -- the welcome gift, how "ready" reaches them (019)
end $$;

-- what the server needs to price a QR cart (the dashboard prices it, the same way the agent's cart does)
-- p_codes: only what this cart needs (a supermarket has thousands of products)
create or replace function everwake.qr_pricing_context(p_code text, p_phone text default null, p_reward text default null, p_codes text[] default null)
returns jsonb language plpgsql as $$
declare
  q everwake.qr_codes%rowtype;
  t everwake.tenants%rowtype;
  b everwake.branches%rowtype;
  v_phone text;
  v_cust bigint;
  lk jsonb; v_offers jsonb; v_codes text[];
begin
  select * into q from everwake.qr_codes where code = p_code and is_active;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  select * into b from everwake.branches where id = q.branch_id;
  perform everwake.ensure_snapshot(t.id);
  select lookup into lk from everwake.menu_snapshot where tenant_id = t.id and scope = b.id::text;
  select lookup -> 'offers' into v_offers from everwake.menu_snapshot where tenant_id = t.id and scope = 'all';
  -- … and what an offer may give away with it
  v_codes := p_codes || coalesce((select array_agg(o ->> 'free_item_code') from jsonb_array_elements(v_offers) o where o ->> 'free_item_code' is not null), '{}');
  v_phone := everwake.wa_phone(p_phone, t.country);
  if v_phone is not null then
    select ci.customer_id into v_cust from everwake.customer_identities ci
     where ci.tenant_id = t.id and ci.kind = 'phone' and ci.value = v_phone limit 1;
  end if;
  return jsonb_build_object(
    'ok', true, 'kind', t.kind, 'tenant_id', t.id, 'branch_id', b.id, 'branch_state', everwake.branch_state(b.id), 'timezone', t.timezone,
    'vat_percent', b.vat_percent, 'currency', t.currency,
    'items', case when p_codes is null then lk -> 'items'
                  else (select coalesce(jsonb_object_agg(x, lk -> 'items' -> x), '{}'::jsonb) from (select distinct unnest(v_codes) as x) c where lk -> 'items' ? x) end,
    'choices', case when p_codes is null then lk -> 'choices'
                    else (select coalesce(jsonb_object_agg(x, lk -> 'choices' -> x), '{}'::jsonb) from (select distinct unnest(v_codes) as x) c where lk -> 'choices' ? x) end,
    'offers', v_offers,
    -- a supermarket's counted products (021): what is left of each
    'stock', case when t.kind = 'supermarket' then (
       select coalesce(jsonb_object_agg(i.code, greatest(l.qty, 0)), '{}'::jsonb) from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id
        where l.branch_id = b.id and (v_codes is null or i.code = any (v_codes))) end,
    'orders_count', coalesce((select count(*) from everwake.orders o
                               where o.tenant_id = t.id and o.customer_id = v_cust
                                 and o.status not in ('draft', 'rejected', 'cancelled')), 0),
    'table', q.table_label,
    -- a gift code the guest typed (019): its offer's hidden code lets the offer apply
    'reward', case when nullif(btrim(coalesce(p_reward, '')), '') is not null then everwake.reward_check(t.id, p_reward) end);
end $$;

-- ---------------------------------------------------------------------
-- A priced cart waits for its money (called by the dashboard, which priced it)
-- p: code, cart {items}, totals {subtotal, discount_total, applied_offers, vat, total},
--    payment_method card|cash, customer {full_name, phone}, notes
-- ---------------------------------------------------------------------
create or replace function everwake.qr_checkout_create(p jsonb)
returns jsonb language plpgsql as $$
declare
  q       everwake.qr_codes%rowtype;
  t       everwake.tenants%rowtype;
  b       everwake.branches%rowtype;
  v_state text;
  v_phone text;
  v_name  text := nullif(btrim(p -> 'customer' ->> 'full_name'), '');
  v_cust  bigint;
  v_ticket int;
  c       everwake.qr_checkouts%rowtype;
  tot     jsonb := coalesce(p -> 'totals', '{}'::jsonb);
  v_short jsonb;
begin
  select * into q from everwake.qr_codes where code = p ->> 'code' and is_active;
  -- a branch's online code has its own checkout, with an address and a delivery fee (020)
  if not found or to_jsonb(q) ->> 'kind' = 'online' then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  select * into b from everwake.branches where id = q.branch_id;
  v_state := everwake.branch_state(b.id);
  if v_state in ('closed', 'not_accepting', 'paused') then
    return jsonb_build_object('ok', false, 'error', 'BRANCH_CLOSED', 'hours', b.hours_text_ar);
  end if;
  if v_state = 'busy' then return jsonb_build_object('ok', false, 'error', 'BRANCH_BUSY', 'reason', b.busy_reason); end if;
  if jsonb_array_length(coalesce(p -> 'cart' -> 'items', '[]'::jsonb)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'EMPTY');
  end if;
  if p ->> 'payment_method' not in ('card', 'cash') then return jsonb_build_object('ok', false, 'error', 'PAYMENT'); end if;
  if t.kind = 'supermarket' then
    v_short := everwake.stock_short(t.id, b.id, p -> 'cart' -> 'items');
    if v_short is not null then return jsonb_build_object('ok', false, 'error', 'NOT_ENOUGH', 'items', v_short); end if;
  end if;

  -- the customer, by the number they gave (the same person as their WhatsApp chats)
  v_phone := everwake.wa_phone(p -> 'customer' ->> 'phone', t.country);
  if v_phone is not null then
    select ci.customer_id into v_cust from everwake.customer_identities ci
     where ci.tenant_id = t.id and ci.kind = 'phone' and ci.value = v_phone limit 1;
    if v_cust is null then
      insert into everwake.customers as cu (tenant_id, wa_id, reply_to, phone, full_name, display_name, language)
      values (t.id, v_phone, v_phone, v_phone, v_name, v_name, t.default_language)
      on conflict (tenant_id, wa_id) do update set full_name = coalesce(cu.full_name, excluded.full_name)
      returning id into v_cust;
      insert into everwake.customer_identities (tenant_id, kind, value, customer_id)
      values (t.id, 'phone', v_phone, v_cust) on conflict do nothing;
    end if;
  end if;

  -- the ticket at the counter: 1, 2, 3… each day, per branch
  select coalesce(max(x.ticket), 0) + 1 into v_ticket
    from everwake.qr_checkouts x
   where x.branch_id = b.id and (x.created_at at time zone t.timezone)::date = (now() at time zone t.timezone)::date;

  insert into everwake.qr_checkouts (tenant_id, branch_id, qr_code_id, ticket, table_label, cart, subtotal, discount_total,
                                     applied_offers, vat, total, currency, payment_method, customer, customer_id, notes, expires_at)
  values (t.id, b.id, q.id, v_ticket, q.table_label, p -> 'cart', (tot ->> 'subtotal')::numeric,
          coalesce((tot ->> 'discount_total')::numeric, 0), coalesce(tot -> 'applied_offers', '[]'::jsonb),
          (tot ->> 'vat')::numeric, (tot ->> 'total')::numeric, t.currency, p ->> 'payment_method',
          jsonb_strip_nulls(jsonb_build_object('full_name', v_name, 'phone', case when v_phone is not null then '0' || substr(v_phone, 3) end)),
          v_cust, nullif(btrim(p ->> 'notes'), ''),
          now() + case when p ->> 'payment_method' = 'cash' then interval '30 minutes' else interval '20 minutes' end)
  returning * into c;
  return jsonb_build_object('ok', true, 'token', c.token, 'ticket', c.ticket, 'total', c.total, 'payment_method', c.payment_method);
end $$;

-- ---------------------------------------------------------------------
-- The money arrived: the checkout becomes an order for the kitchen
-- ---------------------------------------------------------------------
create or replace function everwake.qr_checkout_paid(p_checkout bigint, p_method text, p_user uuid default null)
returns jsonb language plpgsql as $$
declare
  c       everwake.qr_checkouts%rowtype;
  t       everwake.tenants%rowtype;
  b       everwake.branches%rowtype;
  o       everwake.orders%rowtype;
  v_seq   bigint;
  v_no    text;
  v_wa    text;
  v_conv  bigint;
  v_load  int;
  v_min   int;
  v_lang  text;
  v_fp    text;
begin
  select * into c from everwake.qr_checkouts where id = p_checkout for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if c.order_id is not null then
    select * into o from everwake.orders where id = c.order_id;
    return jsonb_build_object('ok', true, 'order_id', o.id, 'order_no', o.order_no, 'already', true);
  end if;
  -- cash is taken only while the cart still waits; a card payment counts even after it expired (the money arrived)
  -- cod = an online order (020) to be paid in cash when it arrives or is collected
  if c.status = 'cancelled' or (p_method in ('cash', 'cod') and c.status <> 'awaiting_payment') then
    return jsonb_build_object('ok', false, 'error', 'NOT_WAITING', 'status', c.status);
  end if;
  select * into t from everwake.tenants where id = c.tenant_id;
  select * into b from everwake.branches where id = c.branch_id;

  update everwake.tenants set order_seq = order_seq + 1 where id = t.id returning order_seq into v_seq;
  v_no := t.order_no_prefix || '-' || v_seq;
  v_wa := coalesce(c.wa_id, 'qr-' || substr(c.token, 1, 16));
  select id into v_conv from everwake.conversations where tenant_id = t.id and wa_id = v_wa;

  -- the wait: the branch's own time, plus the orders ahead of it
  select count(*) into v_load from everwake.orders x
   where x.branch_id = b.id and x.status in ('placed', 'accepted', 'preparing') and x.placed_at > now() - interval '3 hours';
  v_min := coalesce(b.prep_minutes, 15) + least(v_load, 20) * 2;
  v_lang := coalesce(t.default_language, 'ar');

  insert into everwake.orders (tenant_id, order_no, customer_id, conversation_id, wa_id, branch_id, status, source, cart,
                               currency, subtotal, discount_total, applied_offers, vat, delivery_fee, total, delivery_method,
                               payment_method, payment_status, paid_at, paid_amount, customer, address_text, notes, eta_text,
                               placed_at, ready_by, qr_token, table_label, checkout_id, address, location, zone_id)
  values (t.id, v_no, c.customer_id, v_conv, v_wa, b.id, 'placed', c.channel, c.cart, c.currency, c.subtotal, c.discount_total,
          c.applied_offers, c.vat, case when c.fulfilment = 'delivery' then c.delivery_fee else 0 end, c.total,
          coalesce(c.fulfilment, case when c.table_label is null then 'pickup' else 'dine_in' end),
          case when p_method = 'card' then 'online' else 'cash' end, case when p_method = 'cod' then 'none' else 'paid' end,
          case when p_method <> 'cod' then now() end, case when p_method <> 'cod' then c.total end, c.customer,
          case when c.table_label is not null then 'ترابيزة ' || c.table_label else coalesce(c.address_text, 'استلام من الفرع') end,
          c.notes, coalesce(c.eta_text, v_min || ' دقيقة'), now(), now() + make_interval(mins => v_min), c.token, c.table_label, c.id,
          c.address, c.location, c.zone_id)
  returning * into o;

  insert into everwake.order_items (tenant_id, order_id, line_no, item_id, item_code, name, unit, quantity,
                                    unit_price, line_total, choices, notes, is_gift)
  select t.id, o.id, x.n::int, nullif(x.i ->> 'item_id', '')::uuid, x.i ->> 'code',
         coalesce(x.i ->> 'display_name', x.i ->> 'item_name', '?'), x.i ->> 'unit',
         coalesce((x.i ->> 'quantity')::numeric, 1), (x.i ->> 'unit_price')::numeric, (x.i ->> 'line_total')::numeric,
         coalesce(x.i -> 'choices', '[]'::jsonb), nullif(x.i ->> 'notes', ''), coalesce((x.i ->> 'gift')::boolean, false)
    from jsonb_array_elements(coalesce(c.cart -> 'items', '[]'::jsonb)) with ordinality as x(i, n);

  insert into everwake.order_events (tenant_id, order_id, status, by_role, by_user, note)
  values (t.id, o.id, 'placed', 'system', null, case when c.channel = 'qr' then 'QR' else c.channel end || coalesce(' · ' || nullif(c.table_label, '') , ''));
  if p_method <> 'cod' then
    insert into everwake.order_events (tenant_id, order_id, status, by_role, by_user, note)
    values (t.id, o.id, 'payment_paid', case when p_user is null then 'system' else 'staff' end, p_user,
            everwake.money_text(c.total, t.currency_symbol_ar) || case when p_method = 'cash' then ' · كاش' else ' · أونلاين' end);
  end if;

  if c.customer_id is not null then
    update everwake.customers
       set orders_count = orders_count + 1, total_spent = total_spent + coalesce(o.total, 0), last_order_id = o.id, last_order_at = now(),
           full_name = coalesce(full_name, nullif(c.customer ->> 'full_name', ''))
     where id = c.customer_id;
  end if;
  -- 'paid' here = on its way to the kitchen; cash on delivery shows as unpaid on the order itself
  update everwake.qr_checkouts set status = 'paid', paid_at = now(), order_id = o.id where id = c.id;

  -- an online order (020): its address is remembered, and the branch's WhatsApp hears about it
  if c.fulfilment = 'delivery' and c.address is not null and c.customer_id is not null then
    v_fp := md5(everwake.norm(concat_ws('|', c.address ->> 'area', c.address ->> 'street', c.address ->> 'building',
                                        c.address ->> 'floor', c.address ->> 'apartment')));
    insert into everwake.customer_addresses as a
      (tenant_id, customer_id, fingerprint, area, street, building, floor, apartment, landmark, lat, lng, maps_url, zone_id, branch_id, address_text)
    values (t.id, c.customer_id, v_fp, c.address ->> 'area', c.address ->> 'street', c.address ->> 'building', c.address ->> 'floor',
            c.address ->> 'apartment', c.address ->> 'landmark', (c.location ->> 'lat')::double precision,
            (c.location ->> 'lng')::double precision, c.location ->> 'maps_url', c.zone_id, b.id, c.address_text)
    on conflict (customer_id, fingerprint) do update
      set use_count = a.use_count + 1, last_used_at = now(), lat = coalesce(excluded.lat, a.lat), lng = coalesce(excluded.lng, a.lng),
          maps_url = coalesce(excluded.maps_url, a.maps_url), zone_id = coalesce(excluded.zone_id, a.zone_id),
          landmark = coalesce(excluded.landmark, a.landmark), address_text = excluded.address_text;
  end if;
  if c.channel <> 'qr' then perform everwake.online_order_ticket(o); end if;

  -- they asked for WhatsApp before paying: the order number and the wait, there too
  if v_conv is not null then
    perform everwake.queue_customer_message(t.id, v_wa, 'order_status',
      case when t.kind = 'supermarket' then
             case when v_lang = 'en' then 'Your order ' || v_no || ' is confirmed ✅ ' || case when c.fulfilment = 'delivery' then 'We are putting it together and will bring it to you' else 'It will be ready to collect in about ' || v_min || ' minutes' end || '. We will message you here.'
                  else 'طلبك رقم ' || v_no || ' اتأكد ✅ ' || case when c.fulfilment = 'delivery' then 'بنجهزه ونبعتهولك' else 'هيكون جاهز للاستلام خلال حوالي ' || v_min || ' دقيقة' end || '، وهنبعتلك هنا أول بأول.' end
           when c.fulfilment is not null then
             case when v_lang = 'en' then 'Your order ' || v_no || ' is in 👨‍🍳 ' || case when c.fulfilment = 'delivery' then 'We are preparing it for delivery' else 'Ready to collect in about ' || v_min || ' minutes' end || ' — we will message you here.'
                  else 'طلبك رقم ' || v_no || ' اتأكد 👨‍🍳 ' || case when c.fulfilment = 'delivery' then 'بنجهزه ونبعتهولك' else 'هيكون جاهز للاستلام خلال حوالي ' || v_min || ' دقيقة' end || '، وهنبعتلك هنا أول بأول.' end
           when v_lang = 'en' then 'Your order ' || v_no || ' is in 👨‍🍳 Ready in about ' || v_min || ' minutes — we will message you here.'
           else 'طلبك رقم ' || v_no || ' اتأكد 👨‍🍳 هيكون جاهز خلال حوالي ' || v_min || ' دقيقة، وهنبعتلك هنا أول ما يجهز.' end);
  end if;
  return jsonb_build_object('ok', true, 'order_id', o.id, 'order_no', v_no, 'ready_by', o.ready_by, 'minutes', v_min);
end $$;

-- ---------------------------------------------------------------------
-- The customer's waiting page (public: the token is the key)
-- ---------------------------------------------------------------------
create or replace function everwake.qr_status(p_token text)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare
  c  everwake.qr_checkouts%rowtype;
  o  everwake.orders%rowtype;
  t  everwake.tenants%rowtype;
  b  everwake.branches%rowtype;
  wa text;
begin
  select * into c from everwake.qr_checkouts where token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = c.tenant_id;
  select * into b from everwake.branches where id = c.branch_id;
  if c.order_id is not null then select * into o from everwake.orders where id = c.order_id; end if;
  select ch.phone_number into wa from everwake.whatsapp_channels ch where ch.tenant_id = t.id and ch.is_active order by ch.created_at limit 1;
  return jsonb_build_object(
    'ok', true,
    'restaurant', jsonb_build_object('kind', t.kind, 'name_ar', t.name_ar, 'name_en', t.name_en, 'currency_symbol', t.currency_symbol_ar,
                                     'logo_url', t.profile -> 'brand' ->> 'logo_url', 'color', t.profile -> 'brand' ->> 'color',
                                     'language', t.default_language),
    'branch', jsonb_build_object('name_ar', b.name_ar, 'name_en', b.name_en),
    'ticket', c.ticket, 'table', c.table_label, 'payment_method', c.payment_method,
    -- an online order (020): delivery or pickup, where to, and whether WhatsApp still has to confirm it
    'online', case when c.fulfilment is not null then jsonb_build_object(
                'fulfilment', c.fulfilment, 'address', c.address_text, 'delivery_fee', c.delivery_fee, 'fee_known', c.fulfilment = 'pickup' or c.delivery_fee is not null,
                'subtotal', c.subtotal, 'discount_total', c.discount_total, 'vat', c.vat, 'eta', c.eta_text, 'slug', t.slug,
                'confirm', c.payment_method = 'cash' and c.order_id is null, 'paid', o.payment_status = 'paid',
                'branch', jsonb_build_object('address_ar', b.address_ar, 'address_en', b.address_en, 'maps_url', b.maps_url, 'phone', b.phone)) end,
    'status', case when c.status = 'awaiting_payment' and c.expires_at < now() then 'expired' else c.status end,
    'expires_at', c.expires_at, 'total', c.total, 'cancel_reason', c.cancel_reason,
    'items', (select jsonb_agg(jsonb_build_object('name', coalesce(i ->> 'display_name', i ->> 'item_name'), 'quantity', i -> 'quantity',
                                                  'unit', i ->> 'unit', 'line_total', i -> 'line_total', 'gift', coalesce((i ->> 'gift')::boolean, false)))
                from jsonb_array_elements(c.cart -> 'items') i),
    'pay_url', (select p.link_url from everwake.payments p
                 where p.checkout_id = c.id and p.status = 'pending' and p.expires_at > now() order by p.id desc limit 1),
    'order', case when o.id is null then null else jsonb_build_object(
               'order_no', o.order_no, 'status', o.status, 'placed_at', o.placed_at, 'ready_by', o.ready_by,
               'ready_at', o.ready_at, 'eta_text', o.eta_text) end,
    'notes', coalesce((select jsonb_agg(jsonb_build_object('text', e.note, 'at', e.created_at) order by e.id)
                         from everwake.order_events e where e.order_id = o.id and e.status = 'note'), '[]'::jsonb),
    'whatsapp', jsonb_build_object('number', wa, 'linked', c.wa_id is not null,
                                   'code', 'Q-' || substr(c.token, 1, 10)),
    -- guests who come back (019): how "ready" reaches them, their rating, the friend card
    'alerts', everwake.retention_public(t.id) -> 'ready_alert',
    'pushed', exists (select 1 from everwake.push_subscriptions ps where ps.token = c.token),
    'feedback', jsonb_build_object('on', coalesce((everwake.retention_public(t.id) ->> 'feedback')::boolean, true),
                                   'stars', (select f.stars from everwake.feedback f where f.order_id = o.id),
                                   'low', coalesce((everwake.retention_settings(t.settings) -> 'feedback' ->> 'low_stars')::int, 3)),
    'can_refer', c.customer_id is not null,
    'loyalty', (select jsonb_build_object('every', ofr.every_nth_order, 'title_ar', ofr.title_ar,
                                          'orders', (select count(*) from everwake.orders x
                                                      where x.tenant_id = t.id and x.customer_id = c.customer_id
                                                        and x.status not in ('draft', 'rejected', 'cancelled')))
                  from everwake.offers ofr
                 where c.customer_id is not null and ofr.tenant_id = t.id and ofr.is_active and ofr.every_nth_order is not null
                 order by ofr.priority limit 1));
end $$;

-- "tell me on WhatsApp when it's ready": the waiting page's message carries the order's
-- code (Q-…); intake (004) calls this, links the chat to the order and answers it
create or replace function everwake.qr_link_whatsapp(p_tenant uuid, p_customer bigint, p_wa text, p_conversation bigint, p_text text)
returns jsonb language plpgsql as $$
declare
  c everwake.qr_checkouts%rowtype;
  o everwake.orders%rowtype;
  r jsonb;
  v_state text;
  en boolean;
  v_short jsonb; v_names text;
begin
  select * into c from everwake.qr_checkouts
   where tenant_id = p_tenant and token like lower(substring(p_text from '[Qq]-([0-9a-fA-F]{10})')) || '%'
     and created_at > now() - interval '1 day'
   order by id desc limit 1;
  if not found then return null; end if;

  -- an online order to pay in cash (020): this message, from their own WhatsApp, is what confirms it
  if c.fulfilment is not null and c.payment_method = 'cash' and c.order_id is null then
    en := (select default_language from everwake.tenants where id = p_tenant) = 'en';
    v_state := everwake.branch_state(c.branch_id);
    if c.status <> 'awaiting_payment' or c.expires_at < now() or v_state in ('closed', 'not_accepting') then
      perform everwake.queue_customer_message(p_tenant, p_wa, 'order_status', case
        when v_state in ('closed', 'not_accepting') and en then 'Sorry, the branch has just closed, so the order was not placed.'
        when v_state in ('closed', 'not_accepting') then 'معلش، الفرع قفل فالطلب متبعتش.'
        when en then 'That order timed out before it was confirmed. Please order again.'
        else 'الطلب ده وقته خلص قبل ما يتأكد. اطلب من تاني وهنجهزهولك.' end);
      return jsonb_build_object('route', 'qr_linked', 'order_no', null);
    end if;
    -- a supermarket (021): someone else may have bought the last one since
    if (select kind from everwake.tenants where id = p_tenant) = 'supermarket' then
      v_short := everwake.stock_short(p_tenant, c.branch_id, c.cart -> 'items');
      if v_short is not null then
        select string_agg(case when en then coalesce(x ->> 'name_en', x ->> 'name') else x ->> 'name' end || case when (x ->> 'left')::numeric > 0
                 then case when en then ' (' || (x ->> 'left') || ' left)' else ' (فاضل ' || (x ->> 'left') || ')' end else '' end, case when en then ', ' else '، ' end)
          into v_names from jsonb_array_elements(v_short) x;
        perform everwake.queue_customer_message(p_tenant, p_wa, 'order_status', case when en then 'Sorry, there is not enough of this any more: ' || v_names || '. Change your basket on the page and order again.'
          else 'معلش، الكمية دي مبقتش موجودة: ' || v_names || '. عدّل السلة من صفحة الطلب واطلب تاني.' end);
        return jsonb_build_object('route', 'qr_linked', 'order_no', null);
      end if;
    end if;
    -- the order belongs to the number that confirmed it
    update everwake.qr_checkouts set wa_id = p_wa, customer_id = coalesce(p_customer, customer_id) where id = c.id;
    r := everwake.qr_checkout_paid(c.id, 'cod');
    return jsonb_build_object('route', 'qr_linked', 'order_no', r ->> 'order_no');
  end if;

  update everwake.qr_checkouts set wa_id = p_wa, customer_id = coalesce(customer_id, p_customer) where id = c.id;
  if c.order_id is not null then
    update everwake.orders set wa_id = p_wa, customer_id = coalesce(customer_id, p_customer), conversation_id = p_conversation
     where id = c.order_id returning * into o;
  end if;
  perform everwake.queue_customer_message(p_tenant, p_wa, 'order_status',
    case when o.status = 'ready' then 'طلبك رقم ' || o.order_no || ' جاهز ✅ اتفضل استلمه'
         when o.id is not null and c.fulfilment is not null then 'تمام 🔔 هبعتلك هنا كل جديد عن طلبك رقم ' || o.order_no || '.'
         when o.id is not null then 'تمام 🔔 هبعتلك هنا أول ما طلبك رقم ' || o.order_no || ' يجهز.'
         else 'تمام 🔔 أول ما طلبك يتأكد هبعتلك هنا لما يجهز.' end);
  return jsonb_build_object('route', 'qr_linked', 'order_no', o.order_no);
end $$;

create or replace function everwake.api_set_stock(p_tenant uuid, p jsonb)
returns jsonb language plpgsql as $$
declare v_item uuid; v_branch uuid; v_until timestamptz := nullif(p ->> 'until', '')::timestamptz;
begin
  -- by our code, or (021) by the barcode on the pack
  select id into v_item from everwake.menu_items where tenant_id = p_tenant and is_active
     and case when nullif(p ->> 'item_code', '') is not null then code = upper(p ->> 'item_code') else barcodes @> array[everwake.norm_barcode(p ->> 'barcode')] end;
  if v_item is null then return jsonb_build_object('ok', false, 'error', 'ITEM_NOT_FOUND'); end if;
  if nullif(p ->> 'branch_code', '') is not null then
    select id into v_branch from everwake.branches where tenant_id = p_tenant and code = p ->> 'branch_code';
    if v_branch is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
  end if;
  -- how many are left there now (021, supermarkets): what is missing since last time was sold
  if p ->> 'quantity' is not null then
    if (select kind from everwake.tenants where id = p_tenant) <> 'supermarket' then return jsonb_build_object('ok', false, 'error', 'NOT_A_SUPERMARKET'); end if;
    if v_branch is null and (select count(*) from everwake.branches where tenant_id = p_tenant and is_active) = 1 then
      select id into v_branch from everwake.branches where tenant_id = p_tenant and is_active;
    end if;
    if v_branch is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
    perform everwake.stock_move(p_tenant, v_branch, v_item, 'pos', (p ->> 'quantity')::numeric, true);
    if not p ? 'available' then return jsonb_build_object('ok', true); end if;
  end if;
  perform everwake.set_item_availability(v_item, coalesce((p ->> 'available')::boolean, true), v_branch, v_until);
  return jsonb_build_object('ok', true);
end $$;

-- the menu as the agent sells it in a branch: codes to map to the POS's own
create or replace function everwake.api_menu(p_tenant uuid, p_branch_code text default null)
returns jsonb language plpgsql as $$
declare v_scope text := 'all'; lk jsonb; v_shop boolean := (select kind = 'supermarket' from everwake.tenants where id = p_tenant); v_branch uuid;
begin
  if nullif(p_branch_code, '') is not null then
    select id::text into v_scope from everwake.branches where tenant_id = p_tenant and code = p_branch_code and is_active;
    if v_scope is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
  end if;
  perform everwake.ensure_snapshot(p_tenant);
  if v_shop and v_scope = 'all' and (select count(*) from everwake.branches where tenant_id = p_tenant and is_active) = 1 then
    select id::text into v_scope from everwake.branches where tenant_id = p_tenant and is_active;
  end if;
  if v_shop and v_scope <> 'all' then v_branch := v_scope::uuid; end if;
  select lookup into lk from everwake.menu_snapshot where tenant_id = p_tenant and scope = v_scope;
  return jsonb_build_object('ok', true, 'branch', nullif(p_branch_code, ''), 'items', coalesce((
    select jsonb_agg(jsonb_build_object('code', e.key, 'name', e.value ->> 'name', 'name_en', e.value ->> 'name_en',
                                        'category', e.value ->> 'category', 'price', (e.value ->> 'price')::numeric,
                                        'unit', e.value ->> 'unit',
                                        'available', coalesce((e.value ->> 'available')::boolean, true) and (e.value ->> 'sold_out_until') is null,
                                        'sold_out_until', e.value ->> 'sold_out_until')
                     || case when v_shop then jsonb_build_object('barcodes', to_jsonb(i.barcodes), 'quantity', l.qty) else '{}'::jsonb end order by e.key)
      from jsonb_each(coalesce(lk -> 'items', '{}'::jsonb)) e
      left join everwake.menu_items i on v_shop and i.id = (e.value ->> 'id')::uuid
      left join everwake.stock_levels l on l.item_id = i.id and l.branch_id = v_branch), '[]'::jsonb));
end $$;


-- from 020_network_pos.sql -----------------------------------------------

-- open to the public, and to an assistant when p_where = 'assistants' · 'listed' for the directory
create or replace function everwake.network_open(t everwake.tenants, p_where text default 'on')
returns boolean language sql stable as $$
  -- a supermarket (021) has its own page; the directory and the assistants are for somewhere to eat
  select t.status = 'live' and (s ->> 'on')::boolean
         and (p_where not in ('listed', 'assistants') or (s ->> p_where)::boolean and coalesce(to_jsonb(t) ->> 'kind', 'restaurant') = 'restaurant')
    from (select everwake.network_settings(t.settings) as s) x
$$;

-- one restaurant for a card in the directory or an assistant's answer
create or replace function everwake.network_card(t everwake.tenants, p_terms text[] default null, p_area text default null,
                                                 p_lat double precision default null, p_lng double precision default null)
returns jsonb language plpgsql stable as $$
declare s jsonb := everwake.network_settings(t.settings); d jsonb; v_branches jsonb; v_dishes jsonb;
begin
  if (s ->> 'delivery')::boolean and (nullif(btrim(coalesce(p_area, '')), '') is not null or p_lat is not null) then
    d := everwake.network_delivery(t.id, p_area, p_lat, p_lng);
  end if;
  select jsonb_agg(jsonb_build_object('code', b.code, 'name_ar', b.name_ar, 'name_en', b.name_en, 'area_ar', b.area_ar,
           'address_ar', b.address_ar, 'address_en', b.address_en, 'maps_url', b.maps_url, 'lat', b.lat, 'lng', b.lng,
           'phone', b.phone, 'state', everwake.branch_state(b.id), 'hours_text_ar', b.hours_text_ar, 'prep_minutes', coalesce(b.prep_minutes, 20),
           'pickup', b.pickup_enabled and (s ->> 'pickup')::boolean, 'delivery', b.delivery_enabled and (s ->> 'delivery')::boolean,
           'km', case when p_lat is not null and b.lat is not null then round(everwake.haversine_km(b.lat, b.lng, p_lat, p_lng)::numeric, 1) end)
           order by case when p_lat is not null and b.lat is not null then everwake.haversine_km(b.lat, b.lng, p_lat, p_lng) end nulls last, b.sort, b.created_at)
    into v_branches from everwake.branches b where b.tenant_id = t.id and b.is_active;
  if cardinality(p_terms) > 0 then
    select jsonb_agg(x) into v_dishes from (
      select jsonb_build_object('name_ar', i.name_ar, 'name_en', i.name_en, 'price', i.price) as x
        from everwake.menu_items i
       where i.tenant_id = t.id and i.is_active and i.orderable and i.is_available and i.price is not null
         and exists (select 1 from unnest(p_terms) q
                      where everwake.norm(concat_ws(' ', i.name_ar, i.name_en, array_to_string(i.aliases, ' '), array_to_string(i.tags, ' ')))
                            like '%' || q || '%')
       order by i.is_signature desc, i.sort limit 4) y;
  end if;
  return jsonb_build_object(
    'slug', t.slug, 'kind', t.kind, 'name_ar', t.name_ar, 'name_en', nullif(t.name_en, ''), 'about_ar', nullif(s ->> 'about_ar', ''),
    'about_en', nullif(s ->> 'about_en', ''), 'cuisines', s -> 'cuisines', 'currency', t.currency, 'currency_symbol', t.currency_symbol_ar,
    'language', t.default_language, 'logo_url', t.profile -> 'brand' ->> 'logo_url', 'color', t.profile -> 'brand' ->> 'color',
    -- a dish makes a good cover; one product off a shelf doesn't, so a supermarket shows its colour
    'cover_url', coalesce(nullif(s ->> 'cover_url', ''),
        (select m.url from everwake.item_media m join everwake.menu_items i on i.id = m.item_id
          where t.kind <> 'supermarket' and i.tenant_id = t.id and i.is_active and m.url is not null
          order by i.is_signature desc, i.is_featured desc, m.is_primary desc, i.sort limit 1)),
    'open', exists (select 1 from jsonb_array_elements(coalesce(v_branches, '[]'::jsonb)) b where b ->> 'state' in ('open', 'unknown')),
    'branches', coalesce(v_branches, '[]'::jsonb), 'dishes', coalesce(v_dishes, '[]'::jsonb), 'delivery_here', d,
    'delivery', (s ->> 'delivery')::boolean, 'pickup', (s ->> 'pickup')::boolean,
    'min_price', (select min(i.price) from everwake.menu_items i where i.tenant_id = t.id and i.is_active and i.orderable and i.price > 0),
    -- shown once there are enough of them to mean something
    'rating', (select case when count(*) >= 5 then jsonb_build_object('stars', round(avg(f.stars), 1), 'count', count(*)) end
                 from everwake.feedback f where f.tenant_id = t.id));
end $$;

-- ---------------------------------------------------------------------
-- The online checkout. The dashboard priced the dishes; the fee, the
-- minimum and the branch are decided here, never by the browser.
-- p: code (the branch's online code), cart, totals {subtotal, discount_total, applied_offers, vat, total},
--    [discount_total and total are the food's; delivery_discount = a free-delivery offer's part]
--    payment_method card|cash, fulfilment, customer {full_name, phone}, address {area, street, building,
--    floor, apartment, landmark}, location {lat, lng}, notes, channel, cart_token
-- ---------------------------------------------------------------------
create or replace function everwake.online_checkout_create(p jsonb)
returns jsonb language plpgsql as $$
declare
  q       everwake.qr_codes%rowtype;
  t       everwake.tenants%rowtype;
  b       everwake.branches%rowtype;
  c       everwake.qr_checkouts%rowtype;
  s       jsonb; ms jsonb; pay jsonb; d jsonb; r jsonb;
  tot     jsonb := coalesce(p -> 'totals', '{}'::jsonb);
  a       jsonb := everwake.jobj(p -> 'address');
  loc     jsonb := everwake.jobj(p -> 'location');
  v_mode  text := p ->> 'fulfilment';
  v_state text;
  v_name  text := left(nullif(btrim(p -> 'customer' ->> 'full_name'), ''), 80);
  v_phone text;
  v_cust  bigint;
  v_fee   numeric;
  v_off   numeric := 0;      -- what an offer takes off the delivery fee
  v_zone  uuid;
  v_eta   text;
  v_addr  text;
  v_chan  text;
  v_ticket int;
  v_short jsonb;
begin
  select * into q from everwake.qr_codes where code = p ->> 'code' and is_active and kind = 'online';
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  select * into b from everwake.branches where id = q.branch_id;
  if not everwake.network_open(t) or not b.is_active then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  s := everwake.network_settings(t.settings);
  ms := everwake.merged_settings(t.settings);
  pay := everwake.network_pay(t.id, s);

  v_state := everwake.branch_state(b.id);
  if v_state in ('closed', 'not_accepting', 'paused') then return jsonb_build_object('ok', false, 'error', 'BRANCH_CLOSED', 'hours', b.hours_text_ar); end if;
  if v_state = 'busy' then return jsonb_build_object('ok', false, 'error', 'BRANCH_BUSY', 'reason', b.busy_reason); end if;
  if jsonb_array_length(coalesce(p -> 'cart' -> 'items', '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  if coalesce(p ->> 'payment_method', '') not in ('card', 'cash') or not (pay ->> (p ->> 'payment_method'))::boolean then
    return jsonb_build_object('ok', false, 'error', 'PAYMENT');
  end if;
  v_phone := everwake.wa_phone(p -> 'customer' ->> 'phone', t.country);
  if v_phone is null then return jsonb_build_object('ok', false, 'error', 'PHONE'); end if;
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'NAME'); end if;

  if v_mode = 'delivery' then
    if not (s ->> 'delivery')::boolean or not b.delivery_enabled then return jsonb_build_object('ok', false, 'error', 'NO_DELIVERY'); end if;
    d := everwake.network_delivery(t.id, a ->> 'area', nullif(loc ->> 'lat', '')::double precision, nullif(loc ->> 'lng', '')::double precision, b.id);
    if (d ->> 'ok')::boolean then
      v_zone := (d ->> 'zone_id')::uuid; v_fee := (d ->> 'fee')::numeric;
      v_eta := case when d ->> 'eta_max' is not null then concat_ws('–', d ->> 'eta_min', d ->> 'eta_max') || ' دقيقة' end;
      if (d ->> 'min_order')::numeric > coalesce((tot ->> 'subtotal')::numeric, 0) then
        return jsonb_build_object('ok', false, 'error', 'BELOW_MINIMUM', 'min_order', (d ->> 'min_order')::numeric);
      end if;
    -- a restaurant that drew zones delivers inside them only (unless it said otherwise)
    elsif coalesce((ms ->> 'require_zone_for_delivery')::boolean, true)
          and exists (select 1 from everwake.delivery_zones z where z.tenant_id = t.id and z.is_active) then
      -- another branch may cover them: the page switches to it
      d := everwake.network_delivery(t.id, a ->> 'area', nullif(loc ->> 'lat', '')::double precision, nullif(loc ->> 'lng', '')::double precision);
      return jsonb_build_object('ok', false, 'error', case when (d ->> 'ok')::boolean then 'OTHER_BRANCH' else 'OUT_OF_ZONE' end,
                                'branch', d ->> 'branch_code');
    else
      v_fee := b.delivery_fee;
      if b.min_order > coalesce((tot ->> 'subtotal')::numeric, 0) then
        return jsonb_build_object('ok', false, 'error', 'BELOW_MINIMUM', 'min_order', b.min_order);
      end if;
    end if;
    -- a card pays the whole amount now, so the fee has to be known
    if v_fee is null and p ->> 'payment_method' = 'card' then return jsonb_build_object('ok', false, 'error', 'FEE_UNKNOWN'); end if;
    a := jsonb_strip_nulls(jsonb_build_object('area', left(nullif(btrim(a ->> 'area'), ''), 120), 'street', left(nullif(btrim(a ->> 'street'), ''), 160),
           'building', left(nullif(btrim(a ->> 'building'), ''), 60), 'floor', left(nullif(btrim(a ->> 'floor'), ''), 20),
           'apartment', left(nullif(btrim(a ->> 'apartment'), ''), 20), 'landmark', left(nullif(btrim(a ->> 'landmark'), ''), 160)));
    if a ->> 'street' is null or a ->> 'building' is null or (a ->> 'area' is null and loc ->> 'lat' is null) then
      return jsonb_build_object('ok', false, 'error', 'ADDRESS');
    end if;
    v_addr := concat_ws('، ', coalesce(a ->> 'area', d ->> 'zone'), a ->> 'street', 'عمارة ' || (a ->> 'building'), 'الدور ' || (a ->> 'floor'),
                        'شقة ' || (a ->> 'apartment'), 'علامة مميزة: ' || (a ->> 'landmark'));
    loc := case when loc ->> 'lat' is not null then jsonb_build_object('lat', (loc ->> 'lat')::double precision, 'lng', (loc ->> 'lng')::double precision,
             'maps_url', 'https://maps.google.com/?q=' || (loc ->> 'lat') || ',' || (loc ->> 'lng')) end;
  elsif v_mode = 'pickup' then
    if not (s ->> 'pickup')::boolean or not b.pickup_enabled then return jsonb_build_object('ok', false, 'error', 'NO_PICKUP'); end if;
    a := null; loc := null; v_fee := 0; v_addr := 'استلام من الفرع';
  else
    return jsonb_build_object('ok', false, 'error', 'FULFILMENT');
  end if;

  if t.kind = 'supermarket' then
    v_short := everwake.stock_short(t.id, b.id, p -> 'cart' -> 'items');
    if v_short is not null then return jsonb_build_object('ok', false, 'error', 'NOT_ENOUGH', 'items', v_short); end if;
  end if;

  v_off := least(coalesce((tot ->> 'delivery_discount')::numeric, 0), coalesce(v_fee, 0));
  v_fee := v_fee - v_off;

  -- a number keeps at most a few carts open at once
  if (select count(*) from everwake.qr_checkouts x where x.tenant_id = t.id and x.channel <> 'qr' and x.status = 'awaiting_payment'
        and x.expires_at > now() and x.customer ->> 'phone' = '0' || substr(v_phone, 3)) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;

  v_cust := everwake.customer_for_phone(t.id, v_phone, v_name);
  v_chan := (select w.channel from everwake.web_carts w where w.token = nullif(p ->> 'cart_token', '') and w.tenant_id = t.id);
  select coalesce(max(x.ticket), 0) + 1 into v_ticket from everwake.qr_checkouts x
   where x.branch_id = b.id and (x.created_at at time zone t.timezone)::date = (now() at time zone t.timezone)::date;

  insert into everwake.qr_checkouts (tenant_id, branch_id, qr_code_id, ticket, cart, subtotal, discount_total, applied_offers, vat, total,
                                     currency, payment_method, customer, customer_id, notes, expires_at, channel, fulfilment, zone_id,
                                     delivery_fee, address, address_text, location, eta_text)
  values (t.id, b.id, q.id, v_ticket, p -> 'cart', (tot ->> 'subtotal')::numeric, coalesce((tot ->> 'discount_total')::numeric, 0) + v_off,
          coalesce(tot -> 'applied_offers', '[]'::jsonb), (tot ->> 'vat')::numeric, (tot ->> 'total')::numeric + coalesce(v_fee, 0), t.currency,
          p ->> 'payment_method',
          jsonb_strip_nulls(jsonb_build_object('full_name', v_name, 'phone', case when t.country = 'EG' then '0' || substr(v_phone, 3) else '+' || v_phone end,
                                               'delivery_method', v_mode, 'payment_method', case when p ->> 'payment_method' = 'card' then 'online' else 'cash' end)),
          v_cust, left(nullif(btrim(p ->> 'notes'), ''), 300), now() + interval '30 minutes', coalesce(v_chan, 'web'), v_mode, v_zone, v_fee, a, v_addr, loc, v_eta)
  returning * into c;
  update everwake.web_carts set checkout_token = c.token where token = nullif(p ->> 'cart_token', '') and tenant_id = t.id;

  -- cash without the WhatsApp step: straight to the kitchen, to pay on the door
  if c.payment_method = 'cash' and (pay ->> 'cash_confirm' = 'direct'
      or not exists (select 1 from everwake.whatsapp_channels ch where ch.tenant_id = t.id and ch.is_active and ch.phone_number is not null)) then
    r := everwake.qr_checkout_paid(c.id, 'cod');
    return jsonb_build_object('ok', true, 'token', c.token, 'total', c.total, 'payment_method', 'cash', 'order_no', r ->> 'order_no');
  end if;
  return jsonb_build_object('ok', true, 'token', c.token, 'total', c.total, 'payment_method', c.payment_method,
                            'confirm', case when c.payment_method = 'cash' then 'whatsapp' end);
end $$;

-- ---------------------------------------------------------------------
-- POS connections
-- ---------------------------------------------------------------------
-- what the dashboard shows (never a key)
create or replace function everwake.pos_view(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare v_shop boolean;
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  -- a supermarket has thousands of products: the page gets how many are matched and the first that are not (pos_catalog has the rest)
  v_shop := (select kind = 'supermarket' from everwake.tenants where id = p_tenant);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'provider', c.provider, 'status', c.status, 'name', c.name, 'config', c.config - 'origin', 'has_key', c.secret_id is not null,
      'branches', c.branches, 'options', c.options, 'lists', c.lists, 'catalog', case when v_shop then '[]'::jsonb else c.catalog end, 'catalog_at', c.catalog_at,
      'products', case when v_shop then (
        with ours as (select m.code, m.name_ar, m.name_en, m.price, exists (select 1 from everwake.pos_items i where i.connection_id = c.id and i.item_code = m.code) as on_it
                        from everwake.menu_items m where m.tenant_id = p_tenant and m.is_active)
        select jsonb_build_object('there', jsonb_array_length(c.catalog), 'ours', count(*), 'matched', count(*) filter (where on_it),
                 'more', (select count(*) from jsonb_array_elements(c.catalog) x left join (select distinct i.pos_id from everwake.pos_items i where i.connection_id = c.id) m on m.pos_id = x ->> 'id'
                           where m.pos_id is null and (x ->> 'price')::numeric > 0 and x ->> 'id' <> coalesce(c.options ->> 'charge_id', '')),
                 'fee', (select x ->> 'name' from jsonb_array_elements(c.catalog) x where x ->> 'id' = c.options ->> 'charge_id' limit 1),
                 'open', coalesce((select jsonb_agg(to_jsonb(o) - 'on_it' order by o.name_ar) from (select * from ours where not on_it order by name_ar limit 12) o), '[]'::jsonb)) from ours) end,
      'last_ok_at', c.last_ok_at, 'last_error', c.last_error, 'created_at', c.created_at,
      'items', case when v_shop then '{}'::jsonb else coalesce((select jsonb_object_agg(i.item_code, jsonb_build_object('pos_id', i.pos_id, 'pos_name', i.pos_name, 'matched', i.matched))
                           from everwake.pos_items i where i.connection_id = c.id), '{}'::jsonb) end,
      'jobs', jsonb_build_object(
        'sent', (select count(*) from everwake.pos_jobs j where j.connection_id = c.id and j.status = 'sent' and j.created_at > now() - interval '7 days'),
        'waiting', (select count(*) from everwake.pos_jobs j where j.connection_id = c.id and j.status in ('queued', 'sending')),
        'failed', (select count(*) from everwake.pos_jobs j where j.connection_id = c.id and j.status = 'failed' and j.created_at > now() - interval '7 days'),
        'recent', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'kind', j.kind, 'status', j.status, 'attempts', j.attempts, 'last_error', j.last_error,
                              'pos_no', j.pos_no, 'order_no', o.order_no, 'created_at', j.created_at, 'sent_at', j.sent_at) order by j.id desc)
                              from (select * from everwake.pos_jobs x where x.connection_id = c.id order by x.id desc limit 8) j
                              join everwake.orders o on o.id = j.order_id), '[]'::jsonb)))
    order by c.created_at) from everwake.pos_connections c where c.tenant_id = p_tenant), '[]'::jsonb);
end $$;

-- connect or change one. p: provider, name, config, secret (only when given), branches, options, status, catalog, lists.
-- Called by the dashboard's server after it checked who is asking.
create or replace function everwake.pos_save(p_tenant uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; v_on boolean;
begin
  insert into everwake.pos_connections (tenant_id, provider) values (p_tenant, p ->> 'provider')
  on conflict (tenant_id, provider) do update set updated_at = now() returning * into c;
  v_on := c.status = 'on';
  update everwake.pos_connections x
     set name = coalesce(nullif(p ->> 'name', ''), x.name),
         config = x.config || everwake.jobj(p -> 'config'),
         secret_id = case when nullif(p ->> 'secret', '') is not null
                          then everwake.vault_put(x.secret_id, p ->> 'secret', 'everwake_pos_' || x.id) else x.secret_id end,
         branches = case when jsonb_typeof(p -> 'branches') = 'object' then p -> 'branches' else x.branches end,
         options = x.options || everwake.jobj(p -> 'options'),
         catalog = case when jsonb_typeof(p -> 'catalog') = 'array' then p -> 'catalog' else x.catalog end,
         catalog_at = case when jsonb_typeof(p -> 'catalog') = 'array' then now() else x.catalog_at end,
         lists = x.lists || everwake.jobj(p -> 'lists'),
         status = case when p ->> 'status' in ('setup', 'on', 'off') then p ->> 'status' else x.status end,
         last_error = case when nullif(p ->> 'secret', '') is not null or p ->> 'status' = 'on' then null else x.last_error end,
         next_pull_at = now(), updated_at = now()
   where x.id = c.id returning * into c;
  -- a supermarket that turns it on rings its sales up there, not on our till page
  if c.status = 'on' and not v_on then
    update everwake.tenants set settings = settings || jsonb_build_object('stock', everwake.stock_settings(settings) || '{"cashier": "program"}'::jsonb)
     where id = p_tenant and kind = 'supermarket';
  end if;
  return jsonb_build_object('ok', true, 'id', c.id, 'status', c.status);
end $$;

-- everything the server needs to talk to it (service role only)
create or replace function everwake.pos_connection(p_id uuid)
returns jsonb language sql stable security definer set search_path = everwake, pg_temp as $$
  select jsonb_build_object('id', c.id, 'tenant_id', c.tenant_id, 'provider', c.provider, 'status', c.status, 'config', c.config,
           'branches', c.branches, 'options', c.options, 'lists', c.lists, 'catalog', c.catalog, 'hook_token', c.hook_token, 'secret', everwake.vault_get(c.secret_id),
           'shop', coalesce((select to_jsonb(t) ->> 'kind' = 'supermarket' from everwake.tenants t where t.id = c.tenant_id), false))   -- (the column comes with 021)
    from everwake.pos_connections c where c.id = p_id
$$;

-- same name (Arabic or English) = same dish; what the team matched by hand stays
create or replace function everwake.pos_match(p_id uuid)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; n int;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  -- their product is gone: an automatic match goes with it
  delete from everwake.pos_items i where i.connection_id = c.id and i.matched = 'auto'
     and i.pos_id not in (select x ->> 'id' from jsonb_array_elements(c.catalog) x where x ->> 'id' is not null);
  -- by barcode (021), then by name in either language; of two with one name, the one at our price
  with theirs as materialized (
    select x ->> 'id' as id, x ->> 'name' as name, (x ->> 'price')::numeric as price, everwake.norm(x ->> 'name') as n1, everwake.norm(x ->> 'name_en') as n2,
           everwake.norm_barcode(x ->> 'barcode') as bc from jsonb_array_elements(c.catalog) x),
  ours as materialized (
    select m.code, m.price, m.barcodes, everwake.norm(m.name_ar) as n1, everwake.norm(m.name_en) as n2 from everwake.menu_items m
     where m.tenant_id = c.tenant_id and m.is_active and not exists (select 1 from everwake.pos_items i where i.connection_id = c.id and i.item_code = m.code)),
  hit as (
    select o.code, h.id, h.name, 0 as far from ours o cross join lateral unnest(o.barcodes) b(b) join theirs h on h.bc = b.b
    union all
    select o.code, h.id, h.name, case when h.price is not distinct from o.price then 1 else 2 end
      from (select code, price, n1 as k from ours union select code, price, n2 from ours) o
      join (select id, name, price, n1 as k from theirs union select id, name, price, n2 from theirs) h on h.k = o.k and o.k <> '')
  insert into everwake.pos_items (connection_id, tenant_id, item_code, pos_id, pos_name)
  select distinct on (hit.code) c.id, c.tenant_id, hit.code, hit.id, hit.name from hit order by hit.code, hit.far
  on conflict (connection_id, item_code) do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'added', n, 'matched', (select count(*) from everwake.pos_items where connection_id = c.id));
end $$;

-- "something changed there": look now instead of within five minutes, at most every ten seconds.
-- By the connection's own token, or (Foodics has one address for all) by the account's reference.
create or replace function everwake.pos_nudge(p_token text, p_reference text default null)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare n int;
begin
  update everwake.pos_connections c set next_pull_at = now()
   -- (a supermarket's till sells all day long, and a look reads its whole stock: once a minute is enough)
   where c.status = 'on' and c.next_pull_at < now() + case when exists (select 1 from everwake.tenants t where t.id = c.tenant_id and t.kind = 'supermarket') then interval '4 minutes' else interval '4 minutes 50 seconds' end
     and case when p_token = 'foodics' then c.provider = 'foodics' and c.config ->> 'reference' = p_reference else c.hook_token::text = p_token end;
  get diagnostics n = row_count;
  return n;
end $$;

-- the POS said what is in stock. p_rows: [{pos_id, place: our branch id or null, available}]
create or replace function everwake.pos_stock(p_id uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare r record; n int := 0; v_place text; v_item uuid; v_shop boolean;
begin
  select t.kind = 'supermarket' into v_shop from everwake.pos_connections c join everwake.tenants t on t.id = c.tenant_id where c.id = p_id;
  -- a supermarket takes the numbers themselves (021); what is left decides if it can be bought
  if v_shop then n := everwake.pos_levels(p_id, p_rows); end if;
  for r in
    select i.item_code, i.tenant_id, i.stock, x ->> 'place' as place,
           case when v_shop and x ->> 'quantity' is not null then not coalesce((x ->> 'off')::boolean, false) else (x ->> 'available')::boolean end as available
      from everwake.pos_items i join jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x on x ->> 'pos_id' = i.pos_id
     where i.connection_id = p_id loop
    v_place := coalesce(nullif(r.place, ''), 'all');
    -- the first look only remembers; after that, a change there is a change here
    if (r.stock ->> v_place)::boolean is distinct from r.available then
      update everwake.pos_items set stock = stock || jsonb_build_object(v_place, r.available) where connection_id = p_id and item_code = r.item_code;
      if r.stock ? v_place or not r.available then
        select id into v_item from everwake.menu_items where tenant_id = r.tenant_id and code = r.item_code and is_active;
        if v_item is not null then
          perform everwake.set_item_availability(v_item, r.available, case when v_place = 'all' then null else v_place::uuid end);
          n := n + 1;
        end if;
      end if;
    end if;
  end loop;
  return n;
end $$;

-- the two that were dropped lost who may call them
revoke all on function everwake.create_tenant(text, text, text, text, text, text, text, text) from public;
revoke all on function everwake.qr_pricing_context(text, text, text, text[]) from public;
grant execute on function everwake.create_tenant(text, text, text, text, text, text, text, text) to authenticated;
grant execute on function everwake.qr_pricing_context(text, text, text, text[]) to service_role;

-- =====================================================================
-- Everwake Orders · 021 · supermarkets
--
-- A second type of business in the same app (tenants.kind). A supermarket
-- has no AI agent, tables or kitchen; it has products with barcodes and a
-- counted stock. Its products, delivery areas, drivers, offers, customers,
-- online page and orders are the tables and functions a restaurant uses.
--
-- What is new:
--   · menu_items.barcodes / low_at / case_size
--   · stock_levels  how many are left, per product and branch
--   · stock_moves   every change and why; never edited, only added to
--   · stock_docs    a supplier's delivery, a count, damaged goods
--   · till_sales    sales in the shop, from Everwake's own till
--
-- One number everywhere: an online order, a till sale and the cashier
-- program all change the same level, through stock_move(). A product
-- nobody counted has no level, sells freely and still records its sales.
-- Whether it can be bought is read from the level at that moment, so a
-- sale never rebuilds the menu snapshot.
--
-- Two ways to run the shop's own sales (settings.stock.cashier):
--   'everwake'  sold on our till, by scanning
--   'program'   sold on their cashier program: its counts come through a
--               direct connection (020: pos_*), or it calls /api/v1
-- =====================================================================

alter table everwake.tenants add column if not exists kind text not null default 'restaurant';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tenants_kind_check') then
    alter table everwake.tenants add constraint tenants_kind_check check (kind in ('restaurant', 'supermarket'));
  end if;
end $$;

alter table everwake.menu_items add column if not exists barcodes text[] not null default '{}';
alter table everwake.menu_items add column if not exists low_at numeric(10, 3);      -- tell me at this many; null = the shop's own number
alter table everwake.menu_items add column if not exists case_size int;              -- pieces in a carton, as the supplier sells it
create index if not exists menu_items_barcodes_idx on everwake.menu_items using gin (barcodes) with (fastupdate = off);

create table if not exists everwake.stock_levels (
  item_id     uuid not null references everwake.menu_items(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  qty         numeric(12, 3) not null default 0,   -- below zero = more was sold than was counted in
  low_since   timestamptz,                         -- at or under the level to reorder at
  alerted_at  timestamptz,                         -- the branch was told
  counted_at  timestamptz,
  updated_at  timestamptz not null default now(),
  primary key (item_id, branch_id)
);
create index if not exists stock_levels_branch_idx on everwake.stock_levels (tenant_id, branch_id);
create index if not exists stock_levels_low_idx on everwake.stock_levels (tenant_id) where low_since is not null;

create table if not exists everwake.stock_docs (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  kind        text not null check (kind in ('delivery', 'count', 'waste', 'pos')),
  ref         text,                                -- the same request twice is saved once
  supplier    text,
  total_cost  numeric(12, 2),
  note        text,
  by_user     uuid,
  undone_at   timestamptz,
  created_at  timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index if not exists stock_docs_tenant_idx on everwake.stock_docs (tenant_id, created_at desc);

create table if not exists everwake.till_sales (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  ref         text not null,
  subtotal    numeric(12, 2) not null,
  discount    numeric(12, 2) not null default 0,
  vat         numeric(12, 2),
  total       numeric(12, 2) not null,
  offers      jsonb not null default '[]'::jsonb,
  paid_by     text not null check (paid_by in ('cash', 'card')),
  by_user     uuid,
  voided_at   timestamptz,
  void_by     uuid,
  void_reason text,
  created_at  timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index if not exists till_sales_day_idx on everwake.till_sales (tenant_id, created_at);

create table if not exists everwake.till_sale_lines (
  sale_id     bigint not null references everwake.till_sales(id) on delete cascade,
  line_no     int not null,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  item_id     uuid references everwake.menu_items(id) on delete set null,
  code        text,
  name        text not null,
  unit        text,
  quantity    numeric(12, 3) not null,
  unit_price  numeric(12, 2) not null,
  line_total  numeric(12, 2) not null,
  is_gift     boolean not null default false,
  primary key (sale_id, line_no)
);

create table if not exists everwake.stock_moves (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  branch_id   uuid not null references everwake.branches(id) on delete cascade,
  item_id     uuid not null references everwake.menu_items(id) on delete cascade,
  -- order/order_back: an online order and its cancelling · till/till_back: our till · pos: sold on their cashier
  -- program · pos_in: its count went up · delivery · count · waste
  kind        text not null check (kind in ('order', 'order_back', 'till', 'till_back', 'pos', 'pos_in', 'delivery', 'count', 'waste')),
  qty         numeric(12, 3) not null,             -- + came in, − went out
  left_after  numeric(12, 3),                      -- null = nobody counted it yet
  order_id    bigint references everwake.orders(id) on delete set null,
  sale_id     bigint references everwake.till_sales(id) on delete set null,
  doc_id      bigint references everwake.stock_docs(id) on delete set null,
  by_user     uuid,
  created_at  timestamptz not null default now()
);
create index if not exists stock_moves_time_idx on everwake.stock_moves (tenant_id, created_at);
create index if not exists stock_moves_item_idx on everwake.stock_moves (item_id, created_at desc);
create index if not exists stock_moves_order_idx on everwake.stock_moves (order_id) where order_id is not null;

-- ---------------------------------------------------------------------
-- Settings: tenants.settings.stock over these
-- ---------------------------------------------------------------------
create or replace function everwake.default_stock()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'low_at', 5,              -- tell me when a product drops to this many (a product may have its own)
    'alert', true,            -- … on the branch's WhatsApp too
    'cover_days', 14,         -- what to order lasts this long
    'cashier', 'everwake')    -- who records the sales in the shop: everwake | program
$$;

create or replace function everwake.stock_settings(p_settings jsonb)
returns jsonb language sql immutable as $$
  select everwake.default_stock() || everwake.jobj(everwake.jobj(p_settings) -> 'stock')
$$;

-- what a supermarket starts with, over a restaurant's defaults
create or replace function everwake.shop_settings()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'stock', everwake.default_stock(),
    'network', jsonb_build_object('on', true, 'listed', false, 'assistants', false),
    'templates', jsonb_build_object(
      'status_accepted_ar', 'تمام ✅ طلبك رقم {order_no} اتأكد وبنجهزهولك دلوقتي.{eta}',
      'status_accepted_en', 'Your order {order_no} is confirmed ✅ We are putting it together now.{eta}',
      'status_ready_ar', 'طلبك رقم {order_no} جاهز، تقدر تيجي تستلمه من {branch} 🛍️',
      'status_ready_en', 'Your order {order_no} is ready to collect from {branch} 🛍️',
      'status_delivered_ar', 'طلبك وصل، شكراً إنك اشتريت من عندنا. لو في أي حاجة ناقصة ابعتلنا هنا.',
      'status_delivered_en', 'Your order has arrived. Thank you for shopping with us. If anything is missing, message us here.',
      'status_picked_up_ar', '', 'status_picked_up_en', ''))
$$;

-- ---------------------------------------------------------------------
-- Barcodes: written one way, and one active product each
-- ---------------------------------------------------------------------
-- a 12-digit American code and its 13-digit form are the same code
create or replace function everwake.norm_barcode(t text)
returns text language sql immutable parallel safe as $$
  select case when x ~ '^\d{12}$' then '0' || x else nullif(x, '') end
    from (select upper(regexp_replace(translate(coalesce(t, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9A-Za-z\-]', '', 'g')) as x) n
$$;

create or replace function everwake.menu_items_barcodes()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_name text; v_code text;
begin
  if tg_op = 'UPDATE' and new.barcodes = old.barcodes and new.is_active = old.is_active then return new; end if;
  new.barcodes := coalesce((select array_agg(distinct everwake.norm_barcode(b)) from unnest(new.barcodes) b where everwake.norm_barcode(b) is not null), '{}');
  if cardinality(new.barcodes) = 0 or not new.is_active then return new; end if;
  -- a file has already been checked as a whole (products_import)
  if current_setting('everwake.barcodes_checked', true) = 'on' then return new; end if;
  select i.name_ar, (select b from unnest(i.barcodes) b where b = any (new.barcodes) limit 1) into v_name, v_code
    from everwake.menu_items i
   where i.tenant_id = new.tenant_id and i.id <> new.id and i.is_active and i.barcodes && new.barcodes limit 1;
  if v_name is not null then raise exception 'BARCODE_TAKEN % · %', v_code, v_name using errcode = '23505'; end if;
  return new;
end $$;
drop trigger if exists menu_items_barcodes on everwake.menu_items;
create trigger menu_items_barcodes before insert or update of barcodes, is_active on everwake.menu_items
  for each row execute function everwake.menu_items_barcodes();

-- ---------------------------------------------------------------------
-- The level, and everything that changes it
-- ---------------------------------------------------------------------
-- running low: since when. A new low is a new alert
create or replace function everwake.stock_low_flag()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_low numeric;
begin
  select coalesce(i.low_at, (everwake.stock_settings(t.settings) ->> 'low_at')::numeric) into v_low
    from everwake.menu_items i join everwake.tenants t on t.id = i.tenant_id where i.id = new.item_id;
  if new.qty <= coalesce(v_low, 0) then new.low_since := coalesce(new.low_since, now());
  else new.low_since := null; new.alerted_at := null; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists stock_levels_low on everwake.stock_levels;
create trigger stock_levels_low before insert or update on everwake.stock_levels
  for each row execute function everwake.stock_low_flag();

-- the number to warn at changed, for one product or the whole shop: look again
create or replace function everwake.stock_low_changed()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
begin
  if tg_table_name = 'menu_items' then
    if new.low_at is distinct from old.low_at then
      update everwake.stock_levels set alerted_at = coalesce(alerted_at, now()) where item_id = new.id;
    end if;
  elsif new.settings -> 'stock' -> 'low_at' is distinct from old.settings -> 'stock' -> 'low_at' then
    update everwake.stock_levels set alerted_at = coalesce(alerted_at, now()) where tenant_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists menu_items_low on everwake.menu_items;
create trigger menu_items_low after update of low_at on everwake.menu_items
  for each row execute function everwake.stock_low_changed();
drop trigger if exists tenants_low on everwake.tenants;
create trigger tenants_low after update of settings on everwake.tenants
  for each row execute function everwake.stock_low_changed();

-- p_qty: + came in, − went out; with p_set, what is there now. Answers what is left.
create or replace function everwake.stock_move(p_tenant uuid, p_branch uuid, p_item uuid, p_kind text, p_qty numeric, p_set boolean default false,
                                               p_order bigint default null, p_sale bigint default null, p_doc bigint default null, p_user uuid default null)
returns numeric language plpgsql as $$
declare l everwake.stock_levels%rowtype; v_delta numeric := p_qty; v_kind text := p_kind; v_left numeric; v_user uuid := coalesce(p_user, everwake.current_user_id());
begin
  select * into l from everwake.stock_levels where item_id = p_item and branch_id = p_branch for update;
  if not found and (p_set or p_kind = 'delivery') then
    insert into everwake.stock_levels (item_id, branch_id, tenant_id, alerted_at) values (p_item, p_branch, p_tenant, now()) on conflict do nothing;
    select * into l from everwake.stock_levels where item_id = p_item and branch_id = p_branch for update;
    if p_set then v_kind := 'count'; end if;
  elsif not found then
    -- nobody counted it: the sale is still worth knowing
    insert into everwake.stock_moves (tenant_id, branch_id, item_id, kind, qty, order_id, sale_id, doc_id, by_user)
    values (p_tenant, p_branch, p_item, v_kind, v_delta, p_order, p_sale, p_doc, v_user);
    return null;
  end if;
  if p_set then v_delta := p_qty - l.qty; end if;
  if v_kind = 'pos' and p_set and v_delta > 0 then v_kind := 'pos_in'; end if;
  v_left := l.qty + v_delta;
  update everwake.stock_levels
     set qty = v_left,
         counted_at = case when v_kind = 'count' then now() else counted_at end,
         -- whoever counts, bins or orders in is looking at the shelf: only sales send an alert
         alerted_at = case when v_kind in ('count', 'waste', 'delivery') then now() else alerted_at end
   where item_id = p_item and branch_id = p_branch;
  if v_delta <> 0 then
    insert into everwake.stock_moves (tenant_id, branch_id, item_id, kind, qty, left_after, order_id, sale_id, doc_id, by_user)
    values (p_tenant, p_branch, p_item, v_kind, v_delta, v_left, p_order, p_sale, p_doc, v_user);
  end if;
  return v_left;
end $$;

-- the least that can be sold: one piece, or the smallest weight
create or replace function everwake.stock_least(p_unit text, p_step numeric, p_min numeric)
returns numeric language sql immutable parallel safe as $$
  select case when p_unit = 'kg' then coalesce(p_min, p_step, 0.25) else 1 end
$$;

-- An order takes its products when it is placed, and gives them back when it is refused or cancelled: once each.
-- At commit, when its lines are there.
create or replace function everwake.orders_to_stock()
returns trigger language plpgsql security definer set search_path = everwake, pg_temp as $$
declare o everwake.orders%rowtype; r record;
begin
  if not exists (select 1 from everwake.tenants t where t.id = new.tenant_id and t.kind = 'supermarket') then return null; end if;
  select * into o from everwake.orders where id = new.id for update;
  if not found or o.status = 'draft' or o.branch_id is null then return null; end if;
  if o.status in ('rejected', 'cancelled') then
    for r in select m.item_id, m.branch_id, -sum(m.qty) as q from everwake.stock_moves m where m.order_id = o.id
              group by 1, 2 having sum(m.qty) <> 0 order by 1 loop
      perform everwake.stock_move(o.tenant_id, r.branch_id, r.item_id, 'order_back', r.q, false, o.id);
    end loop;
  elsif not exists (select 1 from everwake.stock_moves m where m.order_id = o.id) then
    for r in select coalesce(oi.item_id, mi.id) as item_id, sum(oi.quantity) as q
               from everwake.order_items oi
               left join everwake.menu_items mi on oi.item_id is null and mi.tenant_id = o.tenant_id and mi.code = oi.item_code
              where oi.order_id = o.id and coalesce(oi.item_id, mi.id) is not null group by 1 order by 1 loop
      perform everwake.stock_move(o.tenant_id, o.branch_id, r.item_id, 'order', -r.q, false, o.id);
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists orders_stock_new on everwake.orders;
create constraint trigger orders_stock_new after insert on everwake.orders
  deferrable initially deferred for each row execute function everwake.orders_to_stock();
drop trigger if exists orders_stock on everwake.orders;
create constraint trigger orders_stock after update of status on everwake.orders
  deferrable initially deferred for each row when (old.status is distinct from new.status) execute function everwake.orders_to_stock();

-- What this cart asks for and the branch doesn't have: [{code, name, left}], or null.
-- The levels stay locked until the order is in, so the last one is sold once.
create or replace function everwake.stock_short(p_tenant uuid, p_branch uuid, p_items jsonb)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform 1 from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id
   where l.branch_id = p_branch and i.tenant_id = p_tenant and i.code in (select x ->> 'code' from jsonb_array_elements(p_items) x)
   order by l.item_id for update of l;
  select jsonb_agg(jsonb_build_object('code', i.code, 'name', i.name_ar, 'name_en', i.name_en, 'unit', i.unit, 'left', greatest(l.qty, 0)) order by i.name_ar) into v
    from (select x ->> 'code' as code, sum((x ->> 'quantity')::numeric) as q from jsonb_array_elements(p_items) x group by 1) a
    join everwake.menu_items i on i.tenant_id = p_tenant and i.code = a.code
    join everwake.stock_levels l on l.item_id = i.id and l.branch_id = p_branch
   where l.qty < a.q;
  return v;
end $$;

-- the team at a branch: what they may see and change there
create or replace function everwake.stock_access(p_tenant uuid, p_branch uuid, p_roles text[] default array['owner', 'manager', 'staff'])
returns void language plpgsql stable as $$
begin
  perform everwake.require_role(p_tenant, p_roles);
  if not exists (select 1 from everwake.branches where id = p_branch and tenant_id = p_tenant) then raise exception 'branch not found'; end if;
  if everwake.current_user_id() is not null and not everwake.can_see_branch(p_tenant, p_branch) then
    raise exception 'not allowed for this branch' using errcode = '42501';
  end if;
end $$;

-- A supplier's delivery, a count of the shelf, or goods taken off it.
-- p: branch_id, kind delivery|count|waste, ref, supplier, total_cost, note, lines [{item_id, qty}]
create or replace function everwake.stock_change(p_tenant uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  v_branch uuid := nullif(p ->> 'branch_id', '')::uuid;
  v_kind   text := p ->> 'kind';
  v_ref    text := left(nullif(btrim(p ->> 'ref'), ''), 80);
  v_doc    bigint;
  v_left   jsonb := '{}'::jsonb;
  r record;
begin
  perform everwake.stock_access(p_tenant, v_branch);
  if coalesce(v_kind, '') not in ('delivery', 'count', 'waste') then raise exception 'unknown change'; end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  if exists (select 1 from jsonb_array_elements(p -> 'lines') x where (x ->> 'qty')::numeric is null or (x ->> 'qty')::numeric < 0
               or v_kind <> 'count' and (x ->> 'qty')::numeric = 0 or (x ->> 'qty')::numeric > 1000000) then
    return jsonb_build_object('ok', false, 'error', 'QUANTITY');
  end if;
  insert into everwake.stock_docs (tenant_id, branch_id, kind, ref, supplier, total_cost, note, by_user)
  values (p_tenant, v_branch, v_kind, v_ref, left(nullif(btrim(p ->> 'supplier'), ''), 120), nullif(p ->> 'total_cost', '')::numeric,
          left(nullif(btrim(p ->> 'note'), ''), 300), everwake.current_user_id())
  on conflict (tenant_id, ref) do nothing returning id into v_doc;
  if v_doc is null then return jsonb_build_object('ok', true, 'already', true); end if;
  for r in select i.id, case when v_kind = 'count' then max((x ->> 'qty')::numeric) else sum((x ->> 'qty')::numeric) end as q
             from jsonb_array_elements(p -> 'lines') x
             join everwake.menu_items i on i.id = (x ->> 'item_id')::uuid and i.tenant_id = p_tenant group by 1 order by 1 loop
    v_left := v_left || jsonb_build_object(r.id::text,
      everwake.stock_move(p_tenant, v_branch, r.id, v_kind, case when v_kind = 'waste' then -r.q else r.q end, v_kind = 'count', p_doc => v_doc));
  end loop;
  return jsonb_build_object('ok', true, 'id', v_doc, 'left', v_left);
end $$;

-- entered by mistake: a delivery or damaged goods, taken back as a whole
create or replace function everwake.stock_undo(p_doc bigint)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare d everwake.stock_docs%rowtype; r record;
begin
  select * into d from everwake.stock_docs where id = p_doc for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.stock_access(d.tenant_id, d.branch_id);
  if d.by_user is distinct from everwake.current_user_id() then perform everwake.require_role(d.tenant_id, array['owner', 'manager']); end if;
  if d.kind not in ('delivery', 'waste') then return jsonb_build_object('ok', false, 'error', 'COUNT_AGAIN'); end if;
  if d.undone_at is not null then return jsonb_build_object('ok', true, 'already', true); end if;
  update everwake.stock_docs set undone_at = now() where id = d.id;
  for r in select m.item_id, -sum(m.qty) as q from everwake.stock_moves m where m.doc_id = d.id group by 1 having sum(m.qty) <> 0 order by 1 loop
    perform everwake.stock_move(d.tenant_id, d.branch_id, r.item_id, d.kind, r.q, p_doc => d.id);
    -- it was the only thing we knew about this product: nobody counted it again, not "sold out"
    delete from everwake.stock_levels l where l.item_id = r.item_id and l.branch_id = d.branch_id
       and not exists (select 1 from everwake.stock_moves m where m.item_id = r.item_id and m.branch_id = d.branch_id
                          and m.left_after is not null and m.kind in ('count', 'delivery', 'pos', 'pos_in') and m.doc_id is distinct from d.id);
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- The till. The dashboard's server prices the basket (the same way as an
-- online cart) and saves it here; a sale is never refused for stock: the
-- customer is holding it.
-- p: tenant_id, branch_id, user_id, ref, paid_by, subtotal, discount, vat, total, offers, lines
-- ---------------------------------------------------------------------
create or replace function everwake.till_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare s everwake.till_sales%rowtype; v_tenant uuid := (p ->> 'tenant_id')::uuid; r record;
begin
  insert into everwake.till_sales (tenant_id, branch_id, ref, subtotal, discount, vat, total, offers, paid_by, by_user)
  select v_tenant, b.id, p ->> 'ref', (p ->> 'subtotal')::numeric, coalesce((p ->> 'discount')::numeric, 0), (p ->> 'vat')::numeric, (p ->> 'total')::numeric,
         coalesce(p -> 'offers', '[]'::jsonb), p ->> 'paid_by', nullif(p ->> 'user_id', '')::uuid
    from everwake.branches b where b.id = (p ->> 'branch_id')::uuid and b.tenant_id = v_tenant
  on conflict (tenant_id, ref) do nothing returning * into s;
  if s.id is null then
    select * into s from everwake.till_sales where tenant_id = v_tenant and ref = p ->> 'ref';
    if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
    return jsonb_build_object('ok', true, 'id', s.id, 'total', s.total, 'at', s.created_at, 'already', true);
  end if;
  insert into everwake.till_sale_lines (sale_id, line_no, tenant_id, item_id, code, name, unit, quantity, unit_price, line_total, is_gift)
  select s.id, x.n::int, v_tenant, i.id, x.l ->> 'code', coalesce(x.l ->> 'display_name', i.name_ar, '?'), x.l ->> 'unit',
         (x.l ->> 'quantity')::numeric, (x.l ->> 'unit_price')::numeric, (x.l ->> 'line_total')::numeric, coalesce((x.l ->> 'gift')::boolean, false)
    from jsonb_array_elements(p -> 'lines') with ordinality as x(l, n)
    left join everwake.menu_items i on i.tenant_id = v_tenant and i.code = x.l ->> 'code';
  for r in select l.item_id, sum(l.quantity) as q from everwake.till_sale_lines l where l.sale_id = s.id and l.item_id is not null group by 1 order by 1 loop
    perform everwake.stock_move(v_tenant, s.branch_id, r.item_id, 'till', -r.q, p_sale => s.id, p_user => s.by_user);
  end loop;
  return jsonb_build_object('ok', true, 'id', s.id, 'total', s.total, 'at', s.created_at);
end $$;

create or replace function everwake.till_void(p_sale bigint, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare s everwake.till_sales%rowtype; r record;
begin
  select * into s from everwake.till_sales where id = p_sale for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  perform everwake.stock_access(s.tenant_id, s.branch_id);
  -- a cashier cancels their own sale; anyone else's, or a day later, is the manager's
  if s.by_user is distinct from everwake.current_user_id() or s.created_at < now() - interval '1 day' then
    perform everwake.require_role(s.tenant_id, array['owner', 'manager']);
  end if;
  if s.voided_at is not null then return jsonb_build_object('ok', true, 'already', true); end if;
  update everwake.till_sales set voided_at = now(), void_by = everwake.current_user_id(), void_reason = left(nullif(btrim(p_reason), ''), 200) where id = s.id;
  for r in select m.item_id, -sum(m.qty) as q from everwake.stock_moves m where m.sale_id = s.id group by 1 having sum(m.qty) <> 0 order by 1 loop
    perform everwake.stock_move(s.tenant_id, s.branch_id, r.item_id, 'till_back', r.q, p_sale => s.id);
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- the products a branch sells, for its till: prices, barcodes and what is left, from its own menu
create or replace function everwake.till_catalog(p_tenant uuid, p_branch uuid, p_codes text[] default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare lk jsonb;
begin
  perform everwake.stock_access(p_tenant, p_branch);
  perform everwake.ensure_snapshot(p_tenant);
  select lookup into lk from everwake.menu_snapshot where tenant_id = p_tenant and scope = p_branch::text;
  return jsonb_build_object(
    'vat_percent', (select vat_percent from everwake.branches where id = p_branch),
    'timezone', (select timezone from everwake.tenants where id = p_tenant),
    -- offers for anyone who walks in: not a gift code, a first order or a delivery
    'offers', coalesce((select jsonb_agg(o) from everwake.menu_snapshot s, jsonb_array_elements(coalesce(s.lookup -> 'offers', '[]'::jsonb)) o
                         where s.tenant_id = p_tenant and s.scope = 'all' and o ->> 'promo_code' is null and not coalesce((o ->> 'first_order_only')::boolean, false)
                           and o ->> 'every_nth_order' is null and o ->> 'kind' <> 'free_delivery'), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'id', i.id, 'code', i.code, 'name', i.name_ar, 'name_en', i.name_en, 'price', (e.value ->> 'price')::numeric, 'unit', i.unit,
               'qty_step', i.qty_step, 'category_id', i.category_id, 'barcodes', case when cardinality(i.barcodes) > 0 then to_jsonb(i.barcodes) end,
               'left', l.qty, 'photo', (select m.url from everwake.item_media m where m.item_id = i.id order by m.is_primary desc, m.sort limit 1)))
               order by i.name_ar)
        from jsonb_each(coalesce(lk -> 'items', '{}'::jsonb)) e
        join everwake.menu_items i on i.id = (e.value ->> 'id')::uuid
        left join everwake.stock_levels l on l.item_id = i.id and l.branch_id = p_branch
       -- pricing one basket needs only its products, and whatever an offer may give with them
       where p_codes is null or i.code = any (p_codes)
          or i.code in (select o ->> 'free_item_code' from everwake.menu_snapshot s, jsonb_array_elements(coalesce(s.lookup -> 'offers', '[]'::jsonb)) o where s.tenant_id = p_tenant and s.scope = 'all')), '[]'::jsonb));
end $$;

-- a day at the till: its totals for whoever closes it, and its sales
create or replace function everwake.till_day(p_tenant uuid, p_branch uuid, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare v_tz text; v_from timestamptz; v_all boolean;
begin
  perform everwake.stock_access(p_tenant, p_branch);
  v_all := everwake.require_role(p_tenant, array['owner', 'manager', 'staff']) in ('owner', 'manager', 'system');
  select timezone into v_tz from everwake.tenants where id = p_tenant;
  v_from := coalesce(p_day, (now() at time zone v_tz)::date)::timestamp at time zone v_tz;
  return (
    with s as (select * from everwake.till_sales where tenant_id = p_tenant and branch_id = p_branch and created_at >= v_from and created_at < v_from + interval '1 day')
    select jsonb_build_object(
      'count', count(*) filter (where voided_at is null), 'total', coalesce(sum(total) filter (where voided_at is null), 0),
      'cash', coalesce(sum(total) filter (where voided_at is null and paid_by = 'cash'), 0),
      'card', coalesce(sum(total) filter (where voided_at is null and paid_by = 'card'), 0),
      'sales', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'total', x.total, 'paid_by', x.paid_by, 'voided', x.voided_at is not null,
                 'by', (select coalesce(m.display_name, m.email) from everwake.tenant_members m where m.tenant_id = p_tenant and m.user_id = x.by_user),
                 'can_void', x.voided_at is null and (v_all or x.by_user = everwake.current_user_id()),
                 'lines', (select jsonb_agg(jsonb_build_object('name', l.name, 'quantity', l.quantity, 'unit', l.unit, 'line_total', l.line_total) order by l.line_no)
                             from everwake.till_sale_lines l where l.sale_id = x.id)) order by x.id desc)
                   from (select * from s order by id desc limit 200) x), '[]'::jsonb))
      from s);
end $$;

-- ---------------------------------------------------------------------
-- The stock page
-- ---------------------------------------------------------------------
-- what to order so the shelf lasts: whole cartons when the size is known
create or replace function everwake.stock_order_qty(p_per_day numeric, p_left numeric, p_low numeric, p_case int, p_cover numeric)
returns numeric language sql immutable as $$
  select case when n <= 0 then 0 when coalesce(p_case, 0) > 1 then ceil(n / p_case) * p_case else ceil(n) end
    from (select greatest(p_per_day * p_cover, p_low * 2) - greatest(p_left, 0) as n) x
$$;

-- what sells per day: over the last 30 days, or since the first sale (a week at least, so a busy first day is not a habit)
create or replace function everwake.stock_days(p_tenant uuid)
returns numeric language sql stable as $$
  select coalesce((select least(30, greatest(7, extract(epoch from now() - m.created_at) / 86400)) from everwake.stock_moves m
                    where m.tenant_id = p_tenant and m.kind in ('order', 'till', 'pos') order by m.created_at limit 1), 30)
$$;

-- p_branch null = every branch the caller sees, added up
-- never one product at a time: a shop that has just come in with thousands is still a guess of 1 to the planner
create or replace function everwake.stock_board(p_tenant uuid, p_branch uuid default null, p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp set enable_nestloop = off as $$
declare v_s jsonb; v_br uuid[]; v_low numeric; v_cover numeric; v_days int := least(greatest(coalesce(p_days, 7), 1), 90); v_age numeric := everwake.stock_days(p_tenant);
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager', 'staff']);
  select everwake.stock_settings(settings) into v_s from everwake.tenants where id = p_tenant;
  v_low := (v_s ->> 'low_at')::numeric; v_cover := (v_s ->> 'cover_days')::numeric;
  select array_agg(b.id) into v_br from everwake.branches b
   where b.tenant_id = p_tenant and b.is_active and (p_branch is null or b.id = p_branch)
     and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, b.id));
  return jsonb_build_object('settings', v_s, 'days', v_days,
    -- their cashier program, when its counts come from there
    'program', (select jsonb_build_object('provider', c.provider, 'name', c.name, 'last_ok_at', c.last_ok_at, 'last_error', c.last_error)
                  from everwake.pos_connections c where c.tenant_id = p_tenant and c.status = 'on' and coalesce((c.options ->> 'stock')::boolean, true) limit 1),
    'items', coalesce((
    with mv as (
      select m.item_id, -sum(m.qty) filter (where m.kind in ('order', 'order_back', 'till', 'till_back', 'pos') and m.created_at >= now() - make_interval(days => v_days)) as sold,
             -sum(m.qty) filter (where m.kind in ('order', 'order_back', 'till', 'till_back', 'pos') and m.created_at >= now() - interval '30 days') as sold30,
             max(m.created_at) filter (where m.kind = 'delivery' and m.qty > 0) as last_in
        from everwake.stock_moves m
       where m.tenant_id = p_tenant and m.branch_id = any (v_br) and m.created_at >= now() - make_interval(days => greatest(v_days, 30))
       group by 1),
    lv as (
      select l.item_id, sum(greatest(l.qty, 0)) as q, bool_or(l.low_since is not null) as low, bool_or(l.qty <= 0) as gone, bool_or(l.qty < 0) as under,
             jsonb_object_agg(l.branch_id, l.qty) as at
        from everwake.stock_levels l where l.tenant_id = p_tenant and l.branch_id = any (v_br) group by 1)
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', i.id, 'code', i.code, 'name_ar', i.name_ar, 'name_en', i.name_en, 'cat', i.category_id, 'unit', i.unit, 'price', i.price,
             'barcodes', case when cardinality(i.barcodes) > 0 then to_jsonb(i.barcodes) end, 'low_at', i.low_at, 'case', i.case_size,
             'photo', (select m.url from everwake.item_media m where m.item_id = i.id order by m.is_primary desc, m.sort limit 1),
             'off', case when not i.is_available or not i.orderable then true end,
             'left', lv.q, 'at', lv.at, 'under', nullif(lv.under, false),
             'state', case when lv.item_id is null then 'new' when lv.gone then 'out' when lv.low then 'low' else 'ok' end,
             'sold', nullif(greatest(mv.sold, 0), 0), 'last_in', mv.last_in,
             'order', case when lv.gone or lv.low then nullif(everwake.stock_order_qty(greatest(coalesce(mv.sold30, 0), 0) / v_age, lv.q, coalesce(i.low_at, v_low), i.case_size, v_cover), 0) end))
             order by i.name_ar)
      from everwake.menu_items i
      left join lv on lv.item_id = i.id
      left join mv on mv.item_id = i.id
     where i.tenant_id = p_tenant and i.is_active), '[]'::jsonb));
end $$;

-- one product: every branch, and its last movements
create or replace function everwake.stock_item(p_item uuid, p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare i everwake.menu_items%rowtype;
begin
  select * into i from everwake.menu_items where id = p_item;
  if not found then raise exception 'item not found'; end if;
  perform everwake.require_role(i.tenant_id, array['owner', 'manager', 'staff']);
  return jsonb_build_object(
    'levels', coalesce((select jsonb_object_agg(l.branch_id, jsonb_build_object('qty', l.qty, 'counted_at', l.counted_at)) from everwake.stock_levels l where l.item_id = i.id
                         and (everwake.current_user_id() is null or everwake.can_see_branch(i.tenant_id, l.branch_id))), '{}'::jsonb),
    'moves', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'at', m.created_at, 'kind', m.kind, 'qty', m.qty, 'left', m.left_after, 'branch_id', m.branch_id,
                 'order_no', (select o.order_no from everwake.orders o where o.id = m.order_id), 'supplier', d.supplier, 'note', d.note, 'undone', d.undone_at is not null,
                 'by', (select coalesce(tm.display_name, tm.email) from everwake.tenant_members tm where tm.tenant_id = i.tenant_id and tm.user_id = m.by_user)) order by m.id desc)
               from (select * from everwake.stock_moves x where x.item_id = i.id and (p_branch is null or x.branch_id = p_branch)
                        and (everwake.current_user_id() is null or everwake.can_see_branch(i.tenant_id, x.branch_id)) order by x.id desc limit 40) m
               left join everwake.stock_docs d on d.id = m.doc_id), '[]'::jsonb));
end $$;

-- the deliveries and damaged goods entered lately
create or replace function everwake.stock_docs_list(p_tenant uuid, p_branch uuid default null, p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare v_money boolean;
begin
  v_money := everwake.require_role(p_tenant, array['owner', 'manager', 'staff']) in ('owner', 'manager', 'system');
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'at', d.created_at, 'branch_id', d.branch_id, 'supplier', d.supplier, 'note', d.note,
             'total_cost', case when v_money then d.total_cost end, 'undone', d.undone_at is not null,
             'can_undo', d.kind in ('delivery', 'waste') and d.undone_at is null and (v_money or d.by_user = everwake.current_user_id()),
             'by', (select coalesce(m.display_name, m.email) from everwake.tenant_members m where m.tenant_id = p_tenant and m.user_id = d.by_user),
             'lines', coalesce((select jsonb_agg(jsonb_build_object('name_ar', i.name_ar, 'name_en', i.name_en, 'unit', i.unit, 'qty', x.q) order by x.first)
                         from (select m.item_id, min(m.id) as first, (array_agg(m.qty order by m.id))[1] as q from everwake.stock_moves m where m.doc_id = d.id group by 1) x
                         join everwake.menu_items i on i.id = x.item_id), '[]'::jsonb)) order by d.id desc)
      from (select * from everwake.stock_docs x where x.tenant_id = p_tenant and x.kind in ('delivery', 'waste') and (p_branch is null or x.branch_id = p_branch)
               and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, x.branch_id))
             order by x.id desc limit least(greatest(p_limit, 1), 200)) d), '[]'::jsonb);
end $$;

-- the number beside "Stock" in the menu
create or replace function everwake.stock_low_count(p_tenant uuid)
returns int language plpgsql stable security definer set search_path = everwake, pg_temp as $$
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager', 'staff']);
  return (select count(distinct l.item_id) from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active
           where l.tenant_id = p_tenant and l.low_since is not null
             and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, l.branch_id)));
end $$;

-- "running low", on the branch's WhatsApp: once per dip, everything that dipped in one message (from the housekeeping)
create or replace function everwake.stock_alerts()
returns int language plpgsql as $$
declare r record; n int := 0;
begin
  for r in
    with due as (
      select l.item_id, l.branch_id from everwake.stock_levels l join everwake.tenants t on t.id = l.tenant_id join everwake.menu_items i on i.id = l.item_id
       where l.low_since is not null and l.alerted_at is null and t.status in ('onboarding', 'live') and i.is_active
         and (everwake.stock_settings(t.settings) ->> 'alert')::boolean limit 2000 for update of l skip locked),
    u as (update everwake.stock_levels l set alerted_at = now() from due where l.item_id = due.item_id and l.branch_id = due.branch_id returning l.*)
    select u.tenant_id, u.branch_id, b.name_ar as branch, (select count(*) from everwake.branches x where x.tenant_id = u.tenant_id and x.is_active) as branches,
           count(*) as n, (array_agg('• ' || i.name_ar || ': ' || case when u.qty <= 0 then 'خلص' else 'فاضل ' || trim_scale(u.qty) || case when i.unit = 'kg' then ' كيلو' else '' end end
                                       || case when o.q > 0 then '، اطلب ' || trim_scale(o.q) || case when i.unit = 'kg' then ' كيلو' else '' end else '' end order by u.qty, i.name_ar))[1:12] as lines
      from u join everwake.menu_items i on i.id = u.item_id join everwake.branches b on b.id = u.branch_id join everwake.tenants t on t.id = u.tenant_id
      cross join lateral (select everwake.stock_settings(t.settings) as s) st
      cross join lateral (select everwake.stock_order_qty(greatest(coalesce(-sum(m.qty), 0), 0) / everwake.stock_days(u.tenant_id), u.qty, coalesce(i.low_at, (st.s ->> 'low_at')::numeric), i.case_size, (st.s ->> 'cover_days')::numeric) as q
                            from everwake.stock_moves m where m.item_id = u.item_id and m.branch_id = u.branch_id and m.created_at >= now() - interval '30 days'
                             and m.kind in ('order', 'order_back', 'till', 'till_back', 'pos')) o
     group by 1, 2, 3 loop
    perform everwake.queue_ops_ticket(r.tenant_id, r.branch_id, '📦 أصناف قربت تخلص' || case when r.branches > 1 then ' في ' || r.branch else '' end || E'\n'
      || array_to_string(r.lines, E'\n') || case when r.n > 12 then E'\n' || 'و' || (r.n - 12) || ' صنف تاني في المخزن' else '' end);
    n := n + r.n;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Products from a file. Matched by barcode, then by name.
-- p_rows: [{name, name_en, barcode, category, price, unit piece|kg, quantity, low_at, case_size}]
-- p_branch: where the quantities are (null = leave the stock alone)
-- ---------------------------------------------------------------------
create or replace function everwake.products_import(p_tenant uuid, p_rows jsonb, p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare n_new int; n_upd int; n_cat int; n_counted int := 0; v_seq int; v_sort int; v_doc bigint; r record;
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  if p_branch is not null then perform everwake.stock_access(p_tenant, p_branch); end if;
  if jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 20000 then return jsonb_build_object('ok', false, 'error', 'TOO_MANY'); end if;
  drop table if exists pg_temp.imp;
  create temp table imp on commit drop as
    select x.n::int as n, left(btrim(x.r ->> 'name'), 200) as name, left(nullif(btrim(x.r ->> 'name_en'), ''), 200) as name_en, everwake.norm(x.r ->> 'name') as nkey,
           everwake.norm_barcode(x.r ->> 'barcode') as barcode, left(nullif(btrim(x.r ->> 'category'), ''), 120) as cat, everwake.norm(x.r ->> 'category') as ckey,
           nullif(x.r ->> 'price', '')::numeric as price, case when x.r ->> 'unit' = 'kg' then 'kg' when x.r ->> 'unit' = 'piece' then 'piece' end as unit,
           nullif(x.r ->> 'quantity', '')::numeric as qty, nullif(x.r ->> 'low_at', '')::numeric as low_at, nullif(x.r ->> 'case_size', '')::numeric::int as case_size,
           null::uuid as item_id, false as is_new, null::uuid as cat_id
      from jsonb_array_elements(p_rows) with ordinality as x(r, n) where coalesce(btrim(x.r ->> 'name'), '') <> '';
  -- the same product twice in the file: its last line
  delete from imp where n not in (select distinct on (barcode) n from imp where barcode is not null order by barcode, n desc) and barcode is not null;
  delete from imp where barcode is null and n not in (select distinct on (nkey) n from imp where barcode is null order by nkey, n desc);

  insert into everwake.menu_categories (tenant_id, name_ar, sort)
  select p_tenant, c.cat, 1000 + (row_number() over (order by c.n)) * 10
    from (select distinct on (ckey) ckey, cat, n from imp where ckey <> '' order by ckey, n) c
   where not exists (select 1 from everwake.menu_categories m where m.tenant_id = p_tenant and c.ckey in (everwake.norm(m.name_ar), everwake.norm(m.name_en)));
  get diagnostics n_cat = row_count;
  update imp set cat_id = m.id from everwake.menu_categories m where imp.ckey <> '' and m.tenant_id = p_tenant and imp.ckey in (everwake.norm(m.name_ar), everwake.norm(m.name_en));
  update everwake.menu_categories set is_active = true where tenant_id = p_tenant and not is_active and id in (select cat_id from imp);

  drop table if exists pg_temp.own;
  create temp table own on commit drop as
    select i.id, everwake.norm(i.name_ar) as nkey, everwake.norm(i.name_en) as ekey, i.barcodes, i.is_active from everwake.menu_items i where i.tenant_id = p_tenant;
  create index on own (nkey); analyze own; analyze imp;
  update imp set item_id = x.id from (select distinct on (b.b) b.b, o.id from own o, unnest(o.barcodes) b(b) order by b.b, o.is_active desc) x where imp.barcode = x.b;
  -- by name only when a barcode doesn't say otherwise: two sizes may share a name
  update imp set item_id = x.id
    from (select distinct on (o.id) o.id, i.n from imp i
            join (select distinct on (nkey) nkey, id, barcodes from own order by nkey, is_active desc, id) o on o.nkey = i.nkey
           where i.item_id is null and (i.barcode is null or cardinality(o.barcodes) = 0) and not exists (select 1 from imp y where y.item_id = o.id)
           order by o.id, i.n) x
   where imp.n = x.n;
  -- two lines for one product (it has two barcodes): the last one
  delete from imp where item_id is not null and n not in (select distinct on (item_id) n from imp where item_id is not null order by item_id, n desc);

  perform set_config('everwake.barcodes_checked', 'on', true);
  update everwake.menu_items i
     set name_ar = case when imp.barcode is not null then imp.name else i.name_ar end, name_en = coalesce(imp.name_en, i.name_en), price = coalesce(imp.price, i.price),
         category_id = coalesce(imp.cat_id, i.category_id), unit = coalesce(imp.unit, i.unit), low_at = coalesce(imp.low_at, i.low_at),
         case_size = coalesce(imp.case_size, i.case_size), is_active = true,
         barcodes = case when imp.barcode is null or imp.barcode = any (i.barcodes) then i.barcodes else i.barcodes || imp.barcode end
    from imp where i.id = imp.item_id
     -- only what the file changes
     and (not i.is_active or imp.barcode is not null and (imp.name is distinct from i.name_ar or not imp.barcode = any (i.barcodes)) or imp.name_en is distinct from coalesce(i.name_en, imp.name_en) and imp.name_en is not null
          or coalesce(imp.price, i.price) is distinct from i.price or coalesce(imp.cat_id, i.category_id) is distinct from i.category_id or coalesce(imp.unit, i.unit) <> i.unit
          or coalesce(imp.low_at, i.low_at) is distinct from i.low_at or coalesce(imp.case_size, i.case_size) is distinct from i.case_size);
  select count(*) into n_upd from imp where item_id is not null;

  update imp set item_id = gen_random_uuid(), is_new = true where item_id is null;
  get diagnostics n_new = row_count;
  if n_new > 0 then
    -- after what is there: a big sheet comes in parts, and keeps its order
    select coalesce(max(i.sort), 0) into v_sort from everwake.menu_items i where i.tenant_id = p_tenant;
    update everwake.tenants set item_seq = n_new + greatest(item_seq, (select coalesce(max(substr(i.code, 2)::int), 0) from everwake.menu_items i where i.tenant_id = p_tenant))
     where id = p_tenant returning item_seq - n_new into v_seq;
    insert into everwake.menu_items (id, tenant_id, code, category_id, name_ar, name_en, unit, qty_step, min_qty, price, barcodes, low_at, case_size, sort)
    select imp.item_id, p_tenant, 'M' || to_char(v_seq + row_number() over (order by imp.n), 'FM99000'), imp.cat_id, imp.name, imp.name_en, coalesce(imp.unit, 'piece'),
           case when imp.unit = 'kg' then 0.25 end, case when imp.unit = 'kg' then 0.25 end, imp.price,
           case when imp.barcode is null then '{}'::text[] else array[imp.barcode] end, imp.low_at, imp.case_size, imp.n + v_sort
      from imp where imp.is_new;
  end if;
  perform set_config('everwake.barcodes_checked', '', true);

  if p_branch is not null and exists (select 1 from imp where qty is not null) then
    insert into everwake.stock_docs (tenant_id, branch_id, kind, by_user) values (p_tenant, p_branch, 'count', everwake.current_user_id()) returning id into v_doc;
    for r in select item_id, qty from imp where qty is not null order by item_id loop
      perform everwake.stock_move(p_tenant, p_branch, r.item_id, 'count', greatest(r.qty, 0), true, p_doc => v_doc);
      n_counted := n_counted + 1;
    end loop;
  end if;
  -- thousands at once: the next page opens with what the tables hold now, not in a minute when autovacuum looks
  if n_new + n_counted > 500 then analyze everwake.menu_items; analyze everwake.stock_levels; analyze everwake.stock_moves; end if;
  return jsonb_build_object('ok', true, 'created', n_new, 'updated', n_upd, 'categories', n_cat, 'counted', n_counted);
end $$;

-- ---------------------------------------------------------------------
-- Their cashier program
-- ---------------------------------------------------------------------
-- What our online orders took from the shelf and its count doesn't show yet: still on the way there. (Once there,
-- it counts: in Odoo an open bill doesn't move the stock, so the reader takes open bills off itself.)
create or replace function everwake.pos_pending(p_id uuid)
returns table (branch_id uuid, item_id uuid, qty numeric) language sql stable as $$
  select o.branch_id, m.item_id, -sum(m.qty)
    from everwake.pos_connections c
    join everwake.orders o on o.tenant_id = c.tenant_id and c.branches ? o.branch_id::text and o.status not in ('draft', 'rejected', 'cancelled') and o.placed_at > now() - interval '3 days'
    join everwake.stock_moves m on m.order_id = o.id
    left join everwake.pos_jobs j on j.connection_id = c.id and j.order_id = o.id and j.kind = 'order'
   where c.id = p_id
     and case when o.status in ('delivered', 'picked_up') then j.status in ('queued', 'sending', 'failed') else j.status is distinct from 'sent' end
   group by 1, 2
$$;

-- every product there, for choosing one by hand (pos_view only counts them)
create or replace function everwake.pos_catalog(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return '[]'::jsonb; end if;
  perform everwake.require_role(c.tenant_id, array['owner', 'manager']);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x -> 'id', 'name', x -> 'name', 'name_en', x -> 'name_en', 'price', x -> 'price', 'category', x -> 'category')), '[]'::jsonb)
            from jsonb_array_elements(c.catalog) x);
end $$;

-- the price written there is the price here (the till may add the tax on top of it; the shelf says what is paid)
create or replace function everwake.pos_prices(p_id uuid)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare n int;
begin
  update everwake.menu_items m set price = x.price
    from (select i.tenant_id, i.item_code, round((p ->> 'price')::numeric * (1 + case when (p ->> 'adds_tax')::boolean then coalesce((p ->> 'tax_added')::numeric, 0) else 0 end / 100), 2) as price
            from everwake.pos_connections c cross join lateral jsonb_array_elements(c.catalog) p join everwake.pos_items i on i.connection_id = c.id and i.pos_id = p ->> 'id'
           where c.id = p_id) x
   where m.tenant_id = x.tenant_id and m.code = x.item_code and m.is_active and x.price > 0 and m.price is distinct from x.price;
  get diagnostics n = row_count;
  return n;
end $$;

-- how many are left there, per branch: [{pos_id, place (our branch), quantity}]. Fewer than last time = sold there;
-- more = came in. A first look is only a count.
create or replace function everwake.pos_levels(p_id uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare r record; n int := 0;
begin
  for r in
    with said as (select x ->> 'pos_id' as pos_id, (x ->> 'place')::uuid as branch_id, (x ->> 'quantity')::numeric as qty
                    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x where x ->> 'quantity' is not null and nullif(x ->> 'place', '') is not null),
    pend as materialized (select * from everwake.pos_pending(p_id))
    select distinct on (i.id, b.id) i.tenant_id, i.id as item_id, b.id as branch_id, said.qty - coalesce(pend.qty, 0) as qty
      from said join everwake.pos_items pi on pi.connection_id = p_id and pi.pos_id = said.pos_id
      join everwake.menu_items i on i.tenant_id = pi.tenant_id and i.code = pi.item_code and i.is_active
      join everwake.branches b on b.id = said.branch_id and b.tenant_id = pi.tenant_id
      left join pend on pend.item_id = i.id and pend.branch_id = b.id
      left join everwake.stock_levels l on l.item_id = i.id and l.branch_id = b.id
     where l.qty is distinct from said.qty - coalesce(pend.qty, 0) order by i.id, b.id loop
    perform everwake.stock_move(r.tenant_id, r.branch_id, r.item_id, 'pos', r.qty, true);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Sales on their program, one by one (/api/v1/sales, or Foodics' closed orders). A receipt counts once.
-- p: branch_code or branch_id, ref, lines [{item_code | barcode, quantity}] (a return is a minus)
create or replace function everwake.api_sale(p_tenant uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare v_branch uuid; v_ref text := left(nullif(btrim(p ->> 'ref'), ''), 80); v_doc bigint; v_missing jsonb; v_left jsonb := '[]'::jsonb; r record;
begin
  if (select kind from everwake.tenants where id = p_tenant) <> 'supermarket' then return jsonb_build_object('ok', false, 'error', 'NOT_A_SUPERMARKET'); end if;
  select b.id into v_branch from everwake.branches b where b.tenant_id = p_tenant and b.is_active
     and case when nullif(p ->> 'branch_id', '') is not null then b.id::text = p ->> 'branch_id'
              when nullif(p ->> 'branch_code', '') is not null then b.code = p ->> 'branch_code'
              else (select count(*) from everwake.branches x where x.tenant_id = p_tenant and x.is_active) = 1 end;
  if v_branch is null then return jsonb_build_object('ok', false, 'error', 'BRANCH_NOT_FOUND'); end if;
  if v_ref is null then return jsonb_build_object('ok', false, 'error', 'REF_MISSING'); end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'error', 'EMPTY'); end if;
  insert into everwake.stock_docs (tenant_id, branch_id, kind, ref) values (p_tenant, v_branch, 'pos', 'pos:' || v_branch || ':' || v_ref)
  on conflict (tenant_id, ref) do nothing returning id into v_doc;
  if v_doc is null then return jsonb_build_object('ok', true, 'already', true); end if;
  for r in select i.id, i.code, sum((x ->> 'quantity')::numeric) as q
             from jsonb_array_elements(p -> 'lines') x
             join everwake.menu_items i on i.tenant_id = p_tenant and i.is_active
              and (i.code = upper(x ->> 'item_code') or x ->> 'item_code' is null and i.barcodes @> array[everwake.norm_barcode(x ->> 'barcode')])
            group by 1, 2 having sum((x ->> 'quantity')::numeric) <> 0 order by 1 loop
    v_left := v_left || jsonb_build_object('item_code', r.code, 'left', everwake.stock_move(p_tenant, v_branch, r.id, 'pos', -r.q, p_doc => v_doc));
  end loop;
  select jsonb_agg(coalesce(x ->> 'item_code', x ->> 'barcode')) into v_missing from jsonb_array_elements(p -> 'lines') x
   where not exists (select 1 from everwake.menu_items i where i.tenant_id = p_tenant and i.is_active
                       and (i.code = upper(x ->> 'item_code') or x ->> 'item_code' is null and i.barcodes @> array[everwake.norm_barcode(x ->> 'barcode')]));
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'items', v_left, 'not_found', v_missing));
end $$;

-- the products Foodics sold since the last look: its product → ours, then as any sale
create or replace function everwake.pos_sales(p_id uuid, p_sales jsonb)
returns int language plpgsql security definer set search_path = everwake, pg_temp as $$
declare c everwake.pos_connections%rowtype; s jsonb; n int := 0; v jsonb;
begin
  select * into c from everwake.pos_connections where id = p_id;
  if not found then return 0; end if;
  for s in select * from jsonb_array_elements(coalesce(p_sales, '[]'::jsonb)) loop
    -- one of ours, sent there: already taken from the shelf
    continue when exists (select 1 from everwake.pos_jobs j where j.connection_id = c.id and j.pos_ref = s ->> 'ref');
    select jsonb_agg(jsonb_build_object('item_code', i.item_code, 'quantity', x -> 'quantity')) into v
      from jsonb_array_elements(s -> 'lines') x join everwake.pos_items i on i.connection_id = c.id and i.pos_id = x ->> 'pos_id';
    continue when v is null;
    if not coalesce((everwake.api_sale(c.tenant_id, jsonb_build_object('branch_id', s ->> 'branch_id', 'ref', s ->> 'ref', 'lines', v)) ->> 'already')::boolean, false) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- A message on the shop's WhatsApp: no agent reads it. The customer gets the link to the ordering page, at most
-- once in twelve hours and never while an order of theirs is on its way; the team answers the rest on the phone.
-- ---------------------------------------------------------------------
create or replace function everwake.shop_reply(t everwake.tenants, p_conversation bigint, p_customer bigint, p_text text)
returns jsonb language plpgsql as $$
declare v_en boolean; v_link text; r jsonb := jsonb_build_object('route', 'paused', 'send_apology', false);
begin
  if not everwake.network_open(t) then return r; end if;
  if exists (select 1 from everwake.orders o where o.tenant_id = t.id and o.customer_id = p_customer and o.placed_at > now() - interval '12 hours') then return r; end if;
  update everwake.conversations set state = state || jsonb_build_object('shop_link_at', now())
   where id = p_conversation and coalesce((state ->> 'shop_link_at')::timestamptz, '-infinity') < now() - interval '12 hours';
  if not found then return r; end if;
  v_en := case when p_text ~ '[ء-ي]' then false when p_text ~ '[A-Za-z]' then true else t.default_language = 'en' end;
  v_link := rtrim(coalesce(nullif(everwake.network_settings(t.settings) ->> 'site_url', ''), 'https://orders.everwake.tech'), '/') || '/eat/' || t.slug;
  return r || jsonb_build_object('send_apology', true, 'apology_text', case when v_en
    then 'Welcome to ' || coalesce(nullif(t.name_en, ''), t.name_ar) || ' 👋' || E'\n' || 'Order here: ' || v_link || E'\n' || 'For anything else, write to us here and we will reply.'
    else 'أهلاً بيك في ' || t.name_ar || ' 👋' || E'\n' || 'اطلب من هنا: ' || v_link || E'\n' || 'ولو محتاج أي حاجة تانية اكتبلنا هنا وهنرد عليك.' end);
end $$;

-- ---------------------------------------------------------------------
-- What the owner looks at
-- ---------------------------------------------------------------------
-- money that came in, online and in the shop, as one list
create or replace function everwake.shop_sales(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns table (src text, id bigint, branch_id uuid, at timestamptz, total numeric) language sql stable as $$
  select 'online', o.id, o.branch_id, o.placed_at, coalesce(o.total, 0) from everwake.orders o
   where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled')
  union all
  select 'till', s.id, s.branch_id, s.created_at, s.total from everwake.till_sales s
   where s.tenant_id = p_tenant and s.created_at >= p_from and s.created_at < p_to and s.voided_at is null
  union all
  -- on their cashier program: it says how many went, not for how much; worth our prices
  select 'program', m.id, m.branch_id, m.created_at, -m.qty * coalesce(i.price, 0) from everwake.stock_moves m join everwake.menu_items i on i.id = m.item_id
   where m.tenant_id = p_tenant and m.kind = 'pos' and m.created_at >= p_from and m.created_at < p_to
$$;
-- … and what was in it
create or replace function everwake.shop_lines(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns table (src text, branch_id uuid, at timestamptz, item_id uuid, name text, unit text, qty numeric, money numeric) language sql stable as $$
  select 'online', o.branch_id, o.placed_at, coalesce(oi.item_id, i.id), oi.name, oi.unit, oi.quantity, coalesce(oi.line_total, 0)
    from everwake.orders o join everwake.order_items oi on oi.order_id = o.id
    left join everwake.menu_items i on oi.item_id is null and i.tenant_id = p_tenant and i.code = oi.item_code
   where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled')
  union all
  select 'till', s.branch_id, s.created_at, l.item_id, l.name, l.unit, l.quantity, l.line_total
    from everwake.till_sales s join everwake.till_sale_lines l on l.sale_id = s.id
   where s.tenant_id = p_tenant and s.created_at >= p_from and s.created_at < p_to and s.voided_at is null
  union all
  select 'program', m.branch_id, m.created_at, m.item_id, i.name_ar, i.unit, -m.qty, -m.qty * coalesce(i.price, 0)
    from everwake.stock_moves m join everwake.menu_items i on i.id = m.item_id
   where m.tenant_id = p_tenant and m.kind = 'pos' and m.created_at >= p_from and m.created_at < p_to
$$;

-- the first screen: today against the same hours yesterday, what waits, what runs low. Money for owners and managers
create or replace function everwake.shop_today(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare t everwake.tenants%rowtype; v_money boolean; v_day timestamptz; v_br uuid[]; v_s jsonb; v_age numeric := everwake.stock_days(p_tenant);
begin
  v_money := everwake.require_role(p_tenant, array['owner', 'manager', 'staff']) in ('owner', 'manager', 'system');
  select * into t from everwake.tenants where id = p_tenant;
  v_s := everwake.stock_settings(t.settings);
  v_day := (now() at time zone t.timezone)::date::timestamp at time zone t.timezone;
  select array_agg(b.id) into v_br from everwake.branches b where b.tenant_id = p_tenant and (everwake.current_user_id() is null or everwake.can_see_branch(p_tenant, b.id));
  return (
    with s as (select x.*, x.at >= v_day as today from everwake.shop_sales(p_tenant, v_day - interval '1 day', now() + interval '1 minute') x where x.branch_id = any (v_br))
    select jsonb_build_object(
      'online', jsonb_build_object('count', count(*) filter (where today and src = 'online'), 'total', case when v_money then coalesce(sum(total) filter (where today and src = 'online'), 0) end),
      'till', jsonb_build_object('count', count(*) filter (where today and src = 'till'), 'total', case when v_money then coalesce(sum(total) filter (where today and src = 'till'), 0) end),
      'program', case when v_money then coalesce(sum(total) filter (where today and src = 'program'), 0) end,
      'yesterday', case when v_money then coalesce(sum(total) filter (where not today and at < now() - interval '1 day'), 0) end,
      'open', (select jsonb_build_object('placed', count(*) filter (where o.status = 'placed'), 'picking', count(*) filter (where o.status in ('accepted', 'preparing')),
                        'ready', count(*) filter (where o.status = 'ready'), 'out', count(*) filter (where o.status = 'out_for_delivery'))
                 from everwake.orders o where o.tenant_id = p_tenant and o.branch_id = any (v_br) and o.placed_at > now() - interval '2 days'
                  and o.status in ('placed', 'accepted', 'preparing', 'ready', 'out_for_delivery')),
      'low', (select count(distinct l.item_id) from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active where l.tenant_id = p_tenant and l.branch_id = any (v_br) and l.low_since is not null),
      'low_items', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name_ar', x.name_ar, 'name_en', x.name_en, 'unit', x.unit, 'left', x.qty, 'branch_id', x.branch_id, 'order', x.o) order by x.qty <= 0 desc, x.sold desc, x.qty)
          from (select i.id, i.name_ar, i.name_en, i.unit, l.qty, l.branch_id, m.sold,
                       everwake.stock_order_qty(m.sold / v_age, l.qty, coalesce(i.low_at, (v_s ->> 'low_at')::numeric), i.case_size, (v_s ->> 'cover_days')::numeric) as o
                  from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active
                  cross join lateral (select greatest(coalesce(-sum(mv.qty), 0), 0) as sold from everwake.stock_moves mv where mv.item_id = l.item_id and mv.branch_id = l.branch_id
                                        and mv.created_at > now() - interval '30 days' and mv.kind in ('order', 'order_back', 'till', 'till_back', 'pos')) m
                 where l.tenant_id = p_tenant and l.branch_id = any (v_br) and l.low_since is not null order by l.qty <= 0 desc, m.sold desc, l.qty limit 6) x), '[]'::jsonb),
      'top', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'name_en', (select i.name_en from everwake.menu_items i where i.id = x.id), 'unit', x.unit, 'qty', x.q) order by x.q desc)
          from (select max(li.item_id::text)::uuid as id, max(li.name) as name, max(li.unit) as unit, sum(li.qty) as q from everwake.shop_lines(p_tenant, v_day, now() + interval '1 minute') li where li.branch_id = any (v_br)
                 group by coalesce(li.item_id::text, li.name) order by sum(li.qty) desc limit 5) x), '[]'::jsonb),
      'days', case when v_money then (select jsonb_agg(jsonb_build_object('day', g.d::date, 'online', coalesce(x.o, 0), 'shop', coalesce(x.t, 0)) order by g.d)
          from generate_series((v_day at time zone t.timezone) - interval '13 days', v_day at time zone t.timezone, interval '1 day') g(d)
          left join (select (y.at at time zone t.timezone)::date as d, sum(y.total) filter (where y.src = 'online') as o, sum(y.total) filter (where y.src <> 'online') as t
                       from everwake.shop_sales(p_tenant, v_day - interval '13 days', now() + interval '1 minute') y where y.branch_id = any (v_br) group by 1) x on x.d = g.d::date) end)
      from s);
end $$;

-- the reports page
create or replace function everwake.shop_report(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare t everwake.tenants%rowtype; v_prev timestamptz := p_from - (p_to - p_from);
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  select * into t from everwake.tenants where id = p_tenant;
  return (
    with s as (select * from everwake.shop_sales(p_tenant, p_from, p_to)),
    p as (select * from everwake.shop_sales(p_tenant, v_prev, p_from)),
    li as (select coalesce(x.item_id::text, x.name) as k, max(x.item_id::text)::uuid as id, max(x.name) as name, max(x.unit) as unit, sum(x.qty) as q, sum(x.money) as r from everwake.shop_lines(p_tenant, p_from, p_to) x group by 1),
    lp as (select coalesce(x.item_id::text, x.name) as k, max(x.item_id::text)::uuid as id, max(x.name) as name, max(x.unit) as unit, sum(x.qty) as q from everwake.shop_lines(p_tenant, v_prev, p_from) x group by 1),
    ord as (select o.*, exists (select 1 from everwake.orders x where x.customer_id = o.customer_id and x.placed_at < o.placed_at and x.status not in ('draft', 'rejected', 'cancelled')) as came_back
              from everwake.orders o where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled'))
    select jsonb_build_object(
      'online', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where src = 'online'),
      'till', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where src = 'till'),
      'program', (select coalesce(sum(total), 0) from s where src = 'program'),
      'prev', (select jsonb_build_object('count', count(*) filter (where src <> 'program'), 'total', coalesce(sum(total), 0)) from p),
      'cancelled', (select count(*) from everwake.orders o where o.tenant_id = p_tenant and o.placed_at >= p_from and o.placed_at < p_to and o.status in ('rejected', 'cancelled')),
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'online', o, 'shop', tl, 'count', n) order by d)
                            from (select (at at time zone t.timezone)::date as d, coalesce(sum(total) filter (where src = 'online'), 0) as o, coalesce(sum(total) filter (where src <> 'online'), 0) as tl, count(*) filter (where src <> 'program') as n from s group by 1) x), '[]'::jsonb),
      'by_weekday_hour', coalesce((select jsonb_agg(jsonb_build_object('dow', dw, 'hour', h, 'orders', n) order by dw, h)
                            from (select extract(dow from at at time zone t.timezone)::int as dw, extract(hour from at at time zone t.timezone)::int as h, count(*) as n from s where src <> 'program' group by 1, 2) x), '[]'::jsonb),
      'top_items', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'name_en', (select i.name_en from everwake.menu_items i where i.id = x.id), 'unit', x.unit, 'quantity', x.q, 'revenue', x.r, 'prev_quantity', coalesce(x.pq, 0)) order by x.r desc)
                            from (select li.*, lp.q as pq from li left join lp using (k) order by li.r desc limit 10) x), '[]'::jsonb),
      'falling', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'name_en', (select i.name_en from everwake.menu_items i where i.id = x.id), 'unit', x.unit, 'quantity', x.q, 'prev_quantity', x.pq) order by x.pq - x.q desc)
                            from (select lp.id, lp.name, lp.unit, coalesce(li.q, 0) as q, lp.q as pq from lp left join li using (k) where lp.q >= 3 and coalesce(li.q, 0) < lp.q * 0.7 order by lp.q - coalesce(li.q, 0) desc limit 6) x), '[]'::jsonb),
      -- money asleep on the shelf: in stock since before the period, and hardly sold in it
      'slow', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name_ar, 'name_en', x.name_en, 'unit', x.unit, 'left', x.q, 'sold', x.sold, 'value', x.q * coalesce(x.price, 0)) order by x.q * coalesce(x.price, 0) desc)
                            from (select i.id, i.name_ar, i.name_en, i.unit, i.price, l.q, coalesce(li.q, 0) as sold
                                    from (select item_id, sum(qty) as q from everwake.stock_levels where tenant_id = p_tenant and qty > 0 group by 1) l
                                    join everwake.menu_items i on i.id = l.item_id and i.is_active and i.created_at < p_from
                                    left join li on li.k = i.id::text
                                   where coalesce(li.q, 0) < l.q * 0.1 order by l.q * coalesce(i.price, 0) desc limit 8) x), '[]'::jsonb),
      'stock', (select jsonb_build_object('value', coalesce(sum(greatest(l.qty, 0) * coalesce(i.price, 0)), 0), 'counted', count(distinct l.item_id),
                         'low', count(distinct l.item_id) filter (where l.low_since is not null), 'out', count(distinct l.item_id) filter (where l.qty <= 0))
                  from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active where l.tenant_id = p_tenant),
      'bought', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total_cost), 0)) from everwake.stock_docs where tenant_id = p_tenant and kind = 'delivery' and undone_at is null and created_at >= p_from and created_at < p_to),
      'customers', (select jsonb_build_object('new', count(distinct customer_id) filter (where not came_back), 'returning', count(distinct customer_id) filter (where came_back)) from ord),
      'customers_by_week', coalesce((select jsonb_agg(jsonb_build_object('week', w, 'customers', n) order by w)
                            from (select date_trunc('week', (o.placed_at at time zone t.timezone) + interval '2 days')::date - 2 as w, count(distinct o.customer_id) as n from everwake.orders o
                                   where o.tenant_id = p_tenant and o.placed_at >= least(p_from, p_to - interval '56 days') and o.placed_at < p_to and o.status not in ('draft', 'rejected', 'cancelled') and o.customer_id is not null group by 1) x), '[]'::jsonb),
      'by_method', coalesce((select jsonb_agg(jsonb_build_object('method', k, 'orders', n) order by n desc) from (select coalesce(delivery_method, 'pickup') as k, count(*) as n from ord group by 1) x), '[]'::jsonb),
      'by_zone', coalesce((select jsonb_agg(jsonb_build_object('zone', z.name_ar, 'zone_en', z.name_en, 'orders', x.n, 'revenue', x.r) order by x.n desc)
                            from (select zone_id, count(*) as n, sum(total) as r from ord where zone_id is not null group by 1 order by count(*) desc limit 8) x join everwake.delivery_zones z on z.id = x.zone_id), '[]'::jsonb),
      'by_branch', coalesce((select jsonb_agg(jsonb_build_object('branch', b.name_ar, 'branch_en', b.name_en, 'orders', x.n, 'revenue', x.r) order by x.r desc)
                            from (select branch_id, count(*) filter (where src <> 'program') as n, sum(total) as r from s group by 1) x join everwake.branches b on b.id = x.branch_id), '[]'::jsonb)));
end $$;

-- the daily report on the owner's WhatsApp (009), for a supermarket
create or replace function everwake.shop_report_text(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns text language plpgsql stable as $$
declare t everwake.tenants%rowtype; a record; v text; x text; n int; sym text;
begin
  select * into t from everwake.tenants where id = p_tenant;
  sym := ' ' || coalesce(nullif(t.currency_symbol_ar, ''), 'ج');
  select count(*) filter (where src = 'online') as o, coalesce(sum(total) filter (where src = 'online'), 0) as ot, count(*) filter (where src = 'till') as c,
         coalesce(sum(total) filter (where src = 'till'), 0) as ct, coalesce(sum(total) filter (where src = 'program'), 0) as pt into a from everwake.shop_sales(p_tenant, p_from, p_to);
  v := '📊 تقرير ' || coalesce(nullif(t.name_ar, ''), t.name_en) || E'\n'
       || 'من ' || to_char(p_from at time zone t.timezone, 'DD/MM HH24:MI') || ' لـ ' || to_char(p_to at time zone t.timezone, 'DD/MM HH24:MI') || E'\n\n'
       || '💰 المبيعات: ' || everwake.fmt_int(a.ot + a.ct + a.pt) || sym || E'\n' || '🧾 طلبات أونلاين: ' || a.o || ' · ' || everwake.fmt_int(a.ot) || sym;
  if a.c > 0 then v := v || E'\n' || '🛒 الكاشير: ' || a.c || ' فاتورة · ' || everwake.fmt_int(a.ct) || sym; end if;
  if a.pt > 0 then v := v || E'\n' || '🛒 الكاشير: حوالي ' || everwake.fmt_int(a.pt) || sym; end if;
  select string_agg(q.name || ' (' || trim_scale(q.s) || ')', ' · ' order by q.s desc) into x
    from (select max(name) as name, sum(qty) as s from everwake.shop_lines(p_tenant, p_from, p_to) group by coalesce(item_id::text, name) order by sum(qty) desc limit 3) q;
  if x is not null then v := v || E'\n' || '🔥 الأكتر مبيعاً: ' || x; end if;
  select count(*), string_agg(q.name_ar || ' (' || case when q.qty <= 0 then 'خلص' else trim_scale(q.qty)::text end || ')', ' · ' order by q.qty) filter (where q.rn <= 8) into n, x
    from (select i.name_ar, l.qty, row_number() over (order by l.qty, i.name_ar) as rn from everwake.stock_levels l join everwake.menu_items i on i.id = l.item_id and i.is_active
           where l.tenant_id = p_tenant and l.low_since is not null) q;
  if n > 0 then v := v || E'\n\n' || '📦 محتاج يتطلب: ' || n || ' صنف' || E'\n' || x; end if;
  return v;
end $$;

-- what still stands between the shop and its first online order (006: onboarding_checklist)
create or replace function everwake.shop_checklist(p_tenant uuid)
returns jsonb language plpgsql stable as $$
declare t everwake.tenants%rowtype; n_items int; n_priced int; n_counted int; n_photos int; n_br int; n_br_ok int; n_deliv int; n_zoned int; n_ch int; n_orders int; items jsonb;
begin
  select * into t from everwake.tenants where id = p_tenant;
  select count(*), count(*) filter (where price is not null), count(*) filter (where exists (select 1 from everwake.stock_levels l where l.item_id = i.id)),
         count(*) filter (where exists (select 1 from everwake.item_media m where m.item_id = i.id))
    into n_items, n_priced, n_counted, n_photos from everwake.menu_items i where i.tenant_id = p_tenant and i.is_active;
  select count(*), count(*) filter (where coalesce(address_ar, '') <> '' and hours <> '{}'::jsonb), count(*) filter (where delivery_enabled),
         count(*) filter (where delivery_enabled and (exists (select 1 from everwake.delivery_zones z where z.branch_id = b.id and z.is_active) or lat is not null and lng is not null))
    into n_br, n_br_ok, n_deliv, n_zoned from everwake.branches b where b.tenant_id = p_tenant and b.is_active;
  select count(*) into n_ch from everwake.whatsapp_channels where tenant_id = p_tenant and is_active and status = 'connected';
  select count(*) into n_orders from everwake.orders where tenant_id = p_tenant and status <> 'draft';
  items := jsonb_build_array(
    jsonb_build_object('key', 'branches', 'label', 'Your shop''s address and opening hours', 'required', true, 'done', n_br > 0 and n_br_ok = n_br,
                       'detail', n_br_ok || ' of ' || n_br || ' branches complete', 'href', 'branches'),
    jsonb_build_object('key', 'products', 'label', 'Products with prices', 'required', true, 'done', n_priced >= 3, 'detail', n_priced || ' of ' || n_items || ' products have a price', 'href', 'products'),
    jsonb_build_object('key', 'stock', 'label', 'How many you have of each', 'required', false, 'done', n_items > 0 and n_counted * 2 >= n_items,
                       'detail', n_counted || ' of ' || n_items || ' products counted', 'href', 'stock'),
    jsonb_build_object('key', 'zones', 'label', 'Delivery zones', 'required', n_deliv > 0, 'done', n_br > 0 and (n_deliv = 0 or n_zoned = n_deliv),
                       'detail', n_zoned || ' of ' || n_deliv || ' delivering branches have a zone or a map pin', 'href', 'zones'),
    jsonb_build_object('key', 'online', 'label', 'Your ordering page', 'required', true, 'done', (everwake.network_settings(t.settings) ->> 'on')::boolean, 'detail', '', 'href', 'settings/online'),
    jsonb_build_object('key', 'photos', 'label', 'Product photos', 'required', false, 'done', n_items > 0 and n_photos * 2 >= n_items, 'detail', n_photos || ' of ' || n_items || ' products have a photo', 'href', 'products'),
    jsonb_build_object('key', 'whatsapp', 'label', 'WhatsApp number connected', 'required', false, 'done', n_ch > 0, 'detail', '', 'href', 'settings/whatsapp'),
    jsonb_build_object('key', 'test_order', 'label', 'A first order from your own phone', 'required', false, 'done', n_orders > 0, 'detail', n_orders || ' orders so far', 'href', 'settings/online'));
  return jsonb_build_object('status', t.status, 'live_at', t.live_at, 'items', items,
    'ready', not exists (select 1 from jsonb_array_elements(items) i where (i ->> 'required')::boolean and not (i ->> 'done')::boolean));
end $$;

-- ---------------------------------------------------------------------
-- Who may see what
-- ---------------------------------------------------------------------
alter table everwake.stock_levels enable row level security;
alter table everwake.stock_docs enable row level security;
alter table everwake.stock_moves enable row level security;
alter table everwake.till_sales enable row level security;
alter table everwake.till_sale_lines enable row level security;
-- levels are read directly (they change live on the page); the rest through the functions above
drop policy if exists member_read on everwake.stock_levels;
create policy member_read on everwake.stock_levels for select to authenticated
  using (tenant_id = any ((select everwake.my_tenant_ids())::uuid[]) and everwake.can_see_branch(tenant_id, branch_id));
grant select on everwake.stock_levels to authenticated;
grant all on everwake.stock_levels, everwake.stock_docs, everwake.stock_moves, everwake.till_sales, everwake.till_sale_lines to service_role;
grant all on all sequences in schema everwake to service_role;

revoke execute on all functions in schema everwake from public, anon;
grant execute on all functions in schema everwake to service_role;
grant execute on function everwake.default_stock(), everwake.stock_settings(jsonb), everwake.norm_barcode(text), everwake.stock_change(uuid, jsonb), everwake.stock_undo(bigint),
  everwake.till_void(bigint, text), everwake.till_catalog(uuid, uuid, text[]), everwake.till_day(uuid, uuid, date), everwake.stock_board(uuid, uuid, int), everwake.stock_item(uuid, uuid),
  everwake.stock_docs_list(uuid, uuid, int), everwake.stock_low_count(uuid), everwake.products_import(uuid, jsonb, uuid), everwake.shop_today(uuid), everwake.pos_catalog(uuid),
  everwake.shop_report(uuid, timestamptz, timestamptz)
  to authenticated;
