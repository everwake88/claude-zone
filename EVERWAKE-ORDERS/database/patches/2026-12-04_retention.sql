-- =====================================================================
-- Everwake Orders · patch 2026-12-04 · guests who come back (QR ordering)
-- The "ready" alert on a locked phone (web push), the welcome gift and its
-- code, feedback → Google / the owner, bring a friend, WhatsApp follow-ups,
-- STOP / START, and the analytics numbers — migration 019, plus the
-- functions it changes (intake, cart_context, set_order_status,
-- housekeeping, qr_menu, qr_pricing_context, qr_status, default_settings).
-- Run once in the Supabase SQL editor, after 2026-11-08_planning_switch.sql.
-- Safe to run again.
-- =====================================================================

-- =====================================================================
-- Everwake Orders · 019 · guests who come back (QR ordering)
--
--   · the "ready" alert that reaches a locked phone: the waiting page
--     subscribes to web push; when the kitchen marks the order ready (or
--     on its way) a push is queued here and the dashboard sends it
--     (push_queue → /api/outbox/ping and the minute job)
--   · a welcome gift: before the menu the guest claims the restaurant's
--     gift with their name and number and gets a personal code
--     (rewards), usable today or from their next visit, for N days
--   · the code at checkout (QR and WhatsApp): reward_check → its offer's
--     hidden code (RW-…) → the usual offer arithmetic. The order carries
--     cart.reward_code; placing it uses the reward, cancelling frees it
--   · feedback after the meal: high stars → the restaurant's Google
--     review link; low stars → the owner's WhatsApp and the inbox
--   · bring a friend: a link with the guest's code; the friend gets a
--     gift, and when the friend's gift is used the guest gets one too
--   · WhatsApp follow-ups, each once, paced through the outbox: the gift
--     is about to expire · happy birthday · we miss you · bring a friend.
--     Only to guests who said yes (the gift's own reminder aside), never
--     at night, a few a week at most; "STOP" ends them (intake, 004)
--   · retention_stats: the analytics page's guests & ratings
-- Settings live in tenants.settings.retention, merged over
-- default_retention(). Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- The guest: birthday, email, and whether they want offers on WhatsApp
-- (customers.marketing_opt_out, from 001, is "STOP")
-- ---------------------------------------------------------------------
alter table everwake.customers
  add column if not exists birthday         date,
  add column if not exists email            text,
  add column if not exists marketing_opt_in boolean not null default false,
  add column if not exists opted_in_at      timestamptz;

-- what the outbox may carry: + follow-ups to guests, + a low rating to the owner
alter table everwake.outbox drop constraint if exists outbox_purpose_check;
alter table everwake.outbox add constraint outbox_purpose_check
  check (purpose in ('staff_reply', 'order_status', 'pause_notice', 'resume_notice', 'order_ticket', 'broadcast', 'test',
                     'driver', 'driver_chat', 'report', 'followup', 'feedback_alert'));

-- ---------------------------------------------------------------------
-- Settings: every part can be changed from the dashboard (Settings → Guests)
-- ---------------------------------------------------------------------
create or replace function everwake.default_retention()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'ready_alert', jsonb_build_object('push', true, 'whatsapp', true, 'call', false),
    'welcome', jsonb_build_object(
      'on', false, 'offer_id', null, 'valid_days', 14, 'usable', 'next_visit',
      'ask_birthday', true, 'ask_email', false, 'optin_default', true, 'send_whatsapp', true,
      'text_ar', E'🎁 هديتك من {restaurant}: {offer}\nكودك: *{code}*\n{when} وصالح لحد {date}.',
      'text_en', E'🎁 Your gift from {restaurant}: {offer}\nYour code: *{code}*\n{when}, valid until {date}.'),
    'feedback', jsonb_build_object('on', true, 'google_url', '', 'low_stars', 3, 'notify_owner', true),
    'referral', jsonb_build_object(
      'on', true, 'offer_id', null, 'friend_offer_id', null, 'valid_days', 14,
      'reward_text_ar', E'🎉 {friend} جرّب {restaurant} بسببك — ودي هديتك: {offer}\nكودك: *{code}* صالح لحد {date}.',
      'reward_text_en', E'🎉 {friend} tried {restaurant} thanks to you — here is your gift: {offer}\nYour code: *{code}*, valid until {date}.'),
    'followups', jsonb_build_object(
      'expiry', jsonb_build_object('on', true, 'days_before', 7,
        'text_ar', 'أهلاً {name} 👋 لسه هديتك مستنياك في {restaurant}: {offer}. كودك *{code}* صالح لحد {date} — متضيّعهاش!',
        'text_en', 'Hi {name} 👋 Your gift at {restaurant} is still waiting: {offer}. Code *{code}* is valid until {date}.'),
      'birthday', jsonb_build_object('on', true, 'days_before', 7, 'offer_id', null, 'valid_days', 14,
        'text_ar', 'كل سنة وانت طيب يا {name} 🎂 {restaurant} عاملالك هدية عيد ميلادك: {offer}. كودك *{code}* صالح لحد {date}.',
        'text_en', 'Happy birthday, {name} 🎂 {restaurant} has a gift for you: {offer}. Your code *{code}* is valid until {date}.'),
      'winback', jsonb_build_object('on', true, 'after_days', 30, 'offer_id', null, 'valid_days', 14,
        'text_ar', 'وحشتنا يا {name} 💛 بقالك فترة مجيتش {restaurant}. عاملينلك {offer} — كودك *{code}* صالح لحد {date}.',
        'text_en', 'We miss you, {name} 💛 It has been a while since your last visit to {restaurant}. Here is {offer} — code *{code}*, valid until {date}.'),
      'referral', jsonb_build_object('on', true, 'after_days', 2,
        'text_ar', 'يا {name}، عجبك {restaurant}؟ 🤝 ابعت اللينك ده لصاحبك: {link}\nهياخد {friend_offer}، ولما يطلب تاخد انت {offer}.',
        'text_en', 'Enjoyed {restaurant}, {name}? 🤝 Send this link to a friend: {link}\nThey get {friend_offer}, and when they order you get {offer}.')),
    'quiet_hours', jsonb_build_object('from', '22:00', 'to', '11:00'),
    'max_per_week', 2,
    'stop_footer_ar', 'لو مش عايز رسايل العروض ابعت STOP',
    'stop_footer_en', 'Reply STOP to stop these messages.',
    'stop_reply_ar', 'تمام 👍 مش هنبعتلك عروض تاني. لو حبيت ترجعها ابعت START.',
    'stop_reply_en', 'Done 👍 No more offers from us. Send START if you change your mind.',
    'start_reply_ar', 'أهلاً بيك تاني 💛 هنبعتلك عروضنا وهديتك في عيد ميلادك.',
    'start_reply_en', 'Welcome back 💛 We will send you our offers and your birthday gift.',
    'site_url', '')
$$;

-- an object, or {} (a stored null or a wrong type never breaks the merge)
create or replace function everwake.jobj(j jsonb)
returns jsonb language sql immutable as $$
  select case when jsonb_typeof(j) = 'object' then j else '{}'::jsonb end
$$;

-- the stored settings over the defaults, one level into each part (and into each follow-up)
create or replace function everwake.retention_settings(p_settings jsonb)
returns jsonb language sql immutable as $$
  with d as (select everwake.default_retention() as d),
       s as (select everwake.jobj(everwake.jobj(p_settings) -> 'retention') as s)
  select d.d || s.s || jsonb_build_object(
    'ready_alert', (d.d -> 'ready_alert') || everwake.jobj(s.s -> 'ready_alert'),
    'welcome',     (d.d -> 'welcome')     || everwake.jobj(s.s -> 'welcome'),
    'feedback',    (d.d -> 'feedback')    || everwake.jobj(s.s -> 'feedback'),
    'referral',    (d.d -> 'referral')    || everwake.jobj(s.s -> 'referral'),
    'quiet_hours', (d.d -> 'quiet_hours') || everwake.jobj(s.s -> 'quiet_hours'),
    'followups', jsonb_build_object(
      'expiry',   (d.d -> 'followups' -> 'expiry')   || everwake.jobj(s.s -> 'followups' -> 'expiry'),
      'birthday', (d.d -> 'followups' -> 'birthday') || everwake.jobj(s.s -> 'followups' -> 'birthday'),
      'winback',  (d.d -> 'followups' -> 'winback')  || everwake.jobj(s.s -> 'followups' -> 'winback'),
      'referral', (d.d -> 'followups' -> 'referral') || everwake.jobj(s.s -> 'followups' -> 'referral')))
  from d, s
$$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
-- a phone that asked to be told (web push), per QR order (its waiting page's token)
create table if not exists everwake.push_subscriptions (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  token       text not null,                 -- qr_checkouts.token = orders.qr_token
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  lang        text not null default 'ar',
  origin      text,                          -- the dashboard that served the page (it sends the push)
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);
create index if not exists push_subscriptions_token_idx on everwake.push_subscriptions (token);

-- pushes to send (the dashboard claims and sends them)
create table if not exists everwake.push_queue (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  token       text not null,
  order_id    bigint references everwake.orders(id) on delete cascade,
  kind        text not null check (kind in ('ready', 'out_for_delivery', 'reminder', 'test')),
  title       text not null,
  body        text not null,
  url         text not null,
  icon        text,
  origin      text,
  not_before  timestamptz not null default now(),
  claimed_at  timestamptz,
  attempts    int not null default 0,
  sent_at     timestamptz,
  error       text,
  created_at  timestamptz not null default now()
);
create index if not exists push_queue_due_idx on everwake.push_queue (not_before) where sent_at is null;

-- a guest's gift: a personal code for one of the restaurant's reward offers
create table if not exists everwake.rewards (
  id                bigint generated always as identity primary key,
  tenant_id         uuid not null references everwake.tenants(id) on delete cascade,
  customer_id       bigint not null references everwake.customers(id) on delete cascade,
  offer_id          uuid not null references everwake.offers(id) on delete cascade,
  code              text not null unique,
  source            text not null check (source in ('welcome', 'friend', 'referral', 'birthday', 'winback', 'manual')),
  qr_code_id        uuid references everwake.qr_codes(id) on delete set null,
  usable_from       timestamptz not null default now(),
  expires_at        timestamptz not null,
  redeemed_order_id bigint references everwake.orders(id) on delete set null,
  redeemed_at       timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists rewards_customer_idx on everwake.rewards (tenant_id, customer_id);
create index if not exists rewards_open_idx on everwake.rewards (tenant_id, expires_at) where redeemed_at is null;
-- one first gift per guest (a welcome gift, or a friend's)
create unique index if not exists rewards_one_first_gift on everwake.rewards (tenant_id, customer_id) where source in ('welcome', 'friend');

-- how the guest felt about one order
create table if not exists everwake.feedback (
  id                bigint generated always as identity primary key,
  tenant_id         uuid not null references everwake.tenants(id) on delete cascade,
  branch_id         uuid references everwake.branches(id) on delete set null,
  order_id          bigint not null unique references everwake.orders(id) on delete cascade,
  customer_id       bigint references everwake.customers(id) on delete set null,
  stars             smallint not null check (stars between 1 and 5),
  comment           text,
  google_clicked_at timestamptz,
  alerted_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists feedback_tenant_idx on everwake.feedback (tenant_id, created_at desc);

-- bring a friend: each guest's link code, and each friend who came with it
create table if not exists everwake.referral_codes (
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  customer_id bigint not null references everwake.customers(id) on delete cascade,
  code        text not null unique,
  created_at  timestamptz not null default now(),
  primary key (tenant_id, customer_id)
);
create table if not exists everwake.referral_uses (
  id                 bigint generated always as identity primary key,
  tenant_id          uuid not null references everwake.tenants(id) on delete cascade,
  code               text not null references everwake.referral_codes(code) on delete cascade,
  referrer_id        bigint not null references everwake.customers(id) on delete cascade,
  friend_id          bigint not null references everwake.customers(id) on delete cascade,
  friend_reward_id   bigint references everwake.rewards(id) on delete set null,
  referrer_reward_id bigint references everwake.rewards(id) on delete set null,
  created_at         timestamptz not null default now(),
  unique (tenant_id, friend_id)
);

-- each follow-up goes once (ref: the reward, the year, the day…)
create table if not exists everwake.followups_sent (
  tenant_id   uuid not null references everwake.tenants(id) on delete cascade,
  customer_id bigint not null references everwake.customers(id) on delete cascade,
  kind        text not null,
  ref         text not null,
  reward_id   bigint references everwake.rewards(id) on delete set null,
  sent_at     timestamptz not null default now(),
  primary key (tenant_id, customer_id, kind, ref)
);
create index if not exists followups_sent_recent_idx on everwake.followups_sent (tenant_id, customer_id, sent_at desc);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- a code people can read out and type: 6 letters and digits, no 0/O, 1/I/L
create or replace function everwake.new_reward_code()
returns text language plpgsql volatile as $$
declare
  a text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea;
  c text;
begin
  loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');   -- the first 6 bytes of a v4 uuid are random
    c := '';
    for i in 0..5 loop c := c || substr(a, 1 + get_byte(b, i) % length(a), 1); end loop;
    exit when not exists (select 1 from everwake.rewards where code = c)
          and not exists (select 1 from everwake.referral_codes where code = c);
  end loop;
  return c;
end $$;

create or replace function everwake.clean_code(p text)
returns text language sql immutable as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '')
$$;

-- the guest by their number (the same person as their WhatsApp chats), made if new
create or replace function everwake.customer_for_phone(p_tenant uuid, p_phone text, p_name text default null)
returns bigint language plpgsql as $$
declare
  v_cust bigint;
  v_lang text := (select default_language from everwake.tenants where id = p_tenant);
begin
  if p_phone is null then return null; end if;
  select ci.customer_id into v_cust from everwake.customer_identities ci
   where ci.tenant_id = p_tenant and ci.kind = 'phone' and ci.value = p_phone limit 1;
  if v_cust is null then
    insert into everwake.customers as cu (tenant_id, wa_id, reply_to, phone, full_name, display_name, language)
    values (p_tenant, p_phone, p_phone, p_phone, nullif(btrim(coalesce(p_name, '')), ''), nullif(btrim(coalesce(p_name, '')), ''), v_lang)
    on conflict (tenant_id, wa_id) do update set full_name = coalesce(cu.full_name, excluded.full_name)
    returning id into v_cust;
    insert into everwake.customer_identities (tenant_id, kind, value, customer_id)
    values (p_tenant, 'phone', p_phone, v_cust) on conflict do nothing;
  end if;
  return v_cust;
end $$;

-- the offer in a few words, for a message: "a free Kofta", "20% off", "50 EGP off"
-- the offer's name inside a sentence: "Give a friend a free coffee", not "… A free coffee"
create or replace function everwake.offer_words(p_offer uuid, p_lang text default 'ar')
returns text language sql stable as $$
  select case when p_lang = 'en' and nullif(o.title_en, '') is not null then
           case when o.title_en ~ '^(A|An|The) ' then lower(left(o.title_en, 1)) || substr(o.title_en, 2) else o.title_en end
         when p_lang = 'en' then o.title_ar else o.title_ar end
    from everwake.offers o where o.id = p_offer
$$;

-- the end of the guest's Nth day, in the restaurant's clock
create or replace function everwake.local_day_end(p_tz text, p_days int)
returns timestamptz language sql stable as $$
  select (date_trunc('day', now() at time zone coalesce(p_tz, 'Africa/Cairo')) + make_interval(days => p_days + 1))
         at time zone coalesce(p_tz, 'Africa/Cairo') - interval '1 second'
$$;

create or replace function everwake.next_birthday(p_bd date, p_today date)
returns date language sql immutable as $$
  select case when b >= p_today then b else (p_bd + make_interval(years => extract(year from p_today)::int + 1 - extract(year from p_bd)::int))::date end
    from (select (p_bd + make_interval(years => extract(year from p_today)::int - extract(year from p_bd)::int))::date as b) x
$$;

-- a new reward for a guest
create or replace function everwake.give_reward(p_tenant uuid, p_customer bigint, p_offer uuid, p_source text,
                                                p_days int, p_usable_from timestamptz default now(), p_qr uuid default null)
returns everwake.rewards language plpgsql as $$
declare
  r  everwake.rewards%rowtype;
  tz text := (select timezone from everwake.tenants where id = p_tenant);
begin
  insert into everwake.rewards (tenant_id, customer_id, offer_id, code, source, qr_code_id, usable_from, expires_at)
  values (p_tenant, p_customer, p_offer, everwake.new_reward_code(), p_source, p_qr, coalesce(p_usable_from, now()),
          everwake.local_day_end(tz, greatest(1, least(coalesce(p_days, 14), 365))))
  returning * into r;
  return r;
end $$;

-- may this guest get a WhatsApp message from us now (opt-in when it is an offer; never after STOP)
create or replace function everwake.can_text(p_tenant uuid, p_customer bigint, p_need_optin boolean)
returns boolean language plpgsql stable as $$
declare
  t  everwake.tenants%rowtype;
  cu everwake.customers%rowtype;
  rs jsonb;
  s  jsonb;
begin
  select * into t from everwake.tenants where id = p_tenant;
  select * into cu from everwake.customers where id = p_customer and tenant_id = p_tenant;
  if not found or cu.is_blocked or cu.marketing_opt_out then return false; end if;
  if p_need_optin and not cu.marketing_opt_in then return false; end if;
  if everwake.wa_phone(coalesce(cu.phone, cu.wa_id), t.country) is null then return false; end if;
  if t.status <> 'live' then
    -- still setting up: only the restaurant's own test numbers
    s := everwake.merged_settings(t.settings);
    if not (coalesce(s -> 'test_numbers', '[]'::jsonb) ? cu.wa_id or (cu.phone is not null and coalesce(s -> 'test_numbers', '[]'::jsonb) ? cu.phone)) then
      return false;
    end if;
  end if;
  rs := everwake.retention_settings(t.settings);
  return (select count(*) from everwake.followups_sent f
           where f.tenant_id = p_tenant and f.customer_id = p_customer and f.sent_at > now() - interval '7 days')
         < greatest(1, coalesce((rs ->> 'max_per_week')::int, 2));
end $$;

-- a message to a guest: into their chat when there is one (the inbox shows it), else to their number
create or replace function everwake.text_guest(p_tenant uuid, p_customer bigint, p_purpose text, p_body text,
                                               p_not_before timestamptz default now())
returns bigint language plpgsql as $$
declare
  t    everwake.tenants%rowtype;
  cu   everwake.customers%rowtype;
  v_q  jsonb;
  v_ch uuid;
  v_to text;
  v_id bigint;
begin
  select * into t from everwake.tenants where id = p_tenant;
  select * into cu from everwake.customers where id = p_customer;
  if exists (select 1 from everwake.conversations where tenant_id = p_tenant and wa_id = cu.wa_id) then
    v_q := everwake.queue_customer_message(p_tenant, cu.wa_id, p_purpose, p_body, p_not_before => p_not_before);
    return (v_q ->> 'outbox_id')::bigint;
  end if;
  v_to := everwake.wa_phone(coalesce(cu.phone, cu.wa_id), t.country);
  if v_to is null then return null; end if;
  select ch.id into v_ch from everwake.whatsapp_channels ch where ch.tenant_id = p_tenant and ch.is_active order by ch.created_at limit 1;
  insert into everwake.outbox (tenant_id, channel_id, to_jid, wa_id, purpose, body, not_before)
  values (p_tenant, v_ch, v_to, cu.wa_id, p_purpose, p_body, p_not_before)
  returning id into v_id;
  return v_id;
end $$;

-- a follow-up's words in the guest's language, with the way out at the end
create or replace function everwake.retention_text(p_rs jsonb, p_tpl text, p_lang text, p_vars jsonb, p_footer boolean default true)
returns text language sql immutable as $$
  select concat_ws(E'\n\n', nullif(everwake.render_template(p_tpl, p_vars), ''),
                   case when p_footer then nullif(p_rs ->> ('stop_footer_' || case when p_lang = 'en' then 'en' else 'ar' end), '') end)
$$;

-- the guest's language for a message
create or replace function everwake.guest_lang(p_customer bigint)
returns text language sql stable as $$
  select case when coalesce(cu.language, t.default_language, 'ar') = 'en' then 'en' else 'ar' end
    from everwake.customers cu join everwake.tenants t on t.id = cu.tenant_id where cu.id = p_customer
$$;

-- a date as people read it in a message: 15/12
create or replace function everwake.short_date(p timestamptz, p_tz text)
returns text language sql stable as $$
  select to_char(p at time zone coalesce(p_tz, 'Africa/Cairo'), 'FMDD/FMMM')
$$;

-- ---------------------------------------------------------------------
-- The code: can it be used, now, here
-- ---------------------------------------------------------------------
create or replace function everwake.reward_check(p_tenant uuid, p_code text)
returns jsonb language plpgsql stable as $$
declare
  r  everwake.rewards%rowtype;
  o  everwake.offers%rowtype;
  tz text := (select timezone from everwake.tenants where id = p_tenant);
  v_code text := everwake.clean_code(p_code);
begin
  if v_code is null then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into r from everwake.rewards where tenant_id = p_tenant and code = v_code;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND', 'code', v_code); end if;
  select * into o from everwake.offers where id = r.offer_id;
  if r.redeemed_at is not null then return jsonb_build_object('ok', false, 'error', 'USED', 'code', v_code); end if;
  if r.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'EXPIRED', 'code', v_code, 'expired_on', everwake.short_date(r.expires_at, tz));
  end if;
  if not o.is_active or o.promo_code is null then return jsonb_build_object('ok', false, 'error', 'OFFER_OFF', 'code', v_code); end if;
  if r.usable_from > now() then
    return jsonb_build_object('ok', false, 'error', 'NOT_YET', 'code', v_code, 'usable_from', r.usable_from,
                              'usable_on', everwake.short_date(r.usable_from, tz));
  end if;
  return jsonb_build_object('ok', true, 'code', v_code, 'reward_id', r.id, 'offer_id', o.id, 'promo_code', o.promo_code,
                            'title_ar', o.title_ar, 'title_en', o.title_en, 'min_subtotal', o.min_subtotal,
                            'expires_at', r.expires_at, 'expires_on', everwake.short_date(r.expires_at, tz),
                            'customer_id', r.customer_id);
end $$;

-- ---------------------------------------------------------------------
-- Web push: the waiting page subscribes; status changes queue the push
-- ---------------------------------------------------------------------
create or replace function everwake.qr_push_subscribe(p_token text, p_sub jsonb, p_lang text default 'ar', p_origin text default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  c everwake.qr_checkouts%rowtype;
  v_end text := p_sub ->> 'endpoint';
begin
  select * into c from everwake.qr_checkouts where token = p_token;
  if not found or c.created_at < now() - interval '1 day' then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if v_end is null or v_end !~ '^https://' or length(v_end) > 1000
     or coalesce(p_sub -> 'keys' ->> 'p256dh', '') = '' or coalesce(p_sub -> 'keys' ->> 'auth', '') = '' then
    return jsonb_build_object('ok', false, 'error', 'BAD_SUBSCRIPTION');
  end if;
  if (select count(*) from everwake.push_subscriptions where token = p_token) >= 3
     and not exists (select 1 from everwake.push_subscriptions where endpoint = v_end) then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY');
  end if;
  insert into everwake.push_subscriptions (tenant_id, token, endpoint, p256dh, auth, lang, origin)
  values (c.tenant_id, p_token, v_end, left(p_sub -> 'keys' ->> 'p256dh', 200), left(p_sub -> 'keys' ->> 'auth', 100),
          case when p_lang = 'en' then 'en' else 'ar' end,
          case when p_origin ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?$' then p_origin end)
  on conflict (endpoint) do update
    set token = excluded.token, tenant_id = excluded.tenant_id, p256dh = excluded.p256dh, auth = excluded.auth,
        lang = excluded.lang, origin = coalesce(excluded.origin, everwake.push_subscriptions.origin), created_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- the guest saw it (the page is open on "ready"): the reminder is not needed
create or replace function everwake.qr_push_seen(p_token text)
returns void language sql security definer set search_path = everwake, pg_temp as $$
  delete from everwake.push_queue where token = p_token and kind = 'reminder' and sent_at is null
$$;

-- the words of a push, in the guest's language
create or replace function everwake.push_words(o everwake.orders, p_kind text, p_lang text)
returns jsonb language plpgsql stable as $$
declare
  t everwake.tenants%rowtype;
  b everwake.branches%rowtype;
  en boolean := p_lang = 'en';
  v_name text;
begin
  select * into t from everwake.tenants where id = o.tenant_id;
  select * into b from everwake.branches where id = o.branch_id;
  v_name := case when en then coalesce(nullif(t.name_en, ''), t.name_ar) else coalesce(nullif(t.name_ar, ''), t.name_en) end;
  return jsonb_build_object(
    'title', case
      when p_kind = 'out_for_delivery' then case when en then '🛵 Your order is on its way' else '🛵 طلبك في الطريق' end
      when p_kind = 'reminder' then case when en then '🔔 Your order is still waiting' else '🔔 طلبك لسه مستنيك' end
      else case when en then '✅ Your order is ready!' else '✅ طلبك جاهز!' end end,
    'body', case
      when p_kind = 'out_for_delivery' then
        case when en then 'Order ' || o.order_no || ' from ' || v_name || ' is out for delivery.'
             else 'طلب ' || o.order_no || ' من ' || v_name || ' خرج مع المندوب.' end
      when o.table_label is not null then
        case when en then 'Order ' || o.order_no || ' is coming to table ' || o.table_label || '.'
             else 'طلب ' || o.order_no || ' جاي لترابيزة ' || o.table_label || '.' end
      else case when en then 'Order ' || o.order_no || ' — pick it up at the counter · ' || v_name
                else 'طلب ' || o.order_no || ' — استلمه من الكاونتر · ' || v_name end end,
    'icon', t.profile -> 'brand' ->> 'logo_url');
end $$;

-- called by the orders trigger: queue the push (and one reminder a minute later)
create or replace function everwake.queue_ready_push(o everwake.orders)
returns int language plpgsql as $$
declare
  t   everwake.tenants%rowtype;
  rs  jsonb;
  w   jsonb;
  v_kind text := case when o.status = 'out_for_delivery' then 'out_for_delivery' else 'ready' end;
  v_lang text;
  v_origin text;
  n int := 0;
begin
  if o.qr_token is null then return 0; end if;
  select * into t from everwake.tenants where id = o.tenant_id;
  rs := everwake.retention_settings(t.settings);
  if not coalesce((rs -> 'ready_alert' ->> 'push')::boolean, true) then return 0; end if;
  select s.lang, s.origin into v_lang, v_origin from everwake.push_subscriptions s where s.token = o.qr_token order by s.created_at desc limit 1;
  if v_lang is null then return 0; end if;           -- nobody asked
  w := everwake.push_words(o, v_kind, v_lang);
  insert into everwake.push_queue (tenant_id, token, order_id, kind, title, body, url, icon, origin)
  values (o.tenant_id, o.qr_token, o.id, v_kind, w ->> 'title', w ->> 'body', '/q/t/' || o.qr_token, w ->> 'icon', v_origin);
  n := 1;
  if v_kind = 'ready' then
    w := everwake.push_words(o, 'reminder', v_lang);
    insert into everwake.push_queue (tenant_id, token, order_id, kind, title, body, url, icon, origin, not_before)
    values (o.tenant_id, o.qr_token, o.id, 'reminder', w ->> 'title', w ->> 'body', '/q/t/' || o.qr_token, w ->> 'icon', v_origin,
            now() + interval '90 seconds');
    n := 2;
  end if;
  return n;
end $$;

-- the sender (the dashboard) takes what is due; nobody else gets the same rows
create or replace function everwake.push_claim(p_limit int default 50)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  with c as (
    select q.id from everwake.push_queue q
     where q.sent_at is null and q.not_before <= now() and q.attempts < 3
       and q.created_at > now() - interval '30 minutes'
       and (q.claimed_at is null or q.claimed_at < now() - interval '2 minutes')
     order by q.not_before, q.id
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 50), 200))
  ), u as (
    update everwake.push_queue q set claimed_at = now(), attempts = q.attempts + 1
      from c where q.id = c.id
    returning q.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'kind', u.kind, 'title', u.title, 'body', u.body, 'url', u.url, 'icon', u.icon,
           'tag', 'order-' || coalesce(u.order_id::text, u.token),
           'subs', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                               from everwake.push_subscriptions s where s.token = u.token), '[]'::jsonb))
         order by u.id), '[]'::jsonb)
    into v from u;
  return v;
end $$;

-- which dashboards have pushes waiting (n8n's minute job wakes each one: /api/push/run)
create or replace function everwake.push_due_origins()
returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(distinct q.origin), '[]'::jsonb)
    from everwake.push_queue q
   where q.sent_at is null and q.not_before <= now() and q.attempts < 3 and q.origin is not null
     and q.created_at > now() - interval '30 minutes'
$$;

-- how it went: sent (to at least one phone), or the error; phones that are gone are forgotten
create or replace function everwake.push_done(p_id bigint, p_ok boolean, p_error text default null, p_gone text[] default '{}')
returns void language plpgsql as $$
begin
  update everwake.push_queue
     set sent_at = case when p_ok then now() else sent_at end, error = left(p_error, 300),
         claimed_at = case when p_ok then claimed_at else null end
   where id = p_id;
  update everwake.push_subscriptions s set last_ok_at = now()
    from everwake.push_queue q where q.id = p_id and p_ok and s.token = q.token and not (s.endpoint = any (coalesce(p_gone, '{}')));
  delete from everwake.push_subscriptions where endpoint = any (coalesce(p_gone, '{}'));
end $$;

-- ---------------------------------------------------------------------
-- Rewards follow the order: used when it is placed, free again if it is cancelled;
-- a friend's first gift used → the guest who brought them gets theirs
-- ---------------------------------------------------------------------
create or replace function everwake.referrer_thanks(p_use bigint)
returns void language plpgsql as $$
declare
  u   everwake.referral_uses%rowtype;
  t   everwake.tenants%rowtype;
  rs  jsonb;
  r   everwake.rewards%rowtype;
  v_offer uuid;
  v_lang text;
  v_friend text;
begin
  select * into u from everwake.referral_uses where id = p_use for update;
  if not found or u.referrer_reward_id is not null then return; end if;
  select * into t from everwake.tenants where id = u.tenant_id;
  rs := everwake.retention_settings(t.settings);
  v_offer := coalesce(nullif(rs -> 'referral' ->> 'offer_id', '')::uuid, nullif(rs -> 'welcome' ->> 'offer_id', '')::uuid);
  if v_offer is null or not exists (select 1 from everwake.offers where id = v_offer and tenant_id = t.id and is_active) then return; end if;
  r := everwake.give_reward(t.id, u.referrer_id, v_offer, 'referral', coalesce((rs -> 'referral' ->> 'valid_days')::int, 14));
  update everwake.referral_uses set referrer_reward_id = r.id where id = u.id;
  -- the good news, on WhatsApp (a gift they earned: no opt-in needed, STOP still counts)
  if everwake.can_text(t.id, u.referrer_id, false) then
    v_lang := everwake.guest_lang(u.referrer_id);
    select everwake.first_name(full_name, display_name) into v_friend from everwake.customers where id = u.friend_id;
    perform everwake.text_guest(t.id, u.referrer_id, 'followup', everwake.retention_text(rs,
      rs -> 'referral' ->> ('reward_text_' || v_lang), v_lang, jsonb_build_object(
        'friend', coalesce(nullif(v_friend, ''), case when v_lang = 'en' then 'Your friend' else 'صاحبك' end),
        'restaurant', case when v_lang = 'en' then coalesce(nullif(t.name_en, ''), t.name_ar) else t.name_ar end,
        'offer', everwake.offer_words(v_offer, v_lang), 'code', r.code, 'date', everwake.short_date(r.expires_at, t.timezone))));
    insert into everwake.followups_sent (tenant_id, customer_id, kind, ref, reward_id)
    values (t.id, u.referrer_id, 'referral_reward', r.id::text, r.id) on conflict do nothing;
  end if;
end $$;

create or replace function everwake.orders_retention()
returns trigger language plpgsql as $$
declare
  v_code text := everwake.clean_code(new.cart ->> 'reward_code');
  r everwake.rewards%rowtype;
  v_use bigint;
begin
  -- the gift is used when the order is placed (and only if its offer really applied)
  if v_code is not null and new.status not in ('draft', 'rejected', 'cancelled')
     and (tg_op = 'INSERT' or old.status in ('draft', 'rejected', 'cancelled')) then
    update everwake.rewards x set redeemed_order_id = new.id, redeemed_at = now()
     where x.tenant_id = new.tenant_id and x.code = v_code and x.redeemed_at is null
       and exists (select 1 from jsonb_array_elements(coalesce(new.applied_offers, '[]'::jsonb)) a where a ->> 'id' = x.offer_id::text)
    returning * into r;
    if r.id is not null and r.source = 'friend' then
      select id into v_use from everwake.referral_uses where friend_reward_id = r.id;
      if v_use is not null then perform everwake.referrer_thanks(v_use); end if;
    end if;
  end if;
  -- cancelled or rejected: the gift is theirs again
  if tg_op = 'UPDATE' and new.status in ('rejected', 'cancelled') and old.status not in ('rejected', 'cancelled') then
    update everwake.rewards set redeemed_order_id = null, redeemed_at = null where redeemed_order_id = new.id;
  end if;
  -- ready / on its way: the phone that asked rings
  if new.qr_token is not null and new.status in ('ready', 'out_for_delivery')
     and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    perform everwake.queue_ready_push(new);
  end if;
  return null;
end $$;

drop trigger if exists orders_retention on everwake.orders;
create trigger orders_retention after insert or update of status on everwake.orders
  for each row execute function everwake.orders_retention();

-- ---------------------------------------------------------------------
-- The welcome gift (public: the QR code is the key)
-- ---------------------------------------------------------------------
-- what the menu shows before the dishes: the gift, or nothing
create or replace function everwake.retention_public(p_tenant uuid)
returns jsonb language plpgsql stable as $$
declare
  t  everwake.tenants%rowtype;
  rs jsonb;
  w  jsonb;
  o  everwake.offers%rowtype;
  f  everwake.offers%rowtype;
begin
  select * into t from everwake.tenants where id = p_tenant;
  rs := everwake.retention_settings(t.settings);
  w := rs -> 'welcome';
  select * into o from everwake.offers
   where id = nullif(w ->> 'offer_id', '')::uuid and tenant_id = t.id and is_active and (ends_at is null or ends_at > now());
  select * into f from everwake.offers
   where id = coalesce(nullif(rs -> 'referral' ->> 'friend_offer_id', '')::uuid, nullif(w ->> 'offer_id', '')::uuid)
     and tenant_id = t.id and is_active and (ends_at is null or ends_at > now());
  return jsonb_build_object(
    'welcome', case when coalesce((w ->> 'on')::boolean, false) and o.id is not null then jsonb_build_object(
      'title_ar', o.title_ar, 'title_en', o.title_en, 'description_ar', o.description_ar, 'description_en', o.description_en,
      'kind', o.kind, 'value', o.value,
      'photo', (select m.url from everwake.item_media m where m.item_id = o.free_item_id order by m.is_primary desc, m.sort limit 1),
      'valid_days', coalesce((w ->> 'valid_days')::int, 14), 'usable', coalesce(w ->> 'usable', 'next_visit'),
      'ask_birthday', coalesce((w ->> 'ask_birthday')::boolean, true), 'ask_email', coalesce((w ->> 'ask_email')::boolean, false),
      'optin_default', coalesce((w ->> 'optin_default')::boolean, true)) end,
    'friend_gift', case when coalesce((rs -> 'referral' ->> 'on')::boolean, true) and f.id is not null then
      jsonb_build_object('title_ar', f.title_ar, 'title_en', f.title_en) end,
    'ready_alert', jsonb_build_object('push', coalesce((rs -> 'ready_alert' ->> 'push')::boolean, true),
                                      'whatsapp', coalesce((rs -> 'ready_alert' ->> 'whatsapp')::boolean, true)),
    'feedback', coalesce((rs -> 'feedback' ->> 'on')::boolean, true));
end $$;

-- a friend's link: whose it is (first name only) and the friend's gift
create or replace function everwake.qr_referral_info(p_code text, p_ref text)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare
  q  everwake.qr_codes%rowtype;
  rc everwake.referral_codes%rowtype;
  p  jsonb;
begin
  select * into q from everwake.qr_codes where code = p_code and is_active;
  if not found then return jsonb_build_object('ok', false); end if;
  select * into rc from everwake.referral_codes where tenant_id = q.tenant_id and code = everwake.clean_code(p_ref);
  if not found then return jsonb_build_object('ok', false); end if;
  p := everwake.retention_public(q.tenant_id);
  if p -> 'friend_gift' is null or jsonb_typeof(p -> 'friend_gift') = 'null' then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'ref', rc.code, 'gift', p -> 'friend_gift',
    'from', (select everwake.first_name(full_name, display_name) from everwake.customers where id = rc.customer_id));
end $$;

-- p: name, phone, email, birthday (yyyy-mm-dd), opt_in, ref (a friend's link)
create or replace function everwake.qr_claim_reward(p_code text, p jsonb)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  q       everwake.qr_codes%rowtype;
  t       everwake.tenants%rowtype;
  rs      jsonb;
  w       jsonb;
  v_name  text := left(nullif(btrim(p ->> 'name'), ''), 60);
  v_phone text;
  v_email text := lower(nullif(btrim(p ->> 'email'), ''));
  v_bd    date;
  v_cust  bigint;
  v_ref   everwake.referral_codes%rowtype;
  v_offer uuid;
  v_src   text := 'welcome';
  v_from  timestamptz := now();
  r       everwake.rewards%rowtype;
  v_lang  text;
  v_sent  boolean := false;
begin
  select * into q from everwake.qr_codes where code = p_code and is_active;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  if t.status in ('suspended', 'cancelled') then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  rs := everwake.retention_settings(t.settings);
  w := rs -> 'welcome';

  v_phone := everwake.wa_phone(p ->> 'phone', t.country);
  if v_phone is null then return jsonb_build_object('ok', false, 'error', 'BAD_PHONE'); end if;
  if v_name is null then return jsonb_build_object('ok', false, 'error', 'NAME'); end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'BAD_EMAIL'); end if;
  if nullif(p ->> 'birthday', '') is not null then
    begin v_bd := (p ->> 'birthday')::date; exception when others then v_bd := null; end;
    if v_bd is null or v_bd < date '1920-01-01' or v_bd > current_date then return jsonb_build_object('ok', false, 'error', 'BAD_BIRTHDAY'); end if;
  end if;
  -- a busy QR code: no more than 30 gifts in 10 minutes
  if (select count(*) from everwake.rewards x where x.qr_code_id = q.id and x.created_at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'SLOW_DOWN');
  end if;

  -- a friend's link (not their own), or the welcome gift
  if nullif(p ->> 'ref', '') is not null and coalesce((rs -> 'referral' ->> 'on')::boolean, true) then
    select * into v_ref from everwake.referral_codes where tenant_id = t.id and code = everwake.clean_code(p ->> 'ref');
  end if;
  if v_ref.code is not null then
    v_src := 'friend';
    v_offer := coalesce(nullif(rs -> 'referral' ->> 'friend_offer_id', '')::uuid, nullif(w ->> 'offer_id', '')::uuid);
  end if;
  if v_offer is null or not exists (select 1 from everwake.offers o where o.id = v_offer and o.tenant_id = t.id and o.is_active
                                                                     and (o.ends_at is null or o.ends_at > now())) then
    v_src := 'welcome';
    v_offer := case when coalesce((w ->> 'on')::boolean, false) then nullif(w ->> 'offer_id', '')::uuid end;
  end if;
  if v_offer is null or not exists (select 1 from everwake.offers o where o.id = v_offer and o.tenant_id = t.id and o.is_active
                                                                     and (o.ends_at is null or o.ends_at > now())) then
    return jsonb_build_object('ok', false, 'error', 'NO_GIFT');
  end if;

  v_cust := everwake.customer_for_phone(t.id, v_phone, v_name);
  if v_src = 'friend' and v_ref.customer_id = v_cust then          -- their own link: the welcome gift, if there is one
    v_src := 'welcome';
    v_offer := case when coalesce((w ->> 'on')::boolean, false) then nullif(w ->> 'offer_id', '')::uuid end;
    if v_offer is null then return jsonb_build_object('ok', false, 'error', 'OWN_LINK'); end if;
  end if;
  update everwake.customers
     set full_name = coalesce(full_name, v_name), birthday = coalesce(v_bd, birthday), email = coalesce(v_email, email),
         marketing_opt_in = marketing_opt_in or coalesce((p ->> 'opt_in')::boolean, false),
         opted_in_at = case when coalesce((p ->> 'opt_in')::boolean, false) and not marketing_opt_in then now() else opted_in_at end,
         marketing_opt_out = case when coalesce((p ->> 'opt_in')::boolean, false) then false else marketing_opt_out end,
         updated_at = now()
   where id = v_cust;

  -- one first gift each: asking again shows the same code
  select * into r from everwake.rewards where tenant_id = t.id and customer_id = v_cust and source in ('welcome', 'friend');
  if found then
    return jsonb_build_object('ok', true, 'already', true, 'code', r.code, 'title_ar', (select title_ar from everwake.offers where id = r.offer_id),
      'title_en', (select title_en from everwake.offers where id = r.offer_id),
      'usable_from', r.usable_from, 'expires_at', r.expires_at, 'used', r.redeemed_at is not null, 'usable_now', r.usable_from <= now(),
      'timezone', t.timezone);
  end if;

  if coalesce(w ->> 'usable', 'next_visit') = 'next_visit' then
    v_from := (date_trunc('day', now() at time zone t.timezone) + interval '1 day') at time zone t.timezone;
  end if;
  r := everwake.give_reward(t.id, v_cust, v_offer, v_src,
         coalesce((case when v_src = 'friend' then rs -> 'referral' else w end ->> 'valid_days')::int, 14), v_from, q.id);
  if v_src = 'friend' then
    insert into everwake.referral_uses (tenant_id, code, referrer_id, friend_id, friend_reward_id)
    values (t.id, v_ref.code, v_ref.customer_id, v_cust, r.id) on conflict (tenant_id, friend_id) do nothing;
  end if;

  -- the code on WhatsApp too, so it is never lost
  if coalesce((w ->> 'send_whatsapp')::boolean, true) and everwake.can_text(t.id, v_cust, false) then
    v_lang := everwake.guest_lang(v_cust);
    perform everwake.text_guest(t.id, v_cust, 'followup', everwake.retention_text(rs, w ->> ('text_' || v_lang), v_lang,
      jsonb_build_object(
        'restaurant', case when v_lang = 'en' then coalesce(nullif(t.name_en, ''), t.name_ar) else t.name_ar end,
        'offer', everwake.offer_words(v_offer, v_lang), 'code', r.code,
        'when', case when r.usable_from <= now() then case when v_lang = 'en' then 'Use it today' else 'تقدر تستخدمه النهارده' end
                     else case when v_lang = 'en' then 'Use it from your next visit' else 'تقدر تستخدمه من زيارتك الجاية' end end,
        'date', everwake.short_date(r.expires_at, t.timezone)), false));
    insert into everwake.followups_sent (tenant_id, customer_id, kind, ref, reward_id)
    values (t.id, v_cust, 'claim', r.id::text, r.id) on conflict do nothing;
    v_sent := true;
  end if;

  return jsonb_build_object('ok', true, 'code', r.code, 'source', v_src,
    'title_ar', (select title_ar from everwake.offers where id = v_offer), 'title_en', (select title_en from everwake.offers where id = v_offer),
    'usable_from', r.usable_from, 'expires_at', r.expires_at, 'usable_now', r.usable_from <= now(), 'whatsapp', v_sent,
    'timezone', t.timezone);                -- the phone shows the dates in the restaurant's time, not its own
end $$;

-- ---------------------------------------------------------------------
-- Feedback after the meal (public: the waiting page's token is the key)
-- ---------------------------------------------------------------------
create or replace function everwake.qr_feedback(p_token text, p_stars int, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  o   everwake.orders%rowtype;
  t   everwake.tenants%rowtype;
  b   everwake.branches%rowtype;
  rs  jsonb;
  f   everwake.feedback%rowtype;
  v_low  int;
  v_to   text;
  v_ch   uuid;
  v_cust text;
  v_comment text := left(nullif(btrim(coalesce(p_comment, '')), ''), 1000);
begin
  select * into o from everwake.orders where qr_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  if o.status not in ('ready', 'out_for_delivery', 'delivered', 'picked_up') then return jsonb_build_object('ok', false, 'error', 'TOO_SOON'); end if;
  if p_stars is null or p_stars not between 1 and 5 then return jsonb_build_object('ok', false, 'error', 'STARS'); end if;
  select * into t from everwake.tenants where id = o.tenant_id;
  select * into b from everwake.branches where id = o.branch_id;
  rs := everwake.retention_settings(t.settings);
  v_low := coalesce((rs -> 'feedback' ->> 'low_stars')::int, 3);

  select * into f from everwake.feedback where order_id = o.id;
  if found and f.created_at < now() - interval '1 day' then return jsonb_build_object('ok', false, 'error', 'CLOSED'); end if;
  insert into everwake.feedback (tenant_id, branch_id, order_id, customer_id, stars, comment)
  values (o.tenant_id, o.branch_id, o.id, o.customer_id, p_stars, v_comment)
  on conflict (order_id) do update set stars = excluded.stars, comment = coalesce(excluded.comment, everwake.feedback.comment), updated_at = now()
  returning * into f;

  if p_stars <= v_low and f.alerted_at is null then
    -- the inbox: the order's chat asks for attention
    if o.conversation_id is not null then
      update everwake.conversations
         set needs_attention = true, attention_at = now(),
             attention_reason = '⭐ ' || p_stars || '/5' || coalesce(' — ' || left(v_comment, 120), '')
       where id = o.conversation_id;
    end if;
    -- the owner's WhatsApp
    if coalesce((rs -> 'feedback' ->> 'notify_owner')::boolean, true) then
      v_to := everwake.wa_phone(coalesce(nullif(b.ops_whatsapp, ''), nullif(everwake.merged_settings(t.settings) ->> 'ops_whatsapp', '')), t.country);
      select ch.id into v_ch from everwake.whatsapp_channels ch where ch.tenant_id = t.id and ch.is_active order by ch.created_at limit 1;
      if v_to is not null and v_ch is not null then
        select concat_ws(' · ', nullif(full_name, ''), case when phone is not null then '0' || substr(phone, 3) end) into v_cust
          from everwake.customers where id = o.customer_id;
        insert into everwake.outbox (tenant_id, channel_id, to_jid, purpose, body)
        values (t.id, v_ch, v_to, 'feedback_alert', concat_ws(E'\n',
          repeat('⭐', p_stars) || ' ' || p_stars || '/5 — ' || coalesce(b.name_ar, ''),
          'طلب ' || o.order_no || coalesce(' · ترابيزة ' || o.table_label, ''),
          case when v_comment is not null then '«' || v_comment || '»' end,
          nullif(v_cust, '')));
      end if;
    end if;
    update everwake.feedback set alerted_at = now() where id = f.id;
  end if;

  return jsonb_build_object('ok', true, 'stars', p_stars, 'low', p_stars <= v_low,
    'google_url', case when p_stars > v_low then nullif(rs -> 'feedback' ->> 'google_url', '') end);
end $$;

create or replace function everwake.qr_feedback_google(p_token text)
returns void language sql security definer set search_path = everwake, pg_temp as $$
  update everwake.feedback f set google_clicked_at = coalesce(f.google_clicked_at, now())
    from everwake.orders o where o.qr_token = p_token and f.order_id = o.id
$$;

-- ---------------------------------------------------------------------
-- Bring a friend: the guest's own link code (made the first time it is asked for)
-- ---------------------------------------------------------------------
create or replace function everwake.referral_code_for(p_tenant uuid, p_customer bigint)
returns text language plpgsql as $$
declare v text;
begin
  select code into v from everwake.referral_codes where tenant_id = p_tenant and customer_id = p_customer;
  if v is null then
    insert into everwake.referral_codes (tenant_id, customer_id, code) values (p_tenant, p_customer, everwake.new_reward_code())
    on conflict (tenant_id, customer_id) do nothing;
    select code into v from everwake.referral_codes where tenant_id = p_tenant and customer_id = p_customer;
  end if;
  return v;
end $$;

-- the waiting page's "bring a friend" card: the link to share and the two gifts
create or replace function everwake.qr_referral(p_token text)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  c   everwake.qr_checkouts%rowtype;
  q   everwake.qr_codes%rowtype;
  t   everwake.tenants%rowtype;
  rs  jsonb;
  v_offer uuid;
  v_friend uuid;
begin
  select * into c from everwake.qr_checkouts where token = p_token;
  if not found or c.customer_id is null then return jsonb_build_object('ok', false, 'error', 'NO_GUEST'); end if;
  select * into t from everwake.tenants where id = c.tenant_id;
  rs := everwake.retention_settings(t.settings);
  if not coalesce((rs -> 'referral' ->> 'on')::boolean, true) then return jsonb_build_object('ok', false, 'error', 'OFF'); end if;
  v_offer := coalesce(nullif(rs -> 'referral' ->> 'offer_id', '')::uuid, nullif(rs -> 'welcome' ->> 'offer_id', '')::uuid);
  v_friend := coalesce(nullif(rs -> 'referral' ->> 'friend_offer_id', '')::uuid, nullif(rs -> 'welcome' ->> 'offer_id', '')::uuid);
  if not exists (select 1 from everwake.offers where id = v_offer and tenant_id = t.id and is_active)
     or not exists (select 1 from everwake.offers where id = v_friend and tenant_id = t.id and is_active) then
    return jsonb_build_object('ok', false, 'error', 'OFF');
  end if;
  -- the friend is not at this table: the branch's counter code when there is one
  select * into q from everwake.qr_codes where branch_id = c.branch_id and table_label is null and is_active
   order by created_at limit 1;
  if not found then select * into q from everwake.qr_codes where id = c.qr_code_id; end if;
  return jsonb_build_object('ok', true, 'ref', everwake.referral_code_for(t.id, c.customer_id), 'qr', q.code,
    'you_get_ar', everwake.offer_words(v_offer, 'ar'), 'you_get_en', everwake.offer_words(v_offer, 'en'),
    'friend_gets_ar', everwake.offer_words(v_friend, 'ar'), 'friend_gets_en', everwake.offer_words(v_friend, 'en'));
end $$;

-- ---------------------------------------------------------------------
-- WhatsApp follow-ups (housekeeping, every minute)
-- ---------------------------------------------------------------------
create or replace function everwake.retention_followups()
returns int language plpgsql as $$
declare
  t       everwake.tenants%rowtype;
  rs      jsonb;
  fu      jsonb;
  v_local timestamp;
  v_min   int;
  v_from  int;
  v_to    int;
  v_next  timestamptz;
  v_budget int;
  n       int := 0;
  cu      everwake.customers%rowtype;
  r       everwake.rewards%rowtype;
  rw      record;
  v_lang  text;
  v_offer uuid;
  v_friend uuid;
  v_kind  text;
  v_ref   text;
  v_today date;
  v_bd    date;
  v_link  text;
  v_qr    text;
  v_body  text;
  v_name  text;
begin
  for t in select * from everwake.tenants where status in ('live', 'onboarding') loop
    rs := everwake.retention_settings(t.settings);
    fu := rs -> 'followups';
    -- never at night (the restaurant's clock)
    v_local := now() at time zone t.timezone;
    v_today := v_local::date;
    v_min := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
    v_from := split_part(coalesce(rs -> 'quiet_hours' ->> 'from', '22:00'), ':', 1)::int * 60 + coalesce(nullif(split_part(rs -> 'quiet_hours' ->> 'from', ':', 2), '')::int, 0);
    v_to   := split_part(coalesce(rs -> 'quiet_hours' ->> 'to', '11:00'), ':', 1)::int * 60 + coalesce(nullif(split_part(rs -> 'quiet_hours' ->> 'to', ':', 2), '')::int, 0);
    continue when (v_from > v_to and (v_min >= v_from or v_min < v_to)) or (v_from < v_to and v_min >= v_from and v_min < v_to);
    -- paced: a few each minute, 30 seconds apart, never a pile in the queue
    continue when (select count(*) from everwake.outbox o where o.tenant_id = t.id and o.purpose = 'followup' and o.status = 'queued') >= 20;
    continue when not exists (select 1 from everwake.whatsapp_channels ch where ch.tenant_id = t.id and ch.is_active);
    v_next := greatest(now(), coalesce((select max(o.not_before) from everwake.outbox o
                                         where o.tenant_id = t.id and o.purpose = 'followup' and o.status = 'queued'), now()));
    v_budget := 5;
    v_name := null;

    -- 1 · the gift is about to expire (a gift they asked for: no opt-in needed)
    if coalesce((fu -> 'expiry' ->> 'on')::boolean, true) then
      for rw in select x.id from everwake.rewards x
                 where x.tenant_id = t.id and x.redeemed_at is null and x.expires_at > now() and x.usable_from <= now()
                   and x.expires_at - make_interval(days => coalesce((fu -> 'expiry' ->> 'days_before')::int, 7)) <= now()
                   and x.created_at < now() - interval '1 day'
                   and not exists (select 1 from everwake.followups_sent f where f.tenant_id = t.id and f.customer_id = x.customer_id
                                     and f.kind = 'expiry' and f.ref = x.id::text)
                 order by x.expires_at limit 20 loop
        exit when v_budget <= 0;
        select * into r from everwake.rewards where id = rw.id;
        continue when not everwake.can_text(t.id, r.customer_id, false);
        select * into cu from everwake.customers where id = r.customer_id;
        v_lang := everwake.guest_lang(cu.id);
        v_body := everwake.retention_text(rs, fu -> 'expiry' ->> ('text_' || v_lang), v_lang, jsonb_build_object(
          'name', everwake.first_name(cu.full_name, cu.display_name),
          'restaurant', case when v_lang = 'en' then coalesce(nullif(t.name_en, ''), t.name_ar) else t.name_ar end,
          'offer', everwake.offer_words(r.offer_id, v_lang), 'code', r.code, 'date', everwake.short_date(r.expires_at, t.timezone),
          'days', greatest(1, ceil(extract(epoch from r.expires_at - now()) / 86400)::int)));
        insert into everwake.followups_sent (tenant_id, customer_id, kind, ref, reward_id) values (t.id, cu.id, 'expiry', r.id::text, r.id);
        v_next := v_next + interval '30 seconds';
        perform everwake.text_guest(t.id, cu.id, 'followup', v_body, v_next);
        v_budget := v_budget - 1; n := n + 1;
      end loop;
    end if;

    -- 2 · happy birthday (opted in) and 3 · we miss you (opted in): a new gift each
    foreach v_kind in array array['birthday', 'winback'] loop
      continue when not coalesce((fu -> v_kind ->> 'on')::boolean, true) or v_budget <= 0;
      v_offer := coalesce(nullif(fu -> v_kind ->> 'offer_id', '')::uuid, nullif(rs -> 'welcome' ->> 'offer_id', '')::uuid);
      continue when v_offer is null or not exists (select 1 from everwake.offers where id = v_offer and tenant_id = t.id and is_active);
      for rw in
        select c.id, case when v_kind = 'birthday' then to_char(everwake.next_birthday(c.birthday, v_today), 'YYYY')
                          else to_char(v_today, 'YYYY-MM-DD') end as ref
          from everwake.customers c
         where c.tenant_id = t.id and c.marketing_opt_in and not c.marketing_opt_out and not c.is_blocked
           and case when v_kind = 'birthday' then
                      c.birthday is not null
                      and everwake.next_birthday(c.birthday, v_today) - v_today <= coalesce((fu -> 'birthday' ->> 'days_before')::int, 7)
                      and not exists (select 1 from everwake.followups_sent f where f.tenant_id = t.id and f.customer_id = c.id
                                        and f.kind = 'birthday' and f.ref = to_char(everwake.next_birthday(c.birthday, v_today), 'YYYY'))
                    else
                      c.last_order_at < now() - make_interval(days => coalesce((fu -> 'winback' ->> 'after_days')::int, 30))
                      and c.last_order_at > now() - make_interval(days => coalesce((fu -> 'winback' ->> 'after_days')::int, 30) + 60)
                      and not exists (select 1 from everwake.followups_sent f where f.tenant_id = t.id and f.customer_id = c.id
                                        and f.kind = 'winback' and f.sent_at > now() - interval '90 days')
                  end
         order by c.id limit 20 loop
        exit when v_budget <= 0;
        continue when not everwake.can_text(t.id, rw.id, true);
        select * into cu from everwake.customers where id = rw.id;
        v_lang := everwake.guest_lang(cu.id);
        r := everwake.give_reward(t.id, cu.id, v_offer, v_kind, coalesce((fu -> v_kind ->> 'valid_days')::int, 14));
        v_body := everwake.retention_text(rs, fu -> v_kind ->> ('text_' || v_lang), v_lang, jsonb_build_object(
          'name', everwake.first_name(cu.full_name, cu.display_name),
          'restaurant', case when v_lang = 'en' then coalesce(nullif(t.name_en, ''), t.name_ar) else t.name_ar end,
          'offer', everwake.offer_words(v_offer, v_lang), 'code', r.code, 'date', everwake.short_date(r.expires_at, t.timezone)));
        insert into everwake.followups_sent (tenant_id, customer_id, kind, ref, reward_id) values (t.id, cu.id, v_kind, rw.ref, r.id);
        v_next := v_next + interval '30 seconds';
        perform everwake.text_guest(t.id, cu.id, 'followup', v_body, v_next);
        v_budget := v_budget - 1; n := n + 1;
      end loop;
    end loop;

    -- 4 · bring a friend (opted in), once, a couple of days after their first visit
    if coalesce((fu -> 'referral' ->> 'on')::boolean, true) and coalesce((rs -> 'referral' ->> 'on')::boolean, true) and v_budget > 0
       and nullif(rs ->> 'site_url', '') is not null then
      v_offer := coalesce(nullif(rs -> 'referral' ->> 'offer_id', '')::uuid, nullif(rs -> 'welcome' ->> 'offer_id', '')::uuid);
      v_friend := coalesce(nullif(rs -> 'referral' ->> 'friend_offer_id', '')::uuid, nullif(rs -> 'welcome' ->> 'offer_id', '')::uuid);
      select q.code into v_qr from everwake.qr_codes q where q.tenant_id = t.id and q.is_active
       order by (q.table_label is null) desc, q.created_at limit 1;
      if v_qr is not null and exists (select 1 from everwake.offers where id = v_offer and tenant_id = t.id and is_active)
         and exists (select 1 from everwake.offers where id = v_friend and tenant_id = t.id and is_active) then
        for rw in select c.id from everwake.customers c
                   where c.tenant_id = t.id and c.marketing_opt_in and not c.marketing_opt_out and not c.is_blocked
                     and c.orders_count >= 1
                     and c.last_order_at < now() - make_interval(days => coalesce((fu -> 'referral' ->> 'after_days')::int, 2))
                     and c.last_order_at > now() - interval '30 days'
                     and not exists (select 1 from everwake.followups_sent f where f.tenant_id = t.id and f.customer_id = c.id and f.kind = 'referral')
                   order by c.last_order_at desc limit 20 loop
          exit when v_budget <= 0;
          continue when not everwake.can_text(t.id, rw.id, true);
          select * into cu from everwake.customers where id = rw.id;
          v_lang := everwake.guest_lang(cu.id);
          v_link := rtrim(rs ->> 'site_url', '/') || '/q/' || v_qr || '?ref=' || everwake.referral_code_for(t.id, cu.id);
          v_body := everwake.retention_text(rs, fu -> 'referral' ->> ('text_' || v_lang), v_lang, jsonb_build_object(
            'name', everwake.first_name(cu.full_name, cu.display_name),
            'restaurant', case when v_lang = 'en' then coalesce(nullif(t.name_en, ''), t.name_ar) else t.name_ar end,
            'offer', everwake.offer_words(v_offer, v_lang), 'friend_offer', everwake.offer_words(v_friend, v_lang), 'link', v_link));
          insert into everwake.followups_sent (tenant_id, customer_id, kind, ref) values (t.id, cu.id, 'referral', 'once');
          v_next := v_next + interval '30 seconds';
          perform everwake.text_guest(t.id, cu.id, 'followup', v_body, v_next);
          v_budget := v_budget - 1; n := n + 1;
        end loop;
      end if;
    end if;
  end loop;
  return n;
end $$;

-- "STOP" / "START" on WhatsApp (intake, 004): no more offers, or offers again
create or replace function everwake.marketing_reply(p_tenant uuid, p_customer bigint, p_wa text, p_stop boolean)
returns jsonb language plpgsql as $$
declare
  t  everwake.tenants%rowtype;
  rs jsonb;
  v_lang text;
begin
  select * into t from everwake.tenants where id = p_tenant;
  rs := everwake.retention_settings(t.settings);
  update everwake.customers
     set marketing_opt_out = p_stop,
         marketing_opt_in = case when p_stop then false else true end,
         opted_in_at = case when p_stop then opted_in_at else now() end, updated_at = now()
   where id = p_customer;
  v_lang := everwake.customer_language(p_tenant, p_wa);
  v_lang := case when v_lang = 'en' then 'en' else 'ar' end;
  perform everwake.queue_customer_message(p_tenant, p_wa, 'staff_reply',
    rs ->> (case when p_stop then 'stop_reply_' else 'start_reply_' end || v_lang));
  return jsonb_build_object('route', case when p_stop then 'opted_out' else 'opted_in' end);
end $$;

-- ---------------------------------------------------------------------
-- Analytics: guests who come back, and how they rated
-- ---------------------------------------------------------------------
create or replace function everwake.retention_stats(p_tenant uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = everwake, pg_temp as $$
declare
  v jsonb;
begin
  perform everwake.require_role(p_tenant, array['owner', 'manager']);
  with fb as (
    select f.*, o.order_no, o.table_label, b.name_ar as branch_ar, b.name_en as branch_en,
           cu.full_name, cu.display_name, cu.phone
      from everwake.feedback f
      join everwake.orders o on o.id = f.order_id
      left join everwake.branches b on b.id = f.branch_id
      left join everwake.customers cu on cu.id = f.customer_id
     where f.tenant_id = p_tenant and f.created_at >= p_from and f.created_at < p_to),
  low as (select coalesce((everwake.retention_settings(t.settings) -> 'feedback' ->> 'low_stars')::int, 3) as n
            from everwake.tenants t where t.id = p_tenant),
  rw as (select * from everwake.rewards x where x.tenant_id = p_tenant and x.created_at >= p_from and x.created_at < p_to),
  used as (select x.*, o.total from everwake.rewards x join everwake.orders o on o.id = x.redeemed_order_id
            where x.tenant_id = p_tenant and x.redeemed_at >= p_from and x.redeemed_at < p_to),
  fs as (select f.*, exists (select 1 from everwake.orders o where o.tenant_id = p_tenant and o.customer_id = f.customer_id
                                and o.status not in ('draft', 'rejected', 'cancelled')
                                and o.placed_at > f.sent_at and o.placed_at < f.sent_at + interval '14 days') as came_back
           from everwake.followups_sent f
          where f.tenant_id = p_tenant and f.sent_at >= p_from and f.sent_at < p_to
            and f.kind in ('expiry', 'birthday', 'winback', 'referral'))
  select jsonb_build_object(
    'ratings', jsonb_build_object(
      'count', (select count(*) from fb),
      'average', (select round(avg(stars)::numeric, 2) from fb),
      'by_star', (select jsonb_object_agg(s::text, (select count(*) from fb where fb.stars = s)) from generate_series(1, 5) s),
      'google_clicks', (select count(*) from fb where google_clicked_at is not null),
      'happy', (select count(*) from fb, low where fb.stars > low.n),
      'low', (select count(*) from fb, low where fb.stars <= low.n),
      'by_branch', coalesce((select jsonb_agg(jsonb_build_object('branch_ar', branch_ar, 'branch_en', branch_en,
                                                                 'count', n, 'average', a) order by a)
                               from (select branch_ar, branch_en, count(*) as n, round(avg(stars)::numeric, 2) as a
                                       from fb group by branch_ar, branch_en) x), '[]'::jsonb),
      'latest_low', coalesce((select jsonb_agg(jsonb_build_object(
                                  'stars', stars, 'comment', comment, 'order_no', order_no, 'table', table_label,
                                  'branch_ar', branch_ar, 'branch_en', branch_en, 'at', created_at,
                                  'name', everwake.first_name(full_name, display_name),
                                  'phone', case when phone is not null then '0' || substr(phone, 3) end) order by created_at desc)
                                from (select fb.* from fb, low where fb.stars <= low.n order by fb.created_at desc limit 20) z), '[]'::jsonb)),
    'rewards', jsonb_build_object(
      'claimed', (select count(*) from rw where source in ('welcome', 'friend')),
      'given', (select count(*) from rw),
      'by_source', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) as n from rw group by source) x), '{}'::jsonb),
      'redeemed', (select count(*) from used),
      'redeemed_of_claimed', (select count(*) from rw where redeemed_at is not null),
      'revenue', (select coalesce(sum(total), 0) from used),
      'open', (select count(*) from everwake.rewards x where x.tenant_id = p_tenant and x.redeemed_at is null and x.expires_at > now())),
    'followups', jsonb_build_object(
      'sent', (select count(*) from fs),
      'came_back', (select count(*) from fs where came_back),
      'by_kind', coalesce((select jsonb_object_agg(kind, jsonb_build_object('sent', n, 'came_back', b))
                             from (select kind, count(*) as n, count(*) filter (where came_back) as b from fs group by kind) x), '{}'::jsonb)),
    'referrals', jsonb_build_object(
      'friends', (select count(*) from everwake.referral_uses u where u.tenant_id = p_tenant and u.created_at >= p_from and u.created_at < p_to),
      'friends_ordered', (select count(*) from everwake.referral_uses u join everwake.rewards x on x.id = u.friend_reward_id
                           where u.tenant_id = p_tenant and u.created_at >= p_from and u.created_at < p_to and x.redeemed_at is not null)),
    'opted_in', (select count(*) from everwake.customers c where c.tenant_id = p_tenant and c.marketing_opt_in and not c.marketing_opt_out),
    'opted_out', (select count(*) from everwake.customers c where c.tenant_id = p_tenant and c.marketing_opt_out))
  into v;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- Who may see what
-- ---------------------------------------------------------------------
alter table everwake.push_subscriptions enable row level security;
alter table everwake.push_queue enable row level security;
alter table everwake.rewards enable row level security;
alter table everwake.feedback enable row level security;
alter table everwake.referral_codes enable row level security;
alter table everwake.referral_uses enable row level security;
alter table everwake.followups_sent enable row level security;
drop policy if exists member_read on everwake.rewards;
create policy member_read on everwake.rewards for select to authenticated
  using (tenant_id = any ((select everwake.my_tenant_ids())::uuid[]));
drop policy if exists member_read on everwake.feedback;
create policy member_read on everwake.feedback for select to authenticated
  using (tenant_id = any ((select everwake.my_tenant_ids())::uuid[]));
drop policy if exists member_read on everwake.referral_uses;
create policy member_read on everwake.referral_uses for select to authenticated
  using (tenant_id = any ((select everwake.my_tenant_ids())::uuid[]));
drop policy if exists member_read on everwake.followups_sent;
create policy member_read on everwake.followups_sent for select to authenticated
  using (tenant_id = any ((select everwake.my_tenant_ids())::uuid[]));
grant select on everwake.rewards, everwake.feedback, everwake.referral_uses, everwake.followups_sent to authenticated;
grant update (birthday, email, marketing_opt_in) on everwake.customers to authenticated;
grant all on everwake.push_subscriptions, everwake.push_queue, everwake.rewards, everwake.feedback, everwake.referral_codes,
  everwake.referral_uses, everwake.followups_sent to service_role;

revoke execute on all functions in schema everwake from public, anon;
grant execute on all functions in schema everwake to service_role;
grant execute on function everwake.retention_stats(uuid, timestamptz, timestamptz), everwake.default_retention(),
  everwake.retention_settings(jsonb), everwake.jobj(jsonb)
  to authenticated;

-- ---------------------------------------------------------------------
-- The functions 019 changes, as they are now
-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
-- Defaults. Stored settings are merged over these, so a new restaurant
-- works on day one and every value can be changed from the dashboard.
-- ---------------------------------------------------------------------
create or replace function everwake.default_settings()
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'payment_methods', jsonb_build_array('cash'),
    'required_fields', jsonb_build_object(
      'delivery', jsonb_build_array('phone_confirmed', 'full_name', 'delivery_method', 'address_area', 'address_street',
                                    'address_building', 'address_floor', 'address_apartment', 'payment_method'),
      'pickup',   jsonb_build_array('phone_confirmed', 'full_name', 'delivery_method'),
      'unknown',  jsonb_build_array('phone_confirmed', 'full_name', 'delivery_method')),
    'max_delivery_km', 15,
    'require_zone_for_delivery', true,
    'accept_orders_when_closed', false,
    'human_auto_release_minutes', 30,
    'phone_reply_takes_over', true,
    'auto_takeover_on_handoff', false,
    'send_order_ticket', true,
    'ops_whatsapp', '',
    'test_numbers', jsonb_build_array(),
    'aggregator_commission_percent', 25,
    'allowed_links', jsonb_build_array(),
    'templates', jsonb_build_object(
      'pause_apology_ar', 'أهلاً {name} 🙏 معلش جداً، خط الطلبات على الواتساب واقف مؤقتاً بسبب ضغط الطلبات. أول ما نرجع هنبعتلك رسالة هنا على طول علشان تطلب براحتك. متشكرين لصبرك.',
      'pause_apology_en', 'Hi {name}, we are really sorry 🙏 Our WhatsApp ordering line is paused for a little while because we are very busy. We will message you right here as soon as we are back so you can order. Thank you for your patience.',
      'resume_notice_ar', 'أهلاً {name} 👋 رجعنا نستقبل الطلبات على الواتساب! متشكرين جداً إنك استنيتنا، ابعتلنا طلبك وإحنا معاك.',
      'resume_notice_en', 'Hi {name} 👋 We are back and taking orders on WhatsApp again! Thank you so much for waiting, just send us what you would like.',
      'status_accepted_ar', 'تمام 👨‍🍳 طلبك رقم {order_no} اتأكد من فرع {branch} وبيتجهز دلوقتي.{eta}',
      'status_accepted_en', 'Great 👨‍🍳 Your order {order_no} is confirmed by our {branch} branch and is being prepared now.{eta}',
      'status_ready_ar', 'طلبك رقم {order_no} جاهز للاستلام من فرع {branch} ✅',
      'status_ready_en', 'Your order {order_no} is ready for pickup at our {branch} branch ✅',
      'status_ready_table_ar', 'طلبك رقم {order_no} جاهز ✅ جايلك على ترابيزة {table}.',
      'status_ready_table_en', 'Your order {order_no} is ready ✅ It is coming to table {table}.',
      'status_out_for_delivery_ar', 'طلبك رقم {order_no} خرج مع مندوب التوصيل وفي الطريق ليك 🛵',
      'status_out_for_delivery_en', 'Your order {order_no} is out for delivery and on its way to you 🛵',
      'status_delivered_ar', 'بالهنا والشفا! لو احتجت أي حاجة إحنا هنا.',
      'status_delivered_en', 'Enjoy your meal! If you need anything, we are right here.',
      'status_rejected_ar', 'معلش جداً، مقدرناش ننفذ طلبك رقم {order_no}.{reason} لو تحب نساعدك في طلب تاني إحنا موجودين.',
      'status_rejected_en', 'We are really sorry, we could not fulfil your order {order_no}.{reason} If you would like help with another order, we are here.',
      'status_cancelled_ar', 'طلبك رقم {order_no} اتلغى.{reason} لو حابب تطلب تاني إحنا موجودين.',
      'status_cancelled_en', 'Your order {order_no} has been cancelled.{reason} If you would like to order again, we are here.'))
$$;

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

-- ---------------------------------------------------------------------
-- manage_cart: load, persist, place
-- ---------------------------------------------------------------------
create or replace function everwake.cart_context(p_tenant uuid, p_wa text, p_branch text)
returns jsonb language plpgsql as $$
declare
  st     jsonb;
  v_req  record;
  v_q    text := everwake.norm(p_branch);
  v_cust bigint;
  v_ids  bigint[];
  v_phones text[];
begin
  perform everwake.ensure_snapshot(p_tenant);
  select null::uuid as id, null::text as code, null::int as rank into v_req;
  select c.state, c.customer_id into st, v_cust from everwake.conversations c where c.tenant_id = p_tenant and c.wa_id = p_wa;
  st := coalesce(st, '{}'::jsonb);
  v_ids := array_remove(array[v_cust, nullif(st -> 'contact' ->> 'linked_customer_id', '')::bigint], null);
  select array_agg(ci.value) into v_phones from everwake.customer_identities ci where ci.customer_id = any(v_ids) and ci.kind = 'phone';

  -- "same as last time": the branch of their latest order
  if p_branch = '__last_order__' then
    select o.branch_id as id, b.code, 1 as rank into v_req
      from everwake.orders o join everwake.branches b on b.id = o.branch_id and b.is_active
     where o.tenant_id = p_tenant and o.status <> 'draft'
       and (o.customer_id = any(v_ids) or (o.customer ->> 'phone') = any(coalesce(v_phones, '{}')))
     order by o.placed_at desc nulls last limit 1;
  -- exact code / name / alias first; an area the branch usually serves last
  elsif nullif(btrim(coalesce(p_branch, '')), '') is not null then
    select b.id, b.code,
           case when b.code = lower(btrim(p_branch)) or b.id::text = btrim(p_branch) then 1
                when everwake.norm(b.name_ar) = v_q or everwake.norm(b.name_en) = v_q then 2
                when exists (select 1 from unnest(b.aliases) a where everwake.norm(a) = v_q) then 3
                when everwake.norm(b.name_ar) like '%' || v_q || '%' or everwake.norm(b.name_en) like '%' || v_q || '%' then 4
                else 5 end as rank
      into v_req
      from everwake.branches b
     where b.tenant_id = p_tenant and b.is_active
       and (   b.code = lower(btrim(p_branch)) or b.id::text = btrim(p_branch)
            or everwake.norm(b.name_ar) = v_q or everwake.norm(b.name_en) = v_q
            or exists (select 1 from unnest(b.aliases) a where everwake.norm(a) = v_q)
            or (length(v_q) >= 2 and (everwake.norm(b.name_ar) like '%' || v_q || '%' or everwake.norm(b.name_en) like '%' || v_q || '%'))
            or (length(v_q) >= 3 and everwake.norm(b.serves_hint_ar) like '%' || v_q || '%'))
     order by rank, b.accepting_orders desc, b.sort
     limit 1;
  end if;

  return jsonb_build_object(
    'state', st,
    'active_order', coalesce((select to_jsonb(o) from everwake.orders o
                               where o.tenant_id = p_tenant and o.wa_id = p_wa and o.status = 'draft'
                               order by o.updated_at desc limit 1), 'null'::jsonb),
    'requested_branch_id', v_req.id,
    'requested_match_rank', v_req.rank,
    'menu_lookup', coalesce((select lookup from everwake.menu_snapshot
                              where tenant_id = p_tenant and scope = st -> 'branch' ->> 'id'), '{}'::jsonb),
    'requested_lookup', coalesce((select lookup from everwake.menu_snapshot
                                   where tenant_id = p_tenant and scope = v_req.id::text), '{}'::jsonb),
    'all_lookup', coalesce((select lookup from everwake.menu_snapshot where tenant_id = p_tenant and scope = 'all'), '{}'::jsonb),
    'branch_states', coalesce((select jsonb_object_agg(b.id, everwake.branch_state(b.id))
                                 from everwake.branches b where b.tenant_id = p_tenant and b.is_active), '{}'::jsonb),
    'orders_count', (select count(*) from everwake.orders o
                      where o.tenant_id = p_tenant and o.status not in ('draft', 'cancelled', 'rejected')
                        and (o.customer_id = any(v_ids) or (o.customer ->> 'phone') = any(coalesce(v_phones, '{}')))),
    'last_order', (select jsonb_build_object('order_no', o.order_no, 'branch_id', o.branch_id, 'placed_at', o.placed_at,
                                             'items', o.cart -> 'items')
                     from everwake.orders o
                    where o.tenant_id = p_tenant and o.status <> 'draft'
                      and (o.customer_id = any(v_ids) or (o.customer ->> 'phone') = any(coalesce(v_phones, '{}')))
                    order by o.placed_at desc nulls last limit 1),
    'current_review_hash', everwake.review_hash(p_tenant, p_wa),
    -- their personal gift codes (019): apply_code checks a code against these
    'rewards', coalesce((select jsonb_agg(jsonb_build_object(
                  'code', x.code, 'promo_code', o.promo_code, 'title', o.title_ar, 'offer_id', o.id,
                  'usable_from', x.usable_from, 'expires_at', x.expires_at, 'used', x.redeemed_at is not null,
                  'offer_active', o.is_active) order by x.created_at desc)
                  from everwake.rewards x join everwake.offers o on o.id = x.offer_id
                 where x.tenant_id = p_tenant and x.customer_id = any(v_ids)
                   and x.expires_at > now() - interval '7 days' and (x.redeemed_at is null or x.redeemed_at > now() - interval '7 days')),
                '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- The order board
-- placed → accepted → preparing → ready / out_for_delivery → delivered | picked_up
-- placed / accepted / preparing / ready / out_for_delivery → rejected | cancelled
-- ---------------------------------------------------------------------
create or replace function everwake.set_order_status(p_order bigint, p_status text, p_note text default null,
                                                      p_notify boolean default true, p_eta text default null)
returns jsonb language plpgsql security definer set search_path = everwake, pg_temp as $$
declare
  o       everwake.orders%rowtype;
  t       everwake.tenants%rowtype;
  s       jsonb;
  v_rank  jsonb := '{"placed":1,"accepted":2,"preparing":3,"ready":4,"out_for_delivery":5,"delivered":6,"picked_up":6}';
  v_lang  text;
  v_tpl   text;
  v_body  text;
  v_sent  boolean := false;
  v_bname text;
  v_line  text;
  v_q     jsonb;
begin
  select * into o from everwake.orders where id = p_order for update;
  if not found then raise exception 'order not found'; end if;
  perform everwake.require_role(o.tenant_id, array['owner', 'manager', 'staff']);
  if everwake.current_user_id() is not null and not everwake.can_see_branch(o.tenant_id, o.branch_id) then
    raise exception 'not allowed for this branch' using errcode = '42501';
  end if;
  if p_status not in ('accepted', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'picked_up', 'rejected', 'cancelled') then
    raise exception 'unknown status %', p_status;
  end if;
  if o.status in ('draft', 'delivered', 'picked_up', 'rejected', 'cancelled') then
    raise exception 'this order is % and cannot change', o.status;
  end if;
  if p_status not in ('rejected', 'cancelled') and (v_rank ->> p_status)::int <= (v_rank ->> o.status)::int then
    raise exception 'the order is already %', o.status;
  end if;

  update everwake.orders
     set status = p_status,
         accepted_at = case when p_status in ('accepted', 'preparing') then coalesce(accepted_at, now()) else accepted_at end,
         ready_at = case when p_status = 'ready' then now() else ready_at end,
         out_for_delivery_at = case when p_status = 'out_for_delivery' then now() else out_for_delivery_at end,
         completed_at = case when p_status in ('delivered', 'picked_up') then now() else completed_at end,
         cancelled_at = case when p_status in ('rejected', 'cancelled') then now() else cancelled_at end,
         reject_reason = case when p_status in ('rejected', 'cancelled') then nullif(btrim(coalesce(p_note, '')), '') else reject_reason end,
         eta_text = coalesce(nullif(btrim(coalesce(p_eta, '')), ''), eta_text)
   where id = o.id
  returning * into o;

  -- a rejected / cancelled order is not money the customer spent
  if p_status in ('rejected', 'cancelled') and o.customer_id is not null then
    update everwake.customers
       set orders_count = greatest(0, orders_count - 1), total_spent = greatest(0, total_spent - coalesce(o.total, 0))
     where id = o.customer_id;
  end if;

  select * into t from everwake.tenants where id = o.tenant_id;
  s := everwake.merged_settings(t.settings);
  if coalesce(p_notify, true) then
    v_lang := everwake.customer_language(o.tenant_id, o.wa_id);
    v_tpl := s -> 'templates' ->> ('status_' || p_status || '_' || v_lang);
    -- a QR order at a table (016): it comes to them, they don't fetch it
    if p_status = 'ready' and o.table_label is not null then
      v_tpl := coalesce(nullif(s -> 'templates' ->> ('status_ready_table_' || v_lang), ''), v_tpl);
    end if;
    -- on its way with one of the restaurant's drivers: their name, number and how far
    if p_status = 'out_for_delivery' then v_line := everwake.driver_line(o, v_lang); end if;
    if nullif(btrim(coalesce(v_tpl, '')), '') is not null or v_line is not null then
      select case when v_lang = 'en' then coalesce(nullif(name_en, ''), name_ar) else name_ar end
        into v_bname from everwake.branches where id = o.branch_id;
      v_body := everwake.render_template(v_tpl, jsonb_build_object(
        'order_no', o.order_no,
        'branch', coalesce(v_bname, ''),
        'eta', case when o.eta_text is null then ''
                    when v_lang = 'en' then ' Expected in about ' || o.eta_text || '.'
                    else ' الوقت المتوقع حوالي ' || o.eta_text || '.' end,
        'reason', case when nullif(btrim(coalesce(p_note, '')), '') is null then ''
                       when v_lang = 'en' then ' ' || btrim(p_note) || '.'
                       else ' ' || btrim(p_note) || '.' end,
        'table', coalesce(o.table_label, ''),
        'name', ''));
      v_body := concat_ws(E'\n', nullif(btrim(coalesce(v_body, '')), ''), v_line);
      v_q := everwake.queue_customer_message(o.tenant_id, o.wa_id, 'order_status', v_body,
                                             p_user => everwake.current_user_id());
      v_sent := not coalesce((v_q ->> 'skipped')::boolean, false);
    end if;
  end if;

  insert into everwake.order_events (tenant_id, order_id, status, note, by_user, by_role, notified)
  values (o.tenant_id, o.id, p_status, nullif(btrim(coalesce(p_note, '')), ''), everwake.current_user_id(),
          case when everwake.current_user_id() is null then 'system' else 'staff' end, v_sent);
  return jsonb_build_object('order_id', o.id, 'status', o.status, 'notified', v_sent);
end $$;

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

  -- guests who come back (019): WhatsApp follow-ups, paced; pushes and phones from the last days forgotten
  n_fu := everwake.retention_followups();
  delete from everwake.push_queue where created_at < now() - interval '2 days';
  delete from everwake.push_subscriptions where created_at < now() - interval '2 days';

  return jsonb_build_object('takeovers_released', n_release, 'locks_cleared', n_locks, 'outbox_requeued', n_stuck,
                            'buffer_cleared', n_buf, 'busy_cleared', n_busy, 'snapshots_rebuilt', n_snap,
                            'reports_queued', n_rep, 'payments_due', n_pay, 'qr_payments_expired', n_qr,
                            'followups_queued', n_fu,
                            -- dashboards with "ready" pushes waiting: the outbox workflow wakes them (019)
                            'push_origins', everwake.push_due_origins());
end $$;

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
    'restaurant', jsonb_build_object('name_ar', t.name_ar, 'name_en', t.name_en, 'currency', t.currency,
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
                       'available', coalesce((e.value ->> 'available')::boolean, true) and (e.value ->> 'sold_out_until') is null,
                       'photo', (select m.url from everwake.item_media m where m.item_id = (e.value ->> 'id')::uuid
                                  order by m.is_primary desc, m.sort limit 1),
                       'levels', coalesce(lk -> 'choices' -> e.key -> 'levels', '[]'::jsonb))
                       order by mi.sort, e.value ->> 'name') as items
                from jsonb_each(coalesce(lk -> 'items', '{}'::jsonb)) e
                join everwake.menu_items mi on mi.id = (e.value ->> 'id')::uuid
                left join everwake.menu_categories cat on cat.id = (e.value ->> 'category_id')::uuid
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

-- qr_pricing_context gained a third argument (the gift code): the old one goes
drop function if exists everwake.qr_pricing_context(text, text);
-- what the server needs to price a QR cart (the dashboard prices it, the same way the agent's cart does)
create or replace function everwake.qr_pricing_context(p_code text, p_phone text default null, p_reward text default null)
returns jsonb language plpgsql as $$
declare
  q everwake.qr_codes%rowtype;
  t everwake.tenants%rowtype;
  b everwake.branches%rowtype;
  v_phone text;
  v_cust bigint;
begin
  select * into q from everwake.qr_codes where code = p_code and is_active;
  if not found then return jsonb_build_object('ok', false, 'error', 'NOT_FOUND'); end if;
  select * into t from everwake.tenants where id = q.tenant_id;
  select * into b from everwake.branches where id = q.branch_id;
  perform everwake.ensure_snapshot(t.id);
  v_phone := everwake.wa_phone(p_phone, t.country);
  if v_phone is not null then
    select ci.customer_id into v_cust from everwake.customer_identities ci
     where ci.tenant_id = t.id and ci.kind = 'phone' and ci.value = v_phone limit 1;
  end if;
  return jsonb_build_object(
    'ok', true, 'tenant_id', t.id, 'branch_id', b.id, 'branch_state', everwake.branch_state(b.id), 'timezone', t.timezone,
    'vat_percent', b.vat_percent, 'currency', t.currency,
    'items', (select lookup -> 'items' from everwake.menu_snapshot where tenant_id = t.id and scope = b.id::text),
    'choices', (select lookup -> 'choices' from everwake.menu_snapshot where tenant_id = t.id and scope = b.id::text),
    'offers', (select lookup -> 'offers' from everwake.menu_snapshot where tenant_id = t.id and scope = 'all'),
    'orders_count', coalesce((select count(*) from everwake.orders o
                               where o.tenant_id = t.id and o.customer_id = v_cust
                                 and o.status not in ('draft', 'rejected', 'cancelled')), 0),
    'table', q.table_label,
    -- a gift code the guest typed (019): its offer's hidden code lets the offer apply
    'reward', case when nullif(btrim(coalesce(p_reward, '')), '') is not null then everwake.reward_check(t.id, p_reward) end);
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
    'restaurant', jsonb_build_object('name_ar', t.name_ar, 'name_en', t.name_en, 'currency_symbol', t.currency_symbol_ar,
                                     'logo_url', t.profile -> 'brand' ->> 'logo_url', 'color', t.profile -> 'brand' ->> 'color',
                                     'language', t.default_language),
    'branch', jsonb_build_object('name_ar', b.name_ar, 'name_en', b.name_en),
    'ticket', c.ticket, 'table', c.table_label, 'payment_method', c.payment_method,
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

revoke execute on all functions in schema everwake from public, anon;
grant execute on all functions in schema everwake to service_role;
