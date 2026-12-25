-- Everwake Travel · the whole database in one file. Made by database/make-setup.sh from database/migrations: do not edit it here.
-- Paste all of it into the SQL editor and run it once. Safe to run again after an update.
-- It only makes the schema "travel" and the role "travel_app"; nothing else in the database is touched.
set client_min_messages = warning;

-- ==== 001_core.sql ====
-- =====================================================================
-- Everwake Travel · 001 · the agency, its people, its customers, its chats
--
-- Everything lives in the "travel" schema, so it can share a database with
-- other things. Plain PostgreSQL 14+: no extensions.
--
-- One platform, many travel agencies. Every table carries agency_id; the
-- engine passes the agency first, and the dashboard reads under row-level
-- security (011) so one agency can never see another's rows.
--
--   agencies            an agency: who it is (profile), how it sells (policy columns), its words (templates)
--   users               who signs in to the dashboard (usernames, one-time passwords)
--   agency_members      which agencies a user works in, and as what
--   channels            WhatsApp (Evolution now, Cloud API later), Instagram, Messenger, web chat, email
--   customers           one person per agency, whichever channel they come from
--   customer_identities every phone, WhatsApp private id, Instagram/Messenger id and email seen for them
--   customer_facts      what we know about them: stated by them, confirmed by staff, or inferred by the AI
--   conversations       one thread per customer per channel: who answers it (AI or a person), its summary
--   messages            every message in and out
--   outbox              everything sent by people or by the system (the agent's own replies are logged directly)
--   team_questions      what the agent asked the team in the middle of a chat
--   events              the live operations feed
--   tasks, notifications, audit_log, ai_usage, knowledge_entries
-- =====================================================================
create schema if not exists travel;

-- One spelling for searching and matching: Arabic letters people mix up (أ/ا, ة/ه, ى/ي), vowel marks,
-- Arabic digits, capitals and extra spaces no longer matter. "أنطاليا" = "انطاليا", "٤٠٠٠" = "4000".
create or replace function travel.norm(p text) returns text
language sql immutable parallel safe as $$
  select btrim(regexp_replace(
    translate(lower(regexp_replace(coalesce(p, ''), '[\u064B-\u0652\u0640\u200e\u200f]', '', 'g')),
              'أإآٱةىؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'اااا' || 'هيوي' || '01234567890123456789'),
    '[^a-z0-9\u0621-\u064Aà-ÿ]+', ' ', 'g'))
$$;
create or replace function travel.kb_tsv(p_title text, p_body text, p_tags text[]) returns tsvector
language sql immutable parallel safe as $$
  select setweight(to_tsvector('pg_catalog.simple', travel.norm(p_title)), 'A')
      || setweight(to_tsvector('pg_catalog.simple', travel.norm(p_tags::text)), 'A')
      || setweight(to_tsvector('pg_catalog.simple', travel.norm(p_body)), 'B')
$$;

-- ---- the agency ------------------------------------------------------------------------------------
create table if not exists travel.agencies (
  id                    uuid primary key default gen_random_uuid(),
  slug                  text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name                  text not null,
  name_ar               text not null default '',
  status                text not null default 'onboarding' check (status in ('onboarding', 'live', 'paused', 'closed')),
  kind                  text not null default 'general'
                        check (kind in ('general', 'umrah', 'luxury', 'honeymoon', 'corporate', 'adventure')),
  -- money: what the books are kept in, and what quotes are written in unless the customer asks otherwise
  base_currency         text not null default 'USD' check (base_currency ~ '^[A-Z]{3}$'),
  quote_currency        text not null default 'USD' check (quote_currency ~ '^[A-Z]{3}$'),
  timezone              text not null default 'Africa/Cairo',
  -- the agent
  agent_name            text not null default 'Layla',
  agent_name_ar         text not null default 'ليلى',
  agent_enabled         boolean not null default true,
  agent_languages       text[] not null default '{ar,en}',
  -- how the agent sells: the limits it works inside (checked in the database, not only in the prompt)
  max_discount_pct      numeric(5,2) not null default 5  check (max_discount_pct between 0 and 50),
  min_margin_pct        numeric(5,2) not null default 8  check (min_margin_pct between 0 and 80),
  quote_valid_hours     int not null default 72 check (quote_valid_hours between 1 and 720),
  round_to              numeric(10,2) not null default 1 check (round_to > 0),
  default_markup_pct    numeric(6,2) not null default 15 check (default_markup_pct between 0 and 300),
  deposit_pct           numeric(5,2) not null default 30 check (deposit_pct between 0 and 100),
  confirm_requires      text not null default 'deposit' check (confirm_requires in ('deposit', 'full_payment', 'nothing')),
  balance_due_days      int not null default 14 check (balance_due_days between 0 and 120),
  -- the inbox
  takeover_idle_minutes int not null default 120 check (takeover_idle_minutes between 0 and 10080),
  follow_up_hours       int not null default 24 check (follow_up_hours between 0 and 720),
  max_follow_ups        int not null default 2 check (max_follow_ups between 0 and 10),
  quiet_from            time not null default '23:00',
  quiet_to              time not null default '09:00',
  auto_merge_identities boolean not null default false,
  -- data from the agency's own system (Odoo, a spreadsheet…): older than this is "to be confirmed"
  stale_after_hours     int not null default 24 check (stale_after_hours between 1 and 2160),
  -- inventory with no allotment rows: sellable on request (false) or free sale (true)
  free_sale_default     boolean not null default false,
  -- who the agency is: about, contacts, website, social, bank and InstaPay details, brand colour, logo, tone
  profile               jsonb not null default '{}',
  -- every automatic message in the agency's own words (Settings → Messages)
  templates             jsonb not null default '{}',
  -- AI usage ceiling per month in USD (0 = no ceiling)
  ai_budget_usd         numeric(10,2) not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- ---- people who sign in --------------------------------------------------------------------------
create table if not exists travel.users (
  id                   uuid primary key default gen_random_uuid(),
  username             text not null,
  name                 text not null default '',
  email                text,
  phone                text,
  password_hash        text not null,
  -- a one-time password handed over by an admin: used once, then they choose their own
  temp_hash            text,
  temp_expires_at      timestamptz,
  must_change_password boolean not null default false,
  pw_version           int not null default 0,
  reset_requested_at   timestamptz,
  is_platform_admin    boolean not null default false,   -- Everwake staff: can create agencies
  active               boolean not null default true,
  lang                 text not null default 'ar' check (lang in ('ar', 'en')),
  created_at           timestamptz not null default now(),
  last_login_at        timestamptz
);
create unique index if not exists users_username on travel.users (lower(username));

create table if not exists travel.agency_members (
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  user_id     uuid not null references travel.users (id) on delete cascade,
  -- owner: everything · manager: everything but the team · sales: inbox, customers, leads, quotes, bookings
  -- operations: bookings, suppliers, documents, umrah, tasks · finance: payments and reports · viewer: reads
  role        text not null default 'sales' check (role in ('owner', 'manager', 'sales', 'operations', 'finance', 'viewer')),
  title       text not null default '',
  -- takes new chats and booking requests when the agent hands them over
  takes_assignments boolean not null default true,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  primary key (agency_id, user_id)
);
create index if not exists agency_members_user on travel.agency_members (user_id);

-- ---- channels ------------------------------------------------------------------------------------
create table if not exists travel.channels (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  kind          text not null check (kind in ('whatsapp', 'instagram', 'messenger', 'web', 'email')),
  provider      text not null default 'evolution'
                check (provider in ('evolution', 'cloud', 'meta', 'web', 'smtp')),
  name          text not null default '',
  -- Evolution: base_url, instance, api_key · Cloud: phone_number_id, token · Meta: page_id/ig_id, token
  -- web: allowed_origins · email: address
  config        jsonb not null default '{}',
  -- the identifier the provider sends with every message (Evolution instance, phone_number_id, page id, address)
  external_key  text not null default '',
  -- every webhook must carry ?token=<this>
  webhook_token text not null default replace(gen_random_uuid()::text, '-', ''),
  -- numbers that may talk to the agent while the agency is still onboarding
  test_numbers  text[] not null default '{}',
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists channels_agency on travel.channels (agency_id);
create unique index if not exists channels_key on travel.channels (provider, external_key) where external_key <> '';

-- ---- customers -----------------------------------------------------------------------------------
create table if not exists travel.customers (
  id                uuid primary key default gen_random_uuid(),
  agency_id         uuid not null references travel.agencies (id) on delete cascade,
  name              text not null default '',
  name_given        boolean not null default false,    -- they (or staff, or the agency's system) gave it; otherwise it is only a display name
  phone             text,                    -- E.164 digits, e.g. 201001234567
  email             text,
  nationality       text,
  city              text,
  lang              text not null default 'ar',
  preferred_channel text,
  -- lead → active (asked something real) → customer (booked) → vip
  kind              text not null default 'lead' check (kind in ('lead', 'customer', 'vip', 'blocked')),
  opted_out         boolean not null default false,   -- no follow-ups or campaigns
  tags              text[] not null default '{}',
  owner_id          uuid references travel.users (id) on delete set null,
  merged_into       uuid references travel.customers (id) on delete set null,
  -- from the agency's own system
  ext_source        text,
  ext_id            text,
  synced_at         timestamptz,
  first_seen_at     timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),
  created_at        timestamptz not null default now()
);
create index if not exists customers_agency on travel.customers (agency_id, last_seen_at desc);
create index if not exists customers_phone on travel.customers (agency_id, phone) where phone is not null;
create unique index if not exists customers_ext on travel.customers (agency_id, ext_source, ext_id) where ext_id is not null;

create table if not exists travel.customer_identities (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  customer_id uuid not null references travel.customers (id) on delete cascade,
  kind        text not null check (kind in ('phone', 'wa_lid', 'instagram', 'messenger', 'email', 'web')),
  value       text not null,
  created_at  timestamptz not null default now(),
  unique (agency_id, kind, value)
);
create index if not exists customer_identities_customer on travel.customer_identities (customer_id);

-- What we know about a customer, and how we know it. An employee can correct anything the AI inferred.
create table if not exists travel.customer_facts (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  customer_id uuid not null references travel.customers (id) on delete cascade,
  key         text not null,     -- budget_range, travel_style, favourite_destination, dietary, accessibility, occasion…
  value       text not null,
  source      text not null default 'inferred' check (source in ('stated', 'confirmed', 'inferred', 'imported')),
  confidence  numeric(3,2) not null default 0.6 check (confidence between 0 and 1),
  set_by      uuid references travel.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  unique (customer_id, key)
);

create table if not exists travel.customer_notes (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  customer_id uuid not null references travel.customers (id) on delete cascade,
  body        text not null,
  author_id   uuid references travel.users (id) on delete set null,
  created_at  timestamptz not null default now()
);

-- the same person seen on two channels: merged by staff (or at once, when the agency allows it)
create table if not exists travel.merge_suggestions (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  keep_id     uuid not null references travel.customers (id) on delete cascade,
  merge_id    uuid not null references travel.customers (id) on delete cascade,
  reason      text not null default '',
  status      text not null default 'open' check (status in ('open', 'merged', 'dismissed')),
  created_at  timestamptz not null default now(),
  unique (keep_id, merge_id)
);

-- ---- conversations and messages ------------------------------------------------------------------
create table if not exists travel.conversations (
  id                uuid primary key default gen_random_uuid(),
  agency_id         uuid not null references travel.agencies (id) on delete cascade,
  customer_id       uuid not null references travel.customers (id) on delete cascade,
  channel_id        uuid not null references travel.channels (id) on delete cascade,
  thread_key        text not null,             -- the sender as the channel knows them
  reply_to          text not null default '',  -- where replies go (a number, a …@lid, an IG id, an email)
  -- who answers: the agent, or a person who took the chat over
  mode              text not null default 'ai' check (mode in ('ai', 'human')),
  human_user_id     uuid references travel.users (id) on delete set null,
  human_since       timestamptz,
  assigned_to       uuid references travel.users (id) on delete set null,
  status            text not null default 'open' check (status in ('open', 'waiting', 'closed')),
  -- needs a person: the agent handed over, a complaint, a question waiting for the team
  attention         text,
  -- the AI's short summary of the whole chat, refreshed when it changes
  summary           text not null default '',
  summary_at        timestamptz,
  -- what the conversation shows: ready_to_book, price_sensitive, comparing, needs_human, gone_quiet…
  signals           text[] not null default '{}',
  lead_id           uuid,
  -- the turn in progress (the debounce)
  turn_message_id   bigint,
  follow_ups_sent   int not null default 0,
  last_inbound_at   timestamptz,
  last_outbound_at  timestamptz,
  created_at        timestamptz not null default now(),
  unique (channel_id, thread_key)
);
create index if not exists conversations_agency on travel.conversations (agency_id, last_inbound_at desc nulls last);
create index if not exists conversations_customer on travel.conversations (customer_id);

create table if not exists travel.messages (
  id              bigserial primary key,
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  conversation_id uuid not null references travel.conversations (id) on delete cascade,
  direction       text not null check (direction in ('in', 'out')),
  -- customer · agent (the AI) · staff (a person, from the dashboard or the agency phone) · system (automatic)
  author          text not null check (author in ('customer', 'agent', 'staff', 'system')),
  kind            text not null default 'text',      -- text, voice, image, document, video, location, template, quote, wake
  text            text not null default '',
  media           jsonb,                             -- {url, mime, file_id, caption}
  external_id     text,
  answered        boolean not null default false,    -- an inbound message the agent has replied to
  send_error      text,
  user_id         uuid references travel.users (id) on delete set null,
  meta            jsonb,                             -- the turn's tools and checks (for the AI log)
  created_at      timestamptz not null default now()
);
create unique index if not exists messages_external on travel.messages (conversation_id, external_id) where external_id is not null;
create index if not exists messages_conv on travel.messages (conversation_id, id);
create index if not exists messages_agency_time on travel.messages (agency_id, created_at desc);

-- everything sent by a person or by the system: n8n sends it (Everwake Travel — Outbox & Clock)
create table if not exists travel.outbox (
  id              bigserial primary key,
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  channel_id      uuid references travel.channels (id) on delete cascade,
  conversation_id uuid references travel.conversations (id) on delete cascade,
  to_address      text not null,                   -- a number, a …@lid, an IG id, an email address
  kind            text not null default 'text' check (kind in ('text', 'image', 'document', 'email')),
  subject         text,                            -- email
  body            text not null default '',
  media_url       text,
  file_name       text,
  -- staff · status (booking updates) · follow_up · reminder · concierge · supplier · campaign · wake
  source          text not null default 'staff',
  status          text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts        int not null default 0,
  not_before      timestamptz not null default now(),
  sent_at         timestamptz,
  external_id     text,
  error           text,
  user_id         uuid references travel.users (id) on delete set null,
  message_id      bigint references travel.messages (id) on delete set null,
  ref             jsonb,                           -- what it is about: {booking_id}, {quote_id}, {campaign_id}…
  created_at      timestamptz not null default now()
);
create index if not exists outbox_due on travel.outbox (not_before, id) where status = 'queued';
create index if not exists outbox_agency on travel.outbox (agency_id, created_at desc);

create table if not exists travel.team_questions (
  id              bigserial primary key,
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  conversation_id uuid not null references travel.conversations (id) on delete cascade,
  question        text not null,
  answer          text,
  answered_by     uuid references travel.users (id) on delete set null,
  answered_at     timestamptz,
  told_customer   boolean not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists team_questions_open on travel.team_questions (agency_id, created_at) where answer is null;

-- ---- operations: the feed, tasks, notifications -----------------------------------------------------
create table if not exists travel.events (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  at          timestamptz not null default now(),
  -- message_in, agent_reply, handoff, lead_created, quote_sent, quote_viewed, quote_accepted, booking_requested,
  -- supplier_confirmed, payment_received, document_received, special_request, task_created, follow_up_sent…
  kind        text not null,
  actor       text not null default 'system' check (actor in ('customer', 'agent', 'staff', 'system', 'supplier')),
  user_id     uuid references travel.users (id) on delete set null,
  summary     text not null,
  customer_id uuid,
  conversation_id uuid,
  lead_id     uuid,
  quote_id    uuid,
  booking_id  uuid,
  data        jsonb
);
create index if not exists events_feed on travel.events (agency_id, id desc);

create table if not exists travel.tasks (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  title       text not null,
  details     text not null default '',
  -- verify_booking, supplier_confirmation, special_request, documents, payment_check, follow_up, team_question, handoff, other
  kind        text not null default 'other',
  priority    text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status      text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  assignee_id uuid references travel.users (id) on delete set null,
  due_at      timestamptz,
  created_by  text not null default 'system' check (created_by in ('agent', 'staff', 'system')),
  creator_id  uuid references travel.users (id) on delete set null,
  customer_id uuid,
  conversation_id uuid,
  lead_id     uuid,
  booking_id  uuid,
  ref         jsonb,
  done_at     timestamptz,
  done_by     uuid references travel.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists tasks_open on travel.tasks (agency_id, status, due_at nulls last);
create index if not exists tasks_assignee on travel.tasks (assignee_id) where status = 'open';

create table if not exists travel.notifications (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  user_id     uuid references travel.users (id) on delete cascade,   -- null: everyone in the agency
  kind        text not null,
  text        text not null,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user on travel.notifications (agency_id, user_id, id desc);

create table if not exists travel.audit_log (
  id          bigserial primary key,
  agency_id   uuid references travel.agencies (id) on delete cascade,
  user_id     uuid references travel.users (id) on delete set null,
  action      text not null,
  entity      text not null,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  at          timestamptz not null default now()
);
create index if not exists audit_log_agency on travel.audit_log (agency_id, id desc);

-- ---- AI: what it cost, what it knows ----------------------------------------------------------------
create table if not exists travel.model_prices (
  model           text primary key,
  usd_in_per_m    numeric(10,4) not null default 0,   -- per million input tokens
  usd_cached_per_m numeric(10,4) not null default 0,
  usd_write_per_m numeric(10,4),                      -- written to the prompt cache (null: the input price)
  usd_out_per_m   numeric(10,4) not null default 0,
  usd_per_minute  numeric(10,4) not null default 0    -- transcription
);
-- OpenAI's prices, the same as Everwake Orders (checked 2026-11-06); change them here when OpenAI does.
-- A name is matched from its start: "gpt-6-luna" prices "gpt-6-luna-2026-10-01" too.
insert into travel.model_prices (model, usd_in_per_m, usd_cached_per_m, usd_write_per_m, usd_out_per_m, usd_per_minute) values
  ('gpt-6-luna', 0.10, 0.01, 0.125, 0.50, 0),
  ('gpt-transcribe', 0, 0, null, 0, 0.0045)
on conflict (model) do nothing;

create table if not exists travel.ai_usage (
  id          bigserial primary key,
  agency_id   uuid references travel.agencies (id) on delete cascade,
  at          timestamptz not null default now(),
  -- agent, vision, transcribe, summary, suggest, copilot, import, document, package_draft, landing, insight
  step        text not null,
  model       text,
  input       int not null default 0,
  cached      int not null default 0,
  written     int not null default 0,
  output      int not null default 0,
  thinking    int not null default 0,
  seconds     numeric(10,2),
  status      int,
  ms          int,
  error       text,
  conversation_id uuid,
  cost_usd    numeric(12,6) not null default 0
);
create index if not exists ai_usage_agency on travel.ai_usage (agency_id, at desc);

-- The agency's own knowledge: policies, FAQs, visa notes, destination guides, procedures.
-- Searched by the agent (knowledge_search); prices and availability never come from here.
create table if not exists travel.knowledge_entries (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  kind        text not null default 'faq' check (kind in ('faq', 'policy', 'visa', 'destination', 'procedure', 'other')),
  title       text not null,
  body        text not null,
  tags        text[] not null default '{}',
  active      boolean not null default true,
  tsv         tsvector generated always as (travel.kb_tsv(title, body, tags)) stored,
  updated_at  timestamptz not null default now()
);
create index if not exists knowledge_tsv on travel.knowledge_entries using gin (tsv);

-- numbers people read out: Q-2026-0001, B-2026-0001, INV-2026-0001
create table if not exists travel.counters (
  agency_id uuid not null references travel.agencies (id) on delete cascade,
  kind      text not null,
  year      int not null,
  n         int not null default 0,
  primary key (agency_id, kind, year)
);

-- where the parts of the platform find each other (one row, set by Everwake)
create table if not exists travel.platform (
  one           boolean primary key default true check (one),
  dashboard_url text not null default '',    -- https://travel.everwake.tech — the links customers and suppliers get
  n8n_url       text not null default '',    -- https://n8n.example.com — the outbox is pinged there
  engine_secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  clock_at      timestamptz                  -- the last round of n8n's clock: it runs every minute, so an old one means the engine stopped
);
alter table travel.platform add column if not exists clock_at timestamptz;
insert into travel.platform default values on conflict do nothing;


-- ==== 002_catalog.sql ====
-- =====================================================================
-- Everwake Travel · 002 · what the agency sells
--
-- One catalog for everything, with the details each kind needs:
--
--   destinations      countries, cities, regions (Makkah, Madinah, Antalya, Malé…)
--   suppliers         hotels, airlines, transport companies, DMCs, restaurants, guides, visa and insurance providers
--   products          one row per thing sold: a hotel, a transfer, an activity, a meal or dining option,
--                     a visa, an insurance plan, an extra (decoration, VIP meet & assist, spa…)
--   room_types        a hotel's rooms: who fits, beds, view, size
--   rate_plans        the contract: what it costs per night / person / vehicle, by season, meal plan and child age
--   allotments        how many rooms (or seats, places) are left each day, and stop-sales
--   flight_fares      flights the agency holds (seat blocks or fares staff entered): per leg, per date
--   markup_rules      how cost becomes a selling price, by kind, destination, supplier or product
--   fx_rates          exchange rates (a quote freezes the ones it used)
--   packages          ready trips and templates: honeymoon, family, Umrah programs…, with their components
--   departures        fixed dates of a package (group trips, Umrah and Hajj programs) and their seats
--
-- Rows from the agency's own system (Odoo, a spreadsheet, an API) carry ext_source, ext_id and synced_at.
-- =====================================================================

create table if not exists travel.destinations (
  id          uuid primary key default gen_random_uuid(),
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  name        text not null,
  name_ar     text not null default '',
  country     text not null default '',            -- ISO 3166 alpha-2 (MV, TR, SA, EG, AE…)
  kind        text not null default 'city' check (kind in ('country', 'city', 'region', 'island', 'resort_area')),
  parent_id   uuid references travel.destinations (id) on delete set null,
  airport_codes text[] not null default '{}',      -- IATA codes that serve it
  aliases     text[] not null default '{}',        -- other spellings customers use: "انطاليا", "Antalia"
  tags        text[] not null default '{}',        -- beach, honeymoon, family, religious, winter, ski…
  about       text not null default '',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists destinations_agency on travel.destinations (agency_id);

create table if not exists travel.suppliers (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  name          text not null,
  kind          text not null check (kind in ('hotel', 'airline', 'transport', 'dmc', 'restaurant', 'tour_operator', 'guide',
                                              'visa', 'insurance', 'consolidator', 'other')),
  contact_name  text not null default '',
  phone         text not null default '',
  whatsapp      text not null default '',          -- confirmation requests go here…
  email         text not null default '',          -- …or here
  country       text not null default '',
  city          text not null default '',
  payment_terms text not null default '',           -- "30% on confirmation, balance 21 days before arrival"
  payment_days  int not null default 0,             -- pay the supplier this many days before service
  cancellation_terms text not null default '',
  contract_ref  text not null default '',
  contract_until date,
  notes         text not null default '',
  -- the supplier's own page: confirm bookings, update allotments (/sp/<token>)
  portal_token  text not null default replace(gen_random_uuid()::text, '-', ''),
  active        boolean not null default true,
  ext_source    text, ext_id text, synced_at timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists suppliers_agency on travel.suppliers (agency_id);
create unique index if not exists suppliers_portal on travel.suppliers (portal_token);
create unique index if not exists suppliers_ext on travel.suppliers (agency_id, ext_source, ext_id) where ext_id is not null;

create table if not exists travel.products (
  id             uuid primary key default gen_random_uuid(),
  agency_id      uuid not null references travel.agencies (id) on delete cascade,
  kind           text not null check (kind in ('hotel', 'transfer', 'activity', 'meal', 'visa', 'insurance', 'extra')),
  name           text not null,
  name_ar        text not null default '',
  code           text,                              -- the agency's own code (H014, TR-AYT-01…)
  supplier_id    uuid references travel.suppliers (id) on delete set null,
  destination_id uuid references travel.destinations (id) on delete set null,
  description    text not null default '',
  description_ar text not null default '',
  -- hotel:    stars, address, beach (private/public/none), distance_to_haram_m, distance_to_center_km, facilities[],
  --           check_in, check_out, accessible, family_friendly, adults_only, romantic, halal_food, lat, lng
  -- transfer: vehicle (sedan, van, minibus, bus, speedboat, seaplane, limousine), max_pax, max_bags, private, from, to
  -- activity: duration_hours, min_age, pickup_included, meeting_point
  -- meal:     restaurant, cuisine, meal (breakfast/lunch/dinner), dietary { halal, vegetarian, vegan, gluten_free, diabetic }
  --           (true = verified by the agency, "unconfirmed" = claimed but not checked)
  -- visa:     country, processing_days, validity_days, requirements[]
  -- insurance: coverage, max_age, max_days
  -- extra:    category (decoration, vip, spa, photography, sim, other)
  attributes     jsonb not null default '{}',
  tags           text[] not null default '{}',
  images         text[] not null default '{}',     -- photo URLs the agent may send
  policies       text not null default '',          -- check-in, cancellation, what is included
  free_sale      boolean,                           -- null: the agency's default
  verified       boolean not null default true,     -- facts checked by the agency (vs imported, not yet looked at)
  active         boolean not null default true,
  ext_source     text, ext_id text, synced_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists products_search on travel.products (agency_id, kind, destination_id) where active;
create unique index if not exists products_ext on travel.products (agency_id, ext_source, ext_id) where ext_id is not null;
create unique index if not exists products_code on travel.products (agency_id, code) where code is not null;

create table if not exists travel.room_types (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  product_id    uuid not null references travel.products (id) on delete cascade,
  name          text not null,                     -- "Water Villa", "Deluxe Sea View", "Quad Room"
  name_ar       text not null default '',
  max_adults    int not null default 2 check (max_adults between 1 and 12),
  max_children  int not null default 1 check (max_children between 0 and 8),
  max_occupancy int not null default 3 check (max_occupancy between 1 and 16),
  beds          text not null default '',
  view          text not null default '',
  size_m2       int,
  amenities     text[] not null default '{}',
  -- Umrah-style shared rooms: priced per person by how many share (double / triple / quad)
  sharing       int check (sharing between 1 and 6),
  images        text[] not null default '{}',
  active        boolean not null default true,
  ext_source    text, ext_id text, synced_at timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists room_types_product on travel.room_types (product_id);
create unique index if not exists room_types_ext on travel.room_types (agency_id, ext_source, ext_id) where ext_id is not null;

-- The contract, one season of one room / service. A stay that crosses seasons is priced night by night.
--   basis room_night    price per room per night for base_occupancy adults; extra adults and children on top
--         person_night  price per person per night (children by child_policy)
--         person        price per person for the whole service (an activity, a visa)
--         vehicle       price per vehicle (transfers): as many vehicles as the party needs
--         unit          price per unit (an extra: a decoration, a SIM card)
--         booking       one price for the booking
create table if not exists travel.rate_plans (
  id             uuid primary key default gen_random_uuid(),
  agency_id      uuid not null references travel.agencies (id) on delete cascade,
  product_id     uuid not null references travel.products (id) on delete cascade,
  room_type_id   uuid references travel.room_types (id) on delete cascade,
  name           text not null default '',          -- "Winter 2026", "Honeymoon offer", "Contract rate"
  meal_plan      text check (meal_plan in ('RO', 'BB', 'HB', 'FB', 'AI', 'UAI')),
  currency       text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  valid_from     date not null,
  valid_to       date not null,
  basis          text not null default 'room_night'
                 check (basis in ('room_night', 'person_night', 'person', 'vehicle', 'unit', 'booking')),
  cost           numeric(12,2) not null check (cost >= 0),   -- what the agency pays (net)
  sell           numeric(12,2) check (sell >= 0),            -- a fixed selling price (null: cost + markup)
  base_occupancy int not null default 2 check (base_occupancy between 1 and 12),
  single_cost    numeric(12,2),                              -- one adult alone in the room (room_night)
  extra_adult_cost numeric(12,2) not null default 0,         -- each adult above base_occupancy, per night
  -- [{"from": 0, "to": 5, "cost": 0}, {"from": 6, "to": 11, "pct": 50}] — ages inclusive; pct of the adult price
  child_policy   jsonb not null default '[]',
  min_nights     int not null default 1 check (min_nights >= 1),
  max_nights     int,
  release_days   int not null default 0,                     -- must be booked at least this many days ahead
  stay_days      int[],                                      -- arrival weekdays allowed (0 = Sunday); null = any
  refundable     boolean not null default true,
  cancellation   text not null default '',                   -- "Free until 21 days before arrival, then 1 night"
  includes       text not null default '',                   -- "Return speedboat transfer, honeymoon cake"
  active         boolean not null default true,
  ext_source     text, ext_id text, synced_at timestamptz,
  created_at     timestamptz not null default now(),
  constraint rate_dates check (valid_from <= valid_to)
);
create index if not exists rate_plans_lookup on travel.rate_plans (product_id, room_type_id, valid_from, valid_to) where active;
create unique index if not exists rate_plans_ext on travel.rate_plans (agency_id, ext_source, ext_id) where ext_id is not null;

-- what is left each day. No rows for a room or service: on request (or free sale, as the agency set)
create table if not exists travel.allotments (
  agency_id    uuid not null references travel.agencies (id) on delete cascade,
  product_id   uuid not null references travel.products (id) on delete cascade,
  room_type_id uuid references travel.room_types (id) on delete cascade,
  day          date not null,
  total        int not null default 0 check (total >= 0),
  sold         int not null default 0 check (sold >= 0),
  stop_sale    boolean not null default false,
  release_days int,                                          -- unsold rooms go back to the hotel this many days before
  updated_by   text not null default 'staff',               -- staff, supplier, import, connector
  updated_at   timestamptz not null default now()
);
create unique index if not exists allotments_key on travel.allotments
  (product_id, coalesce(room_type_id, '00000000-0000-0000-0000-000000000000'::uuid), day);

-- A flight leg the agency can sell: seats it holds (a block) or a fare staff entered for that day.
-- A return trip is two legs. Nothing on file for a route and day: the agent says the fare is on request.
create table if not exists travel.flight_fares (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  supplier_id   uuid references travel.suppliers (id) on delete set null,
  airline       text not null,                      -- "EgyptAir"
  airline_code  text not null default '',           -- "MS"
  flight_no     text not null default '',           -- "MS 735"
  origin        text not null check (origin ~ '^[A-Z]{3}$'),        -- IATA airport
  destination   text not null check (destination ~ '^[A-Z]{3}$'),
  depart_at     timestamptz not null,
  arrive_at     timestamptz not null,
  stops         int not null default 0 check (stops between 0 and 3),
  via           text not null default '',
  cabin         text not null default 'economy' check (cabin in ('economy', 'premium', 'business', 'first')),
  baggage       text not null default '',           -- "2 × 23 kg"
  currency      text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  adult_cost    numeric(12,2) not null check (adult_cost >= 0),
  child_cost    numeric(12,2),                      -- null: same as an adult
  infant_cost   numeric(12,2) not null default 0,
  adult_sell    numeric(12,2),                      -- fixed selling prices (null: cost + markup)
  child_sell    numeric(12,2),
  infant_sell   numeric(12,2),
  seats_total   int not null default 0 check (seats_total >= 0),
  seats_sold    int not null default 0 check (seats_sold >= 0),
  refundable    boolean not null default false,
  change_policy text not null default '',
  fare_rules    text not null default '',
  active        boolean not null default true,
  ext_source    text, ext_id text, synced_at timestamptz,
  created_at    timestamptz not null default now(),
  constraint fare_times check (arrive_at > depart_at)
);
create index if not exists flight_fares_route on travel.flight_fares (agency_id, origin, destination, depart_at) where active;
create unique index if not exists flight_fares_ext on travel.flight_fares (agency_id, ext_source, ext_id) where ext_id is not null;

-- How cost becomes a price. The most specific rule wins: product → supplier → destination → kind → the agency's default.
create table if not exists travel.markup_rules (
  id             uuid primary key default gen_random_uuid(),
  agency_id      uuid not null references travel.agencies (id) on delete cascade,
  kind           text,                              -- hotel, flight, transfer, activity, meal, visa, insurance, extra, package
  destination_id uuid references travel.destinations (id) on delete cascade,
  supplier_id    uuid references travel.suppliers (id) on delete cascade,
  product_id     uuid references travel.products (id) on delete cascade,
  pct            numeric(6,2) not null default 0,
  fixed          numeric(12,2) not null default 0,  -- added per priced line, in the rate's currency
  note           text not null default '',
  active         boolean not null default true
);
create index if not exists markup_rules_agency on travel.markup_rules (agency_id) where active;

-- 1 unit of `currency` = `rate` units of the agency's base currency
create table if not exists travel.fx_rates (
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  currency    text not null check (currency ~ '^[A-Z]{3}$'),
  rate        numeric(16,6) not null check (rate > 0),
  updated_at  timestamptz not null default now(),
  primary key (agency_id, currency)
);

-- ---- packages ------------------------------------------------------------------------------------
create table if not exists travel.packages (
  id             uuid primary key default gen_random_uuid(),
  agency_id      uuid not null references travel.agencies (id) on delete cascade,
  code           text,
  name           text not null,
  name_ar        text not null default '',
  type           text not null default 'leisure'
                 check (type in ('honeymoon', 'family', 'luxury', 'budget', 'adventure', 'umrah', 'hajj', 'religious',
                                 'business', 'weekend', 'group', 'leisure')),
  destination_id uuid references travel.destinations (id) on delete set null,
  nights         int not null default 7 check (nights between 1 and 90),
  summary        text not null default '',
  summary_ar     text not null default '',
  highlights     text[] not null default '{}',
  inclusions     text[] not null default '{}',
  exclusions     text[] not null default '{}',
  -- [{"day": 1, "title": "Arrival in Istanbul", "items": ["Airport pickup", "Check-in", "Evening Bosphorus cruise"]}, …]
  itinerary      jsonb not null default '[]',
  images         text[] not null default '{}',
  tags           text[] not null default '{}',
  -- components: the sum of its parts, priced for the party and the dates
  -- per_person: a fixed price per person by room sharing ({"double": 1450, "triple": 1290, "quad": 1190, "child": 900})
  pricing_mode   text not null default 'components' check (pricing_mode in ('components', 'per_person')),
  currency       text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  person_prices  jsonb not null default '{}',
  person_costs   jsonb not null default '{}',
  -- Umrah / Hajj: the two cities, their hotels and nights, the visa and the transport
  religious      jsonb not null default '{}',
  status         text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  -- the package's own web page (/p/<agency>/<slug>), written by the AI and edited by staff
  slug           text,
  landing        jsonb not null default '{}',
  created_by     text not null default 'staff' check (created_by in ('staff', 'agent', 'import', 'connector')),
  ext_source     text, ext_id text, synced_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists packages_agency on travel.packages (agency_id, status);
create unique index if not exists packages_slug on travel.packages (agency_id, slug) where slug is not null;
create unique index if not exists packages_ext on travel.packages (agency_id, ext_source, ext_id) where ext_id is not null;

create table if not exists travel.package_components (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  package_id    uuid not null references travel.packages (id) on delete cascade,
  position      int not null default 0,
  kind          text not null check (kind in ('hotel', 'flight', 'transfer', 'activity', 'meal', 'visa', 'insurance', 'extra')),
  product_id    uuid references travel.products (id) on delete set null,
  room_type_id  uuid references travel.room_types (id) on delete set null,
  meal_plan     text,
  -- a flight: the route; the fare of the trip's date is found when it is priced
  origin        text,
  destination   text,
  day_offset    int not null default 0,             -- starts this many days after the trip starts
  nights        int,                                -- hotel: how many nights (null: the package's)
  optional      boolean not null default false,     -- offered, not included
  label         text not null default '',
  note          text not null default ''
);
create index if not exists package_components_package on travel.package_components (package_id, position);

create table if not exists travel.departures (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  package_id    uuid not null references travel.packages (id) on delete cascade,
  start_date    date not null,
  end_date      date,
  seats_total   int not null default 0 check (seats_total >= 0),
  seats_sold    int not null default 0 check (seats_sold >= 0),
  -- prices for this date only (null: the package's)
  person_prices jsonb,
  status        text not null default 'open' check (status in ('open', 'closed', 'full', 'cancelled', 'departed')),
  notes         text not null default '',
  ext_source    text, ext_id text, synced_at timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists departures_package on travel.departures (package_id, start_date);
create unique index if not exists departures_ext on travel.departures (agency_id, ext_source, ext_id) where ext_id is not null;


-- ==== 003_sales.sql ====
-- =====================================================================
-- Everwake Travel · 003 · selling and delivering a trip
--
--   leads                 one trip a customer is asking about: what they want, where the sale stands
--   quotes                an offer with frozen prices and an expiry; a change is a new version
--   quote_items           its lines, each with its cost and price in the quote's currency
--   discount_log          every reduction asked for, granted or refused, and by whom
--   bookings              an accepted offer on its way to being delivered
--   booking_items         its services, each confirmed by its supplier on its own
--   booking_travelers     who travels
--   supplier_requests     "please confirm these dates": a link the supplier answers without an account
--   special_requests      decoration, wheelchair, allergies…: tracked until the supplier confirms
--   payments              money in (customers), out (suppliers) and back (refunds)
--   files, documents      passports, visas, tickets, vouchers, receipts — encrypted by the dashboard
--   doc_requirements      what each kind of trip needs from each traveler
--   group_rooms/seats     Umrah and group trips: the rooming list and the bus manifest
--   connectors, sync_*    the agency's own system: Odoo, a spreadsheet, a REST API, a database
--   campaigns             a message to a segment of past customers
--   copilot_actions       what the staff copilot proposed, and who pressed Confirm
-- =====================================================================

create table if not exists travel.leads (
  id               uuid primary key default gen_random_uuid(),
  agency_id        uuid not null references travel.agencies (id) on delete cascade,
  customer_id      uuid not null references travel.customers (id) on delete cascade,
  conversation_id  uuid references travel.conversations (id) on delete set null,
  source           text not null default 'whatsapp',     -- the channel, or landing, staff, import, campaign
  stage            text not null default 'new'
                   check (stage in ('new', 'collecting', 'options', 'quoted', 'negotiating', 'won', 'lost')),
  title            text not null default '',
  -- what they want (update_trip keeps it current while they talk)
  trip_type        text,                                 -- honeymoon, family, umrah, hajj, business, group, leisure…
  destination      text not null default '',             -- in their words
  destination_id   uuid references travel.destinations (id) on delete set null,
  origin           text not null default '',
  start_date       date,
  date_note        text not null default '',             -- "mid December, flexible by 3 days"
  nights           int check (nights between 1 and 120),
  adults           int check (adults between 0 and 200),
  child_ages       int[] not null default '{}',
  children_unknown int not null default 0,               -- children whose age we still have to ask
  rooms            int check (rooms between 1 and 100),
  budget           numeric(12,2),
  budget_currency  text,
  budget_scope     text check (budget_scope in ('total', 'person', 'night')),
  meal_plan        text,
  hotel_stars      int,
  needs            text[] not null default '{}',         -- wheelchair, halal food, private beach, baby cot…
  occasion         text,
  notes            text not null default '',
  -- how likely they are to book, and why (scored by code from what they did, never guessed by the AI)
  score            int not null default 0 check (score between 0 and 100),
  score_reasons    text[] not null default '{}',
  lost_reason      text,
  assigned_to      uuid references travel.users (id) on delete set null,
  next_step        text not null default '',
  next_step_at     timestamptz,
  created_by       text not null default 'agent' check (created_by in ('agent', 'staff', 'system')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  closed_at        timestamptz
);
create index if not exists leads_agency on travel.leads (agency_id, stage, updated_at desc);
create index if not exists leads_customer on travel.leads (customer_id, created_at desc);
do $$ begin
  alter table travel.conversations add constraint conversations_lead foreign key (lead_id) references travel.leads (id) on delete set null;
exception when duplicate_object then null; end $$;

-- ---- quotes ----------------------------------------------------------------------------------------
create table if not exists travel.quotes (
  id              uuid primary key default gen_random_uuid(),
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  number          text not null,                          -- Q-2026-0001 (each version: Q-2026-0001 v2)
  version         int not null default 1,
  root_id         uuid references travel.quotes (id) on delete cascade,   -- the first version
  token           text not null default replace(gen_random_uuid()::text, '-', ''),  -- the customer's link /q/<token>
  customer_id     uuid not null references travel.customers (id) on delete cascade,
  conversation_id uuid references travel.conversations (id) on delete set null,
  lead_id         uuid references travel.leads (id) on delete set null,
  package_id      uuid references travel.packages (id) on delete set null,
  departure_id    uuid references travel.departures (id) on delete set null,
  title           text not null,
  status          text not null default 'draft'
                  check (status in ('draft', 'sent', 'viewed', 'accepted', 'declined', 'expired', 'replaced')),
  lang            text not null default 'ar',
  start_date      date,
  end_date        date,
  adults          int not null default 2,
  child_ages      int[] not null default '{}',
  rooms           int not null default 1,
  currency        text not null check (currency ~ '^[A-Z]{3}$'),
  -- frozen when it is made: the prices, and the exchange rates they used
  fx              jsonb not null default '{}',
  cost            numeric(12,2) not null default 0,
  list_price      numeric(12,2) not null default 0,       -- before any discount
  discount        numeric(12,2) not null default 0,
  total           numeric(12,2) not null default 0,       -- what the customer pays
  deposit         numeric(12,2) not null default 0,
  -- something in it still has to be checked with the supplier (on request, or data older than allowed)
  to_confirm      boolean not null default true,
  itinerary       jsonb not null default '[]',
  inclusions      text[] not null default '{}',
  exclusions      text[] not null default '{}',
  note            text not null default '',
  valid_until     timestamptz not null,
  created_by      text not null default 'staff' check (created_by in ('agent', 'staff')),
  user_id         uuid references travel.users (id) on delete set null,
  sent_at         timestamptz,
  viewed_at       timestamptz,
  views           int not null default 0,
  decided_at      timestamptz,
  decline_reason  text,
  created_at      timestamptz not null default now(),
  unique (agency_id, number, version)
);
create unique index if not exists quotes_token on travel.quotes (token);
create index if not exists quotes_agency on travel.quotes (agency_id, created_at desc);
create index if not exists quotes_customer on travel.quotes (customer_id, created_at desc);
create index if not exists quotes_open on travel.quotes (valid_until) where status in ('sent', 'viewed');

create table if not exists travel.quote_items (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  quote_id      uuid not null references travel.quotes (id) on delete cascade,
  position      int not null default 0,
  kind          text not null check (kind in ('hotel', 'flight', 'transfer', 'activity', 'meal', 'visa', 'insurance', 'extra', 'package', 'custom')),
  title         text not null,
  title_ar      text not null default '',
  details       text not null default '',
  product_id    uuid references travel.products (id) on delete set null,
  room_type_id  uuid references travel.room_types (id) on delete set null,
  fare_id       uuid references travel.flight_fares (id) on delete set null,
  package_id    uuid references travel.packages (id) on delete set null,
  departure_id  uuid references travel.departures (id) on delete set null,
  supplier_id   uuid references travel.suppliers (id) on delete set null,
  start_date    date,
  end_date      date,
  nights        int,
  qty           int not null default 1 check (qty between 1 and 500),
  meal_plan     text,
  cost          numeric(12,2) not null default 0,         -- in the quote's currency
  price         numeric(12,2) not null default 0,
  source_currency text,                                   -- what the supplier is paid in, and how much
  source_cost   numeric(12,2),
  availability  text not null default 'on_request' check (availability in ('available', 'on_request', 'sold_out')),
  optional      boolean not null default false,           -- shown as an extra, not in the total
  priced        jsonb not null default '{}'               -- how the price was worked out (night by night)
);
create index if not exists quote_items_quote on travel.quote_items (quote_id, position);

create table if not exists travel.discount_log (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  quote_id    uuid not null references travel.quotes (id) on delete cascade,
  asked_total numeric(12,2),
  granted_pct numeric(6,2) not null default 0,
  granted     numeric(12,2) not null default 0,
  reason      text not null default '',
  outcome     text not null check (outcome in ('granted', 'partial', 'refused', 'needs_manager', 'approved')),
  by_user     uuid references travel.users (id) on delete set null,   -- null: the agent
  created_at  timestamptz not null default now()
);

-- ---- bookings -----------------------------------------------------------------------------------------
create table if not exists travel.bookings (
  id              uuid primary key default gen_random_uuid(),
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  number          text not null,                          -- B-2026-0001
  token           text not null default replace(gen_random_uuid()::text, '-', ''),  -- the customer's trip page /t/<token>
  quote_id        uuid references travel.quotes (id) on delete set null,
  customer_id     uuid not null references travel.customers (id) on delete cascade,
  conversation_id uuid references travel.conversations (id) on delete set null,
  lead_id         uuid references travel.leads (id) on delete set null,
  package_id      uuid references travel.packages (id) on delete set null,
  departure_id    uuid references travel.departures (id) on delete set null,
  title           text not null,
  trip_type       text,
  -- requested → confirming (asked the suppliers) → awaiting_payment → confirmed → documents_issued → travelling → completed
  status          text not null default 'requested'
                  check (status in ('requested', 'confirming', 'awaiting_payment', 'confirmed', 'documents_issued', 'travelling', 'completed', 'cancelled')),
  start_date      date,
  end_date        date,
  adults          int not null default 2,
  child_ages      int[] not null default '{}',
  rooms           int not null default 1,
  currency        text not null,
  cost            numeric(12,2) not null default 0,
  total           numeric(12,2) not null default 0,
  deposit         numeric(12,2) not null default 0,
  balance_due_on  date,
  itinerary       jsonb not null default '[]',
  emergency_contact text not null default '',
  assigned_to     uuid references travel.users (id) on delete set null,
  source          text not null default 'agent' check (source in ('agent', 'staff', 'web', 'import', 'connector')),
  notes           text not null default '',
  cancel_reason   text,
  cancelled_at    timestamptz,
  rating          int check (rating between 1 and 5),
  rating_note     text,
  ext_source      text, ext_id text, synced_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  confirmed_at    timestamptz,
  unique (agency_id, number)
);
create unique index if not exists bookings_token on travel.bookings (token);
-- one quote becomes one booking, however many times "book" is pressed
create unique index if not exists bookings_quote on travel.bookings (quote_id) where quote_id is not null and status <> 'cancelled';
create index if not exists bookings_agency on travel.bookings (agency_id, status, start_date);
create index if not exists bookings_customer on travel.bookings (customer_id, created_at desc);
create unique index if not exists bookings_ext on travel.bookings (agency_id, ext_source, ext_id) where ext_id is not null;

create table if not exists travel.booking_items (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  booking_id    uuid not null references travel.bookings (id) on delete cascade,
  position      int not null default 0,
  kind          text not null,
  title         text not null,
  title_ar      text not null default '',
  details       text not null default '',
  product_id    uuid references travel.products (id) on delete set null,
  room_type_id  uuid references travel.room_types (id) on delete set null,
  fare_id       uuid references travel.flight_fares (id) on delete set null,
  departure_id  uuid references travel.departures (id) on delete set null,
  supplier_id   uuid references travel.suppliers (id) on delete set null,
  start_date    date,
  end_date      date,
  nights        int,
  qty           int not null default 1,
  meal_plan     text,
  cost          numeric(12,2) not null default 0,         -- in the booking's currency
  price         numeric(12,2) not null default 0,
  source_currency text,
  source_cost   numeric(12,2),
  -- pending → requested (asked the supplier) → confirmed / declined
  status        text not null default 'pending' check (status in ('pending', 'requested', 'confirmed', 'declined', 'cancelled')),
  confirmation_ref text not null default '',               -- the supplier's own number, the PNR
  confirmed_at  timestamptz,
  held          boolean not null default false,           -- rooms or seats taken from the allotment
  driver        text not null default '',                 -- transfers: who drives, which car, the pickup time
  pickup        text not null default '',
  note          text not null default ''
);
create index if not exists booking_items_booking on travel.booking_items (booking_id, position);
create index if not exists booking_items_dates on travel.booking_items (agency_id, start_date);

create table if not exists travel.booking_travelers (
  id             uuid primary key default gen_random_uuid(),
  agency_id      uuid not null references travel.agencies (id) on delete cascade,
  booking_id     uuid not null references travel.bookings (id) on delete cascade,
  position       int not null default 0,
  full_name      text not null default '',                -- as in the passport
  is_lead        boolean not null default false,
  kind           text not null default 'adult' check (kind in ('adult', 'child', 'infant')),
  gender         text check (gender in ('m', 'f')),
  birth_date     date,
  nationality    text,
  passport_no    text,
  passport_expiry date,
  relation       text not null default '',                -- to the lead traveler: wife, mother, son (Umrah needs it)
  mobility       text not null default '',                -- wheelchair, slow walker…
  dietary        text not null default '',
  sharing        text,                                    -- Umrah: double, triple, quad
  visa_status    text not null default 'not_needed'
                 check (visa_status in ('not_needed', 'not_started', 'collecting', 'submitted', 'issued', 'rejected')),
  visa_ref       text not null default '',
  verified_at    timestamptz,                             -- a person compared the details with the passport
  verified_by    uuid references travel.users (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists booking_travelers_booking on travel.booking_travelers (booking_id, position);

create table if not exists travel.booking_history (
  id          bigserial primary key,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  booking_id  uuid not null references travel.bookings (id) on delete cascade,
  from_status text,
  to_status   text not null,
  by_user     uuid references travel.users (id) on delete set null,
  actor       text not null default 'system',
  note        text not null default '',
  at          timestamptz not null default now()
);
create index if not exists booking_history_booking on travel.booking_history (booking_id, id);

create table if not exists travel.supplier_requests (
  id              uuid primary key default gen_random_uuid(),
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  booking_id      uuid not null references travel.bookings (id) on delete cascade,
  supplier_id     uuid not null references travel.suppliers (id) on delete cascade,
  item_ids        uuid[] not null,
  token           text not null default replace(gen_random_uuid()::text, '-', ''),   -- /c/<token>
  status          text not null default 'sent' check (status in ('sent', 'viewed', 'confirmed', 'declined', 'cancelled')),
  via             text not null default 'whatsapp' check (via in ('whatsapp', 'email', 'phone', 'link')),
  message         text not null default '',
  reply_ref       text not null default '',
  reply_note      text not null default '',
  answered_by     text not null default '',
  sent_at         timestamptz not null default now(),
  answered_at     timestamptz,
  reminded_at     timestamptz
);
create unique index if not exists supplier_requests_token on travel.supplier_requests (token);
create index if not exists supplier_requests_supplier on travel.supplier_requests (supplier_id, sent_at desc);

create table if not exists travel.special_requests (
  id          uuid primary key default gen_random_uuid(),
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  customer_id uuid not null references travel.customers (id) on delete cascade,
  lead_id     uuid references travel.leads (id) on delete set null,
  booking_id  uuid references travel.bookings (id) on delete cascade,
  item_id     uuid references travel.booking_items (id) on delete set null,
  category    text not null default 'personal'
              check (category in ('honeymoon', 'anniversary', 'family', 'accessibility', 'dietary', 'medical', 'luxury', 'religious', 'business', 'personal')),
  request     text not null,
  budget      numeric(12,2),
  budget_currency text,
  -- new → asked (the supplier) → confirmed / declined → done (it happened)
  status      text not null default 'new' check (status in ('new', 'asked', 'confirmed', 'declined', 'done')),
  answer      text not null default '',
  told_customer boolean not null default false,
  created_by  text not null default 'agent' check (created_by in ('agent', 'staff', 'web')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists special_requests_agency on travel.special_requests (agency_id, status, created_at desc);

-- ---- money ------------------------------------------------------------------------------------------
create table if not exists travel.payments (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  booking_id    uuid references travel.bookings (id) on delete cascade,
  customer_id   uuid references travel.customers (id) on delete set null,
  supplier_id   uuid references travel.suppliers (id) on delete set null,
  -- in: from the customer · refund: back to the customer · out: to a supplier
  direction     text not null check (direction in ('in', 'refund', 'out')),
  kind          text not null default 'payment' check (kind in ('deposit', 'balance', 'payment', 'refund', 'supplier')),
  method        text not null check (method in ('cash', 'bank_transfer', 'instapay', 'wallet', 'card', 'paymob', 'cheque', 'other')),
  amount        numeric(12,2) not null check (amount > 0),
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  fx_rate       numeric(16,6) not null default 1 check (fx_rate > 0),   -- into the booking's currency
  amount_booking numeric(12,2) not null default 0,         -- the amount in the booking's currency
  -- to_check: the customer sent a transfer screenshot, a person compares it with the account
  status        text not null default 'received' check (status in ('link_sent', 'to_check', 'received', 'rejected', 'void')),
  reference     text not null default '',
  proof_file_id uuid,
  proof_reading jsonb,                                     -- what the AI read on the screenshot
  provider_ref  text,
  pay_url       text,
  note          text not null default '',
  recorded_by   uuid references travel.users (id) on delete set null,
  checked_by    uuid references travel.users (id) on delete set null,
  paid_at       timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index if not exists payments_agency on travel.payments (agency_id, paid_at desc);
create index if not exists payments_booking on travel.payments (booking_id);
create unique index if not exists payments_provider on travel.payments (agency_id, provider_ref) where provider_ref is not null;

create table if not exists travel.invoices (
  id          uuid primary key default gen_random_uuid(),
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  booking_id  uuid not null references travel.bookings (id) on delete cascade,
  number      text not null,
  token       text not null default replace(gen_random_uuid()::text, '-', ''),
  issued_on   date not null default current_date,
  due_on      date,
  currency    text not null,
  total       numeric(12,2) not null,
  lines       jsonb not null default '[]',
  bill_to     jsonb not null default '{}',
  status      text not null default 'issued' check (status in ('issued', 'void')),
  created_at  timestamptz not null default now(),
  unique (agency_id, number)
);

-- ---- files and documents --------------------------------------------------------------------------------
-- The bytes are encrypted by the dashboard (AES-256-GCM, FILE_KEY) before they get here, except public
-- photos of hotels and packages. A database backup alone does not open a passport.
create table if not exists travel.files (
  id          uuid primary key default gen_random_uuid(),
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  name        text not null default '',
  mime        text not null default 'application/octet-stream',
  size        int not null default 0,
  sha256      text not null default '',
  public      boolean not null default false,
  iv          bytea,
  tag         bytea,
  bytes       bytea,                                       -- null once purged
  delete_after date,
  created_at  timestamptz not null default now()
);
create index if not exists files_purge on travel.files (delete_after) where delete_after is not null and bytes is not null;
do $$ begin
  alter table travel.payments add constraint payments_proof foreign key (proof_file_id) references travel.files (id) on delete set null;
exception when duplicate_object then null; end $$;

-- who opened a private file, and when
create table if not exists travel.file_access (
  id        bigserial primary key,
  agency_id uuid not null references travel.agencies (id) on delete cascade,
  file_id   uuid not null references travel.files (id) on delete cascade,
  user_id   uuid references travel.users (id) on delete set null,
  at        timestamptz not null default now()
);

create table if not exists travel.documents (
  id           uuid primary key default gen_random_uuid(),
  agency_id    uuid not null references travel.agencies (id) on delete cascade,
  customer_id  uuid references travel.customers (id) on delete cascade,
  booking_id   uuid references travel.bookings (id) on delete set null,
  traveler_id  uuid references travel.booking_travelers (id) on delete set null,
  conversation_id uuid references travel.conversations (id) on delete set null,
  kind         text not null check (kind in ('passport', 'photo', 'national_id', 'visa', 'ticket', 'voucher', 'insurance', 'receipt',
                                             'birth_certificate', 'marriage_certificate', 'vaccination', 'permit', 'other')),
  direction    text not null default 'in' check (direction in ('in', 'out')),   -- in: from the customer · out: issued to them
  file_id      uuid references travel.files (id) on delete set null,
  -- received → verified by a person (or rejected, with the reason the customer hears)
  status       text not null default 'received' check (status in ('received', 'verified', 'rejected')),
  -- what the AI read: names, number, dates, nationality; check_digits: did the passport's own arithmetic agree
  extracted    jsonb not null default '{}',
  warnings     text[] not null default '{}',
  reject_reason text,
  shared       boolean not null default false,             -- issued documents the customer sees on the trip page
  checked_by   uuid references travel.users (id) on delete set null,
  checked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists documents_booking on travel.documents (booking_id);
create index if not exists documents_agency on travel.documents (agency_id, status, created_at desc);

-- What each traveler has to send, by kind of trip (and destination country, when it differs).
create table if not exists travel.doc_requirements (
  id          uuid primary key default gen_random_uuid(),
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  trip_type   text,                                        -- null: every trip
  country     text,                                        -- null: every country
  doc_kind    text not null,
  applies_to  text not null default 'all' check (applies_to in ('all', 'adults', 'children', 'women_under_45', 'lead')),
  note        text not null default '',                    -- "valid at least 6 months after the return date"
  days_before int not null default 21,                     -- needed this many days before travel
  source_url  text not null default '',                    -- where the rule comes from, and when somebody last checked it
  checked_on  date,
  active      boolean not null default true
);
create index if not exists doc_requirements_agency on travel.doc_requirements (agency_id) where active;

-- ---- groups: the rooming list and the bus -------------------------------------------------------------
create table if not exists travel.group_rooms (
  id           uuid primary key default gen_random_uuid(),
  agency_id    uuid not null references travel.agencies (id) on delete cascade,
  departure_id uuid not null references travel.departures (id) on delete cascade,
  city         text not null default 'makkah',             -- makkah, madinah, or the hotel's city
  room_no      text not null default '',
  beds         int not null check (beds between 1 and 8),
  who          text not null default 'family' check (who in ('men', 'women', 'family')),
  position     int not null default 0
);
create index if not exists group_rooms_departure on travel.group_rooms (departure_id, city, position);
create table if not exists travel.group_room_members (
  room_id     uuid not null references travel.group_rooms (id) on delete cascade,
  traveler_id uuid not null references travel.booking_travelers (id) on delete cascade,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  primary key (room_id, traveler_id)
);
create table if not exists travel.group_seats (
  departure_id uuid not null references travel.departures (id) on delete cascade,
  traveler_id  uuid not null references travel.booking_travelers (id) on delete cascade,
  agency_id    uuid not null references travel.agencies (id) on delete cascade,
  bus_no       int not null default 1,
  seat_no      int not null,
  primary key (departure_id, traveler_id),
  unique (departure_id, bus_no, seat_no)
);
alter table travel.departures add column if not exists leader_name  text not null default '';
alter table travel.departures add column if not exists leader_phone text not null default '';
alter table travel.departures add column if not exists bus_seats    int  not null default 49 check (bus_seats between 1 and 100);

-- ---- the agency's own system ------------------------------------------------------------------------------
create table if not exists travel.connectors (
  id             uuid primary key default gen_random_uuid(),
  agency_id      uuid not null references travel.agencies (id) on delete cascade,
  kind           text not null check (kind in ('odoo', 'rest', 'postgres', 'sheet', 'paymob')),
  name           text not null,
  -- odoo: url, db, username · rest: base_url, auth header name · postgres: (in the secret) · sheet: csv_url
  config         jsonb not null default '{}',
  -- encrypted by the dashboard (FILE_KEY): the API key, the password, the connection string
  secret         text not null default '',
  -- [{"entity": "hotels", "source": "product.template", "filter": [...], "fields": {"name": "name", "stars": "x_stars"}}]
  mapping        jsonb not null default '[]',
  direction      text not null default 'both' check (direction in ('in', 'out', 'both')),
  every_minutes  int not null default 60 check (every_minutes between 5 and 10080),
  active         boolean not null default false,
  last_run_at    timestamptz,
  last_push_at   timestamptz,                    -- bookings written back between two full rounds
  last_ok_at     timestamptz,
  last_error     text,
  created_at     timestamptz not null default now()
);
create index if not exists connectors_agency on travel.connectors (agency_id);

create table if not exists travel.sync_runs (
  id           bigserial primary key,
  agency_id    uuid not null references travel.agencies (id) on delete cascade,
  connector_id uuid references travel.connectors (id) on delete cascade,
  direction    text not null default 'in',
  entity       text not null default '',
  read         int not null default 0,
  created      int not null default 0,
  updated      int not null default 0,
  skipped      int not null default 0,
  errors       jsonb not null default '[]',
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index if not exists sync_runs_connector on travel.sync_runs (connector_id, id desc);

-- what goes back to their system: new customers, leads, booking requests, payments
create table if not exists travel.sync_queue (
  id           bigserial primary key,
  agency_id    uuid not null references travel.agencies (id) on delete cascade,
  connector_id uuid not null references travel.connectors (id) on delete cascade,
  entity       text not null check (entity in ('customer', 'lead', 'booking', 'payment')),
  entity_id    uuid not null,
  status       text not null default 'queued' check (status in ('queued', 'done', 'failed')),
  attempts     int not null default 0,
  error        text,
  created_at   timestamptz not null default now(),
  done_at      timestamptz
);
create unique index if not exists sync_queue_one on travel.sync_queue (connector_id, entity, entity_id) where status = 'queued';

-- ---- growth ------------------------------------------------------------------------------------------------
create table if not exists travel.campaigns (
  id            uuid primary key default gen_random_uuid(),
  agency_id     uuid not null references travel.agencies (id) on delete cascade,
  name          text not null,
  message       text not null,
  package_id    uuid references travel.packages (id) on delete set null,
  -- {"destination_id": …, "trip_type": …, "kind": …, "booked": true, "quiet_days": 30, "tags": […], "lang": "ar"}
  segment       jsonb not null default '{}',
  template_name text,                                      -- WhatsApp Cloud API: the approved template to use
  status        text not null default 'draft' check (status in ('draft', 'sending', 'sent', 'cancelled')),
  send_at       timestamptz,
  recipients    int not null default 0,
  user_id       uuid references travel.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);
create table if not exists travel.campaign_recipients (
  campaign_id uuid not null references travel.campaigns (id) on delete cascade,
  customer_id uuid not null references travel.customers (id) on delete cascade,
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  outbox_id   bigint references travel.outbox (id) on delete set null,
  replied_at  timestamptz,
  booked_id   uuid references travel.bookings (id) on delete set null,
  primary key (campaign_id, customer_id)
);

-- ---- AI: turns checked, copilot proposals --------------------------------------------------------------------
create table if not exists travel.agent_turns (
  id              bigserial primary key,
  agency_id       uuid not null references travel.agencies (id) on delete cascade,
  conversation_id uuid not null references travel.conversations (id) on delete cascade,
  message_id      bigint,
  tools           jsonb not null default '[]',             -- [{"name", "ms", "ok"}]
  rounds          int not null default 0,
  -- what Check Reply found: figures not on file, "confirmed" too early, a link that isn't ours
  violations      jsonb not null default '[]',
  repaired        boolean not null default false,
  error           text,
  ms              int,
  -- staff marked the answer: right, or what was wrong with it
  verdict         text check (verdict in ('good', 'wrong')),
  verdict_note    text,
  verdict_by      uuid references travel.users (id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists agent_turns_agency on travel.agent_turns (agency_id, created_at desc);

create table if not exists travel.copilot_actions (
  id          uuid primary key default gen_random_uuid(),
  agency_id   uuid not null references travel.agencies (id) on delete cascade,
  user_id     uuid not null references travel.users (id) on delete cascade,
  action      text not null,
  args        jsonb not null default '{}',
  preview     text not null default '',
  status      text not null default 'proposed' check (status in ('proposed', 'done', 'dismissed', 'failed')),
  result      jsonb,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);


-- ==== 004_pricing.sql ====
-- =====================================================================
-- Everwake Travel · 004 · small helpers, and the pricing engine
--
-- Every price a customer ever sees is worked out here, by arithmetic, from the
-- agency's own rates. The AI chooses what to price; it never gives a price.
--
--   price_stay      a hotel stay: each night from its own season, the party split into rooms,
--                   children by age, single and extra-adult rates, meal plan, minimum nights,
--                   release days, arrival days
--   price_service   a transfer (as many vehicles as needed), activity, meal, visa, insurance, extra
--   price_flight    one leg: adults, children 2–11, infants under 2
--   price_package   a ready trip: the sum of its parts, or a price per person by room sharing
--
-- Each answers the same shape ({"ok": true, "kind", "title", "cost", "price", "availability"…}) or
-- {"ok": false, "reason": "no_rate" | "too_many_people" | "min_nights" | …} — a reason, never a guess.
-- =====================================================================

-- ---- small helpers -------------------------------------------------------------------------------
create or replace function travel.today(p_agency uuid) returns date
language sql stable as $$ select (now() at time zone coalesce((select timezone from travel.agencies where id = p_agency), 'Africa/Cairo'))::date $$;

create or replace function travel.next_number(p_agency uuid, p_kind text) returns text
language plpgsql as $$
declare y int := extract(year from travel.today(p_agency)); k int;
begin
  insert into travel.counters (agency_id, kind, year, n) values (p_agency, p_kind, y, 1)
  on conflict (agency_id, kind, year) do update set n = travel.counters.n + 1 returning n into k;
  return p_kind || '-' || y || '-' || lpad(k::text, 4, '0');
end $$;

-- the live feed
create or replace function travel.log_event(p_agency uuid, p_kind text, p_actor text, p_summary text, p_ref jsonb default '{}', p_user uuid default null)
returns void language sql as $$
  insert into travel.events (agency_id, kind, actor, summary, user_id, customer_id, conversation_id, lead_id, quote_id, booking_id, data)
  values (p_agency, p_kind, p_actor, left(p_summary, 500), p_user,
          (p_ref ->> 'customer_id')::uuid, (p_ref ->> 'conversation_id')::uuid, (p_ref ->> 'lead_id')::uuid,
          (p_ref ->> 'quote_id')::uuid, (p_ref ->> 'booking_id')::uuid,
          nullif(p_ref - array['customer_id', 'conversation_id', 'lead_id', 'quote_id', 'booking_id'], '{}'))
$$;
create or replace function travel.notify_team(p_agency uuid, p_kind text, p_text text, p_link text default null, p_user uuid default null)
returns void language sql as $$
  insert into travel.notifications (agency_id, user_id, kind, text, link) values (p_agency, p_user, p_kind, left(p_text, 400), p_link)
$$;

-- who takes the next piece of work: the active member of these roles with the least open work
create or replace function travel.pick_assignee(p_agency uuid, p_roles text[]) returns uuid
language sql stable as $$
  select m.user_id from travel.agency_members m join travel.users u on u.id = m.user_id and u.active
   where m.agency_id = p_agency and m.active and m.takes_assignments and m.role = any (p_roles)
   order by (select count(*) from travel.tasks t where t.agency_id = p_agency and t.assignee_id = m.user_id and t.status = 'open')
          + (select count(*) from travel.leads l where l.agency_id = p_agency and l.assigned_to = m.user_id and l.stage not in ('won', 'lost')),
            m.created_at
   limit 1
$$;

create or replace function travel.add_task(p_agency uuid, p_kind text, p_title text, p_details text, p_ref jsonb default '{}',
                                           p_due timestamptz default null, p_priority text default 'normal', p_assignee uuid default null, p_by text default 'system')
returns bigint language plpgsql as $$
declare tid bigint; who uuid := p_assignee;
begin
  -- the same open task is not opened twice
  select id into tid from travel.tasks
   where agency_id = p_agency and status = 'open' and kind = p_kind and title = p_title
     and booking_id is not distinct from (p_ref ->> 'booking_id')::uuid
     and conversation_id is not distinct from (p_ref ->> 'conversation_id')::uuid limit 1;
  if tid is not null then return tid; end if;
  if who is null then
    who := travel.pick_assignee(p_agency, case when p_kind in ('verify_booking', 'supplier_confirmation', 'special_request', 'documents') then '{operations,sales,manager,owner}'::text[]
                                               when p_kind = 'payment_check' then '{finance,operations,manager,owner}'::text[]
                                               else '{sales,manager,owner}'::text[] end);
  end if;
  insert into travel.tasks (agency_id, kind, title, details, priority, assignee_id, due_at, created_by, customer_id, conversation_id, lead_id, booking_id, ref)
  values (p_agency, p_kind, left(p_title, 200), coalesce(p_details, ''), p_priority, who, p_due, p_by,
          (p_ref ->> 'customer_id')::uuid, (p_ref ->> 'conversation_id')::uuid, (p_ref ->> 'lead_id')::uuid, (p_ref ->> 'booking_id')::uuid, p_ref)
  returning id into tid;
  if who is not null then perform travel.notify_team(p_agency, 'task', p_title, '/tasks?id=' || tid, who); end if;
  return tid;
end $$;

-- ---- money ------------------------------------------------------------------------------------------
-- how many `p_to` one `p_from` is worth (null: the agency has no rate for one of them)
create or replace function travel.fx(p_agency uuid, p_from text, p_to text) returns numeric
language sql stable as $$
  select case when p_from = p_to then 1 else
    (select case when p_from = a.base_currency then 1 else (select rate from travel.fx_rates where agency_id = a.id and currency = p_from) end
          / case when p_to = a.base_currency then 1 else (select rate from travel.fx_rates where agency_id = a.id and currency = p_to) end
       from travel.agencies a where a.id = p_agency) end
$$;
-- prices are rounded up to the agency's step (1, 5, 10…)
create or replace function travel.round_price(p_agency uuid, p numeric) returns numeric
language sql stable as $$ select ceil(round(p, 4) / round_to) * round_to from travel.agencies where id = p_agency $$;

-- the most specific rule wins: product → supplier → destination → kind → every kind → the agency's default
create or replace function travel.markup_of(p_agency uuid, p_kind text, p_product uuid, p_supplier uuid, p_destination uuid, out pct numeric, out fixed numeric)
language sql stable as $$
  select coalesce(r.pct, a.default_markup_pct), coalesce(r.fixed, 0)
    from travel.agencies a
    left join lateral (
      select m.pct, m.fixed from travel.markup_rules m
       where m.agency_id = p_agency and m.active
         and (m.product_id is null or m.product_id = p_product) and (m.supplier_id is null or m.supplier_id = p_supplier)
         and (m.destination_id is null or m.destination_id = p_destination) and (m.kind is null or m.kind = p_kind)
       order by (m.product_id is not null) desc, (m.supplier_id is not null) desc, (m.destination_id is not null) desc, (m.kind is not null) desc
       limit 1) r on true
   where a.id = p_agency
$$;

-- what one child of this age costs: the band that covers the age, or null when none does (priced as an adult)
create or replace function travel.child_cost(p_policy jsonb, p_age int, p_adult numeric) returns numeric
language sql immutable as $$
  select case when b ? 'pct' then p_adult * (b ->> 'pct')::numeric / 100 else coalesce((b ->> 'cost')::numeric, 0) end
    from jsonb_array_elements(coalesce(p_policy, '[]')) b
   where p_age between coalesce((b ->> 'from')::int, 0) and coalesce((b ->> 'to')::int, 17)
   order by (b ->> 'from')::int limit 1
$$;

-- what one room costs for one night, for these people (net, in the rate's currency)
create or replace function travel.room_night_cost(r travel.rate_plans, p_adults int, p_ages int[]) returns numeric
language plpgsql immutable as $$
declare a int := p_adults; kids numeric := 0; k numeric; age int; per_adult numeric;
begin
  per_adult := case when r.basis = 'person_night' then r.cost else r.cost / r.base_occupancy end;
  foreach age in array coalesce(p_ages, '{}') loop
    k := travel.child_cost(r.child_policy, age, per_adult);
    if k is null then a := a + 1; else kids := kids + k; end if;
  end loop;
  if r.basis = 'person_night' then
    return case when a = 1 and r.single_cost is not null then r.single_cost else a * r.cost end + kids;
  end if;
  return case when a = 1 and r.single_cost is not null then r.single_cost
              else r.cost + greatest(0, a - r.base_occupancy) * r.extra_adult_cost end + kids;
end $$;

-- the party shared out over the rooms: [{"adults": 2, "ages": [6]}, …], or null when they do not fit.
-- 12 and older sleep as adults; under 2 (a cot) does not take a place.
create or replace function travel.split_party(p_adults int, p_ages int[], p_rooms int, p_max_adults int, p_max_children int, p_max_occupancy int) returns jsonb
language plpgsql immutable as $$
declare big int; kids int[]; rooms jsonb := '[]'; i int; best int; best_occ int; occ int; age int; ad int[]; ch jsonb[]; n int[]; kc int[];
begin
  big := p_adults + (select count(*) from unnest(coalesce(p_ages, '{}')) x where x >= 12);
  kids := array(select x from unnest(coalesce(p_ages, '{}')) x where x < 12 order by x desc);
  if p_rooms < 1 or big < p_rooms or p_adults < 1 then return null; end if;
  for i in 1..p_rooms loop
    ad[i] := big / p_rooms + case when i <= big % p_rooms then 1 else 0 end;
    if ad[i] > p_max_adults or ad[i] > p_max_occupancy then return null; end if;
    ch[i] := '[]'; n[i] := ad[i]; kc[i] := 0;
  end loop;
  foreach age in array kids loop
    best := null; best_occ := null;
    for i in 1..p_rooms loop
      occ := n[i] + case when age < 2 then 0 else 1 end;
      if occ <= p_max_occupancy and (age < 2 or kc[i] < p_max_children) and (best is null or n[i] < best_occ) then best := i; best_occ := n[i]; end if;
    end loop;
    if best is null then return null; end if;
    ch[best] := ch[best] || to_jsonb(age);
    if age >= 2 then n[best] := n[best] + 1; kc[best] := kc[best] + 1; end if;
  end loop;
  for i in 1..p_rooms loop rooms := rooms || jsonb_build_object('adults', ad[i], 'ages', ch[i]); end loop;
  return rooms;
end $$;

-- ---- is it there? -------------------------------------------------------------------------------------
-- available: enough rooms (or places) on file every day · on_request: ask the supplier · sold_out: closed
create or replace function travel.stock(p_product uuid, p_room uuid, p_from date, p_days int, p_qty int, out status text, out remaining int)
language plpgsql stable as $$
declare pr travel.products%rowtype; ag travel.agencies%rowtype; n int; closed int; low int; rel int; d0 date;
begin
  select * into pr from travel.products where id = p_product;
  select * into ag from travel.agencies where id = pr.agency_id;
  d0 := travel.today(pr.agency_id);
  select count(*), count(*) filter (where a.stop_sale), min(a.total - a.sold), count(*) filter (where a.release_days is not null and a.day - d0 < a.release_days)
    into n, closed, low, rel
    from travel.allotments a
   where a.product_id = p_product and a.room_type_id is not distinct from p_room and a.day >= p_from and a.day < p_from + greatest(p_days, 1);
  if closed > 0 then status := 'sold_out'; remaining := 0; return; end if;
  if n = 0 then status := case when coalesce(pr.free_sale, ag.free_sale_default) then 'available' else 'on_request' end; return; end if;
  remaining := low;
  status := case when n = greatest(p_days, 1) and low >= p_qty and rel = 0 then 'available' else 'on_request' end;
end $$;

-- a row that came from the agency's own system too long ago is quoted "to be confirmed"
create or replace function travel.is_stale(p_agency uuid, p_ext_source text, p_synced timestamptz) returns boolean
language sql stable as $$
  select p_ext_source is not null and (p_synced is null or p_synced < now() - make_interval(hours => (select stale_after_hours from travel.agencies where id = p_agency)))
$$;

-- ---- a hotel stay ----------------------------------------------------------------------------------------
create or replace function travel.price_stay(p_product uuid, p_room uuid, p_meal text, p_in date, p_nights int, p_adults int, p_ages int[],
                                             p_rooms int default null, p_currency text default null) returns jsonb
language plpgsql stable as $$
declare
  pr travel.products%rowtype; rt travel.room_types%rowtype; ag travel.agencies%rowtype; r travel.rate_plans%rowtype;
  split jsonb; n_rooms int; cur text; d date; d0 date; mk record; st record; one jsonb; best jsonb; m text;
  night_cost numeric; night_sell numeric; c numeric; rate_fx numeric; cost numeric := 0; price numeric := 0; src numeric := 0; src_cur text; mixed boolean := false;
  best_cost numeric; pick travel.rate_plans%rowtype; missing date[] := '{}'; nights jsonb := '[]'; names text[] := '{}'; incl text[] := '{}'; canc text[] := '{}';
  refundable boolean := true; stale boolean; short_by int; add_fixed boolean := false; nofx text;
begin
  select * into pr from travel.products where id = p_product and kind = 'hotel';
  if not found then return '{"ok": false, "reason": "no_such_hotel"}'; end if;
  select * into rt from travel.room_types where id = p_room and product_id = p_product;
  if not found then return '{"ok": false, "reason": "no_such_room"}'; end if;
  select * into ag from travel.agencies where id = pr.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency);
  d0 := travel.today(ag.id);
  if p_in is null or p_in < d0 then return '{"ok": false, "reason": "date_in_the_past"}'; end if;
  if coalesce(p_nights, 0) < 1 or p_nights > 120 then return '{"ok": false, "reason": "bad_nights"}'; end if;
  if coalesce(p_adults, 0) < 1 then return '{"ok": false, "reason": "no_adults"}'; end if;

  -- the meal plan was left open: the cheapest one on file for these dates
  if p_meal is null and exists (select 1 from travel.rate_plans x where x.product_id = p_product and x.room_type_id = p_room and x.active and x.meal_plan is not null) then
    for m in select distinct meal_plan from travel.rate_plans x where x.product_id = p_product and (x.room_type_id = p_room or x.room_type_id is null) and x.active and x.meal_plan is not null loop
      one := travel.price_stay(p_product, p_room, m, p_in, p_nights, p_adults, p_ages, p_rooms, p_currency);
      if best is null or (one ->> 'ok')::boolean and (not (best ->> 'ok')::boolean or (one ->> 'price')::numeric < (best ->> 'price')::numeric) then best := one; end if;
    end loop;
    return best;
  end if;

  -- rooms: as many as asked for, or the fewest the party fits in
  if p_rooms is not null then
    n_rooms := p_rooms; split := travel.split_party(p_adults, p_ages, p_rooms, rt.max_adults, rt.max_children, rt.max_occupancy);
  else
    for n_rooms in 1..least(p_adults, 60) loop
      split := travel.split_party(p_adults, p_ages, n_rooms, rt.max_adults, rt.max_children, rt.max_occupancy);
      exit when split is not null;
    end loop;
  end if;
  if split is null then
    return jsonb_build_object('ok', false, 'reason', 'too_many_people', 'max_adults', rt.max_adults, 'max_children', rt.max_children, 'max_occupancy', rt.max_occupancy, 'room', rt.name);
  end if;
  n_rooms := jsonb_array_length(split);
  select * into mk from travel.markup_of(ag.id, 'hotel', pr.id, pr.supplier_id, pr.destination_id);

  for d in select generate_series(p_in, p_in + p_nights - 1, interval '1 day')::date loop
    best_cost := null;
    for r in select * from travel.rate_plans x
              where x.product_id = p_product and (x.room_type_id = p_room or x.room_type_id is null) and x.active
                and x.meal_plan is not distinct from p_meal and x.basis in ('room_night', 'person_night') and d between x.valid_from and x.valid_to
                and p_nights >= x.min_nights and (x.max_nights is null or p_nights <= x.max_nights)
                and p_in - d0 >= x.release_days
                and (x.stay_days is null or extract(dow from p_in)::int = any (x.stay_days))
    loop
      rate_fx := travel.fx(ag.id, r.currency, cur);
      if rate_fx is null then nofx := r.currency; continue; end if;
      night_cost := 0;
      for one in select * from jsonb_array_elements(split) loop
        night_cost := night_cost + travel.room_night_cost(r, (one ->> 'adults')::int, array(select x::int from jsonb_array_elements_text(one -> 'ages') x));
      end loop;
      if best_cost is null or night_cost * rate_fx < best_cost * travel.fx(ag.id, pick.currency, cur) then best_cost := night_cost; pick := r; end if;
    end loop;
    if best_cost is null then missing := missing || d; continue; end if;
    rate_fx := travel.fx(ag.id, pick.currency, cur);
    night_sell := case when pick.sell is not null then n_rooms * pick.sell + (best_cost - n_rooms * pick.cost) * (1 + mk.pct / 100) else best_cost * (1 + mk.pct / 100) end;
    add_fixed := add_fixed or pick.sell is null;
    cost := cost + best_cost * rate_fx; price := price + night_sell * rate_fx;
    if src_cur is null then src_cur := pick.currency; elsif src_cur <> pick.currency then mixed := true; end if;
    src := src + best_cost;
    nights := nights || jsonb_build_object('day', d, 'rate', pick.name, 'rate_id', pick.id, 'cost', round(best_cost * rate_fx, 2), 'price', round(night_sell * rate_fx, 2));
    if pick.name <> '' and not pick.name = any (names) then names := names || pick.name; end if;
    if pick.includes <> '' and not pick.includes = any (incl) then incl := incl || pick.includes; end if;
    if pick.cancellation <> '' and not pick.cancellation = any (canc) then canc := canc || pick.cancellation; end if;
    refundable := refundable and pick.refundable;
    stale := coalesce(stale, false) or travel.is_stale(ag.id, pick.ext_source, pick.synced_at);
  end loop;

  if cardinality(missing) > 0 then
    -- why: a minimum stay, or simply no rate on file for those days
    select min(x.min_nights) into short_by from travel.rate_plans x
     where x.product_id = p_product and (x.room_type_id = p_room or x.room_type_id is null) and x.active and x.meal_plan is not distinct from p_meal
       and missing[1] between x.valid_from and x.valid_to and x.min_nights > p_nights;
    return jsonb_strip_nulls(jsonb_build_object('ok', false, 'reason', case when nofx is not null then 'no_exchange_rate' when short_by is not null then 'min_nights' else 'no_rate' end,
      'min_nights', short_by, 'currency', nofx, 'missing_from', missing[1], 'missing_nights', cardinality(missing)));
  end if;

  if add_fixed and mk.fixed > 0 then price := price + mk.fixed * travel.fx(ag.id, src_cur, cur); end if;
  select * into st from travel.stock(p_product, p_room, p_in, p_nights, n_rooms);
  price := travel.round_price(ag.id, price);
  return jsonb_build_object('ok', true, 'kind', 'hotel',
    'title', pr.name || ' — ' || rt.name, 'title_ar', coalesce(nullif(pr.name_ar, ''), pr.name) || ' — ' || coalesce(nullif(rt.name_ar, ''), rt.name),
    'details', array_to_string(incl, ' · '), 'product_id', pr.id, 'room_type_id', rt.id, 'supplier_id', pr.supplier_id,
    'start_date', p_in, 'end_date', p_in + p_nights, 'nights', p_nights, 'qty', n_rooms, 'meal_plan', p_meal,
    'currency', cur, 'cost', round(cost, 2), 'price', price, 'per_night', round(price / p_nights, 2),
    'source_currency', case when mixed then cur else src_cur end, 'source_cost', round(case when mixed then cost else src end, 2),
    'availability', st.status, 'left', st.remaining, 'stale', stale,
    'priced', jsonb_build_object('rooms', split, 'nights', nights, 'rates', to_jsonb(names), 'markup_pct', mk.pct, 'refundable', refundable, 'cancellation', to_jsonb(canc)));
end $$;

-- ---- a transfer, an activity, a meal, a visa, insurance, an extra -------------------------------------------
create or replace function travel.price_service(p_product uuid, p_date date, p_adults int, p_ages int[], p_qty int default null, p_days int default 1, p_currency text default null) returns jsonb
language plpgsql stable as $$
declare
  pr travel.products%rowtype; ag travel.agencies%rowtype; r travel.rate_plans%rowtype; pick travel.rate_plans%rowtype;
  cur text; d0 date; mk record; st record; c numeric; best numeric; sellv numeric; best_sell numeric; n int; best_n int := 1; f numeric; best_f numeric; age int; k numeric; a int; kids numeric; pax int; taken int; days int := greatest(coalesce(p_days, 1), 1);
  min_age int; nofx text;
begin
  select * into pr from travel.products where id = p_product and kind <> 'hotel';
  if not found then return '{"ok": false, "reason": "no_such_service"}'; end if;
  select * into ag from travel.agencies where id = pr.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency);
  d0 := travel.today(ag.id);
  if p_date is null or p_date < d0 then return '{"ok": false, "reason": "date_in_the_past"}'; end if;
  min_age := nullif(pr.attributes ->> 'min_age', '')::int;
  if min_age is not null and exists (select 1 from unnest(coalesce(p_ages, '{}')) x where x < min_age) then
    return jsonb_build_object('ok', false, 'reason', 'too_young', 'min_age', min_age);
  end if;
  pax := coalesce(p_adults, 1) + cardinality(coalesce(p_ages, '{}'));
  select * into mk from travel.markup_of(ag.id, pr.kind, pr.id, pr.supplier_id, pr.destination_id);
  for r in select * from travel.rate_plans x where x.product_id = p_product and x.active and x.basis not in ('room_night')
             and p_date between x.valid_from and x.valid_to and p_date - d0 >= x.release_days loop
    f := travel.fx(ag.id, r.currency, cur);
    if f is null then nofx := r.currency; continue; end if;
    n := 1;
    if r.basis in ('person', 'person_night') then
      a := coalesce(p_adults, 1); kids := 0;
      foreach age in array coalesce(p_ages, '{}') loop
        k := travel.child_cost(r.child_policy, age, r.cost);
        if k is null then a := a + 1; else kids := kids + k; end if;
      end loop;
      n := case when r.basis = 'person_night' then days else 1 end;
      c := (a * r.cost + kids) * n;
      sellv := case when r.sell is not null then (a * r.sell + kids * (1 + mk.pct / 100)) * n end;
      n := pax;
    elsif r.basis = 'vehicle' then
      -- as many vehicles as the people and their bags need (one bag each, infants none)
      n := greatest(coalesce(p_qty, 1),
                    ceil(pax / greatest(coalesce(nullif(pr.attributes ->> 'max_pax', '')::numeric, 4), 1))::int,
                    ceil((pax - (select count(*) from unnest(coalesce(p_ages, '{}')) x where x < 2))
                         / greatest(coalesce(nullif(pr.attributes ->> 'max_bags', '')::numeric, 1000), 1))::int);
      c := n * r.cost; sellv := n * r.sell;
    elsif r.basis = 'unit' then
      n := greatest(coalesce(p_qty, 1), 1); c := n * r.cost; sellv := n * r.sell;
    else
      c := r.cost; sellv := r.sell;
    end if;
    if best is null or c * f < best * best_f then best := c; best_f := f; best_n := n; best_sell := sellv; pick := r; end if;
  end loop;
  if best is null then return jsonb_strip_nulls(jsonb_build_object('ok', false, 'reason', case when nofx is not null then 'no_exchange_rate' else 'no_rate' end, 'currency', nofx)); end if;
  if best_sell is null then best_sell := best * (1 + mk.pct / 100) + mk.fixed; end if;
  taken := case when pick.basis in ('person', 'person_night') then pax else best_n end;
  select * into st from travel.stock(p_product, null, p_date, case when pick.basis = 'person_night' then days else 1 end, taken);
  return jsonb_build_object('ok', true, 'kind', pr.kind, 'title', pr.name, 'title_ar', coalesce(nullif(pr.name_ar, ''), pr.name),
    'details', pick.includes, 'product_id', pr.id, 'supplier_id', pr.supplier_id, 'start_date', p_date, 'end_date', p_date + case when pick.basis = 'person_night' then days else 0 end,
    'qty', best_n, 'currency', cur, 'cost', round(best * best_f, 2), 'price', travel.round_price(ag.id, best_sell * best_f),
    'source_currency', pick.currency, 'source_cost', round(best, 2),
    'availability', st.status, 'left', st.remaining, 'stale', travel.is_stale(ag.id, pick.ext_source, pick.synced_at),
    'priced', jsonb_build_object('basis', pick.basis, 'rate', pick.name, 'rate_id', pick.id, 'markup_pct', mk.pct, 'refundable', pick.refundable, 'cancellation', case when pick.cancellation = '' then '[]'::jsonb else jsonb_build_array(pick.cancellation) end));
end $$;

-- ---- a flight leg -------------------------------------------------------------------------------------------
create or replace function travel.price_flight(p_fare uuid, p_adults int, p_ages int[], p_currency text default null) returns jsonb
language plpgsql stable as $$
declare ff travel.flight_fares%rowtype; ag travel.agencies%rowtype; cur text; f numeric; mk record; a int; ch int; inf int; c numeric; s numeric; seats int; free int; tz text;
begin
  select * into ff from travel.flight_fares where id = p_fare and active;
  if not found then return '{"ok": false, "reason": "no_such_flight"}'; end if;
  if ff.depart_at < now() then return '{"ok": false, "reason": "date_in_the_past"}'; end if;
  select * into ag from travel.agencies where id = ff.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency); tz := ag.timezone;
  f := travel.fx(ag.id, ff.currency, cur);
  if f is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', ff.currency); end if;
  a := p_adults + (select count(*) from unnest(coalesce(p_ages, '{}')) x where x >= 12);
  ch := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x between 2 and 11);
  inf := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x < 2);
  if inf > a then return '{"ok": false, "reason": "one_infant_per_adult"}'; end if;
  select * into mk from travel.markup_of(ag.id, 'flight', null, ff.supplier_id, null);
  c := a * ff.adult_cost + ch * coalesce(ff.child_cost, ff.adult_cost) + inf * ff.infant_cost;
  s := a * coalesce(ff.adult_sell, ff.adult_cost * (1 + mk.pct / 100) + mk.fixed)
     + ch * coalesce(ff.child_sell, coalesce(ff.child_cost, ff.adult_cost) * (1 + mk.pct / 100) + mk.fixed)
     + inf * coalesce(ff.infant_sell, ff.infant_cost * (1 + mk.pct / 100));
  seats := a + ch; free := ff.seats_total - ff.seats_sold;
  return jsonb_build_object('ok', true, 'kind', 'flight',
    'title', trim(ff.airline || ' ' || ff.flight_no) || ' ' || ff.origin || ' → ' || ff.destination, 'title_ar', trim(ff.airline || ' ' || ff.flight_no) || ' ' || ff.origin || ' → ' || ff.destination,
    'details', concat_ws(' · ', to_char(ff.depart_at at time zone tz, 'YYYY-MM-DD HH24:MI') || ' → ' || to_char(ff.arrive_at at time zone tz, 'HH24:MI'),
                         case when ff.stops = 0 then 'direct' else ff.stops || ' stop' || case when ff.via <> '' then ' via ' || ff.via else '' end end, nullif(ff.baggage, '')),
    'fare_id', ff.id, 'supplier_id', ff.supplier_id, 'start_date', (ff.depart_at at time zone tz)::date, 'end_date', (ff.arrive_at at time zone tz)::date,
    'qty', a + ch + inf, 'currency', cur, 'cost', round(c * f, 2), 'price', travel.round_price(ag.id, s * f), 'source_currency', ff.currency, 'source_cost', round(c, 2),
    'availability', case when ff.seats_total = 0 then 'on_request' when free >= seats then 'available' when free <= 0 then 'sold_out' else 'on_request' end, 'left', case when ff.seats_total > 0 then free end,
    'stale', travel.is_stale(ag.id, ff.ext_source, ff.synced_at),
    'priced', jsonb_build_object('adults', a, 'children', ch, 'infants', inf, 'markup_pct', mk.pct, 'refundable', ff.refundable, 'cancellation', case when ff.fare_rules = '' then '[]'::jsonb else jsonb_build_array(ff.fare_rules) end,
                                 'depart_at', ff.depart_at, 'arrive_at', ff.arrive_at, 'stops', ff.stops, 'baggage', ff.baggage));
end $$;

-- ---- a ready trip ---------------------------------------------------------------------------------------------
-- {"ok", "mode", "items": [each priced], "total", "unpriced": [{"kind", "label", "reason"}]}
create or replace function travel.price_package(p_package uuid, p_start date, p_adults int, p_ages int[], p_rooms int default null,
                                                p_sharing text default null, p_departure uuid default null, p_origin text default null, p_currency text default null) returns jsonb
language plpgsql stable as $$
declare
  pk travel.packages%rowtype; dep travel.departures%rowtype; ag travel.agencies%rowtype; cur text; f numeric; mk record;
  prices jsonb; costs jsonb; share text; a int; ch int; inf int; s numeric; c numeric; pa numeric; free int; st text;
  comp travel.package_components%rowtype; it jsonb; items jsonb := '[]'; unpriced jsonb := '[]'; total numeric := 0; startd date := p_start; fare uuid; org text; dst text; dest_name text;
begin
  select * into pk from travel.packages where id = p_package and status <> 'archived';
  if not found then return '{"ok": false, "reason": "no_such_package"}'; end if;
  select * into ag from travel.agencies where id = pk.agency_id;
  cur := coalesce(nullif(p_currency, ''), ag.quote_currency);
  if p_departure is not null then
    select * into dep from travel.departures where id = p_departure and package_id = p_package;
    if not found then return '{"ok": false, "reason": "no_such_departure"}'; end if;
    startd := dep.start_date;
  end if;
  if startd is null or startd < travel.today(ag.id) then return '{"ok": false, "reason": "date_in_the_past"}'; end if;

  if pk.pricing_mode = 'per_person' then
    prices := pk.person_prices || coalesce(dep.person_prices, '{}'); costs := pk.person_costs;
    a := p_adults + (select count(*) from unnest(coalesce(p_ages, '{}')) x where x >= 12);
    ch := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x between 2 and 11);
    inf := (select count(*) from unnest(coalesce(p_ages, '{}')) x where x < 2);
    share := coalesce(nullif(p_sharing, ''), case ceil(a::numeric / greatest(coalesce(p_rooms, ceil(a / 4.0)::int), 1))::int when 1 then 'single' when 2 then 'double' when 3 then 'triple' else 'quad' end);
    if not prices ? share then
      return jsonb_build_object('ok', false, 'reason', 'no_price_for_sharing', 'sharing', share, 'on_file', (select jsonb_agg(k) from jsonb_object_keys(prices) k where k not in ('child', 'infant')));
    end if;
    f := travel.fx(ag.id, pk.currency, cur);
    if f is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', pk.currency); end if;
    select * into mk from travel.markup_of(ag.id, 'package', null, null, pk.destination_id);
    pa := (prices ->> share)::numeric;
    s := a * pa + ch * coalesce((prices ->> 'child')::numeric, pa) + inf * coalesce((prices ->> 'infant')::numeric, 0);
    -- a cost that is not on file is taken as the price without the usual markup
    c := a * coalesce((costs ->> share)::numeric, pa / (1 + mk.pct / 100)) + ch * coalesce((costs ->> 'child')::numeric, coalesce((prices ->> 'child')::numeric, pa) / (1 + mk.pct / 100))
       + inf * coalesce((costs ->> 'infant')::numeric, coalesce((prices ->> 'infant')::numeric, 0) / (1 + mk.pct / 100));
    free := dep.seats_total - dep.seats_sold;
    st := case when dep.id is null then 'on_request' when dep.status <> 'open' then 'sold_out' when free >= a + ch then 'available' when free <= 0 then 'sold_out' else 'on_request' end;
    it := jsonb_build_object('ok', true, 'kind', 'package', 'title', pk.name, 'title_ar', coalesce(nullif(pk.name_ar, ''), pk.name), 'details', share || ' room',
      'package_id', pk.id, 'departure_id', dep.id, 'start_date', startd, 'end_date', coalesce(dep.end_date, startd + pk.nights), 'nights', pk.nights, 'qty', a + ch + inf,
      'currency', cur, 'cost', round(c * f, 2), 'price', travel.round_price(ag.id, s * f), 'source_currency', pk.currency, 'source_cost', round(c, 2),
      'availability', st, 'left', case when dep.id is not null then greatest(free, 0) end, 'stale', travel.is_stale(ag.id, coalesce(dep.ext_source, pk.ext_source), coalesce(dep.synced_at, pk.synced_at)),
      'priced', jsonb_build_object('sharing', share, 'per_person', travel.round_price(ag.id, pa * f), 'adults', a, 'children', ch, 'infants', inf, 'refundable', true, 'cancellation', '[]'::jsonb));
    return jsonb_build_object('ok', true, 'mode', 'per_person', 'items', jsonb_build_array(it), 'total', it -> 'price', 'currency', cur, 'unpriced', '[]'::jsonb,
                              'start_date', startd, 'end_date', it -> 'end_date');
  end if;

  for comp in select * from travel.package_components where package_id = p_package order by position, id loop
    it := null;
    if comp.kind = 'hotel' and comp.product_id is not null and comp.room_type_id is not null then
      it := travel.price_stay(comp.product_id, comp.room_type_id, comp.meal_plan, startd + comp.day_offset, coalesce(comp.nights, pk.nights), p_adults, p_ages, p_rooms, cur);
    elsif comp.kind = 'flight' then
      -- the trip's own origin takes the place of the package's (Alexandria instead of Cairo), both ways
      org := case when p_origin is not null and comp.origin = (select x.origin from travel.package_components x where x.package_id = p_package and x.kind = 'flight' order by x.day_offset, x.position limit 1) then p_origin else comp.origin end;
      dst := case when p_origin is not null and comp.destination = (select x.origin from travel.package_components x where x.package_id = p_package and x.kind = 'flight' order by x.day_offset, x.position limit 1) then p_origin else comp.destination end;
      select ff.id into fare from travel.flight_fares ff
       where ff.agency_id = pk.agency_id and ff.active and ff.origin = org and ff.destination = dst
         and (ff.depart_at at time zone ag.timezone)::date = startd + comp.day_offset
         and (ff.seats_total = 0 or ff.seats_total - ff.seats_sold >= p_adults)
       order by ff.adult_cost * travel.fx(ag.id, ff.currency, cur), ff.stops limit 1;
      it := case when fare is null then '{"ok": false, "reason": "fare_on_request"}'::jsonb else travel.price_flight(fare, p_adults, p_ages, cur) end;
      comp.label := coalesce(nullif(comp.label, ''), org || ' → ' || dst);
    elsif comp.product_id is not null then
      it := travel.price_service(comp.product_id, startd + comp.day_offset, p_adults, p_ages, null, coalesce(comp.nights, 1), cur);
    end if;
    if it is null or not (it ->> 'ok')::boolean then
      unpriced := unpriced || jsonb_build_object('kind', comp.kind, 'label', coalesce(nullif(comp.label, ''), (select name from travel.products where id = comp.product_id), comp.kind),
                                                 'day', startd + comp.day_offset, 'optional', comp.optional, 'reason', coalesce(it ->> 'reason', 'nothing_chosen'));
      continue;
    end if;
    items := items || (it || jsonb_build_object('optional', comp.optional));
    if not comp.optional then total := total + (it ->> 'price')::numeric; end if;
  end loop;
  if jsonb_array_length(items) = 0 then return jsonb_build_object('ok', false, 'reason', 'nothing_priced', 'unpriced', unpriced); end if;
  return jsonb_build_object('ok', true, 'mode', 'components', 'items', items, 'total', total, 'currency', cur, 'unpriced', unpriced,
                            'start_date', startd, 'end_date', startd + pk.nights);
end $$;


-- ==== 005_search_quotes.sql ====
-- =====================================================================
-- Everwake Travel · 005 · finding trips, and offers with frozen prices
--
-- The agent and the staff search with the same functions. p_staff adds what only
-- the team may see (cost and margin); the agent never receives them.
-- =====================================================================

-- airports people name by city, in both languages (a shared list, not per agency)
create table if not exists travel.airports (
  code text primary key check (code ~ '^[A-Z]{3}$'), city text not null, city_ar text not null, country text not null, aliases text[] not null default '{}');
insert into travel.airports values
  ('CAI', 'Cairo', 'القاهرة', 'EG', '{}'), ('SPX', 'Giza (Sphinx)', 'الجيزة', 'EG', '{سفنكس}'), ('HBE', 'Alexandria', 'الإسكندرية', 'EG', '{برج العرب,اسكندرية}'), ('HRG', 'Hurghada', 'الغردقة', 'EG', '{}'),
  ('SSH', 'Sharm El Sheikh', 'شرم الشيخ', 'EG', '{sharm,شرم}'), ('LXR', 'Luxor', 'الأقصر', 'EG', '{}'), ('ASW', 'Aswan', 'أسوان', 'EG', '{}'), ('RMF', 'Marsa Alam', 'مرسى علم', 'EG', '{}'),
  ('IST', 'Istanbul', 'إسطنبول', 'TR', '{اسطنبول,استانبول}'), ('SAW', 'Istanbul Sabiha', 'إسطنبول صبيحة', 'TR', '{}'), ('AYT', 'Antalya', 'أنطاليا', 'TR', '{antalia}'), ('ADB', 'Izmir', 'إزمير', 'TR', '{}'), ('TZX', 'Trabzon', 'طرابزون', 'TR', '{}'), ('BJV', 'Bodrum', 'بودروم', 'TR', '{}'),
  ('JED', 'Jeddah', 'جدة', 'SA', '{}'), ('MED', 'Madinah', 'المدينة المنورة', 'SA', '{medina,المدينة}'), ('RUH', 'Riyadh', 'الرياض', 'SA', '{}'), ('DMM', 'Dammam', 'الدمام', 'SA', '{}'),
  ('DXB', 'Dubai', 'دبي', 'AE', '{}'), ('AUH', 'Abu Dhabi', 'أبوظبي', 'AE', '{ابو ظبي}'), ('SHJ', 'Sharjah', 'الشارقة', 'AE', '{}'), ('DOH', 'Doha', 'الدوحة', 'QA', '{}'), ('KWI', 'Kuwait', 'الكويت', 'KW', '{}'), ('BAH', 'Manama', 'المنامة', 'BH', '{البحرين}'), ('MCT', 'Muscat', 'مسقط', 'OM', '{}'),
  ('AMM', 'Amman', 'عمان', 'JO', '{}'), ('BEY', 'Beirut', 'بيروت', 'LB', '{}'), ('TUN', 'Tunis', 'تونس', 'TN', '{}'), ('CMN', 'Casablanca', 'الدار البيضاء', 'MA', '{كازابلانكا}'), ('RAK', 'Marrakech', 'مراكش', 'MA', '{}'),
  ('MLE', 'Malé', 'ماليه', 'MV', '{male,maldives,المالديف}'), ('SEZ', 'Mahé', 'ماهي', 'SC', '{seychelles,سيشل}'), ('ZNZ', 'Zanzibar', 'زنجبار', 'TZ', '{}'), ('MRU', 'Mauritius', 'موريشيوس', 'MU', '{}'), ('CMB', 'Colombo', 'كولومبو', 'LK', '{سريلانكا}'),
  ('BKK', 'Bangkok', 'بانكوك', 'TH', '{}'), ('HKT', 'Phuket', 'بوكيت', 'TH', '{}'), ('KUL', 'Kuala Lumpur', 'كوالالمبور', 'MY', '{}'), ('DPS', 'Bali', 'بالي', 'ID', '{}'), ('SIN', 'Singapore', 'سنغافورة', 'SG', '{}'),
  ('LHR', 'London', 'لندن', 'GB', '{}'), ('CDG', 'Paris', 'باريس', 'FR', '{}'), ('FCO', 'Rome', 'روما', 'IT', '{}'), ('MXP', 'Milan', 'ميلانو', 'IT', '{}'), ('BCN', 'Barcelona', 'برشلونة', 'ES', '{}'), ('MAD', 'Madrid', 'مدريد', 'ES', '{}'), ('ATH', 'Athens', 'أثينا', 'GR', '{}'),
  ('ZRH', 'Zurich', 'زيورخ', 'CH', '{زيورخ}'), ('GVA', 'Geneva', 'جنيف', 'CH', '{}'), ('VIE', 'Vienna', 'فيينا', 'AT', '{}'), ('PRG', 'Prague', 'براغ', 'CZ', '{}'), ('BUD', 'Budapest', 'بودابست', 'HU', '{}'), ('AMS', 'Amsterdam', 'أمستردام', 'NL', '{}'), ('FRA', 'Frankfurt', 'فرانكفورت', 'DE', '{}'), ('MUC', 'Munich', 'ميونخ', 'DE', '{}'),
  ('TBS', 'Tbilisi', 'تبليسي', 'GE', '{جورجيا}'), ('GYD', 'Baku', 'باكو', 'AZ', '{أذربيجان}'), ('LCA', 'Larnaca', 'لارنكا', 'CY', '{قبرص}'), ('SJJ', 'Sarajevo', 'سراييفو', 'BA', '{البوسنة}'), ('SVO', 'Moscow', 'موسكو', 'RU', '{}')
on conflict (code) do nothing;

-- a place as people write it → the agency's destination (exact spellings first, then part of a name)
create or replace function travel.find_destination(p_agency uuid, p_text text) returns uuid
language sql stable as $$
  with t as (select travel.norm(p_text) as q), d as (
    select x.id, x.kind, array(select travel.norm(n) from unnest(array[x.name, x.name_ar, x.country] || x.aliases) n where travel.norm(n) <> '') as names
      from travel.destinations x where x.agency_id = p_agency and x.active)
  select d.id from d, t where t.q <> '' and (t.q = any (d.names) or exists (select 1 from unnest(d.names) n where length(n) > 2 and (' ' || t.q || ' ' like '% ' || n || ' %' or ' ' || n || ' ' like '% ' || t.q || ' %'
                                             or ' ' || t.q || ' ' like '% ' || regexp_replace(n, '^ال', '') || ' %')))
   order by (t.q = any (d.names)) desc, case d.kind when 'city' then 0 when 'island' then 1 when 'resort_area' then 2 when 'region' then 3 else 4 end,
            (select max(length(n)) from unnest(d.names) n where ' ' || t.q || ' ' like '% ' || n || ' %') desc nulls last limit 1
$$;
-- a destination with everything inside it (Turkey → Istanbul, Antalya…)
create or replace function travel.within_destination(p_id uuid) returns uuid[]
language sql stable as $$
  with recursive t as (select id from travel.destinations where id = p_id union select d.id from travel.destinations d join t on d.parent_id = t.id) select array_agg(id) from t
$$;
-- "Cairo", "القاهرة", "CAI" or one of the agency's destinations → airport codes
create or replace function travel.find_airports(p_agency uuid, p_text text) returns text[]
language plpgsql stable as $$
declare q text := travel.norm(p_text); c text[]; d uuid;
begin
  if q = '' then return '{}'; end if;
  if upper(btrim(p_text)) ~ '^[A-Z]{3}$' then return array[upper(btrim(p_text))]; end if;
  d := travel.find_destination(p_agency, p_text);
  if d is not null then
    select array_agg(distinct code) into c from travel.destinations x, unnest(x.airport_codes) code where x.id = any (travel.within_destination(d));
    if cardinality(c) > 0 then return c; end if;
  end if;
  select array_agg(code) into c from travel.airports a
   where exists (select 1 from unnest(array[a.city, a.city_ar] || a.aliases) n where travel.norm(n) = q or ' ' || q || ' ' like '% ' || travel.norm(n) || ' %');
  return coalesce(c, '{}');
end $$;

-- ---- reading a request the way the AI and the forms send it --------------------------------------------
create or replace function travel.ints(p jsonb) returns int[] language sql immutable as $$
  select coalesce(array_agg(x::int), '{}') from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]' end) x where x ~ '^\d{1,3}$' $$;
create or replace function travel.texts(p jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]' end) x where btrim(x) <> '' $$;
-- numbers and dates as people (and their spreadsheets) write them: ٤٠٠٠, 1,650, 05/03/2027 is the 5th of March
create or replace function travel.latin_digits(p text) returns text language sql immutable as $$ select translate(p, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٫', '01234567890123456789.') $$;
create or replace function travel.as_date(p text) returns date language plpgsql immutable as $$
declare t text := btrim(travel.latin_digits(p)); m text[];
begin
  m := regexp_match(t, '^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})');
  if m is not null then return make_date(m[3]::int, m[2]::int, m[1]::int); end if;
  -- only a full date: '2027-03-05', with or without a time. "today" or "5" is not one
  if t !~ '^\d{4}-\d{1,2}-\d{1,2}' then return null; end if;
  return substring(t from '^\d{4}-\d{1,2}-\d{1,2}')::date;
exception when others then return null; end $$;
create or replace function travel.as_num(p text) returns numeric language sql immutable as $$
  select case when t ~ '^-?\d+(\.\d+)?$' then t::numeric end from (select translate(travel.latin_digits(p), ',٬ ', '') as t) x $$;

-- does a product have what they asked for? (private_beach, pool, wheelchair, near_haram, halal…)
create or replace function travel.has_feature(p travel.products, p_feature text) returns boolean
language sql immutable as $$
  select case f
    when 'private_beach' then p.attributes ->> 'beach' = 'private'
    when 'beach' then coalesce(p.attributes ->> 'beach', 'none') <> 'none'
    when 'near_haram' then coalesce(nullif(p.attributes ->> 'distance_to_haram_m', '')::numeric, 1e9) <= 500
    when 'wheelchair' then p.attributes ->> 'accessible' = 'true'
    when 'accessible' then p.attributes ->> 'accessible' = 'true'
    when 'kids' then p.attributes ->> 'family_friendly' = 'true'
    when 'family' then p.attributes ->> 'family_friendly' = 'true'
    when 'honeymoon' then p.attributes ->> 'romantic' = 'true' or 'honeymoon' = any (p.tags)
    when 'halal' then p.attributes ->> 'halal_food' = 'true' or p.attributes -> 'dietary' ->> 'halal' = 'true'
    else p.attributes ->> f = 'true' or p.attributes -> 'dietary' ->> f = 'true' or f = any (p.tags)
      or exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(p.attributes -> 'facilities') = 'array' then p.attributes -> 'facilities' else '[]' end) x where travel.norm(x) like '%' || travel.norm(replace(f, '_', ' ')) || '%')
      or travel.norm(p.description || ' ' || p.description_ar) like '%' || travel.norm(replace(f, '_', ' ')) || '%'
  end from (select replace(lower(btrim(p_feature)), ' ', '_') as f) x
$$;

-- what the agent may see of a priced line: no cost, no markup
create or replace function travel.public_item(p jsonb) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls((p - array['ok', 'cost', 'source_cost', 'source_currency', 'supplier_id', 'priced', 'stale'])
    || jsonb_build_object('refundable', p -> 'priced' -> 'refundable', 'cancellation', nullif(p -> 'priced' -> 'cancellation', '[]'), 'rooms', p -> 'priced' -> 'rooms', 'per_person', p -> 'priced' -> 'per_person',
                          'to_confirm', case when p ->> 'availability' <> 'available' or (p ->> 'stale')::boolean then true end)) $$;

-- ---- hotels ------------------------------------------------------------------------------------------------
-- {destination, check_in, nights, adults, child_ages, rooms, meal_plan, max_total, max_per_night, currency, min_stars, features, name, limit}
create or replace function travel.search_hotels(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare
  dest uuid; ids uuid[]; d_in date := travel.as_date(a ->> 'check_in'); n int := (travel.as_num(a ->> 'nights'))::int; ad int := coalesce((travel.as_num(a ->> 'adults'))::int, 2);
  ages int[] := travel.ints(a -> 'child_ages'); rms int := (travel.as_num(a ->> 'rooms'))::int; meal text := upper(nullif(btrim(a ->> 'meal_plan'), '')); cur text; feats text[] := travel.texts(a -> 'features');
  max_total numeric := travel.as_num(a ->> 'max_total'); max_night numeric := travel.as_num(a ->> 'max_per_night'); lim int := least(coalesce((travel.as_num(a ->> 'limit'))::int, 5), 25);
  h travel.products%rowtype; rt travel.room_types%rowtype; m text; o jsonb; opts jsonb; found jsonb := '[]'; reasons jsonb := '{}'; met text[]; unmet text[]; total int := 0; budget numeric; best numeric;
begin
  if nullif(btrim(a ->> 'destination'), '') is not null then
    dest := travel.find_destination(p_agency, a ->> 'destination');
    if dest is null then
      return jsonb_build_object('ok', false, 'reason', 'destination_not_sold', 'we_sell', (select jsonb_agg(name order by name) from travel.destinations where agency_id = p_agency and active and kind <> 'country'));
    end if;
    ids := travel.within_destination(dest);
  end if;
  if d_in is null or n is null then return '{"ok": false, "reason": "need_dates", "needed": ["check_in", "nights"]}'; end if;
  cur := coalesce(nullif(upper(a ->> 'currency'), ''), (select quote_currency from travel.agencies where id = p_agency));
  budget := coalesce(max_total, max_night * n);
  for h in select * from travel.products p where p.agency_id = p_agency and p.kind = 'hotel' and p.active and (ids is null or p.destination_id = any (ids))
             and coalesce(nullif(p.attributes ->> 'stars', '')::numeric, 0) >= coalesce(travel.as_num(a ->> 'min_stars'), 0)
             and (nullif(btrim(a ->> 'name'), '') is null or travel.norm(p.name || ' ' || p.name_ar) like '%' || travel.norm(a ->> 'name') || '%')
             -- an adults-only hotel is never offered to a family with children
             and not (coalesce(p.attributes ->> 'adults_only', '') = 'true' and exists (select 1 from unnest(ages) x where x < 16)) loop
    total := total + 1; opts := '[]'; best := null;
    for rt in select * from travel.room_types where product_id = h.id and active loop
      for m in select distinct x.meal_plan from travel.rate_plans x where x.product_id = h.id and (x.room_type_id = rt.id or x.room_type_id is null) and x.active and (meal is null or x.meal_plan = meal) loop
        o := travel.price_stay(h.id, rt.id, m, d_in, n, ad, ages, rms, cur);
        if not (o ->> 'ok')::boolean then
          reasons := reasons || jsonb_build_object(o ->> 'reason', coalesce((reasons ->> (o ->> 'reason'))::int, 0) + 1); continue;
        end if;
        if o ->> 'availability' = 'sold_out' then reasons := reasons || jsonb_build_object('sold_out', coalesce((reasons ->> 'sold_out')::int, 0) + 1); continue; end if;
        opts := opts || jsonb_build_array(case when p_staff then o else travel.public_item(o) end || jsonb_build_object('room', rt.name, 'view', nullif(rt.view, ''), 'beds', nullif(rt.beds, '')));
        best := least(best, (o ->> 'price')::numeric);
      end loop;
    end loop;
    if best is null then continue; end if;
    select coalesce(array_agg(f) filter (where travel.has_feature(h, f)), '{}'), coalesce(array_agg(f) filter (where not travel.has_feature(h, f)), '{}') into met, unmet from unnest(feats) f;
    found := found || jsonb_build_object(
      'product_id', h.id, 'hotel', h.name, 'hotel_ar', nullif(h.name_ar, ''), 'place', (select name from travel.destinations where id = h.destination_id), 'stars', h.attributes -> 'stars',
      'about', left(h.description, 300), 'beach', h.attributes -> 'beach', 'distance_to_haram_m', h.attributes -> 'distance_to_haram_m', 'photos', cardinality(h.images),
      'has', to_jsonb(met), 'not_on_file', to_jsonb(unmet), 'from', best, 'within_budget', case when budget is not null then best <= budget end,
      -- the best few: inside the budget first, the cheapest, then something better
      'options', (select jsonb_agg(x order by (x ->> 'price')::numeric) from (select x from jsonb_array_elements(opts) x
                   order by (budget is null or (x ->> 'price')::numeric <= budget) desc, (x ->> 'availability' = 'available') desc, (x ->> 'price')::numeric limit case when p_staff then 12 else 3 end) y));
  end loop;
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'currency', cur, 'check_in', d_in, 'nights', n, 'adults', ad, 'child_ages', to_jsonb(ages), 'hotels_on_file', total,
    'hotels', coalesce((select jsonb_agg(jsonb_strip_nulls(x)) from (select x from jsonb_array_elements(found) x
                 order by coalesce((x ->> 'within_budget')::boolean, true) desc, jsonb_array_length(x -> 'not_on_file'), (x ->> 'from')::numeric limit lim) y), '[]'),
    'why_others_not', nullif(reasons, '{}'),
    'cheapest', case when budget is not null then (select min((x ->> 'from')::numeric) from jsonb_array_elements(found) x) end));
end $$;

-- ---- flights -----------------------------------------------------------------------------------------------
-- {origin, destination, date, return_date, flex_days, max_stops, cabin, adults, child_ages, currency, sort}
create or replace function travel.search_flights(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare o text[] := travel.find_airports(p_agency, a ->> 'origin'); d text[] := travel.find_airports(p_agency, a ->> 'destination'); cur text; tz text;
        leg text; dt date; legs jsonb := '{}'; list jsonb; flex int := least(coalesce((travel.as_num(a ->> 'flex_days'))::int, 0), 14); near jsonb;
begin
  if cardinality(o) = 0 then return jsonb_build_object('ok', false, 'reason', 'unknown_airport', 'which', 'origin'); end if;
  if cardinality(d) = 0 then return jsonb_build_object('ok', false, 'reason', 'unknown_airport', 'which', 'destination'); end if;
  select coalesce(nullif(upper(a ->> 'currency'), ''), quote_currency), timezone into cur, tz from travel.agencies where id = p_agency;
  if travel.as_date(a ->> 'date') is null then return '{"ok": false, "reason": "need_dates", "needed": ["date"]}'; end if;
  foreach leg in array '{outbound,return}'::text[] loop
    dt := travel.as_date(case leg when 'outbound' then a ->> 'date' else a ->> 'return_date' end);
    continue when dt is null;
    select coalesce(jsonb_agg(x order by (x ->> 'availability' = 'available') desc, case when a ->> 'sort' = 'fastest' then (x ->> 'minutes')::numeric else (x ->> 'price')::numeric end), '[]') into list from (
      select (case when p_staff then p else travel.public_item(p) end) || jsonb_build_object('airline', ff.airline, 'flight', ff.flight_no, 'from', ff.origin, 'to', ff.destination,
               'departs', to_char(ff.depart_at at time zone tz, 'YYYY-MM-DD HH24:MI'), 'arrives', to_char(ff.arrive_at at time zone tz, 'YYYY-MM-DD HH24:MI'),
               'minutes', (extract(epoch from ff.arrive_at - ff.depart_at) / 60)::int, 'stops', ff.stops, 'baggage', nullif(ff.baggage, ''), 'cabin', ff.cabin) as x
        from travel.flight_fares ff, lateral travel.price_flight(ff.id, coalesce((travel.as_num(a ->> 'adults'))::int, 1), travel.ints(a -> 'child_ages'), cur) p
       where ff.agency_id = p_agency and ff.active and ff.depart_at > now()
         and ff.origin = any (case leg when 'outbound' then o else d end) and ff.destination = any (case leg when 'outbound' then d else o end)
         and (ff.depart_at at time zone tz)::date between dt - flex and dt + flex
         and ff.stops <= coalesce((travel.as_num(a ->> 'max_stops'))::int, 3) and (nullif(a ->> 'cabin', '') is null or ff.cabin = a ->> 'cabin')
         and (p ->> 'ok')::boolean and p ->> 'availability' <> 'sold_out'
       limit 8) y;
    legs := legs || jsonb_build_object(leg, list);
    -- nothing that day: the nearest days we do hold
    if jsonb_array_length(list) = 0 then
      select jsonb_agg(day order by abs(day - dt)) into near from (select distinct (ff.depart_at at time zone tz)::date as day from travel.flight_fares ff
        where ff.agency_id = p_agency and ff.active and ff.depart_at > now() and ff.origin = any (case leg when 'outbound' then o else d end) and ff.destination = any (case leg when 'outbound' then d else o end)
          and abs((ff.depart_at at time zone tz)::date - dt) <= 10 limit 6) z;
      legs := legs || jsonb_build_object(leg || '_nothing_on_file', jsonb_build_object('say', 'fare on request', 'days_we_have', coalesce(near, '[]')));
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'currency', cur) || legs;
end $$;

-- ---- ready trips ----------------------------------------------------------------------------------------------
-- {destination, type, start_date, month ("2026-12"), nights, adults, child_ages, rooms, sharing, origin, max_total, currency, text, limit}
create or replace function travel.search_packages(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare
  dest uuid; ids uuid[]; pk travel.packages%rowtype; dp travel.departures%rowtype; sd date := travel.as_date(a ->> 'start_date'); m1 date := travel.as_date(nullif(a ->> 'month', '') || '-01');
  ad int := coalesce((travel.as_num(a ->> 'adults'))::int, 2); ages int[] := travel.ints(a -> 'child_ages'); rms int := (travel.as_num(a ->> 'rooms'))::int; cur text; budget numeric := travel.as_num(a ->> 'max_total');
  pr jsonb; opts jsonb; found jsonb := '[]'; lim int := least(coalesce((travel.as_num(a ->> 'limit'))::int, 5), 30); d1 date; d2 date;
begin
  if nullif(btrim(a ->> 'destination'), '') is not null then dest := travel.find_destination(p_agency, a ->> 'destination'); ids := travel.within_destination(dest); end if;
  if dest is null and nullif(btrim(a ->> 'destination'), '') is not null and nullif(a ->> 'type', '') is null then
    return jsonb_build_object('ok', false, 'reason', 'destination_not_sold', 'we_sell', (select jsonb_agg(name order by name) from travel.destinations where agency_id = p_agency and active and kind <> 'country'));
  end if;
  cur := coalesce(nullif(upper(a ->> 'currency'), ''), (select quote_currency from travel.agencies where id = p_agency));
  d1 := greatest(coalesce(sd - 10, m1, travel.today(p_agency)), travel.today(p_agency)); d2 := coalesce(sd + 10, (m1 + interval '1 month')::date - 1, travel.today(p_agency) + 180);
  for pk in select * from travel.packages p where p.agency_id = p_agency and p.status = 'published'
              and (ids is null or p.destination_id = any (ids) or exists (select 1 from travel.package_components c join travel.products x on x.id = c.product_id where c.package_id = p.id and x.destination_id = any (ids)))
              and (nullif(a ->> 'type', '') is null or p.type = a ->> 'type' or a ->> 'type' = any (p.tags))
              and (nullif(btrim(a ->> 'text'), '') is null or travel.norm(p.name || ' ' || p.name_ar || ' ' || p.summary || ' ' || p.tags::text) like '%' || travel.norm(a ->> 'text') || '%')
              order by abs(p.nights - coalesce((travel.as_num(a ->> 'nights'))::int, p.nights)), p.created_at loop
    opts := '[]';
    if exists (select 1 from travel.departures where package_id = pk.id) then
      for dp in select * from travel.departures where package_id = pk.id and status = 'open' and start_date between d1 and d2 order by case when sd is null then 0 else abs(start_date - sd) end, start_date limit 4 loop
        pr := travel.price_package(pk.id, null, ad, ages, rms, a ->> 'sharing', dp.id, nullif(a ->> 'origin', ''), cur);
        if (pr ->> 'ok')::boolean and pr -> 'items' -> 0 ->> 'availability' <> 'sold_out' then
          opts := opts || jsonb_strip_nulls(jsonb_build_object('departure_id', dp.id, 'start_date', dp.start_date, 'end_date', pr -> 'end_date', 'total', pr -> 'total', 'places_left', greatest(dp.seats_total - dp.seats_sold, 0),
                    'sharing', pr -> 'items' -> 0 -> 'priced' -> 'sharing', 'per_person', pr -> 'items' -> 0 -> 'priced' -> 'per_person', 'to_confirm', case when pr -> 'items' -> 0 ->> 'availability' <> 'available' then true end,
                    'cost', case when p_staff then pr -> 'items' -> 0 -> 'cost' end));
        elsif not (pr ->> 'ok')::boolean then opts := opts || jsonb_build_object('departure_id', dp.id, 'start_date', dp.start_date, 'not_priced', pr - 'ok'); end if;
      end loop;
      continue when jsonb_array_length(opts) = 0;
    elsif sd is not null then
      pr := travel.price_package(pk.id, sd, ad, ages, rms, a ->> 'sharing', null, nullif(a ->> 'origin', ''), cur);
      if (pr ->> 'ok')::boolean then
        opts := opts || jsonb_strip_nulls(jsonb_build_object('start_date', sd, 'end_date', pr -> 'end_date', 'total', pr -> 'total',
                  'includes', (select jsonb_agg(x ->> 'title') from jsonb_array_elements(pr -> 'items') x where not coalesce((x ->> 'optional')::boolean, false)),
                  'extras', (select jsonb_agg(jsonb_build_object('title', x ->> 'title', 'price', x -> 'price')) from jsonb_array_elements(pr -> 'items') x where (x ->> 'optional')::boolean),
                  'on_request', (select jsonb_agg(x ->> 'label') from jsonb_array_elements(pr -> 'unpriced') x where not coalesce((x ->> 'optional')::boolean, false)),
                  'to_confirm', case when exists (select 1 from jsonb_array_elements(pr -> 'items') x where x ->> 'availability' <> 'available') then true end,
                  'cost', case when p_staff then (select sum((x ->> 'cost')::numeric) from jsonb_array_elements(pr -> 'items') x where not coalesce((x ->> 'optional')::boolean, false)) end));
      end if;
    end if;
    found := found || jsonb_strip_nulls(jsonb_build_object('package_id', pk.id, 'package', pk.name, 'package_ar', nullif(pk.name_ar, ''), 'type', pk.type, 'place', (select name from travel.destinations where id = pk.destination_id),
      'nights', pk.nights, 'summary', left(coalesce(nullif(pk.summary, ''), pk.summary_ar), 300), 'highlights', case when cardinality(pk.highlights) > 0 then to_jsonb(pk.highlights[1:6]) end,
      'inclusions', case when cardinality(pk.inclusions) > 0 then to_jsonb(pk.inclusions) end, 'exclusions', case when cardinality(pk.exclusions) > 0 then to_jsonb(pk.exclusions) end,
      'hotels', case when pk.religious <> '{}' then pk.religious -> 'hotels' end, 'photos', cardinality(pk.images), 'options', opts,
      'within_budget', case when budget is not null and jsonb_array_length(opts) > 0 then (select min((x ->> 'total')::numeric) from jsonb_array_elements(opts) x) <= budget end));
  end loop;
  return jsonb_build_object('ok', true, 'currency', cur, 'adults', ad, 'child_ages', to_jsonb(ages),
    'packages', coalesce((select jsonb_agg(x) from (select x from jsonb_array_elements(found) with ordinality t(x, n) order by coalesce((x ->> 'within_budget')::boolean, true) desc, n limit lim) y), '[]'));
end $$;

-- ---- transfers, activities, meals, visas, insurance, extras -------------------------------------------------------
-- {kind, destination, date, adults, child_ages, qty, days, features, text, currency, limit}
create or replace function travel.search_services(p_agency uuid, a jsonb, p_staff boolean default false) returns jsonb
language plpgsql stable as $$
declare dest uuid; ids uuid[]; pr travel.products%rowtype; it jsonb; found jsonb := '[]'; feats text[] := travel.texts(a -> 'features'); unmet text[]; day date := travel.as_date(a ->> 'date'); cur text;
begin
  if nullif(btrim(a ->> 'destination'), '') is not null then dest := travel.find_destination(p_agency, a ->> 'destination'); ids := travel.within_destination(dest); end if;
  cur := coalesce(nullif(upper(a ->> 'currency'), ''), (select quote_currency from travel.agencies where id = p_agency));
  for pr in select * from travel.products p where p.agency_id = p_agency and p.active and p.kind <> 'hotel' and (nullif(a ->> 'kind', '') is null or p.kind = a ->> 'kind')
              and (ids is null or p.destination_id is null or p.destination_id = any (ids)
                   or p.kind = 'visa' and p.attributes ->> 'country' = (select country from travel.destinations where id = dest))
              and (dest is not null or nullif(btrim(a ->> 'destination'), '') is null or p.destination_id is null)
              and (nullif(btrim(a ->> 'text'), '') is null or travel.norm(p.name || ' ' || p.name_ar || ' ' || p.description || ' ' || p.tags::text || ' ' || p.attributes::text) like '%' || travel.norm(a ->> 'text') || '%')
              order by (p.destination_id is null), p.name loop
    it := travel.price_service(pr.id, coalesce(day, travel.today(p_agency) + 30), coalesce((travel.as_num(a ->> 'adults'))::int, 2), travel.ints(a -> 'child_ages'), (travel.as_num(a ->> 'qty'))::int, coalesce((travel.as_num(a ->> 'days'))::int, 1), cur);
    select coalesce(array_agg(f), '{}') into unmet from unnest(feats) f where not travel.has_feature(pr, f);
    found := found || jsonb_strip_nulls(jsonb_build_object('product_id', pr.id, 'kind', pr.kind, 'name', pr.name, 'name_ar', nullif(pr.name_ar, ''), 'about', nullif(left(pr.description, 220), ''),
      'details', nullif(pr.attributes, '{}'), 'not_on_file', nullif(to_jsonb(unmet), '[]'), 'photos', nullif(cardinality(pr.images), 0), 'policy', nullif(left(pr.policies, 200), ''))
      || case when (it ->> 'ok')::boolean then (case when p_staff then it else travel.public_item(it) end) - array['title', 'title_ar', 'kind', 'product_id', 'details', 'start_date', 'end_date'] else jsonb_build_object('no_price', it ->> 'reason') end);
  end loop;
  return jsonb_build_object('ok', true, 'currency', cur, 'priced_for', coalesce(day, travel.today(p_agency) + 30), 'date_given', day is not null,
    'services', coalesce((select jsonb_agg(x) from (select x from jsonb_array_elements(found) x order by coalesce(jsonb_array_length(x -> 'not_on_file'), 0), (x ? 'no_price'), (x ->> 'price')::numeric limit least(coalesce((travel.as_num(a ->> 'limit'))::int, 8), 40)) y), '[]'));
end $$;

-- policies, FAQs, visa notes: words first, then anything that contains one of them
create or replace function travel.search_knowledge(p_agency uuid, p_query text, p_limit int default 4) returns jsonb
language sql stable as $$
  with w as (select array_agg(x) as words from regexp_split_to_table(travel.norm(p_query), ' ') x where length(x) > 1),
  q as (select to_tsquery('simple', string_agg(quote_literal(case when x ~ '^ال.{3,}' then substr(x, 3) else x end) || ':*' || ' | ' || quote_literal(x) || ':*', ' | ')) as tq from w, unnest(w.words) x)
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'kind', kind, 'text', left(body, 1500), 'updated', updated_at::date) order by rk desc), '[]') from (
    select k.*, ts_rank(k.tsv, q.tq) + (select count(*) from w, unnest(w.words) x where travel.norm(k.title || ' ' || k.body) like '%' || case when x ~ '^ال.{3,}' then substr(x, 3) else x end || '%') as rk
      from travel.knowledge_entries k, q
     where k.agency_id = p_agency and k.active and (k.tsv @@ q.tq or exists (select 1 from w, unnest(w.words) x where length(x) > 3 and travel.norm(k.title || ' ' || k.body) like '%' || case when x ~ '^ال.{3,}' then substr(x, 3) else x end || '%'))
     order by rk desc limit p_limit) s
$$;

-- =====================================================================
-- Quotes
-- =====================================================================
-- one line of an offer, priced now. {"kind", …the ids and dates}; staff may add a line of their own (kind custom)
create or replace function travel.price_spec(p_agency uuid, s jsonb, p_adults int, p_ages int[], p_rooms int, p_currency text) returns jsonb
language plpgsql stable as $$
declare r jsonb; k text := s ->> 'kind'; ok boolean;
begin
  -- the ids must be this agency's own
  if s ->> 'product_id' is not null then select exists (select 1 from travel.products where id = (s ->> 'product_id')::uuid and agency_id = p_agency and active) into ok;
  elsif s ->> 'fare_id' is not null then select exists (select 1 from travel.flight_fares where id = (s ->> 'fare_id')::uuid and agency_id = p_agency) into ok;
  elsif s ->> 'package_id' is not null then select exists (select 1 from travel.packages where id = (s ->> 'package_id')::uuid and agency_id = p_agency) into ok;
  else ok := k = 'custom'; end if;
  if not coalesce(ok, false) then return '{"ok": false, "reason": "not_in_catalog"}'; end if;
  if k = 'hotel' then
    r := travel.price_stay((s ->> 'product_id')::uuid, (s ->> 'room_type_id')::uuid, s ->> 'meal_plan', travel.as_date(coalesce(s ->> 'check_in', s ->> 'start_date')), (s ->> 'nights')::int,
                           coalesce((s ->> 'adults')::int, p_adults), case when s ? 'child_ages' then travel.ints(s -> 'child_ages') else p_ages end, coalesce((s ->> 'rooms')::int, p_rooms), p_currency);
  elsif k = 'flight' then
    r := travel.price_flight((s ->> 'fare_id')::uuid, p_adults, p_ages, p_currency);
  elsif k = 'package' then
    return travel.price_package((s ->> 'package_id')::uuid, travel.as_date(s ->> 'start_date'), p_adults, p_ages, p_rooms, s ->> 'sharing', (s ->> 'departure_id')::uuid, s ->> 'origin', p_currency);
  elsif k = 'custom' then
    r := jsonb_build_object('ok', true, 'kind', 'custom', 'title', s ->> 'title', 'details', coalesce(s ->> 'details', ''), 'start_date', travel.as_date(s ->> 'start_date'), 'end_date', travel.as_date(s ->> 'end_date'), 'qty', 1,
      'cost', coalesce((s ->> 'cost')::numeric, 0), 'price', (s ->> 'price')::numeric, 'source_currency', p_currency, 'source_cost', coalesce((s ->> 'cost')::numeric, 0), 'supplier_id', s -> 'supplier_id', 'availability', 'on_request', 'stale', false, 'priced', '{}'::jsonb);
  else
    r := travel.price_service((s ->> 'product_id')::uuid, travel.as_date(coalesce(s ->> 'date', s ->> 'start_date')), p_adults, p_ages, (s ->> 'qty')::int, coalesce((s ->> 'days')::int, 1), p_currency);
  end if;
  if not (r ->> 'ok')::boolean then return r; end if;
  return jsonb_build_object('ok', true, 'items', jsonb_build_array(r || jsonb_build_object('optional', coalesce((s ->> 'optional')::boolean, false))), 'unpriced', '[]'::jsonb);
end $$;

create or replace function travel.deposit_of(p_agency uuid, p_total numeric) returns numeric
language sql stable as $$ select least(p_total, travel.round_price(p_agency, p_total * deposit_pct / 100)) from travel.agencies where id = p_agency $$;

-- An offer. {customer_id, conversation_id, lead_id, title, lang, currency, start_date, adults, child_ages, rooms, items: [specs], note, itinerary, replaces}
-- Everything is priced again here and frozen. Nothing is made when a line cannot be priced: the problems come back instead.
create or replace function travel.create_quote(p_agency uuid, p jsonb, p_by text default 'staff', p_user uuid default null) returns jsonb
language plpgsql as $$
declare
  ag travel.agencies%rowtype; q travel.quotes%rowtype; old travel.quotes%rowtype; cu travel.customers%rowtype; pk travel.packages%rowtype;
  s jsonb; r jsonb; it jsonb; items jsonb := '[]'; bad jsonb := '[]'; missing jsonb := '[]'; i int := 0; pos int := 0; cur text; ad int; ages int[]; rms int; tot numeric := 0; cst numeric := 0; conf boolean := false; d1 date; d2 date; num text; ver int := 1; pkid uuid; depid uuid; fxr jsonb;
begin
  select * into ag from travel.agencies where id = p_agency;
  select * into cu from travel.customers where id = (p ->> 'customer_id')::uuid and agency_id = p_agency;
  if not found then return '{"ok": false, "reason": "no_customer"}'; end if;
  cur := coalesce(nullif(upper(p ->> 'currency'), ''), ag.quote_currency);
  if travel.fx(p_agency, cur, ag.base_currency) is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', cur); end if;
  ad := coalesce((p ->> 'adults')::int, 2); ages := travel.ints(p -> 'child_ages'); rms := (p ->> 'rooms')::int;
  if jsonb_typeof(p -> 'items') is distinct from 'array' or jsonb_array_length(p -> 'items') = 0 then return '{"ok": false, "reason": "nothing_in_it"}'; end if;
  for s in select * from jsonb_array_elements(p -> 'items') loop
    i := i + 1;
    if s ->> 'kind' = 'custom' and p_by <> 'staff' then bad := bad || jsonb_build_object('item', i, 'reason', 'not_in_catalog'); continue; end if;
    r := travel.price_spec(p_agency, s, ad, ages, rms, cur);
    if not (r ->> 'ok')::boolean then bad := bad || (jsonb_build_object('item', i, 'kind', s ->> 'kind', 'ref', s -> 'ref') || (r - 'ok')); continue; end if;
    for it in select * from jsonb_array_elements(r -> 'items') loop
      if it ->> 'availability' = 'sold_out' then bad := bad || jsonb_build_object('item', i, 'ref', s -> 'ref', 'title', it ->> 'title', 'reason', 'sold_out'); end if;
      items := items || jsonb_build_array(it);
    end loop;
    missing := missing || (r -> 'unpriced');
    if s ->> 'kind' = 'package' then pkid := (s ->> 'package_id')::uuid; depid := (s ->> 'departure_id')::uuid; end if;
  end loop;
  if jsonb_array_length(bad) > 0 then return jsonb_build_object('ok', false, 'reason', 'cannot_price', 'problems', bad); end if;
  for it in select * from jsonb_array_elements(items) loop
    if not coalesce((it ->> 'optional')::boolean, false) then
      tot := tot + (it ->> 'price')::numeric; cst := cst + (it ->> 'cost')::numeric;
      conf := conf or it ->> 'availability' <> 'available' or coalesce((it ->> 'stale')::boolean, false);
    end if;
    d1 := least(d1, travel.as_date(it ->> 'start_date')); d2 := greatest(d2, travel.as_date(it ->> 'end_date'));
  end loop;
  conf := conf or jsonb_array_length(missing) > 0;
  if pkid is not null then select * into pk from travel.packages where id = pkid; end if;
  -- a change to an earlier offer keeps its number and becomes its next version
  if p ->> 'replaces' is not null then
    select * into old from travel.quotes where id = (p ->> 'replaces')::uuid and agency_id = p_agency and customer_id = cu.id;
    if found and old.status <> 'accepted' then num := old.number; select max(version) + 1 into ver from travel.quotes where agency_id = p_agency and number = num; end if;
  end if;
  num := coalesce(num, travel.next_number(p_agency, 'Q'));
  select coalesce(jsonb_object_agg(currency, rate), '{}') || jsonb_build_object(ag.base_currency, 1) into fxr from travel.fx_rates where agency_id = p_agency;
  tot := travel.round_price(p_agency, tot);
  insert into travel.quotes (agency_id, number, version, root_id, customer_id, conversation_id, lead_id, package_id, departure_id, title, lang, start_date, end_date, adults, child_ages, rooms, currency, fx,
                             cost, list_price, total, deposit, to_confirm, itinerary, inclusions, exclusions, note, valid_until, created_by, user_id)
  values (p_agency, num, ver, coalesce(old.root_id, old.id), cu.id, (p ->> 'conversation_id')::uuid, (p ->> 'lead_id')::uuid, pkid, depid,
          coalesce(nullif(btrim(p ->> 'title'), ''), case when cu.lang = 'ar' then nullif(pk.name_ar, '') end, pk.name, items -> 0 ->> 'title'), coalesce(nullif(p ->> 'lang', ''), cu.lang), coalesce(d1, travel.as_date(p ->> 'start_date')), coalesce(d2, d1), ad, ages,
          coalesce(rms, (select max((x ->> 'qty')::int) from jsonb_array_elements(items) x where x ->> 'kind' = 'hotel'), 1), cur, fxr, cst, tot, tot, travel.deposit_of(p_agency, tot), conf,
          case when jsonb_typeof(p -> 'itinerary') = 'array' then p -> 'itinerary' else coalesce(pk.itinerary, '[]') end, coalesce(pk.inclusions, '{}'), coalesce(pk.exclusions, '{}'), coalesce(p ->> 'note', ''),
          -- never valid past the day before travel
          least(now() + make_interval(hours => ag.quote_valid_hours), greatest(coalesce(d1, current_date + 365)::timestamptz, now() + interval '1 hour')), p_by, p_user)
  returning * into q;
  for it in select * from jsonb_array_elements(items) loop
    insert into travel.quote_items (agency_id, quote_id, position, kind, title, title_ar, details, product_id, room_type_id, fare_id, package_id, departure_id, supplier_id, start_date, end_date, nights, qty, meal_plan, cost, price,
                                    source_currency, source_cost, availability, optional, priced)
    values (p_agency, q.id, pos, it ->> 'kind', it ->> 'title', coalesce(it ->> 'title_ar', ''), coalesce(it ->> 'details', ''), (it ->> 'product_id')::uuid, (it ->> 'room_type_id')::uuid, (it ->> 'fare_id')::uuid,
            (it ->> 'package_id')::uuid, (it ->> 'departure_id')::uuid, (it ->> 'supplier_id')::uuid, travel.as_date(it ->> 'start_date'), travel.as_date(it ->> 'end_date'), (it ->> 'nights')::int, coalesce((it ->> 'qty')::int, 1), it ->> 'meal_plan',
            (it ->> 'cost')::numeric, (it ->> 'price')::numeric, it ->> 'source_currency', (it ->> 'source_cost')::numeric, it ->> 'availability', coalesce((it ->> 'optional')::boolean, false),
            (it -> 'priced') || case when (it ->> 'stale')::boolean then '{"stale": true}'::jsonb else '{}'::jsonb end);
    pos := pos + 1;
  end loop;
  if old.id is not null and num = old.number then update travel.quotes set status = 'replaced' where agency_id = p_agency and number = num and id <> q.id and status in ('draft', 'sent', 'viewed', 'expired'); end if;
  if q.lead_id is not null then update travel.leads set stage = 'options', updated_at = now() where id = q.lead_id and stage in ('new', 'collecting'); end if;
  perform travel.log_event(p_agency, 'quote_created', case when p_by = 'agent' then 'agent' else 'staff' end, q.number || case when q.version > 1 then ' v' || q.version else '' end || ' · ' || q.title || ' · ' || q.total || ' ' || q.currency,
    jsonb_build_object('customer_id', cu.id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number, 'total', q.total, 'currency', q.currency), p_user);
  return jsonb_build_object('ok', true, 'quote_id', q.id, 'number', q.number, 'version', q.version, 'token', q.token, 'total', q.total, 'currency', q.currency, 'to_confirm', q.to_confirm, 'not_priced', missing);
end $$;

-- marked as sent: by the agent's own message, or by staff
create or replace function travel.quote_sent(p_quote uuid, p_actor text default 'staff', p_user uuid default null) returns void
language plpgsql as $$
declare q travel.quotes%rowtype;
begin
  update travel.quotes set status = 'sent', sent_at = now() where id = p_quote and status = 'draft' returning * into q;
  if not found then return; end if;
  update travel.leads set stage = 'quoted', updated_at = now() where id = q.lead_id and stage in ('new', 'collecting', 'options');
  perform travel.log_event(q.agency_id, 'quote_sent', p_actor, q.number || ' · ' || q.title, jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number, 'total', q.total, 'currency', q.currency), p_user);
end $$;

-- A lower price. The agent never decides: it says what the customer asked for, and this answers what can be done.
-- Never below the minimum margin nor past the largest discount; the first time only half of the room there is.
-- Staff (p_user) go straight to the price they type; under the minimum margin only an owner or a manager may (p_override).
create or replace function travel.ask_discount(p_quote uuid, p_asked numeric, p_reason text default '', p_user uuid default null, p_override boolean default false) returns jsonb
language plpgsql as $$
declare q travel.quotes%rowtype; ag travel.agencies%rowtype; lowest numeric; target numeric; given numeric; before int; out_ text;
begin
  select * into q from travel.quotes where id = p_quote for update;
  if not found then return '{"ok": false, "reason": "no_such_quote"}'; end if;
  if q.status not in ('draft', 'sent', 'viewed') then return jsonb_build_object('ok', false, 'reason', 'quote_is_' || q.status); end if;
  if q.valid_until < now() then return '{"ok": false, "reason": "quote_expired"}'; end if;
  select * into ag from travel.agencies where id = q.agency_id;
  lowest := least(q.total, ceil(greatest(q.cost / (1 - ag.min_margin_pct / 100), q.list_price * (1 - ag.max_discount_pct / 100)) / ag.round_to) * ag.round_to);
  if p_user is not null then
    if p_asked is null or p_asked <= 0 or p_asked > q.list_price then return '{"ok": false, "reason": "bad_price"}'; end if;
    if p_asked < lowest and not p_override then
      return jsonb_build_object('ok', false, 'reason', 'below_minimum_margin', 'lowest', lowest, 'currency', q.currency);
    end if;
    target := p_asked; out_ := 'approved';
  else
    select count(*) into before from travel.discount_log where quote_id = q.id and by_user is null and outcome in ('granted', 'partial');
    -- a price above the current one is no request at all
    if p_asked is not null and p_asked >= q.total then return jsonb_build_object('ok', false, 'reason', 'already_at_or_below', 'total', q.total, 'currency', q.currency); end if;
    target := case when before = 0 then ceil((q.total - (q.total - lowest) / 2) / ag.round_to) * ag.round_to else lowest end;
    if p_asked is not null and p_asked >= target then target := p_asked; end if;
    out_ := case when target >= q.total then 'refused' when p_asked is null or target <= p_asked then 'granted' else 'partial' end;
  end if;
  given := q.total - target;
  insert into travel.discount_log (agency_id, quote_id, asked_total, granted_pct, granted, reason, outcome, by_user)
  values (q.agency_id, q.id, p_asked, case when q.list_price > 0 then round(greatest(given, 0) / q.list_price * 100, 2) else 0 end, greatest(given, 0), left(coalesce(p_reason, ''), 300), out_, p_user);
  update travel.leads set stage = 'negotiating', updated_at = now() where id = q.lead_id and stage in ('options', 'quoted');
  if out_ = 'refused' then
    return jsonb_build_object('ok', false, 'reason', 'no_more_room', 'total', q.total, 'currency', q.currency, 'instead', 'offer a cheaper room, fewer nights, another date or fewer extras (search again)');
  end if;
  update travel.quotes set total = target, discount = list_price - target, deposit = travel.deposit_of(agency_id, target) where id = q.id;
  perform travel.log_event(q.agency_id, 'discount', case when p_user is null then 'agent' else 'staff' end, q.number || ' · ' || q.total || ' → ' || target || ' ' || q.currency,
    jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number, 'from', q.total, 'to', target, 'currency', q.currency), p_user);
  return jsonb_build_object('ok', true, 'outcome', out_, 'was', q.total, 'new_total', target, 'currency', q.currency, 'deposit', travel.deposit_of(q.agency_id, target), 'last_price', target <= lowest);
end $$;

-- what the customer sees on /q/<token>: no costs, no margins
create or replace function travel.quote_view(p_token text, p_count boolean default false) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare q travel.quotes%rowtype; ag travel.agencies%rowtype; bk record;
begin
  select * into q from travel.quotes where token = p_token;
  if not found then return null; end if;
  select * into ag from travel.agencies where id = q.agency_id;
  if q.status in ('sent', 'viewed', 'draft') and q.valid_until < now() then update travel.quotes set status = 'expired' where id = q.id returning * into q; end if;
  if p_count and q.status in ('draft', 'sent', 'viewed') then
    if q.viewed_at is null then
      perform travel.log_event(q.agency_id, 'quote_viewed', 'customer', q.number || ' · ' || q.title, jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number));
    end if;
    update travel.quotes set status = case when status = 'sent' then 'viewed' else status end, viewed_at = coalesce(viewed_at, now()), views = views + 1 where id = q.id returning * into q;
  end if;
  select number, token, status into bk from travel.bookings where quote_id = q.id and status <> 'cancelled';
  return jsonb_build_object('number', q.number, 'version', q.version, 'title', q.title, 'status', q.status, 'lang', q.lang, 'start_date', q.start_date, 'end_date', q.end_date, 'adults', q.adults, 'child_ages', to_jsonb(q.child_ages), 'rooms', q.rooms,
    'currency', q.currency, 'list_price', q.list_price, 'discount', q.discount, 'total', q.total, 'deposit', q.deposit, 'to_confirm', q.to_confirm, 'itinerary', q.itinerary, 'inclusions', to_jsonb(q.inclusions), 'exclusions', to_jsonb(q.exclusions),
    'note', q.note, 'valid_until', q.valid_until, 'customer', (select name from travel.customers where id = q.customer_id), 'booking', case when bk.number is not null then jsonb_build_object('number', bk.number, 'token', bk.token, 'status', bk.status) end,
    'newer', (select x.token from travel.quotes x where x.agency_id = q.agency_id and x.number = q.number and x.version > q.version and x.status in ('sent', 'viewed') order by x.version desc limit 1),
    'timezone', ag.timezone, 'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'profile', ag.profile - array['bank', 'instapay']),
    'items', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'title_ar', nullif(i.title_ar, ''), 'details', nullif(i.details, ''), 'start_date', i.start_date, 'end_date', i.end_date, 'nights', i.nights, 'qty', i.qty, 'meal_plan', i.meal_plan,
                'price', i.price, 'optional', i.optional, 'to_confirm', i.availability <> 'available', 'cancellation', nullif(i.priced -> 'cancellation', '[]'),
                'images', (select to_jsonb(coalesce(nullif(rt.images, '{}'), p.images)) from travel.products p left join travel.room_types rt on rt.id = i.room_type_id where p.id = i.product_id),
                'about', (select nullif(case when q.lang = 'ar' then coalesce(nullif(p.description_ar, ''), p.description) else p.description end, '') from travel.products p where p.id = i.product_id),
                'stars', (select p.attributes -> 'stars' from travel.products p where p.id = i.product_id))) order by i.position), '[]') from travel.quote_items i where i.quote_id = q.id),
    'images', (select to_jsonb(images) from travel.packages where id = q.package_id));
end $$;

create or replace function travel.decline_quote(p_token text, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare q travel.quotes%rowtype;
begin
  update travel.quotes set status = 'declined', decided_at = now(), decline_reason = left(p_reason, 500) where token = p_token and status in ('draft', 'sent', 'viewed') returning * into q;
  if not found then return '{"ok": false}'; end if;
  perform travel.log_event(q.agency_id, 'quote_declined', 'customer', q.number || case when p_reason <> '' then ' · ' || p_reason else '' end, jsonb_build_object('customer_id', q.customer_id, 'quote_id', q.id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'number', q.number));
  perform travel.add_task(q.agency_id, 'follow_up', 'Offer declined: ' || q.number, p_reason, jsonb_build_object('customer_id', q.customer_id, 'lead_id', q.lead_id, 'conversation_id', q.conversation_id, 'quote_id', q.id), now() + interval '1 day');
  return '{"ok": true}';
end $$;


-- ==== 006_bookings.sql ====
-- =====================================================================
-- Everwake Travel · 006 · from "yes" to "welcome home"
--
-- The rule that matters most: accepting an offer is not a confirmed trip.
-- A booking becomes "confirmed" only in booking_refresh(), and only when every
-- service has its supplier's confirmation and the money the agency asks for is in.
-- Nothing else, and nobody's wording, can set it.
-- =====================================================================

-- ---- words sent automatically (each agency can change them: Settings → Messages) -------------------------
create table if not exists travel.default_templates (key text not null, lang text not null check (lang in ('ar', 'en')), body text not null, primary key (key, lang));
insert into travel.default_templates values
 ('booking_received', 'ar', E'استلمنا طلب الحجز رقم {number} ({title}).\nبنراجع التوافر النهائي مع الموردين، وهنبلغ حضرتك بالتأكيد على هنا.\nتفاصيل الرحلة: {link}'),
 ('booking_received', 'en', E'We have received your booking request {number} ({title}).\nWe are checking final availability with our suppliers and will confirm here.\nTrip details: {link}'),
 ('awaiting_payment', 'ar', E'الخدمات في الحجز {number} متاحة ومؤكدة من الموردين.\nلتثبيت الحجز مطلوب {amount}.\nطرق الدفع وتفاصيل الرحلة: {link}'),
 ('awaiting_payment', 'en', E'Our suppliers have confirmed the services in booking {number}.\nTo secure it, {amount} is due.\nHow to pay, and your trip details: {link}'),
 ('payment_received', 'ar', E'استلمنا {amount} للحجز {number}. المتبقي: {balance}.'),
 ('payment_received', 'en', E'We have received {amount} for booking {number}. Remaining: {balance}.'),
 ('payment_rejected', 'ar', E'راجعنا التحويل المرسل للحجز {number} ولم يظهر في حسابنا ({reason}). ممكن التأكد من البيانات وإرسال صورة أوضح؟'),
 ('payment_rejected', 'en', E'We checked the transfer sent for booking {number} and could not match it ({reason}). Could you check the details and send a clearer picture?'),
 ('booking_confirmed', 'ar', E'تم تأكيد حجز حضرتك رقم {number}: {title}.\nكل تفاصيل الرحلة والمستندات في الصفحة دي: {link}'),
 ('booking_confirmed', 'en', E'Your booking {number} is confirmed: {title}.\nAll your trip details and documents are here: {link}'),
 ('booking_cancelled', 'ar', E'تم إلغاء الحجز رقم {number}. لو في أي استفسار فريقنا موجود.'),
 ('booking_cancelled', 'en', E'Booking {number} has been cancelled. Our team is here if you have any questions.'),
 ('documents_issued', 'ar', E'مستندات رحلة {title} جاهزة للتحميل: {link}'),
 ('documents_issued', 'en', E'The documents for {title} are ready to download: {link}'),
 ('documents_needed', 'ar', E'لاستكمال الحجز {number} ناقصنا:\n{missing}\nممكن إرسالها هنا على المحادثة، أو من الرابط ده: {link}'),
 ('documents_needed', 'en', E'To complete booking {number} we still need:\n{missing}\nYou can send them in this chat, or here: {link}'),
 ('document_rejected', 'ar', E'محتاجين صورة تانية من {document} ({reason}). ممكن إرسالها هنا؟'),
 ('document_rejected', 'en', E'We need another copy of the {document} ({reason}). Could you send it here?'),
 ('special_confirmed', 'ar', E'أكدنا الطلب الخاص بالحجز: {request}.{answer}'),
 ('special_confirmed', 'en', E'Your special request is confirmed: {request}.{answer}'),
 ('special_declined', 'ar', E'للأسف المورد اعتذر عن الطلب: {request}.{answer} ممكن نشوف بديل مناسب.'),
 ('special_declined', 'en', E'Unfortunately the supplier cannot arrange: {request}.{answer} We can look for an alternative.'),
 ('follow_up_1', 'ar', E'أهلاً {name}، حبيت أتابع مع حضرتك بخصوص {title}. هل في أي تفاصيل نراجعها، أو نشوف اختيارات تانية تناسب الميزانية؟'),
 ('follow_up_1', 'en', E'Hello {name}, I wanted to follow up on {title}. Is there anything you would like to go over, or shall I look at other options?'),
 ('follow_up_2', 'ar', E'أهلاً {name}، هل لسه في اهتمام برحلة {title}؟ لو التوقيت مش مناسب حالياً، ممكن أعرف الوقت الأنسب وأجهز اختيارات جديدة؟'),
 ('follow_up_2', 'en', E'Hello {name}, are you still interested in {title}? If the timing is not right, tell me what suits you and I will prepare new options.'),
 ('quote_expiring', 'ar', E'للتذكير: عرض {title} رقم {number} بسعر {total} ساري حتى {until}. تفاصيل العرض: {link}'),
 ('quote_expiring', 'en', E'A reminder: offer {number} for {title} at {total} is valid until {until}. The offer: {link}'),
 ('balance_due', 'ar', E'للتذكير: المتبقي للحجز {number} هو {balance}، ومطلوب قبل {due}. طرق الدفع: {link}'),
 ('balance_due', 'en', E'A reminder: {balance} remains for booking {number}, due by {due}. How to pay: {link}'),
 ('trip_soon', 'ar', E'باقي أسبوع على رحلة {title}. البرنامج والمستندات كلها هنا: {link}\nأي طلب أو استفسار قبل السفر، احنا موجودين على المحادثة دي.'),
 ('trip_soon', 'en', E'One week to go until {title}. Your itinerary and documents: {link}\nIf you need anything before you travel, write to us here.'),
 ('flight_tomorrow', 'ar', E'رحلة الطيران بكرة: {flight}. من الأفضل الوصول للمطار قبل الموعد بـ 3 ساعات، مع جواز السفر والتأشيرة.'),
 ('flight_tomorrow', 'en', E'Your flight is tomorrow: {flight}. Please be at the airport 3 hours before, with your passport and visa.'),
 ('checkin_today', 'ar', E'حمد لله على السلامة. تسجيل الوصول النهارده في {hotel}{pickup}. لأي مساعدة أثناء الرحلة، فريقنا موجود على المحادثة دي.'),
 ('checkin_today', 'en', E'Welcome! Check-in today is at {hotel}{pickup}. If you need anything during the trip, we are here.'),
 ('welcome_home', 'ar', E'حمد لله على السلامة {name}. يهمنا رأيك في رحلة {title}: {link}'),
 ('welcome_home', 'en', E'Welcome home, {name}. We would love to hear how {title} went: {link}'),
 ('supplier_request', 'ar', E'طلب تأكيد من {agency} · {number}\n{items}\nالضيف: {guest} · {party}\nبرجاء التأكيد أو الاعتذار من الرابط: {link}'),
 ('supplier_request', 'en', E'Confirmation request from {agency} · {number}\n{items}\nGuest: {guest} · {party}\nPlease confirm or decline here: {link}')
on conflict (key, lang) do update set body = excluded.body;   -- an agency's own wording is kept in agencies.templates

create or replace function travel.tpl(p_agency uuid, p_key text, p_lang text, p_vars jsonb) returns text
language plpgsql stable as $$
declare b text; k text; v text; l text := case when p_lang = 'en' then 'en' else 'ar' end;
begin
  select coalesce(nullif(btrim(a.templates -> p_key ->> l), ''), d.body) into b from travel.agencies a left join travel.default_templates d on d.key = p_key and d.lang = l where a.id = p_agency;
  for k, v in select * from jsonb_each_text(p_vars) loop b := replace(b, '{' || k || '}', coalesce(v, '')); end loop;
  return btrim(regexp_replace(b, ' +([،,])', '\1', 'g'));
end $$;

create or replace function travel.money(p numeric, p_cur text, p_lang text default 'en') returns text
language sql immutable as $$
  select btrim(to_char(p, case when p = trunc(p) then 'FM999,999,999,990' else 'FM999,999,999,990.00' end) || ' ' ||
    case when p_lang <> 'ar' then p_cur else coalesce((jsonb_build_object('EGP', 'جنيه', 'USD', 'دولار', 'SAR', 'ريال', 'EUR', 'يورو', 'AED', 'درهم', 'KWD', 'دينار كويتي', 'GBP', 'جنيه إسترليني', 'QAR', 'ريال قطري')) ->> p_cur, p_cur) end) $$;
create or replace function travel.link(p_path text) returns text language sql stable security definer set search_path = travel, pg_temp as $$
  select rtrim(dashboard_url, '/') || p_path from travel.platform $$;

-- a message to a customer on the chat they use (null when there is none to write to)
create or replace function travel.queue_message(p_conversation uuid, p_text text, p_source text, p_ref jsonb default '{}', p_user uuid default null, p_not_before timestamptz default now(), p_media_url text default null, p_kind text default 'text', p_file_name text default null) returns bigint
language plpgsql as $$
declare c travel.conversations%rowtype; ch travel.channels%rowtype; oid bigint;
begin
  select * into c from travel.conversations where id = p_conversation;
  if not found or coalesce(btrim(p_text), '') = '' and p_media_url is null then return null; end if;
  select * into ch from travel.channels where id = c.channel_id;
  insert into travel.outbox (agency_id, channel_id, conversation_id, to_address, kind, body, media_url, file_name, source, not_before, user_id, ref)
  values (c.agency_id, c.channel_id, c.id, c.reply_to, case when ch.kind = 'email' and p_kind = 'text' then 'email' else p_kind end, coalesce(p_text, ''), p_media_url, p_file_name, p_source, coalesce(p_not_before, now()), p_user, nullif(p_ref, '{}'))
  returning id into oid;
  return oid;
end $$;
create or replace function travel.latest_conversation(p_customer uuid) returns uuid
language sql stable as $$ select id from travel.conversations where customer_id = p_customer order by last_inbound_at desc nulls last, created_at desc limit 1 $$;
-- Where to write to a customer: the chat they already have, or a new one on the agency's WhatsApp when only their number is known
-- (they booked by phone, or came in with an import). For messages about their own booking, never for campaigns.
create or replace function travel.open_chat(p_customer uuid) returns uuid
language plpgsql as $$
declare conv uuid := travel.latest_conversation(p_customer); cu travel.customers%rowtype; ch uuid; k text;
begin
  if conv is not null then return conv; end if;
  select * into cu from travel.customers where id = p_customer; k := regexp_replace(coalesce(cu.phone, ''), '\D', '', 'g');
  if k = '' or cu.kind = 'blocked' then return null; end if;
  select id into ch from travel.channels where agency_id = cu.agency_id and kind = 'whatsapp' and active order by created_at limit 1;
  if ch is null then return null; end if;
  insert into travel.conversations (agency_id, customer_id, channel_id, thread_key, reply_to) values (cu.agency_id, cu.id, ch, k, k)
  on conflict (channel_id, thread_key) do update set customer_id = excluded.customer_id returning id into conv;
  return conv;
end $$;
create or replace function travel.can_write(p_customer uuid) returns boolean
language sql stable as $$
  select travel.latest_conversation(c.id) is not null or (c.phone ~ '\d' and c.kind <> 'blocked' and exists (select 1 from travel.channels h where h.agency_id = c.agency_id and h.kind = 'whatsapp' and h.active)) from travel.customers c where c.id = p_customer $$;

-- an automatic message about a booking, in the customer's language
create or replace function travel.tell_booking(p_booking uuid, p_key text, p_vars jsonb default '{}', p_source text default 'status', p_not_before timestamptz default now()) returns bigint
language plpgsql as $$
declare b travel.bookings%rowtype; cu travel.customers%rowtype;
begin
  select * into b from travel.bookings where id = p_booking;
  select * into cu from travel.customers where id = b.customer_id;
  return travel.queue_message(coalesce(b.conversation_id, travel.open_chat(b.customer_id)),
    travel.tpl(b.agency_id, p_key, cu.lang, jsonb_build_object('number', b.number, 'title', b.title, 'name', split_part(cu.name, ' ', 1), 'link', travel.link('/t/' || b.token)) || p_vars),
    p_source, jsonb_build_object('booking_id', b.id, 'key', p_key), null, p_not_before);
end $$;

-- ---- money on a booking -----------------------------------------------------------------------------------
create or replace function travel.booking_money(p_booking uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('currency', b.currency, 'total', b.total, 'deposit', b.deposit, 'paid', p.paid, 'refunded', p.refunded, 'balance', b.total - p.paid + p.refunded,
      'to_check', p.to_check, 'cost', b.cost, 'profit', b.total - b.cost, 'supplier_paid', p.supplier_paid, 'supplier_owed', b.cost - p.supplier_paid,
      -- what has to be in before the booking can be confirmed
      'needed_now', greatest(0, case (select confirm_requires from travel.agencies where id = b.agency_id) when 'nothing' then 0 when 'full_payment' then b.total else least(b.deposit, b.total) end - (p.paid - p.refunded)),
      'due_on', b.balance_due_on)
    from travel.bookings b, lateral (
      select coalesce(sum(amount_booking) filter (where direction = 'in' and status = 'received'), 0) as paid, coalesce(sum(amount_booking) filter (where direction = 'refund' and status = 'received'), 0) as refunded,
             coalesce(sum(amount_booking) filter (where direction = 'in' and status = 'to_check'), 0) as to_check, coalesce(sum(amount_booking) filter (where direction = 'out' and status = 'received'), 0) as supplier_paid
        from travel.payments where booking_id = b.id) p
   where b.id = p_booking
$$;

-- ---- rooms and seats --------------------------------------------------------------------------------------
-- takes (or gives back) what a line needs; true when everything was on file and is now held
create or replace function travel.hold_item(p_item uuid, p_take boolean) returns boolean
language plpgsql as $$
declare i travel.booking_items%rowtype; b travel.bookings%rowtype; n int; need int; seats int; ps text;
begin
  select * into i from travel.booking_items where id = p_item for update;
  if i.held = p_take then return i.held; end if;
  select * into b from travel.bookings where id = i.booking_id;
  seats := b.adults + (select count(*) from unnest(b.child_ages) x where x >= 2);
  if i.fare_id is not null then
    if p_take then update travel.flight_fares set seats_sold = seats_sold + seats where id = i.fare_id and seats_total - seats_sold >= seats;
    else update travel.flight_fares set seats_sold = greatest(0, seats_sold - seats) where id = i.fare_id; end if;
  elsif i.departure_id is not null and i.kind = 'package' then
    if p_take then update travel.departures set seats_sold = seats_sold + seats, status = case when seats_sold + seats >= seats_total then 'full' else status end where id = i.departure_id and status = 'open' and seats_total - seats_sold >= seats;
    else update travel.departures set seats_sold = greatest(0, seats_sold - seats), status = case when status = 'full' then 'open' else status end where id = i.departure_id; end if;
  elsif i.product_id is not null then
    need := case when i.kind = 'hotel' then greatest(i.nights, 1) else 1 end;
    if p_take then
      -- lock the days first, so two bookings at once cannot both take the last room
      perform 1 from travel.allotments a where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need order by a.day for update;
      select count(*) into n from travel.allotments a where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need and a.total - a.sold >= i.qty and not a.stop_sale;
      if n < need then return false; end if;
      update travel.allotments a set sold = sold + i.qty, updated_at = now() where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need;
    else
      update travel.allotments a set sold = greatest(0, sold - i.qty), updated_at = now() where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need;
    end if;
  else return false; end if;
  get diagnostics n = row_count;
  if p_take and n = 0 then return false; end if;
  update travel.booking_items set held = p_take where id = p_item;
  return p_take;
end $$;

-- ---- an accepted offer becomes a booking request -----------------------------------------------------------------
-- p_options: optional lines the customer added. p_travelers: [{"full_name", "kind", "birth_date", "nationality"…}]
create or replace function travel.book_quote(p_quote uuid, p_actor text default 'customer', p_user uuid default null, p_options uuid[] default '{}', p_travelers jsonb default '[]') returns jsonb
language plpgsql as $$
declare q travel.quotes%rowtype; b travel.bookings%rowtype; ag travel.agencies%rowtype; i travel.quote_items%rowtype; t jsonb; pos int := 0; k int; age int; iid uuid; held boolean; extra numeric := 0; extra_cost numeric := 0; ttype text; names text;
begin
  select * into q from travel.quotes where id = p_quote for update;
  if not found then return '{"ok": false, "reason": "no_such_quote"}'; end if;
  select * into b from travel.bookings where quote_id = q.id and status <> 'cancelled';
  if found then return jsonb_build_object('ok', true, 'already', true, 'booking_id', b.id, 'number', b.number, 'token', b.token, 'status', b.status); end if;
  if q.status not in ('draft', 'sent', 'viewed') then return jsonb_build_object('ok', false, 'reason', 'quote_is_' || q.status); end if;
  if q.valid_until < now() then update travel.quotes set status = 'expired' where id = q.id; return '{"ok": false, "reason": "quote_expired"}'; end if;
  if q.departure_id is not null and not exists (select 1 from travel.departures d where d.id = q.departure_id and d.status = 'open' and d.seats_total - d.seats_sold >= q.adults + (select count(*) from unnest(q.child_ages) x where x >= 2)) then
    return '{"ok": false, "reason": "departure_full"}';
  end if;
  select * into ag from travel.agencies where id = q.agency_id;
  select coalesce(sum(price), 0), coalesce(sum(cost), 0) into extra, extra_cost from travel.quote_items where quote_id = q.id and optional and id = any (p_options);
  ttype := coalesce((select trip_type from travel.leads where id = q.lead_id), (select type from travel.packages where id = q.package_id));
  insert into travel.bookings (agency_id, number, quote_id, customer_id, conversation_id, lead_id, package_id, departure_id, title, trip_type, start_date, end_date, adults, child_ages, rooms, currency, cost, total, deposit, balance_due_on, itinerary, assigned_to, source, emergency_contact)
  values (q.agency_id, travel.next_number(q.agency_id, 'B'), q.id, q.customer_id, q.conversation_id, q.lead_id, q.package_id, q.departure_id, q.title, ttype, q.start_date, q.end_date, q.adults, q.child_ages, q.rooms, q.currency,
          q.cost + extra_cost, q.total + extra, travel.deposit_of(q.agency_id, q.total + extra), greatest(q.start_date - ag.balance_due_days, travel.today(q.agency_id)), q.itinerary,
          coalesce((select assigned_to from travel.leads where id = q.lead_id), travel.pick_assignee(q.agency_id, '{operations,sales,manager,owner}')),
          case p_actor when 'agent' then 'agent' when 'customer' then 'web' else 'staff' end, coalesce(ag.profile ->> 'emergency_phone', ag.profile ->> 'phone', ''))
  returning * into b;
  for i in select * from travel.quote_items where quote_id = q.id and (not optional or id = any (p_options)) order by position loop
    insert into travel.booking_items (agency_id, booking_id, position, kind, title, title_ar, details, product_id, room_type_id, fare_id, departure_id, supplier_id, start_date, end_date, nights, qty, meal_plan, cost, price, source_currency, source_cost)
    values (i.agency_id, b.id, i.position, i.kind, i.title, i.title_ar, i.details, i.product_id, i.room_type_id, i.fare_id, i.departure_id, i.supplier_id, i.start_date, i.end_date, i.nights, i.qty, i.meal_plan, i.cost, i.price, i.source_currency, i.source_cost)
    returning id into iid;
    held := travel.hold_item(iid, true);
  end loop;
  -- the travelers: what we were given, then one line for each person still to be named
  for t in select * from jsonb_array_elements(case when jsonb_typeof(p_travelers) = 'array' then p_travelers else '[]' end) loop
    insert into travel.booking_travelers (agency_id, booking_id, position, full_name, is_lead, kind, birth_date, nationality, gender, relation, sharing)
    values (b.agency_id, b.id, pos, btrim(coalesce(t ->> 'full_name', '')), pos = 0, coalesce(nullif(t ->> 'kind', ''), 'adult'), travel.as_date(t ->> 'birth_date'), nullif(t ->> 'nationality', ''), case when t ->> 'gender' in ('m', 'f') then t ->> 'gender' end, coalesce(t ->> 'relation', ''), nullif(t ->> 'sharing', ''));
    pos := pos + 1;
  end loop;
  select count(*) into k from travel.booking_travelers where booking_id = b.id and kind = 'adult';
  for k in k + 1..b.adults loop
    insert into travel.booking_travelers (agency_id, booking_id, position, full_name, is_lead, kind) values (b.agency_id, b.id, pos, case when pos = 0 then (select name from travel.customers where id = b.customer_id) else '' end, pos = 0, 'adult'); pos := pos + 1;
  end loop;
  if not exists (select 1 from travel.booking_travelers where booking_id = b.id and kind <> 'adult') then
    foreach age in array b.child_ages loop
      insert into travel.booking_travelers (agency_id, booking_id, position, kind, relation) values (b.agency_id, b.id, pos, case when age < 2 then 'infant' else 'child' end, 'age ' || age); pos := pos + 1;
    end loop;
  end if;
  if exists (select 1 from travel.booking_items where booking_id = b.id and kind = 'visa') or ttype in ('umrah', 'hajj') then
    update travel.booking_travelers set visa_status = 'not_started' where booking_id = b.id;
  end if;
  if q.departure_id is not null then update travel.booking_travelers set sharing = coalesce(sharing, (select priced ->> 'sharing' from travel.quote_items where quote_id = q.id and kind = 'package' limit 1)) where booking_id = b.id and kind = 'adult'; end if;

  update travel.quotes set status = 'accepted', decided_at = now() where id = q.id;
  update travel.leads set stage = 'won', closed_at = now(), updated_at = now() where id = q.lead_id;
  update travel.customers set kind = 'customer' where id = b.customer_id and kind = 'lead';
  update travel.special_requests set booking_id = b.id, updated_at = now() where lead_id = b.lead_id and booking_id is null;
  update travel.documents set booking_id = b.id where customer_id = b.customer_id and booking_id is null and created_at > now() - interval '60 days';
  update travel.campaign_recipients set booked_id = b.id where customer_id = b.customer_id and booked_id is null and campaign_id in (select id from travel.campaigns where sent_at > now() - interval '30 days');
  insert into travel.booking_history (agency_id, booking_id, to_status, actor, by_user) values (b.agency_id, b.id, 'requested', p_actor, p_user);
  names := (select name from travel.customers where id = b.customer_id);
  perform travel.log_event(b.agency_id, 'booking_requested', p_actor, b.number || ' · ' || names || ' · ' || b.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'quote_id', q.id, 'lead_id', b.lead_id, 'conversation_id', b.conversation_id, 'number', b.number, 'total', b.total, 'currency', b.currency), p_user);
  perform travel.add_task(b.agency_id, 'verify_booking', 'Verify booking ' || b.number, 'Check availability and prices with the suppliers, then ask them to confirm.', jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'conversation_id', b.conversation_id, 'number', b.number), now() + interval '2 hours', 'high', b.assigned_to);
  perform travel.notify_team(b.agency_id, 'booking', b.number || ' · ' || names || ' · ' || b.title, '/bookings/' || b.id);
  perform travel.queue_sync(b.agency_id, 'customer', b.customer_id); perform travel.queue_sync(b.agency_id, 'booking', b.id);
  -- from the web page nobody has told the customer yet; in the chat the agent does it herself
  if p_actor <> 'agent' then perform travel.tell_booking(b.id, 'booking_received'); end if;
  return jsonb_build_object('ok', true, 'booking_id', b.id, 'number', b.number, 'token', b.token, 'status', b.status, 'total', b.total, 'deposit', b.deposit, 'currency', b.currency);
end $$;

-- /q/<token>: "book this trip", with the link's secret and nothing else
create or replace function travel.accept_quote(p_token text, p_options uuid[] default '{}', p_travelers jsonb default '[]', p_note text default '') returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare q travel.quotes%rowtype; r jsonb;
begin
  select * into q from travel.quotes where token = p_token; if not found then return '{"ok": false, "reason": "no_such_quote"}'; end if;
  r := travel.book_quote(q.id, 'customer', null, p_options, p_travelers);
  if (r ->> 'ok')::boolean and not r ? 'already' and btrim(coalesce(p_note, '')) <> '' then
    perform travel.add_special(q.agency_id, jsonb_build_object('customer_id', q.customer_id, 'booking_id', r -> 'booking_id', 'request', p_note), 'web');
  end if;
  return r - 'booking_id';
end $$;

-- what goes to the agency's own system (nothing when no connector writes back)
create or replace function travel.queue_sync(p_agency uuid, p_entity text, p_id uuid) returns void
language sql as $$
  -- a payment never travels alone: a booking older than the connection, or that came from another system, goes with it
  insert into travel.sync_queue (agency_id, connector_id, entity, entity_id)
  select p_agency, c.id, 'booking', b.id from travel.payments p join travel.bookings b on b.id = p.booking_id cross join travel.connectors c
   where p_entity = 'payment' and p.id = p_id and c.agency_id = p_agency and c.active and c.direction in ('out', 'both') and c.kind in ('odoo', 'rest') and (b.ext_id is null or b.ext_source is distinct from c.id::text)
  on conflict do nothing;
  insert into travel.sync_queue (agency_id, connector_id, entity, entity_id)
  select p_agency, c.id, p_entity, p_id from travel.connectors c where c.agency_id = p_agency and c.active and c.direction in ('out', 'both') and c.kind in ('odoo', 'rest')
  on conflict do nothing
$$;

-- ---- where the booking stands: worked out, never typed in ------------------------------------------------------------
create or replace function travel.booking_refresh(p_booking uuid, p_user uuid default null) returns text
language plpgsql as $$
declare b travel.bookings%rowtype; m jsonb; open_items int; asked int; nxt text; needed numeric; lang text;
begin
  select * into b from travel.bookings where id = p_booking for update;
  if not found or b.status not in ('requested', 'confirming', 'awaiting_payment') then return b.status; end if;
  m := travel.booking_money(p_booking); needed := (m ->> 'needed_now')::numeric;
  select count(*) filter (where status in ('pending', 'requested', 'declined')), count(*) filter (where status in ('requested', 'confirmed')) into open_items, asked from travel.booking_items where booking_id = p_booking;
  nxt := case when open_items = 0 and exists (select 1 from travel.booking_items where booking_id = p_booking and status = 'confirmed') then case when needed <= 0 then 'confirmed' else 'awaiting_payment' end
               when asked > 0 then 'confirming' else 'requested' end;
  if nxt = b.status then return nxt; end if;
  update travel.bookings set status = nxt, updated_at = now(), confirmed_at = case when nxt = 'confirmed' then now() else confirmed_at end where id = p_booking;
  insert into travel.booking_history (agency_id, booking_id, from_status, to_status, by_user, actor) values (b.agency_id, b.id, b.status, nxt, p_user, case when p_user is null then 'system' else 'staff' end);
  select c.lang into lang from travel.customers c where c.id = b.customer_id;
  if nxt = 'awaiting_payment' then
    perform travel.tell_booking(p_booking, 'awaiting_payment', jsonb_build_object('amount', travel.money(needed, b.currency, lang)));
    perform travel.log_event(b.agency_id, 'awaiting_payment', 'system', b.number || ' · ' || travel.money(needed, b.currency), jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'amount', needed, 'currency', b.currency), p_user);
  elsif nxt = 'confirmed' then
    perform travel.tell_booking(p_booking, 'booking_confirmed');
    perform travel.log_event(b.agency_id, 'booking_confirmed', 'system', b.number || ' · ' || b.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number), p_user);
    update travel.tasks set status = 'done', done_at = now(), done_by = p_user where booking_id = b.id and status = 'open' and kind in ('verify_booking', 'supplier_confirmation');
    perform travel.queue_sync(b.agency_id, 'booking', b.id);
  end if;
  return nxt;
end $$;

-- the later steps, by a person (or the clock, on the travel dates)
create or replace function travel.set_booking_status(p_booking uuid, p_status text, p_user uuid default null, p_note text default '') returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; allowed text[]; i uuid;
begin
  select * into b from travel.bookings where id = p_booking for update;
  if not found then return '{"ok": false, "reason": "no_such_booking"}'; end if;
  allowed := case b.status when 'requested' then '{cancelled}' when 'confirming' then '{cancelled}' when 'awaiting_payment' then '{cancelled}' when 'confirmed' then '{documents_issued,travelling,cancelled}'
                           when 'documents_issued' then '{travelling,cancelled}' when 'travelling' then '{completed}' else '{}' end::text[];
  if p_status = 'confirmed' then return '{"ok": false, "reason": "confirmed_only_by_suppliers_and_payment"}'; end if;
  if not p_status = any (allowed) then return jsonb_build_object('ok', false, 'reason', 'not_from_here', 'status', b.status, 'allowed', to_jsonb(allowed)); end if;
  update travel.bookings set status = p_status, updated_at = now(), cancelled_at = case when p_status = 'cancelled' then now() else cancelled_at end, cancel_reason = case when p_status = 'cancelled' then p_note else cancel_reason end where id = p_booking;
  insert into travel.booking_history (agency_id, booking_id, from_status, to_status, by_user, actor, note) values (b.agency_id, b.id, b.status, p_status, p_user, case when p_user is null then 'system' else 'staff' end, coalesce(p_note, ''));
  if p_status = 'cancelled' then
    for i in select id from travel.booking_items where booking_id = p_booking and held loop perform travel.hold_item(i, false); end loop;
    update travel.booking_items set status = 'cancelled' where booking_id = p_booking;
    update travel.supplier_requests set status = 'cancelled' where booking_id = p_booking and status in ('sent', 'viewed');
    update travel.tasks set status = 'cancelled', done_at = now() where booking_id = p_booking and status = 'open';
    if (travel.booking_money(p_booking) ->> 'paid')::numeric > (travel.booking_money(p_booking) ->> 'refunded')::numeric then
      perform travel.add_task(b.agency_id, 'payment_check', 'Settle the refund for ' || b.number, 'The booking was cancelled after money came in.', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now() + interval '2 days', 'high');
    end if;
  end if;
  if p_status in ('cancelled', 'documents_issued') then perform travel.tell_booking(p_booking, case p_status when 'cancelled' then 'booking_cancelled' else 'documents_issued' end); end if;
  if p_status = 'completed' then perform travel.tell_booking(p_booking, 'welcome_home', jsonb_build_object('link', travel.link('/t/' || b.token || '#rate')), 'concierge'); end if;
  perform travel.log_event(b.agency_id, 'booking_' || p_status, case when p_user is null then 'system' else 'staff' end, b.number || ' · ' || b.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number), p_user);
  perform travel.queue_sync(b.agency_id, 'booking', b.id);
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

-- ---- suppliers confirm ----------------------------------------------------------------------------------------------------
-- who hears about a special request: only the suppliers it is for. A van driver is not told about an allergy.
create or replace function travel.special_fits(p_category text, p_request text, p_kinds text[]) returns boolean
language sql immutable as $$
  select p_kinds && case p_category when 'accessibility' then '{hotel,package,flight,transfer,activity}'::text[] when 'medical' then '{hotel,package,flight,meal}' when 'dietary' then '{hotel,package,flight,meal,activity}'
                    when 'family' then '{hotel,package}' when 'religious' then '{hotel,package,meal}' when 'business' then '{hotel,package}' else '{hotel,package,meal,extra}' end::text[]
      or ('transfer' = any (p_kinds) and p_request ~* '(child|baby|booster|car) ?seat|كرسي (أطفال|طفل)|مقعد')
$$;
-- one message per supplier with everything they provide, and a link that needs no account
create or replace function travel.ask_suppliers(p_booking uuid, p_user uuid default null, p_items uuid[] default null) returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; ag travel.agencies%rowtype; s travel.suppliers%rowtype; ch uuid; ids uuid[]; txt text; tok text; asked int := 0; no_contact jsonb := '[]'; via text; lang text; own int;
begin
  select * into b from travel.bookings where id = p_booking;
  if not found or b.status in ('cancelled', 'completed') then return '{"ok": false, "reason": "booking_closed"}'; end if;
  select * into ag from travel.agencies where id = b.agency_id;
  select id into ch from travel.channels where agency_id = b.agency_id and kind = 'whatsapp' and active order by created_at limit 1;
  for s in select distinct x.* from travel.suppliers x join travel.booking_items i on i.supplier_id = x.id where i.booking_id = p_booking and i.status in ('pending', 'declined') and (p_items is null or i.id = any (p_items)) loop
    select array_agg(i.id order by i.position), string_agg('• ' || i.title || coalesce(' · ' || to_char(i.start_date, 'DD Mon YYYY') || case when i.end_date > i.start_date then ' → ' || to_char(i.end_date, 'DD Mon YYYY') else '' end, '') || case when i.qty > 1 then ' × ' || i.qty else '' end || case when i.meal_plan is not null then ' · ' || i.meal_plan else '' end, E'\n' order by i.position)
      into ids, txt from travel.booking_items i where i.booking_id = p_booking and i.supplier_id = s.id and i.status in ('pending', 'declined') and (p_items is null or i.id = any (p_items));
    txt := txt || coalesce((select E'\n' || string_agg('★ ' || r.request, E'\n') from travel.special_requests r where r.booking_id = p_booking and r.status in ('new', 'asked') and travel.special_fits(r.category, r.request, (select array_agg(kind) from travel.booking_items where id = any (ids)))), '');
    via := case when s.whatsapp <> '' and ch is not null then 'whatsapp' when s.email <> '' then 'email' else 'link' end;
    lang := case when s.country in ('EG', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'JO', 'LB', 'MA', 'TN') then 'ar' else 'en' end;
    tok := replace(gen_random_uuid()::text, '-', '');
    txt := travel.tpl(b.agency_id, 'supplier_request', lang, jsonb_build_object('agency', case when lang = 'ar' then coalesce(nullif(ag.name_ar, ''), ag.name) else ag.name end, 'number', b.number, 'items', txt,
             'guest', (select coalesce(nullif(full_name, ''), (select name from travel.customers where id = b.customer_id)) from travel.booking_travelers where booking_id = b.id order by position limit 1),
             'party', b.adults || case when lang = 'ar' then ' بالغ' else ' adults' end || case when cardinality(b.child_ages) > 0 then case when lang = 'ar' then ' + أطفال ' else ' + children ' end || array_to_string(b.child_ages, ', ') else '' end, 'link', travel.link('/c/' || tok)));
    insert into travel.supplier_requests (agency_id, booking_id, supplier_id, item_ids, token, via, message) values (b.agency_id, b.id, s.id, ids, tok, via, txt);
    if via = 'whatsapp' then insert into travel.outbox (agency_id, channel_id, to_address, body, source, user_id, ref) values (b.agency_id, ch, regexp_replace(s.whatsapp, '\D', '', 'g'), txt, 'supplier', p_user, jsonb_build_object('booking_id', b.id, 'supplier_id', s.id));
    elsif via = 'email' then insert into travel.outbox (agency_id, to_address, kind, subject, body, source, user_id, ref) values (b.agency_id, s.email, 'email', b.number || ' · ' || ag.name, txt, 'supplier', p_user, jsonb_build_object('booking_id', b.id, 'supplier_id', s.id));
    else no_contact := no_contact || jsonb_build_object('supplier', s.name, 'link', travel.link('/c/' || tok)); end if;
    update travel.booking_items set status = 'requested' where id = any (ids);
    asked := asked + 1;
  end loop;
  update travel.special_requests r set status = 'asked', updated_at = now() where r.booking_id = p_booking and r.status = 'new' and exists (select 1 from travel.supplier_requests q where q.booking_id = p_booking and q.status in ('sent', 'viewed')
     and travel.special_fits(r.category, r.request, (select array_agg(kind) from travel.booking_items where id = any (q.item_ids))));
  select count(*) into own from travel.booking_items where booking_id = p_booking and status = 'pending' and supplier_id is null;
  if asked > 0 then
    perform travel.log_event(b.agency_id, 'suppliers_asked', 'staff', b.number || ' · ' || asked, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'count', asked), p_user);
    perform travel.add_task(b.agency_id, 'supplier_confirmation', 'Supplier confirmations for ' || b.number, '', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now() + interval '1 day', 'normal', b.assigned_to);
  end if;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where booking_id = p_booking and kind = 'verify_booking' and status = 'open';
  perform travel.booking_refresh(p_booking, p_user);
  return jsonb_build_object('ok', true, 'asked', asked, 'no_contact', no_contact, 'without_supplier', own);
end $$;

create or replace function travel.set_item(p_item uuid, p_status text, p_ref text default '', p_user uuid default null, p_actor text default 'staff') returns jsonb
language plpgsql as $$
declare i travel.booking_items%rowtype; b travel.bookings%rowtype;
begin
  select * into i from travel.booking_items where id = p_item for update;
  if not found or p_status not in ('pending', 'confirmed', 'declined', 'cancelled') then return '{"ok": false}'; end if;
  select * into b from travel.bookings where id = i.booking_id;
  if b.status = 'cancelled' then return '{"ok": false, "reason": "booking_cancelled"}'; end if;
  if p_status in ('declined', 'cancelled') and i.held then perform travel.hold_item(p_item, false); end if;
  update travel.booking_items set status = p_status, confirmation_ref = coalesce(nullif(btrim(p_ref), ''), confirmation_ref), confirmed_at = case when p_status = 'confirmed' then now() end where id = p_item;
  if p_status = 'declined' then
    perform travel.add_task(b.agency_id, 'verify_booking', 'Find an alternative: ' || i.title, 'The supplier declined it for ' || b.number || '.', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id, 'conversation_id', b.conversation_id), now() + interval '2 hours', 'urgent', b.assigned_to);
    perform travel.notify_team(b.agency_id, 'declined', b.number || ' · ' || i.title, '/bookings/' || b.id);
  end if;
  perform travel.log_event(b.agency_id, 'item_' || p_status, p_actor, b.number || ' · ' || i.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'item', i.title, 'ref', p_ref), p_user);
  return jsonb_build_object('ok', true, 'booking', travel.booking_refresh(b.id, p_user));
end $$;

-- /c/<token>: what the supplier sees and answers
create or replace function travel.supplier_request_view(p_token text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare r travel.supplier_requests%rowtype; b travel.bookings%rowtype; ag travel.agencies%rowtype;
begin
  update travel.supplier_requests set status = case when status = 'sent' then 'viewed' else status end where token = p_token returning * into r;
  if not found then return null; end if;
  select * into b from travel.bookings where id = r.booking_id; select * into ag from travel.agencies where id = r.agency_id;
  return jsonb_build_object('status', r.status, 'number', b.number, 'reply_ref', r.reply_ref, 'reply_note', r.reply_note, 'supplier', (select jsonb_build_object('name', name, 'country', country) from travel.suppliers where id = r.supplier_id),
    'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'profile', ag.profile - array['bank', 'instapay']), 'adults', b.adults, 'child_ages', to_jsonb(b.child_ages),
    'guests', (select jsonb_agg(full_name order by position) from travel.booking_travelers where booking_id = b.id and full_name <> ''),
    -- their own price only: what the agency pays them, never what the customer pays
    'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'details', i.details, 'start_date', i.start_date, 'end_date', i.end_date, 'nights', i.nights, 'qty', i.qty, 'meal_plan', i.meal_plan, 'status', i.status, 'net', i.source_cost, 'currency', i.source_currency) order by i.position) from travel.booking_items i where i.id = any (r.item_ids)),
    'special', (select jsonb_agg(jsonb_build_object('id', s.id, 'request', s.request, 'category', s.category, 'status', s.status)) from travel.special_requests s where s.booking_id = b.id and s.status in ('new', 'asked', 'confirmed', 'declined') and travel.special_fits(s.category, s.request, (select array_agg(kind) from travel.booking_items where id = any (r.item_ids)))));
end $$;
-- p_answers: {"items": {"<id>": "confirmed" | "declined"}, "special": {"<id>": "confirmed" | "declined"}}
create or replace function travel.supplier_answer(p_token text, p_answers jsonb, p_ref text, p_note text, p_by text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare r travel.supplier_requests%rowtype; k text; v text; yes int := 0; no int := 0;
begin
  select * into r from travel.supplier_requests where token = p_token for update;
  if not found or r.status in ('confirmed', 'declined', 'cancelled') then return jsonb_build_object('ok', false, 'reason', coalesce('already_' || r.status, 'no_such_request')); end if;
  for k, v in select * from jsonb_each_text(coalesce(p_answers -> 'items', '{}')) loop
    continue when not k::uuid = any (r.item_ids) or v not in ('confirmed', 'declined');
    if v = 'confirmed' then yes := yes + 1; else no := no + 1; end if;
  end loop;
  if yes + no < cardinality(r.item_ids) then return '{"ok": false, "reason": "answer_every_line"}'; end if;
  update travel.supplier_requests set status = case when no = 0 then 'confirmed' else 'declined' end, answered_at = now(), reply_ref = left(coalesce(p_ref, ''), 80), reply_note = left(coalesce(p_note, ''), 1000), answered_by = left(coalesce(p_by, ''), 80) where id = r.id;
  for k, v in select * from jsonb_each_text(coalesce(p_answers -> 'special', '{}')) loop
    continue when v not in ('confirmed', 'declined');
    perform travel.answer_special(s.id, v, coalesce(p_note, ''), null, 'supplier') from travel.special_requests s where s.id = k::uuid and s.booking_id = r.booking_id and travel.special_fits(s.category, s.request, (select array_agg(kind) from travel.booking_items where id = any (r.item_ids)))
       and not (v = 'confirmed' and s.status = 'declined');   -- two suppliers may be asked: one "no" is a no
  end loop;
  for k, v in select * from jsonb_each_text(p_answers -> 'items') loop
    if k::uuid = any (r.item_ids) then perform travel.set_item(k::uuid, v, p_ref, null, 'supplier'); end if;
  end loop;
  return jsonb_build_object('ok', true, 'confirmed', yes, 'declined', no);
end $$;

-- /sp/<token>: the supplier's own page — requests to answer, their rooms and what is left
create or replace function travel.supplier_portal(p_token text) returns jsonb
language sql stable security definer set search_path = travel, pg_temp as $$
  select jsonb_build_object('supplier', jsonb_build_object('name', s.name, 'kind', s.kind, 'country', s.country), 'agency', (select jsonb_build_object('name', name, 'name_ar', name_ar, 'profile', profile - array['bank', 'instapay']) from travel.agencies where id = s.agency_id),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('token', r.token, 'status', r.status, 'number', b.number, 'sent_at', r.sent_at, 'start_date', b.start_date, 'items', (select string_agg(i.title, ' · ' order by i.position) from travel.booking_items i where i.id = any (r.item_ids))) order by r.sent_at desc), '[]')
                   from (select * from travel.supplier_requests x where x.supplier_id = s.id and x.status <> 'cancelled' order by x.sent_at desc limit 40) r join travel.bookings b on b.id = r.booking_id),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'kind', p.kind, 'rooms', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name) from travel.room_types t where t.product_id = p.id and t.active),
                   'days', (select jsonb_agg(jsonb_build_object('room', a.room_type_id, 'day', a.day, 'total', a.total, 'sold', a.sold, 'stop', a.stop_sale) order by a.day) from travel.allotments a where a.product_id = p.id and a.day between current_date and current_date + 41)) order by (p.kind = 'hotel') desc, p.name), '[]')
                   from travel.products p where p.supplier_id = s.id and p.active))
    from travel.suppliers s where s.portal_token = p_token and s.active
$$;
create or replace function travel.set_allotment(p_product uuid, p_room uuid, p_from date, p_to date, p_total int, p_stop boolean default false, p_by text default 'staff') returns int
language plpgsql as $$
declare n int; ag uuid;
begin
  select agency_id into ag from travel.products where id = p_product;
  if ag is null or p_to < p_from or p_to - p_from > 400 or p_total < 0 or (p_room is not null and not exists (select 1 from travel.room_types where id = p_room and product_id = p_product)) then return 0; end if;
  insert into travel.allotments (agency_id, product_id, room_type_id, day, total, stop_sale, updated_by)
  select ag, p_product, p_room, d::date, p_total, coalesce(p_stop, false), p_by from generate_series(p_from, p_to, interval '1 day') d
  on conflict (product_id, coalesce(room_type_id, '00000000-0000-0000-0000-000000000000'::uuid), day) do update set total = excluded.total, stop_sale = excluded.stop_sale, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count; return n;
end $$;
create or replace function travel.supplier_set_allotment(p_token text, p_product uuid, p_room uuid, p_from date, p_to date, p_total int, p_stop boolean) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare s travel.suppliers%rowtype; n int;
begin
  select * into s from travel.suppliers where portal_token = p_token and active;
  if not found or not exists (select 1 from travel.products where id = p_product and supplier_id = s.id) then return '{"ok": false}'; end if;
  n := travel.set_allotment(p_product, p_room, greatest(p_from, current_date), p_to, p_total, p_stop, 'supplier');
  perform travel.log_event(s.agency_id, 'supplier_availability', 'supplier', s.name || ' · ' || p_from || ' → ' || p_to || ' · ' || case when p_stop then 'stop sale' else p_total::text end, '{}');
  return jsonb_build_object('ok', n > 0, 'days', n);
end $$;
-- a new rate from the supplier waits, switched off, until somebody at the agency looks at it
create or replace function travel.supplier_propose_rate(p_token text, p_product uuid, p_room uuid, p_meal text, p_from date, p_to date, p_cost numeric, p_currency text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare s travel.suppliers%rowtype; rid uuid; pn text;
begin
  select * into s from travel.suppliers where portal_token = p_token and active;
  select name into pn from travel.products where id = p_product and supplier_id = s.id;
  if pn is null or p_to < p_from or p_cost <= 0 or (p_room is not null and not exists (select 1 from travel.room_types where id = p_room and product_id = p_product)) then return '{"ok": false}'; end if;
  insert into travel.rate_plans (agency_id, product_id, room_type_id, name, meal_plan, currency, valid_from, valid_to, basis, cost, active)
  select s.agency_id, p_product, p_room, 'From ' || s.name || ' ' || to_char(now(), 'YYYY-MM-DD'), nullif(p_meal, ''), upper(p_currency), p_from, p_to,
         coalesce((select basis from travel.rate_plans where product_id = p_product order by created_at desc limit 1), 'room_night'), p_cost, false returning id into rid;
  perform travel.add_task(s.agency_id, 'other', 'Review a new rate from ' || s.name, pn || ' · ' || p_from || ' → ' || p_to || ' · ' || p_cost || ' ' || upper(p_currency), jsonb_build_object('product_id', p_product, 'rate_id', rid), now() + interval '1 day');
  return '{"ok": true}';
end $$;

-- ---- special requests --------------------------------------------------------------------------------------------------------
create or replace function travel.add_special(p_agency uuid, p jsonb, p_by text default 'agent') returns jsonb
language plpgsql as $$
declare sid uuid; cat text := p ->> 'category'; cu uuid := (p ->> 'customer_id')::uuid; bk uuid := (p ->> 'booking_id')::uuid;
begin
  if coalesce(btrim(p ->> 'request'), '') = '' then return '{"ok": false, "reason": "nothing_asked"}'; end if;
  if cat is null or cat not in ('honeymoon', 'anniversary', 'family', 'accessibility', 'dietary', 'medical', 'luxury', 'religious', 'business', 'personal') then cat := 'personal'; end if;
  select id into sid from travel.special_requests where customer_id = cu and booking_id is not distinct from bk and travel.norm(request) = travel.norm(p ->> 'request') limit 1;
  if sid is not null then return jsonb_build_object('ok', true, 'already_noted', true); end if;
  insert into travel.special_requests (agency_id, customer_id, lead_id, booking_id, category, request, budget, budget_currency, created_by)
  values (p_agency, cu, (p ->> 'lead_id')::uuid, bk, cat, left(btrim(p ->> 'request'), 600), travel.as_num(p ->> 'budget'), nullif(p ->> 'currency', ''), p_by) returning id into sid;
  perform travel.log_event(p_agency, 'special_request', case when p_by = 'agent' then 'agent' when p_by = 'web' then 'customer' else 'staff' end, p ->> 'request', p - array['request', 'budget', 'currency'] || jsonb_build_object('category', cat));
  -- before a booking it is only noted; on a booking somebody has to arrange it
  if bk is not null then
    perform travel.add_task(p_agency, 'special_request', 'Special request: ' || left(p ->> 'request', 120), '', jsonb_build_object('customer_id', cu, 'booking_id', bk, 'special_id', sid), now() + interval '1 day', case when cat in ('medical', 'accessibility', 'dietary') then 'high' else 'normal' end);
  end if;
  return jsonb_build_object('ok', true, 'special_id', sid, 'status', 'noted, not confirmed yet');
end $$;
create or replace function travel.answer_special(p_special uuid, p_status text, p_answer text default '', p_user uuid default null, p_actor text default 'staff') returns jsonb
language plpgsql as $$
declare s travel.special_requests%rowtype; cu travel.customers%rowtype;
begin
  update travel.special_requests set status = p_status, answer = left(coalesce(p_answer, ''), 500), told_customer = told_customer or p_status in ('confirmed', 'declined'), updated_at = now() where id = p_special and status <> p_status returning * into s;
  if not found then return '{"ok": false}'; end if;
  select * into cu from travel.customers where id = s.customer_id;
  if p_status in ('confirmed', 'declined') then
    perform travel.queue_message(coalesce((select conversation_id from travel.bookings where id = s.booking_id), travel.open_chat(s.customer_id)),
      travel.tpl(s.agency_id, 'special_' || p_status, cu.lang, jsonb_build_object('request', s.request, 'answer', case when p_actor = 'staff' and btrim(coalesce(p_answer, '')) <> '' then ' ' || btrim(p_answer) || '.' else '' end)), 'status', jsonb_build_object('booking_id', s.booking_id, 'special_id', s.id), p_user);
    update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = s.agency_id and kind = 'special_request' and status = 'open' and ref ->> 'special_id' = s.id::text;
  end if;
  perform travel.log_event(s.agency_id, 'special_' || p_status, p_actor, s.request, jsonb_build_object('customer_id', s.customer_id, 'booking_id', s.booking_id), p_user);
  return '{"ok": true}';
end $$;

-- ---- payments --------------------------------------------------------------------------------------------------------------------
-- {booking_id, direction, method, amount, currency, reference, note, status, proof_file_id, proof_reading, provider_ref, pay_url, supplier_id, paid_at}
create or replace function travel.record_payment(p_agency uuid, p jsonb, p_user uuid default null) returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; r numeric; pid uuid; cur text; amt numeric := travel.as_num(p ->> 'amount'); dir text := coalesce(p ->> 'direction', 'in'); st text := coalesce(p ->> 'status', 'received'); cu travel.customers%rowtype; m jsonb;
begin
  select * into b from travel.bookings where id = (p ->> 'booking_id')::uuid and agency_id = p_agency for update;
  if not found then return '{"ok": false, "reason": "no_such_booking"}'; end if;
  if amt is null or amt <= 0 then return '{"ok": false, "reason": "bad_amount"}'; end if;
  cur := upper(coalesce(nullif(p ->> 'currency', ''), b.currency)); r := travel.fx(p_agency, cur, b.currency);
  if r is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', cur); end if;
  m := travel.booking_money(b.id);
  if dir = 'refund' and round(amt * r, 2) > (m ->> 'paid')::numeric - (m ->> 'refunded')::numeric then return '{"ok": false, "reason": "more_than_was_paid"}'; end if;
  insert into travel.payments (agency_id, booking_id, customer_id, supplier_id, direction, kind, method, amount, currency, fx_rate, amount_booking, status, reference, proof_file_id, proof_reading, provider_ref, pay_url, note, recorded_by, checked_by, paid_at)
  values (p_agency, b.id, b.customer_id, (p ->> 'supplier_id')::uuid, dir, case dir when 'refund' then 'refund' when 'out' then 'supplier' else case when (m ->> 'paid')::numeric = 0 and amt * r < b.total then 'deposit' when amt * r >= (m ->> 'balance')::numeric then 'balance' else 'payment' end end,
          coalesce(p ->> 'method', 'bank_transfer'), amt, cur, r, round(amt * r, 2), st, coalesce(p ->> 'reference', ''), (p ->> 'proof_file_id')::uuid, p -> 'proof_reading', nullif(p ->> 'provider_ref', ''), nullif(p ->> 'pay_url', ''), coalesce(p ->> 'note', ''), p_user,
          case when st = 'received' then p_user end, coalesce((p ->> 'paid_at')::timestamptz, now()))
  returning id into pid;
  if st = 'to_check' then
    perform travel.add_task(p_agency, 'payment_check', 'Check a transfer for ' || b.number, travel.money(amt, cur), jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id, 'payment_id', pid, 'conversation_id', b.conversation_id), now() + interval '4 hours', 'high');
    perform travel.log_event(p_agency, 'payment_to_check', 'customer', b.number || ' · ' || travel.money(amt, cur), jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'amount', amt, 'currency', cur));
  elsif st = 'received' then perform travel.payment_in(pid, p_user); end if;
  return jsonb_build_object('ok', true, 'payment_id', pid, 'money', travel.booking_money(b.id));
end $$;
-- the money is in (typed by staff, a transfer checked, or the card provider's signed notice)
create or replace function travel.payment_in(p_payment uuid, p_user uuid default null) returns void
language plpgsql as $$
declare pm travel.payments%rowtype; b travel.bookings%rowtype; lang text;
begin
  select * into pm from travel.payments where id = p_payment; select * into b from travel.bookings where id = pm.booking_id;
  perform travel.log_event(pm.agency_id, case pm.direction when 'in' then 'payment_received' when 'refund' then 'refund_paid' else 'supplier_paid' end, case when p_user is null then 'system' else 'staff' end, b.number || ' · ' || travel.money(pm.amount, pm.currency),
    jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'amount', pm.amount, 'currency', pm.currency), p_user);
  perform travel.queue_sync(pm.agency_id, 'payment', pm.id);
  if pm.direction = 'in' then
    select c.lang into lang from travel.customers c where c.id = b.customer_id;
    perform travel.tell_booking(b.id, 'payment_received', jsonb_build_object('amount', travel.money(pm.amount, pm.currency, lang), 'balance', travel.money(greatest(0, (travel.booking_money(b.id) ->> 'balance')::numeric), b.currency, lang)));
    perform travel.booking_refresh(b.id, p_user);
  end if;
end $$;
create or replace function travel.check_payment(p_payment uuid, p_ok boolean, p_reason text default '', p_user uuid default null, p_amount numeric default null) returns jsonb
language plpgsql as $$
declare pm travel.payments%rowtype; begin
  select * into pm from travel.payments where id = p_payment and status in ('to_check', 'link_sent') for update;
  if not found then return '{"ok": false, "reason": "already_checked"}'; end if;
  if p_amount is not null and p_amount > 0 then update travel.payments set amount = p_amount, amount_booking = round(p_amount * fx_rate, 2) where id = p_payment; end if;
  update travel.payments set status = case when p_ok then 'received' else 'rejected' end, checked_by = p_user, paid_at = case when p_ok then now() else paid_at end, note = case when p_ok then note else left(coalesce(p_reason, ''), 300) end where id = p_payment;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = pm.agency_id and kind = 'payment_check' and status = 'open' and ref ->> 'payment_id' = p_payment::text;
  if p_ok then perform travel.payment_in(p_payment, p_user);
  else perform travel.tell_booking(pm.booking_id, 'payment_rejected', jsonb_build_object('reason', coalesce(nullif(p_reason, ''), '—'))); end if;
  return '{"ok": true}';
end $$;
create or replace function travel.issue_invoice(p_booking uuid) returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; cu travel.customers%rowtype; v travel.invoices%rowtype;
begin
  select * into b from travel.bookings where id = p_booking; select * into cu from travel.customers where id = b.customer_id;
  select * into v from travel.invoices where booking_id = p_booking and status = 'issued' and total = b.total;
  if found then return jsonb_build_object('ok', true, 'id', v.id, 'number', v.number, 'token', v.token, 'already', true); end if;
  update travel.invoices set status = 'void' where booking_id = p_booking and status = 'issued';
  -- the lines carry their share of any discount, so they add up to what is paid
  insert into travel.invoices (agency_id, booking_id, number, due_on, currency, total, bill_to, lines)
  select b.agency_id, b.id, travel.next_number(b.agency_id, 'INV'), b.balance_due_on, b.currency, b.total, jsonb_build_object('name', cu.name, 'phone', cu.phone, 'email', cu.email),
         coalesce(jsonb_agg(jsonb_build_object('title', i.title, 'title_ar', i.title_ar, 'qty', i.qty, 'start_date', i.start_date, 'amount', i.price) order by i.position), '[]')
           || case when b.total <> coalesce(sum(i.price), 0) then jsonb_build_array(jsonb_build_object('title', 'Discount / rounding', 'title_ar', 'خصم / تقريب', 'qty', 1, 'amount', b.total - coalesce(sum(i.price), 0))) else '[]'::jsonb end
    from travel.booking_items i where i.booking_id = p_booking and i.status <> 'cancelled' returning * into v;
  return jsonb_build_object('ok', true, 'id', v.id, 'number', v.number, 'token', v.token);
end $$;

-- ---- documents: who still owes us what ----------------------------------------------------------------------------------------------
create or replace function travel.doc_checklist(p_booking uuid) returns jsonb
language sql stable as $$
  with b as (select x.*, coalesce((select country from travel.destinations d join travel.packages p on p.destination_id = d.id where p.id = x.package_id),
                                  (select d.country from travel.booking_items i join travel.products p on p.id = i.product_id join travel.destinations d on d.id = p.destination_id where i.booking_id = x.id order by i.position limit 1)) as country
               from travel.bookings x where x.id = p_booking),
  need as (
    select distinct on (t.id, r.doc_kind) t.id as traveler_id, t.position, coalesce(nullif(t.full_name, ''), 'Traveler ' || (t.position + 1)) as traveler, r.doc_kind, r.note, b.start_date - r.days_before as due
      from b join travel.booking_travelers t on t.booking_id = b.id
      join travel.doc_requirements r on r.agency_id = b.agency_id and r.active and (r.trip_type is null or r.trip_type = b.trip_type) and (r.country is null or r.country = b.country)
     where r.applies_to = 'all' or (r.applies_to = 'adults' and t.kind = 'adult') or (r.applies_to = 'children' and t.kind <> 'adult') or (r.applies_to = 'lead' and t.is_lead)
        or (r.applies_to = 'women_under_45' and t.gender = 'f' and t.birth_date > b.start_date - interval '45 years')
     order by t.id, r.doc_kind, r.trip_type nulls last),
  st as (
    select n.*, d.id as document_id, coalesce(d.status, 'missing') as status, d.warnings, d.reject_reason from need n left join lateral (
      select * from travel.documents d where d.booking_id = p_booking and d.traveler_id = n.traveler_id and d.kind = n.doc_kind and d.direction = 'in' order by (d.status = 'verified') desc, d.created_at desc limit 1) d on true)
  select jsonb_build_object('needed', count(*), 'received', count(*) filter (where status in ('received', 'verified')), 'verified', count(*) filter (where status = 'verified'), 'missing', count(*) filter (where status in ('missing', 'rejected')),
    'items', coalesce(jsonb_agg(jsonb_build_object('traveler_id', traveler_id, 'traveler', traveler, 'kind', doc_kind, 'status', status, 'document_id', document_id, 'note', note, 'due', due, 'warnings', warnings, 'reject_reason', reject_reason) order by position, doc_kind), '[]'),
    'unassigned', (select count(*) from travel.documents where booking_id = p_booking and traveler_id is null and direction = 'in' and kind not in ('receipt'))) from st
$$;
create or replace function travel.doc_name(p_kind text, p_lang text) returns text language sql immutable as $$
  select coalesce((case when p_lang = 'ar' then '{"passport":"جواز السفر","photo":"الصورة الشخصية","national_id":"البطاقة","visa":"التأشيرة","ticket":"التذكرة","voucher":"قسيمة الفندق","insurance":"التأمين","receipt":"إيصال الدفع","birth_certificate":"شهادة الميلاد","marriage_certificate":"قسيمة الزواج","vaccination":"شهادة التطعيم","permit":"التصريح"}'
    else '{"passport":"passport","photo":"personal photo","national_id":"national ID","visa":"visa","ticket":"ticket","voucher":"hotel voucher","insurance":"insurance","receipt":"payment receipt","birth_certificate":"birth certificate","marriage_certificate":"marriage certificate","vaccination":"vaccination certificate","permit":"permit"}' end)::jsonb ->> p_kind, p_kind) $$;
create or replace function travel.missing_docs_text(p_booking uuid, p_lang text) returns text language sql stable as $$
  select string_agg('• ' || travel.doc_name(x ->> 'kind', p_lang) || ' — ' || case when p_lang = 'ar' then replace(x ->> 'traveler', 'Traveler', 'المسافر') else x ->> 'traveler' end, E'\n') from jsonb_array_elements(travel.doc_checklist(p_booking) -> 'items') x where x ->> 'status' in ('missing', 'rejected') $$;

-- a file that came in: filed under the right booking and traveler when that is certain, otherwise left for staff
-- {customer_id, conversation_id, booking_id, traveler_id, kind, file_id, extracted, warnings}
create or replace function travel.file_document(p_agency uuid, p jsonb) returns jsonb
language plpgsql as $$
declare bk uuid := (p ->> 'booking_id')::uuid; cu uuid := (p ->> 'customer_id')::uuid; tr uuid := (p ->> 'traveler_id')::uuid; x jsonb := coalesce(p -> 'extracted', '{}'); k text := coalesce(p ->> 'kind', 'other'); did uuid; nm text := travel.norm(x ->> 'full_name'); n int; warn text[] := travel.texts(p -> 'warnings'); b travel.bookings%rowtype; ex date;
begin
  if bk is null and cu is not null then
    select id into bk from travel.bookings where customer_id = cu and agency_id = p_agency and status not in ('completed', 'cancelled') order by start_date limit 1;
  end if;
  select * into b from travel.bookings where id = bk and agency_id = p_agency;
  if b.id is not null and tr is null and k in ('passport', 'photo', 'national_id', 'visa', 'birth_certificate', 'vaccination') then
    -- the same passport number, then the same name, then the only traveler still without this document
    select id into tr from travel.booking_travelers where booking_id = bk and passport_no is not null and passport_no = upper(x ->> 'number') limit 1;
    if tr is null and nm <> '' then
      select id into tr from (select t.id, (select count(*) from regexp_split_to_table(travel.norm(t.full_name), ' ') w where length(w) > 1 and ' ' || nm || ' ' like '% ' || w || ' %') as hits, cardinality(regexp_split_to_array(travel.norm(t.full_name), ' ')) as words
                                from travel.booking_travelers t where t.booking_id = bk and t.full_name <> '') s where hits >= least(2, words) order by hits desc limit 1;
    end if;
    if tr is null and k = 'passport' then
      select count(*), min(t.id::text)::uuid into n, tr from travel.booking_travelers t where t.booking_id = bk and t.full_name = '' and not exists (select 1 from travel.documents d where d.traveler_id = t.id and d.kind = k and d.status <> 'rejected')
         and (x ->> 'birth_date' is null or (t.kind = 'adult') = (travel.as_date(x ->> 'birth_date') <= b.start_date - interval '12 years'));
      if n <> 1 then tr := null; end if;
    end if;
  end if;
  ex := travel.as_date(x ->> 'expiry_date');
  -- somebody else's passport under this traveler: both names in Latin letters, and not one word in common
  if tr is not null and k in ('passport', 'visa', 'national_id') and nm ~ '[a-z]{2}' and exists (select 1 from travel.booking_travelers t where t.id = tr and travel.norm(t.full_name) ~ '[a-z]{2}'
       and not exists (select 1 from regexp_split_to_table(travel.norm(t.full_name), ' ') w where length(w) > 1 and ' ' || nm || ' ' like '% ' || w || ' %')) then warn := warn || 'name_differs'::text; end if;
  if k = 'passport' and ex is not null and b.id is not null and ex < b.end_date + interval '6 months' then warn := warn || 'expires_within_6_months_of_return'::text; end if;
  if k = 'passport' and ex is not null and ex < current_date then warn := warn || 'expired'::text; end if;
  insert into travel.documents (agency_id, customer_id, booking_id, traveler_id, conversation_id, kind, file_id, extracted, warnings) values (p_agency, coalesce(cu, b.customer_id), b.id, tr, (p ->> 'conversation_id')::uuid, k, (p ->> 'file_id')::uuid, x, warn) returning id into did;
  if tr is not null and k = 'passport' and not 'name_differs' = any (warn) then
    -- filled in from the document, waiting for a person to compare them (verified_at stays empty)
    update travel.booking_travelers set full_name = coalesce(nullif(full_name, ''), x ->> 'full_name'), passport_no = coalesce(upper(nullif(x ->> 'number', '')), passport_no), passport_expiry = coalesce(ex, passport_expiry), birth_date = coalesce(birth_date, travel.as_date(x ->> 'birth_date')),
           nationality = coalesce(nullif(nationality, ''), x ->> 'nationality'), gender = coalesce(gender, case lower(left(x ->> 'sex', 1)) when 'm' then 'm' when 'f' then 'f' end), visa_status = case when visa_status = 'not_started' then 'collecting' else visa_status end, verified_at = null where id = tr;
  end if;
  perform travel.add_task(p_agency, 'documents', 'Check a document: ' || travel.doc_name(k, 'en') || coalesce(' · ' || b.number, ''), array_to_string(warn, ', '), jsonb_build_object('customer_id', coalesce(cu, b.customer_id), 'booking_id', b.id, 'document_id', did), now() + interval '1 day');
  perform travel.log_event(p_agency, 'document_received', 'customer', travel.doc_name(k, 'en') || coalesce(' · ' || b.number, ''), jsonb_build_object('customer_id', coalesce(cu, b.customer_id), 'booking_id', b.id, 'conversation_id', p -> 'conversation_id', 'kind', k));
  return jsonb_build_object('ok', true, 'document_id', did, 'booking', b.number, 'traveler', (select full_name from travel.booking_travelers where id = tr), 'filed_under_traveler', tr is not null, 'warnings', to_jsonb(warn),
                            'still_missing', case when b.id is not null then travel.doc_checklist(b.id) -> 'missing' end);
end $$;
create or replace function travel.check_document(p_doc uuid, p_ok boolean, p_reason text default '', p_user uuid default null) returns jsonb
language plpgsql as $$
declare d travel.documents%rowtype; lang text;
begin
  update travel.documents set status = case when p_ok then 'verified' else 'rejected' end, reject_reason = case when p_ok then null else left(p_reason, 300) end, checked_by = p_user, checked_at = now() where id = p_doc returning * into d;
  if not found then return '{"ok": false}'; end if;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = d.agency_id and kind = 'documents' and status = 'open' and ref ->> 'document_id' = d.id::text;
  -- a person compared them: what the passport says is now what the trip says (it may have been held back when the name looked wrong)
  if p_ok and d.kind = 'passport' and d.traveler_id is not null then
    update travel.booking_travelers set verified_at = now(), verified_by = p_user, passport_no = coalesce(upper(nullif(d.extracted ->> 'number', '')), passport_no), passport_expiry = coalesce(travel.as_date(d.extracted ->> 'expiry_date'), passport_expiry) where id = d.traveler_id;
  end if;
  if not p_ok and d.customer_id is not null then
    select c.lang into lang from travel.customers c where c.id = d.customer_id;
    perform travel.queue_message(coalesce(d.conversation_id, travel.open_chat(d.customer_id)), travel.tpl(d.agency_id, 'document_rejected', lang, jsonb_build_object('document', travel.doc_name(d.kind, lang), 'reason', coalesce(nullif(p_reason, ''), '—'))), 'status', jsonb_build_object('booking_id', d.booking_id), p_user);
  end if;
  perform travel.log_event(d.agency_id, case when p_ok then 'document_verified' else 'document_rejected' end, 'staff', travel.doc_name(d.kind, 'en'), jsonb_build_object('customer_id', d.customer_id, 'booking_id', d.booking_id, 'kind', d.kind), p_user);
  return '{"ok": true}';
end $$;

-- ---- /t/<token>: the customer's trip page ---------------------------------------------------------------------------------------------
create or replace function travel.trip_view(p_token text) returns jsonb
language sql stable security definer set search_path = travel, pg_temp as $$
  select jsonb_build_object('id', b.id, 'agency_id', b.agency_id, 'number', b.number, 'title', b.title, 'status', b.status, 'trip_type', b.trip_type, 'start_date', b.start_date, 'end_date', b.end_date, 'adults', b.adults, 'child_ages', to_jsonb(b.child_ages), 'itinerary', b.itinerary, 'rating', b.rating,
    'emergency_contact', b.emergency_contact, 'customer', c.name, 'lang', c.lang, 'money', travel.booking_money(b.id) - array['cost', 'profit', 'supplier_paid', 'supplier_owed'],
    -- a card link the agency made and nobody has paid yet
    'pay', (select jsonb_build_object('url', y.pay_url, 'amount', y.amount, 'currency', y.currency) from travel.payments y where y.booking_id = b.id and y.status = 'link_sent' and y.pay_url is not null and y.created_at > now() - interval '3 days' order by y.created_at desc limit 1),
    'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'profile', ag.profile), 'timezone', ag.timezone,
    'image', (select images[1] from travel.packages where id = b.package_id), 'hotels', (select religious -> 'hotels' from travel.packages where id = b.package_id),
    'items', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', i.kind, 'title', i.title, 'title_ar', nullif(i.title_ar, ''), 'details', nullif(i.details, ''), 'start_date', i.start_date, 'end_date', i.end_date, 'nights', i.nights, 'qty', i.qty, 'meal_plan', i.meal_plan, 'status', i.status, 'ref', case when i.status = 'confirmed' then nullif(i.confirmation_ref, '') end,
                'driver', nullif(i.driver, ''), 'pickup', nullif(i.pickup, ''), 'address', p.attributes ->> 'address', 'image', p.images[1], 'depart_at', f.depart_at, 'arrive_at', f.arrive_at, 'baggage', nullif(f.baggage, ''))) order by i.start_date, i.position)
                from travel.booking_items i left join travel.products p on p.id = i.product_id left join travel.flight_fares f on f.id = i.fare_id where i.booking_id = b.id and i.status <> 'cancelled'),
    'travelers', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.full_name, 'kind', t.kind) order by t.position) from travel.booking_travelers t where t.booking_id = b.id),
    'special', (select jsonb_agg(jsonb_build_object('request', s.request, 'status', s.status, 'answer', s.answer) order by s.created_at) from travel.special_requests s where s.booking_id = b.id),
    'documents', travel.doc_checklist(b.id),
    'issued', (select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'name', f.name) order by d.created_at) from travel.documents d join travel.files f on f.id = d.file_id where d.booking_id = b.id and d.direction = 'out' and d.shared and f.bytes is not null))
    from travel.bookings b join travel.customers c on c.id = b.customer_id join travel.agencies ag on ag.id = b.agency_id where b.token = p_token
$$;
create or replace function travel.rate_trip(p_token text, p_rating int, p_note text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare b travel.bookings%rowtype;
begin
  update travel.bookings set rating = p_rating, rating_note = left(p_note, 1000) where token = p_token and status in ('travelling', 'completed') and p_rating between 1 and 5 returning * into b;
  if not found then return '{"ok": false}'; end if;
  perform travel.log_event(b.agency_id, 'rating', 'customer', b.number || ' · ' || p_rating || '/5', jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'rating', p_rating));
  if p_rating <= 3 then perform travel.add_task(b.agency_id, 'follow_up', 'Call about a ' || p_rating || '/5 trip: ' || b.number, p_note, jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now() + interval '1 day', 'high'); end if;
  return '{"ok": true}';
end $$;


-- ==== 007_engine.sql ====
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


-- ==== 008_groups.sql ====
-- =====================================================================
-- Everwake Travel · 008 · groups: Umrah, Hajj and escorted trips
--
--   auto_rooms       the rooming list of a departure, city by city: families stay together,
--                    everyone else shares with people of the same gender and the same room size
--   auto_seats       the bus, bookings kept side by side
--   group_view       one departure for the operations screen: who, which room, visa, papers, money
--   set_visa         one traveler's visa, or a whole group's
-- =====================================================================

-- the people of a departure (infants need neither a bed nor a seat)
create or replace function travel.group_people(p_departure uuid) returns table (
  traveler_id uuid, booking_id uuid, number text, ord int, full_name text, kind text, gender text, sharing text, booked_at timestamptz)
language sql stable as $$
  select t.id, b.id, b.number, t.position, t.full_name, t.kind, t.gender,
         coalesce(t.sharing, (select x.sharing from travel.booking_travelers x where x.booking_id = b.id and x.sharing is not null order by x.position limit 1), 'quad'), b.created_at
    from travel.bookings b join travel.booking_travelers t on t.booking_id = b.id
   where b.departure_id = p_departure and b.status <> 'cancelled'
$$;
create or replace function travel.beds_of(p_sharing text) returns int language sql immutable as $$
  select case p_sharing when 'single' then 1 when 'double' then 2 when 'triple' then 3 when 'quint' then 5 else 4 end $$;

create or replace function travel.auto_rooms(p_departure uuid, p_city text, p_user uuid default null) returns jsonb
language plpgsql as $$
declare d travel.departures%rowtype; b record; p record; rid uuid; free int; size int; pos int := 0; placed int := 0; unplaced jsonb := '[]'; g text;
begin
  select * into d from travel.departures where id = p_departure for update;
  if not found then return '{"ok": false, "reason": "no_such_departure"}'; end if;
  delete from travel.group_rooms where departure_id = p_departure and city = p_city;
  -- parties with children, or men and women together: their own rooms, filled in order
  for b in select x.booking_id, min(x.sharing) as sharing, count(*) filter (where x.kind <> 'infant') as n, min(x.booked_at) as at from travel.group_people(p_departure) x
            group by x.booking_id having bool_or(x.kind <> 'adult') or (count(distinct x.gender) > 1) order by min(x.booked_at) loop
    size := travel.beds_of(b.sharing); free := 0;
    for p in select * from travel.group_people(p_departure) x where x.booking_id = b.booking_id and x.kind <> 'infant' order by x.ord loop
      if free = 0 then
        insert into travel.group_rooms (agency_id, departure_id, city, beds, who, position) values (d.agency_id, d.id, p_city, size, 'family', pos) returning id into rid; pos := pos + 1; free := size;
      end if;
      insert into travel.group_room_members (room_id, traveler_id, agency_id) values (rid, p.traveler_id, d.agency_id); free := free - 1; placed := placed + 1;
    end loop;
  end loop;
  -- the others: men with men, women with women, the same booking side by side
  foreach g in array '{m,f}'::text[] loop
    for size in 1..5 loop
      free := 0;
      for p in select * from travel.group_people(p_departure) x where x.gender = g and x.kind = 'adult' and travel.beds_of(x.sharing) = size
                 and not exists (select 1 from travel.group_people(p_departure) y where y.booking_id = x.booking_id and (y.kind <> 'adult' or (y.gender is not null and y.gender <> g)))
               order by x.booked_at, x.booking_id, x.ord loop
        if free = 0 then
          insert into travel.group_rooms (agency_id, departure_id, city, beds, who, position) values (d.agency_id, d.id, p_city, size, case g when 'm' then 'men' else 'women' end, pos) returning id into rid; pos := pos + 1; free := size;
        end if;
        insert into travel.group_room_members (room_id, traveler_id, agency_id) values (rid, p.traveler_id, d.agency_id); free := free - 1; placed := placed + 1;
      end loop;
    end loop;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('traveler_id', x.traveler_id, 'name', x.full_name, 'booking', x.number, 'why', 'gender_unknown') order by x.number, x.ord), '[]') into unplaced
    from travel.group_people(p_departure) x where x.kind <> 'infant' and not exists (select 1 from travel.group_room_members m join travel.group_rooms r on r.id = m.room_id where r.departure_id = p_departure and r.city = p_city and m.traveler_id = x.traveler_id);
  return jsonb_build_object('ok', true, 'rooms', pos, 'placed', placed, 'unplaced', unplaced);
end $$;

-- p_room null: out of every room of that city. Never two strangers of different gender, never more people than beds.
create or replace function travel.move_to_room(p_departure uuid, p_city text, p_traveler uuid, p_room uuid) returns jsonb
language plpgsql as $$
declare r travel.group_rooms%rowtype; t record; n int; clash text;
begin
  select * into t from travel.group_people(p_departure) x where x.traveler_id = p_traveler; if not found then return '{"ok": false, "reason": "not_in_this_group"}'; end if;
  if p_room is not null then
    select * into r from travel.group_rooms where id = p_room and departure_id = p_departure and city = p_city for update; if not found then return '{"ok": false, "reason": "no_such_room"}'; end if;
    select count(*) into n from travel.group_room_members where room_id = p_room and traveler_id <> p_traveler;
    if n >= r.beds then return '{"ok": false, "reason": "room_full"}'; end if;
    select x.full_name into clash from travel.group_room_members m join travel.group_people(p_departure) x on x.traveler_id = m.traveler_id
     where m.room_id = p_room and m.traveler_id <> p_traveler and x.booking_id <> t.booking_id and (x.gender is distinct from t.gender or t.gender is null) limit 1;
    if clash is not null then return jsonb_build_object('ok', false, 'reason', 'different_gender', 'with', clash); end if;
  end if;
  delete from travel.group_room_members m using travel.group_rooms x where x.id = m.room_id and x.departure_id = p_departure and x.city = p_city and m.traveler_id = p_traveler;
  if p_room is not null then
    insert into travel.group_room_members (room_id, traveler_id, agency_id) values (p_room, p_traveler, r.agency_id);
    update travel.group_rooms set who = case when (select count(distinct x.booking_id) from travel.group_room_members m join travel.group_people(p_departure) x on x.traveler_id = m.traveler_id where m.room_id = p_room) = 1
      and (select count(distinct x.gender) from travel.group_room_members m join travel.group_people(p_departure) x on x.traveler_id = m.traveler_id where m.room_id = p_room) > 1 then 'family' when t.gender = 'f' then 'women' when t.gender = 'm' then 'men' else who end where id = p_room;
  end if;
  return '{"ok": true}';
end $$;

create or replace function travel.auto_seats(p_departure uuid) returns jsonb
language plpgsql as $$
declare d travel.departures%rowtype; p record; bus int := 1; seat int := 0; n int := 0; party int; last uuid;
begin
  select * into d from travel.departures where id = p_departure for update; if not found then return '{"ok": false}'; end if;
  delete from travel.group_seats where departure_id = p_departure;
  for p in select * from travel.group_people(p_departure) x where x.kind <> 'infant' order by x.booked_at, x.booking_id, x.ord loop
    if p.booking_id is distinct from last then
      select count(*) into party from travel.group_people(p_departure) x where x.booking_id = p.booking_id and x.kind <> 'infant';
      -- a party that no longer fits starts on the next bus, unless it is bigger than a bus
      if seat + party > d.bus_seats and party <= d.bus_seats and seat > 0 then bus := bus + 1; seat := 0; end if;
      last := p.booking_id;
    end if;
    if seat >= d.bus_seats then bus := bus + 1; seat := 0; end if;
    seat := seat + 1; n := n + 1;
    insert into travel.group_seats (departure_id, traveler_id, agency_id, bus_no, seat_no) values (d.id, p.traveler_id, d.agency_id, bus, seat);
  end loop;
  return jsonb_build_object('ok', true, 'buses', case when n = 0 then 0 else bus end, 'seated', n);
end $$;

create or replace function travel.set_visa(p_travelers uuid[], p_status text, p_ref text default '', p_user uuid default null) returns int
language plpgsql as $$
declare n int; r record;
begin
  update travel.booking_travelers set visa_status = p_status, visa_ref = coalesce(nullif(p_ref, ''), visa_ref) where id = any (p_travelers); get diagnostics n = row_count;
  for r in select b.id, b.agency_id, b.customer_id, b.number, count(*) as k from travel.booking_travelers t join travel.bookings b on b.id = t.booking_id where t.id = any (p_travelers) group by b.id loop
    perform travel.log_event(r.agency_id, 'visa_' || p_status, 'staff', r.number || ' · ' || r.k, jsonb_build_object('customer_id', r.customer_id, 'booking_id', r.id, 'number', r.number, 'count', r.k), p_user);
    if p_status = 'rejected' then perform travel.add_task(r.agency_id, 'documents', 'Visa refused: ' || r.number, p_ref, jsonb_build_object('booking_id', r.id, 'customer_id', r.customer_id), now() + interval '4 hours', 'urgent'); end if;
  end loop;
  return n;
end $$;

create or replace function travel.group_view(p_departure uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', d.id, 'package', k.name, 'package_ar', coalesce(nullif(k.name_ar, ''), k.name), 'package_id', k.id, 'type', k.type, 'religious', k.religious, 'start_date', d.start_date, 'end_date', coalesce(d.end_date, d.start_date + k.nights), 'status', d.status,
    'seats_total', d.seats_total, 'seats_sold', d.seats_sold, 'leader_name', d.leader_name, 'leader_phone', d.leader_phone, 'bus_seats', d.bus_seats, 'notes', d.notes,
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', g.traveler_id, 'booking_id', g.booking_id, 'booking', g.number, 'name', g.full_name, 'kind', g.kind, 'gender', g.gender, 'sharing', g.sharing, 'relation', t.relation, 'mobility', t.mobility, 'dietary', t.dietary,
                  'passport_no', t.passport_no, 'passport_expiry', t.passport_expiry, 'nationality', t.nationality, 'birth_date', t.birth_date, 'verified', t.verified_at is not null, 'visa', t.visa_status, 'visa_ref', t.visa_ref, 'phone', c.phone, 'booking_status', b.status,
                  'bus', s.bus_no, 'seat', s.seat_no) order by g.booked_at, g.booking_id, g.ord), '[]')
                 from travel.group_people(d.id) g join travel.booking_travelers t on t.id = g.traveler_id join travel.bookings b on b.id = g.booking_id join travel.customers c on c.id = b.customer_id left join travel.group_seats s on s.departure_id = d.id and s.traveler_id = g.traveler_id),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'city', r.city, 'room_no', r.room_no, 'beds', r.beds, 'who', r.who, 'members', (select coalesce(jsonb_agg(m.traveler_id), '[]') from travel.group_room_members m where m.room_id = r.id)) order by r.city, r.position), '[]') from travel.group_rooms r where r.departure_id = d.id),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'customer', c.name, 'status', b.status, 'money', travel.booking_money(b.id), 'documents', travel.doc_checklist(b.id) - array['items']) order by b.created_at), '[]') from travel.bookings b join travel.customers c on c.id = b.customer_id where b.departure_id = d.id and b.status <> 'cancelled'))
    from travel.departures d join travel.packages k on k.id = d.package_id where d.id = p_departure
$$;


-- ==== 009_intelligence.sql ====
-- =====================================================================
-- Everwake Travel · 009 · knowing how the business is doing
--
--   overview           the dashboard's first screen: what needs somebody now, what happens this week
--   analytics          a period: sales, profit, conversion step by step, destinations, channels, people, the AI
--   forecast           next months, from what is already booked and what past months did — or "not enough data yet"
--   copilot_read       what the staff copilot may look up
--   copilot_run        what it may do, once a person has pressed Confirm
-- Amounts are in the agency's base currency.
-- =====================================================================

create or replace function travel.to_base(p_agency uuid, p_amount numeric, p_currency text) returns numeric
language sql stable as $$ select round(p_amount * coalesce(travel.fx(p_agency, p_currency, (select base_currency from travel.agencies where id = p_agency)), 0), 2) $$;

create or replace function travel.overview(p_agency uuid) returns jsonb
language sql stable as $$
  with a as (select *, travel.today(id) as d, (now() at time zone timezone)::date as n from travel.agencies where id = p_agency),
  day0 as (select (a.d::timestamp at time zone a.timezone) as t from a),
  bk as (select b.*, travel.booking_money(b.id) as m from travel.bookings b where b.agency_id = p_agency and b.status not in ('cancelled', 'completed'))
  select jsonb_build_object('currency', a.base_currency, 'today', a.d,
    'waiting_chats', (select count(*) from travel.conversations where agency_id = p_agency and attention is not null) + (select count(*) from travel.conversations c where c.agency_id = p_agency and c.mode = 'human' and c.last_inbound_at > coalesce(c.last_outbound_at, '-infinity')),
    'questions', (select count(*) from travel.team_questions where agency_id = p_agency and answer is null),
    'payments_to_check', (select count(*) from travel.payments where agency_id = p_agency and status = 'to_check'),
    'documents_to_check', (select count(*) from travel.documents where agency_id = p_agency and status = 'received' and direction = 'in'),
    'to_verify', (select count(*) from bk where status = 'requested'), 'suppliers_waiting', (select count(*) from travel.supplier_requests where agency_id = p_agency and status in ('sent', 'viewed')),
    'declined_items', (select count(*) from travel.booking_items i join bk on bk.id = i.booking_id where i.status = 'declined'),
    'tasks_open', (select count(*) from travel.tasks where agency_id = p_agency and status = 'open'), 'tasks_late', (select count(*) from travel.tasks where agency_id = p_agency and status = 'open' and due_at < now()),
    'today_messages', (select count(*) from travel.messages, day0 where agency_id = p_agency and direction = 'in' and created_at >= day0.t),
    'today_leads', (select count(*) from travel.leads, day0 where agency_id = p_agency and created_at >= day0.t),
    'today_offers', (select count(*) from travel.quotes, day0 where agency_id = p_agency and sent_at >= day0.t),
    'today_bookings', (select count(*) from travel.bookings, day0 where agency_id = p_agency and created_at >= day0.t and status <> 'cancelled'),
    'today_received', (select coalesce(sum(travel.to_base(p_agency, amount, currency)), 0) from travel.payments, day0 where agency_id = p_agency and direction = 'in' and status = 'received' and paid_at >= day0.t),
    'month_sales', (select coalesce(sum(travel.to_base(p_agency, total, currency)), 0) from travel.bookings where agency_id = p_agency and status <> 'cancelled' and (created_at at time zone a.timezone)::date >= date_trunc('month', a.d)::date),
    'month_profit', (select coalesce(sum(travel.to_base(p_agency, total - cost, currency)), 0) from travel.bookings where agency_id = p_agency and status <> 'cancelled' and (created_at at time zone a.timezone)::date >= date_trunc('month', a.d)::date),
    -- the same number of days of last month, so the comparison is fair
    'last_month_sales', (select coalesce(sum(travel.to_base(p_agency, total, currency)), 0) from travel.bookings where agency_id = p_agency and status <> 'cancelled' and (created_at at time zone a.timezone)::date between (date_trunc('month', a.d) - interval '1 month')::date and (a.d - interval '1 month')::date),
    'to_collect', (select coalesce(sum(travel.to_base(p_agency, (m ->> 'balance')::numeric, currency)), 0) from bk where status in ('awaiting_payment', 'confirmed', 'documents_issued')),
    'travelling_now', (select count(*) from bk where status = 'travelling'), 'travellers_now', (select coalesce(sum(adults + cardinality(child_ages)), 0) from bk where status = 'travelling'),
    'departures', (select coalesce(jsonb_agg(x order by x ->> 'start_date'), '[]') from (select jsonb_build_object('id', b.id, 'number', b.number, 'title', b.title, 'customer', c.name, 'start_date', b.start_date, 'status', b.status, 'people', b.adults + cardinality(b.child_ages), 'balance', b.m -> 'balance', 'currency', b.currency, 'documents_missing', travel.doc_checklist(b.id) -> 'missing') as x
                     from bk b join travel.customers c on c.id = b.customer_id where b.start_date between a.d and a.d + 14 order by b.start_date limit 8) s),
    'hot_leads', (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('id', l.id, 'customer', c.name, 'customer_id', c.id, 'title', l.title, 'stage', l.stage, 'score', l.score, 'reasons', l.score_reasons, 'conversation_id', l.conversation_id, 'budget', l.budget, 'budget_currency', l.budget_currency) as x
                     from travel.leads l join travel.customers c on c.id = l.customer_id where l.agency_id = p_agency and l.stage not in ('won', 'lost') and l.score >= 45 order by l.score desc, l.updated_at desc limit 6) s),
    'sales_days', (select jsonb_agg(jsonb_build_object('day', d, 'sales', coalesce((select sum(travel.to_base(p_agency, b.total, b.currency)) from travel.bookings b where b.agency_id = p_agency and b.status <> 'cancelled' and (b.created_at at time zone a.timezone)::date = d), 0), 'bookings', (select count(*) from travel.bookings b where b.agency_id = p_agency and b.status <> 'cancelled' and (b.created_at at time zone a.timezone)::date = d)) order by d)
                      from (select generate_series(a.d - 29, a.d, interval '1 day')::date as d) g))
    from a
$$;

create or replace function travel.analytics(p_agency uuid, p_from date, p_to date) returns jsonb
language sql stable as $$
  with a as (select * from travel.agencies where id = p_agency),
  t as (select p_from::timestamp at time zone timezone as f, (p_to + 1)::timestamp at time zone timezone as u from a),
  b as (select x.*, travel.to_base(p_agency, x.total, x.currency) as sale, travel.to_base(p_agency, x.total - x.cost, x.currency) as gain from travel.bookings x, t where x.agency_id = p_agency and x.created_at >= t.f and x.created_at < t.u),
  ok as (select * from b where status <> 'cancelled'),
  l as (select x.*, exists (select 1 from travel.quotes q where q.lead_id = x.id) as quoted, exists (select 1 from travel.quotes q where q.lead_id = x.id and q.viewed_at is not null) as opened, exists (select 1 from travel.bookings k where k.lead_id = x.id and k.status <> 'cancelled') as booked
          from travel.leads x, t where x.agency_id = p_agency and x.created_at >= t.f and x.created_at < t.u),
  -- how long a customer waited: from their message to the next thing we sent
  waits as (select m.id, r.author, extract(epoch from r.created_at - m.created_at) as s from travel.messages m, t, lateral (select author, created_at from travel.messages x where x.conversation_id = m.conversation_id and x.direction = 'out' and x.id > m.id and x.author in ('agent', 'staff') order by x.id limit 1) r
             where m.agency_id = p_agency and m.direction = 'in' and m.author = 'customer' and m.created_at >= t.f and m.created_at < t.u
               and not exists (select 1 from travel.messages y where y.conversation_id = m.conversation_id and y.id = (select max(z.id) from travel.messages z where z.conversation_id = m.conversation_id and z.id < m.id) and y.direction = 'in'))
  select jsonb_build_object('currency', a.base_currency, 'from', p_from, 'to', p_to,
    'sales', (select coalesce(sum(sale), 0) from ok), 'profit', (select coalesce(sum(gain), 0) from ok), 'bookings', (select count(*) from ok), 'cancelled', (select count(*) from b where status = 'cancelled'), 'confirmed', (select count(*) from ok where confirmed_at is not null),
    'average', (select coalesce(round(avg(sale), 0), 0) from ok), 'travellers', (select coalesce(sum(adults + cardinality(child_ages)), 0) from ok),
    'received', (select coalesce(sum(travel.to_base(p_agency, amount, currency)) filter (where direction = 'in'), 0) from travel.payments, t where agency_id = p_agency and status = 'received' and paid_at >= t.f and paid_at < t.u),
    'refunded', (select coalesce(sum(travel.to_base(p_agency, amount, currency)) filter (where direction = 'refund'), 0) from travel.payments, t where agency_id = p_agency and status = 'received' and paid_at >= t.f and paid_at < t.u),
    'paid_out', (select coalesce(sum(travel.to_base(p_agency, amount, currency)) filter (where direction = 'out'), 0) from travel.payments, t where agency_id = p_agency and status = 'received' and paid_at >= t.f and paid_at < t.u),
    'discounts', (select coalesce(sum(travel.to_base(p_agency, d.granted, q.currency)), 0) from travel.discount_log d join travel.quotes q on q.id = d.quote_id, t where d.agency_id = p_agency and d.created_at >= t.f and d.created_at < t.u),
    'funnel', (select jsonb_build_object('leads', count(*), 'quoted', count(*) filter (where quoted), 'opened', count(*) filter (where opened), 'booked', count(*) filter (where booked), 'lost', count(*) filter (where stage = 'lost')) from l),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'sales', s, 'profit', g, 'bookings', n) order by m), '[]') from (select date_trunc('month', created_at at time zone a.timezone) as m, sum(sale) as s, sum(gain) as g, count(*) as n from ok group by 1) x),
    'destinations', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'name_ar', name_ar, 'bookings', n, 'sales', s, 'profit', g, 'leads', leads) order by s desc nulls last, leads desc), '[]') from (
        select d.name, coalesce(nullif(d.name_ar, ''), d.name) as name_ar, (select count(*) from ok join travel.leads y on y.id = ok.lead_id where y.destination_id = d.id) as n, (select coalesce(sum(ok.sale), 0) from ok join travel.leads y on y.id = ok.lead_id where y.destination_id = d.id) as s,
               (select coalesce(sum(ok.gain), 0) from ok join travel.leads y on y.id = ok.lead_id where y.destination_id = d.id) as g, (select count(*) from l where l.destination_id = d.id) as leads
          from travel.destinations d where d.agency_id = p_agency) x where n > 0 or leads > 0),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('type', ty, 'bookings', n, 'sales', s, 'profit', g) order by s desc), '[]') from (select coalesce(trip_type, 'other') as ty, count(*) as n, sum(sale) as s, sum(gain) as g from ok group by 1) x),
    'channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', source, 'leads', n, 'booked', w) order by n desc), '[]') from (select source, count(*) as n, count(*) filter (where booked) as w from l group by 1) x),
    'made_by', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'bookings', n, 'sales', s)), '[]') from (select source, count(*) as n, sum(sale) as s from ok group by 1) x),
    'lost', (select coalesce(jsonb_agg(jsonb_build_object('reason', r, 'n', n) order by n desc), '[]') from (select coalesce(nullif(lost_reason, ''), 'not_said') as r, count(*) as n from l where stage = 'lost' group by 1) x),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', coalesce(nullif(u.name, ''), u.username), 'role', m.role, 'leads', (select count(*) from l where assigned_to = u.id), 'bookings', (select count(*) from ok where assigned_to = u.id), 'sales', (select coalesce(sum(sale), 0) from ok where assigned_to = u.id),
          'messages', (select count(*) from travel.messages x, t where x.agency_id = p_agency and x.user_id = u.id and x.created_at >= t.f and x.created_at < t.u), 'tasks_done', (select count(*) from travel.tasks x, t where x.agency_id = p_agency and x.done_by = u.id and x.done_at >= t.f and x.done_at < t.u),
          'tasks_late', (select count(*) from travel.tasks x where x.agency_id = p_agency and x.assignee_id = u.id and x.status = 'open' and x.due_at < now())) order by m.created_at), '[]') from travel.agency_members m join travel.users u on u.id = m.user_id where m.agency_id = p_agency and m.active),
    'suppliers', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'asked', n, 'confirmed', c, 'hours', h, 'spend', sp) order by sp desc), '[]') from (select r.supplier_id, count(*) as n, count(*) filter (where r.status = 'confirmed') as c, round(avg(extract(epoch from r.answered_at - r.sent_at) / 3600)::numeric, 1) as h, coalesce((select sum(travel.to_base(p_agency, i.cost, k.currency)) from travel.booking_items i join ok k on k.id = i.booking_id where i.supplier_id = r.supplier_id), 0) as sp
          from travel.supplier_requests r, t where r.agency_id = p_agency and r.sent_at >= t.f and r.sent_at < t.u and r.status <> 'cancelled' group by 1) x join travel.suppliers s on s.id = x.supplier_id),
    'ai', jsonb_build_object('turns', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.created_at >= t.f and x.created_at < t.u), 'conversations', (select count(distinct conversation_id) from travel.messages x, t where x.agency_id = p_agency and x.author = 'agent' and x.created_at >= t.f and x.created_at < t.u),
          'handoffs', (select count(*) from travel.events x, t where x.agency_id = p_agency and x.kind = 'handoff' and x.at >= t.f and x.at < t.u), 'repaired', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.repaired and x.created_at >= t.f and x.created_at < t.u),
          'cost_usd', (select coalesce(sum(cost_usd), 0) from travel.ai_usage x, t where x.agency_id = p_agency and x.at >= t.f and x.at < t.u), 'by_step', (select coalesce(jsonb_agg(jsonb_build_object('step', step, 'calls', n, 'cost_usd', c) order by c desc), '[]') from (select step, count(*) as n, sum(cost_usd) as c from travel.ai_usage x, t where x.agency_id = p_agency and x.at >= t.f and x.at < t.u group by 1) y),
          'agent_wait_s', (select round(percentile_cont(0.5) within group (order by s)::numeric, 0) from waits where author = 'agent'), 'staff_wait_s', (select round(percentile_cont(0.5) within group (order by s)::numeric, 0) from waits where author = 'staff'),
          'good', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.verdict = 'good' and x.created_at >= t.f and x.created_at < t.u), 'wrong', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.verdict = 'wrong' and x.created_at >= t.f and x.created_at < t.u)))
    from a
$$;

-- The next three months of sales: the average of the last complete months, and the spread between them.
-- Fewer than three months with real sales: it says so instead of drawing a line through noise.
create or replace function travel.forecast(p_agency uuid) returns jsonb
language sql stable as $$
  with d as (select date_trunc('month', travel.today(p_agency))::date as m0),
  m as (select g::date as month, coalesce(sum(travel.to_base(p_agency, b.total, b.currency)), 0) as sales, count(b.id) as n from d, generate_series(d.m0 - interval '12 months', d.m0 - interval '1 month', interval '1 month') g
          left join travel.bookings b on b.agency_id = p_agency and b.status <> 'cancelled' and date_trunc('month', b.created_at at time zone (select timezone from travel.agencies where id = p_agency)) = g group by 1),
  live as (select * from m where month >= (select min(month) from m where n > 0)),
  last as (select * from live order by month desc limit 6)
  select jsonb_build_object('months_on_file', (select count(*) from live), 'bookings_on_file', (select coalesce(sum(n), 0) from live), 'enough', (select count(*) >= 3 and sum(n) >= 15 from live), 'history', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(month, 'YYYY-MM'), 'sales', sales, 'bookings', n) order by month), '[]') from live),
    'monthly', case when (select count(*) >= 3 and sum(n) >= 15 from live) then (select jsonb_build_object('expected', round(avg(sales)), 'low', round(greatest(0, avg(sales) - stddev_samp(sales))), 'high', round(avg(sales) + stddev_samp(sales)), 'from_months', count(*)) from last) end,
    -- already sold, by the month people travel: not an estimate
    'on_the_books', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(mm, 'YYYY-MM'), 'bookings', n, 'sales', s, 'people', p) order by mm), '[]') from (select date_trunc('month', start_date) as mm, count(*) as n, sum(travel.to_base(p_agency, total, currency)) as s, sum(adults + cardinality(child_ages)) as p from travel.bookings, d where agency_id = p_agency and status not in ('cancelled', 'completed') and start_date >= d.m0 and start_date < d.m0 + interval '6 months' group by 1) x),
    'demand', (select coalesce(jsonb_agg(jsonb_build_object('destination', dest, 'now', n1, 'before', n0) order by n1 desc), '[]') from (select coalesce((select name from travel.destinations where id = destination_id), destination) as dest, count(*) filter (where created_at > now() - interval '30 days') as n1, count(*) filter (where created_at <= now() - interval '30 days') as n0
                 from travel.leads where agency_id = p_agency and destination <> '' and created_at > now() - interval '60 days' group by 1) x where n1 + n0 >= 3))
$$;

-- ---- the staff copilot -------------------------------------------------------------------------------------------
create or replace function travel.copilot_read(p_agency uuid, p_name text, a jsonb) returns jsonb
language plpgsql stable as $$
declare q text := travel.norm(a ->> 'text'); n int := least(greatest(coalesce(travel.as_num(a ->> 'limit')::int, 15), 1), 40); d0 date := travel.today(p_agency);
begin
  a := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(a, '{}')) e where e.value not in ('null', '""')), '{}');
  case p_name
  when 'find_customers' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('customer_id', c.id, 'name', c.name, 'phone', c.phone, 'kind', c.kind, 'nationality', c.nationality, 'last_seen', c.last_seen_at::date, 'bookings', (select count(*) from travel.bookings b where b.customer_id = c.id), 'conversation_id', travel.latest_conversation(c.id), 'lead', (select l.title || ' (' || l.stage || ', score ' || l.score || ')' from travel.leads l where l.customer_id = c.id order by l.updated_at desc limit 1)) as x
     from travel.customers c where c.agency_id = p_agency and c.merged_into is null and (coalesce(q, '') = '' or travel.norm(c.name) like '%' || q || '%' or c.phone like '%' || regexp_replace(q, '\D', '', 'g') || '%' and regexp_replace(q, '\D', '', 'g') <> '' or c.email like '%' || q || '%') and (a ->> 'kind' is null or c.kind = a ->> 'kind') order by c.last_seen_at desc limit n) s);
  when 'find_leads' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('lead_id', l.id, 'customer', c.name, 'customer_id', c.id, 'conversation_id', l.conversation_id, 'title', l.title, 'stage', l.stage, 'score', l.score, 'why', l.score_reasons, 'destination', l.destination, 'start_date', l.start_date, 'people', coalesce(l.adults, 0) + cardinality(l.child_ages), 'budget', l.budget, 'budget_currency', l.budget_currency, 'last_message', (select last_inbound_at::date from travel.conversations v where v.id = l.conversation_id)) as x
     from travel.leads l join travel.customers c on c.id = l.customer_id where l.agency_id = p_agency and (a ->> 'stage' is null and l.stage not in ('won', 'lost') or l.stage = a ->> 'stage') and (coalesce(q, '') = '' or travel.norm(l.destination || ' ' || l.title || ' ' || c.name) like '%' || q || '%') and (a ->> 'trip_type' is null or l.trip_type = a ->> 'trip_type') and l.score >= coalesce(travel.as_num(a ->> 'min_score'), 0) order by l.score desc, l.updated_at desc limit n) s);
  when 'find_bookings' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('booking_id', b.id, 'number', b.number, 'customer', c.name, 'customer_id', c.id, 'title', b.title, 'status', b.status, 'start_date', b.start_date, 'end_date', b.end_date, 'people', b.adults + cardinality(b.child_ages), 'total', b.total, 'currency', b.currency, 'balance', travel.booking_money(b.id) -> 'balance', 'documents_missing', travel.doc_checklist(b.id) -> 'missing', 'services_not_confirmed', (select count(*) from travel.booking_items i where i.booking_id = b.id and i.status not in ('confirmed', 'cancelled'))) as x
     from travel.bookings b join travel.customers c on c.id = b.customer_id where b.agency_id = p_agency and (a ->> 'status' is null or b.status = a ->> 'status') and (travel.as_date(a ->> 'travel_from') is null or b.start_date >= travel.as_date(a ->> 'travel_from')) and (travel.as_date(a ->> 'travel_to') is null or b.start_date <= travel.as_date(a ->> 'travel_to'))
       and (coalesce(q, '') = '' or travel.norm(b.number || ' ' || b.title || ' ' || c.name) like '%' || q || '%') and (coalesce((a ->> 'missing_documents')::boolean, false) is false or (b.status not in ('cancelled', 'completed') and (travel.doc_checklist(b.id) ->> 'missing')::int > 0)) and (coalesce((a ->> 'unpaid')::boolean, false) is false or (b.status not in ('cancelled') and (travel.booking_money(b.id) ->> 'balance')::numeric > 0)) order by b.start_date limit n) s);
  when 'booking_details' then return (select jsonb_build_object('booking_id', b.id, 'number', b.number, 'customer', c.name, 'customer_id', c.id, 'conversation_id', b.conversation_id, 'title', b.title, 'status', b.status, 'start_date', b.start_date, 'end_date', b.end_date, 'money', travel.booking_money(b.id), 'documents', travel.doc_checklist(b.id),
       'services', (select jsonb_agg(jsonb_build_object('title', i.title, 'date', i.start_date, 'status', i.status, 'supplier', (select name from travel.suppliers where id = i.supplier_id), 'ref', i.confirmation_ref) order by i.position) from travel.booking_items i where i.booking_id = b.id),
       'special_requests', (select jsonb_agg(jsonb_build_object('request', s.request, 'status', s.status)) from travel.special_requests s where s.booking_id = b.id)) from travel.bookings b join travel.customers c on c.id = b.customer_id where b.agency_id = p_agency and (b.number = upper(a ->> 'booking') or b.id::text = a ->> 'booking'));
  when 'chat' then return (select jsonb_build_object('conversation_id', v.id, 'customer', c.name, 'mode', v.mode, 'summary', v.summary, 'signals', v.signals, 'messages', (select jsonb_agg(m.author || ': ' || left(m.text, 500) order by m.id) from (select * from travel.messages where conversation_id = v.id order by id desc limit 25) m)) from travel.conversations v join travel.customers c on c.id = v.customer_id where v.agency_id = p_agency and v.id::text = a ->> 'conversation_id');
  when 'report' then return travel.analytics(p_agency, coalesce(travel.as_date(a ->> 'from'), date_trunc('month', d0)::date), coalesce(travel.as_date(a ->> 'to'), d0));
  when 'today' then return travel.overview(p_agency) - array['sales_days'];
  when 'tasks' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('task_id', t.id, 'title', t.title, 'kind', t.kind, 'priority', t.priority, 'due', t.due_at, 'late', t.due_at < now(), 'assignee', (select coalesce(nullif(name, ''), username) from travel.users where id = t.assignee_id), 'booking_id', t.booking_id) as x from travel.tasks t where t.agency_id = p_agency and t.status = 'open' order by t.due_at nulls last limit n) s);
  when 'team' then return (select jsonb_agg(jsonb_build_object('user_id', u.id, 'name', coalesce(nullif(u.name, ''), u.username), 'role', m.role)) from travel.agency_members m join travel.users u on u.id = m.user_id where m.agency_id = p_agency and m.active);
  when 'search_hotels' then return travel.search_hotels(p_agency, a, true);
  when 'search_flights' then return travel.search_flights(p_agency, a);
  when 'search_packages' then return travel.search_packages(p_agency, a);
  when 'search_services' then return travel.search_services(p_agency, a);
  when 'search_knowledge' then return travel.search_knowledge(p_agency, a ->> 'text');
  else return jsonb_build_object('error', 'no such lookup'); end case;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then return jsonb_build_object('error', sqlerrm);
end $$;

-- one confirmed action. Everything it names has to belong to this agency.
create or replace function travel.copilot_run(p_action uuid, p_user uuid) returns jsonb
language plpgsql as $$
declare k travel.copilot_actions%rowtype; r jsonb := '{"ok": true}'; g uuid; a jsonb; tid bigint; x text; n int := 0; conv uuid;
begin
  select * into k from travel.copilot_actions where id = p_action and user_id = p_user and status = 'proposed' for update; if not found then return '{"ok": false, "reason": "already_decided"}'; end if;
  g := k.agency_id; a := k.args;
  case k.action
  when 'create_task' then
    tid := travel.add_task(g, 'other', a ->> 'title', coalesce(a ->> 'details', ''), jsonb_strip_nulls(jsonb_build_object('booking_id', (select id from travel.bookings where agency_id = g and id::text = a ->> 'booking_id'), 'customer_id', (select id from travel.customers where agency_id = g and id::text = a ->> 'customer_id'))),
      coalesce(travel.as_date(a ->> 'due_date')::timestamptz + interval '12 hours', now() + interval '1 day'), coalesce(nullif(a ->> 'priority', ''), 'normal'), (select user_id from travel.agency_members where agency_id = g and user_id::text = a ->> 'assignee_id'), 'staff');
    r := jsonb_build_object('ok', true, 'task_id', tid);
  when 'send_messages' then
    for x in select jsonb_array_elements_text(a -> 'customer_ids') loop
      exit when n >= 50;
      conv := null;
      -- somebody who never wrote to the agency is only written to about a booking they have
      select case when exists (select 1 from travel.bookings b where b.customer_id = c.id) then travel.open_chat(c.id) else travel.latest_conversation(c.id) end into conv from travel.customers c where c.agency_id = g and c.id::text = x and not c.opted_out;
      if conv is not null then perform travel.queue_message(conv, replace(a ->> 'message', '{name}', (select split_part(name, ' ', 1) from travel.customers where id::text = x)), 'staff', '{}', p_user, now() + n * interval '6 seconds'); n := n + 1; end if;
    end loop; r := jsonb_build_object('ok', n > 0, 'sent', n);
  when 'move_lead' then
    update travel.leads set stage = a ->> 'stage', lost_reason = case when a ->> 'stage' = 'lost' then a ->> 'reason' else lost_reason end, closed_at = case when a ->> 'stage' in ('won', 'lost') then now() end, updated_at = now() where agency_id = g and id::text = a ->> 'lead_id'; r := jsonb_build_object('ok', found);
  when 'assign_lead' then
    update travel.leads set assigned_to = (select user_id from travel.agency_members where agency_id = g and user_id::text = a ->> 'user_id'), updated_at = now() where agency_id = g and id::text = a ->> 'lead_id'; r := jsonb_build_object('ok', found);
  when 'add_note' then
    insert into travel.customer_notes (agency_id, customer_id, body, author_id) select g, c.id, a ->> 'note', p_user from travel.customers c where c.agency_id = g and c.id::text = a ->> 'customer_id'; r := jsonb_build_object('ok', found);
  when 'ask_suppliers' then
    r := travel.ask_suppliers((select id from travel.bookings where agency_id = g and (id::text = a ->> 'booking' or number = upper(a ->> 'booking'))), p_user);
  when 'request_documents' then
    select id into conv from travel.bookings where agency_id = g and (id::text = a ->> 'booking' or number = upper(a ->> 'booking'));
    if conv is null or (travel.doc_checklist(conv) ->> 'missing')::int = 0 then r := '{"ok": false, "reason": "nothing_missing"}';
    else perform travel.tell_booking(conv, 'documents_needed', jsonb_build_object('missing', travel.missing_docs_text(conv, (select c.lang from travel.customers c join travel.bookings b on b.customer_id = c.id where b.id = conv))), 'reminder'); end if;
  when 'create_offer' then
    r := travel.create_quote(g, a, 'staff', p_user);
  else r := '{"ok": false, "reason": "no_such_action"}'; end case;
  update travel.copilot_actions set status = case when (r ->> 'ok')::boolean then 'done' else 'failed' end, result = r, decided_at = now() where id = p_action;
  insert into travel.audit_log (agency_id, user_id, action, entity, entity_id, after) values (g, p_user, 'copilot_' || k.action, 'copilot', p_action::text, a);
  return r;
exception when check_violation or not_null_violation or invalid_text_representation then
  update travel.copilot_actions set status = 'failed', result = jsonb_build_object('error', sqlerrm), decided_at = now() where id = p_action;
  return jsonb_build_object('ok', false, 'reason', 'not_valid', 'detail', sqlerrm);
end $$;


-- ==== 010_connectors.sql ====
-- =====================================================================
-- Everwake Travel · 010 · the agency's own system
--
-- Whatever it is (Odoo, a spreadsheet, a REST API, their database), the dashboard turns its rows into one
-- plain shape and hands them to upsert_external(). A row is recognised by its own id in their system, so a
-- second sync updates instead of doubling. A row that does not fit is skipped and reported, never guessed at.
--
--   entity        fields of a row (id is theirs; everything else optional unless marked *)
--   destinations  id*, name*, name_ar, country, kind, airports[], aliases[]
--   suppliers     id*, name*, kind, phone, whatsapp, email, country, city, payment_terms
--   hotels        id*, name*, name_ar, destination, country, stars, address, supplier_id, facilities[], description, images[], distance_to_haram_m, active
--   rooms         id*, hotel_id*, name*, max_adults, max_children, max_occupancy, beds, view, sharing
--   rates         id*, hotel_id* (or service_id*), room_id, meal_plan, currency, valid_from*, valid_to*, cost*, sell, basis, extra_adult_cost, single_cost, min_nights, release_days, refundable, cancellation
--   availability  hotel_id* (or service_id*), room_id, date* (or from*, to*), left*, stop_sale
--   flights       id*, airline*, flight_no, origin*, destination*, depart_at*, arrive_at*, currency, cost*, sell, child_cost, infant_cost, seats_left, baggage, stops, cabin
--   services      id*, kind (transfer/activity/meal/visa/insurance/extra), name*, destination, vehicle, max_pax, description
--   packages      id*, name*, name_ar, type, destination, nights, currency, prices {double, triple, quad, child…}, price, summary, inclusions[], active
--   departures    id*, package_id*, start_date*, end_date, seats, seats_left, price
--   customers     id*, name*, phone, email, nationality, city, tags[]
--   bookings      id*, customer_id*, title*, status, start_date, end_date, adults, total, paid, currency
-- =====================================================================

create or replace function travel.ext_flag(p text, p_default boolean) returns boolean language sql immutable as $$
  select case when p is null or btrim(p) = '' then p_default when lower(btrim(p)) in ('true', 't', '1', 'yes', 'y', 'نعم', 'active', 'on') then true when lower(btrim(p)) in ('false', 'f', '0', 'no', 'n', 'لا', 'inactive', 'off') then false else p_default end $$;
-- a list that arrives as ["a", "b"] or as "a, b؛ c"
create or replace function travel.ext_list(p jsonb) returns text[] language sql immutable as $$
  select case when p is null or p = 'null' then '{}' when jsonb_typeof(p) = 'array' then travel.texts(p) else array(select btrim(x) from regexp_split_to_table(p #>> '{}', '[,;،؛\n|]') x where btrim(x) <> '') end $$;
create or replace function travel.ext_meal(p text) returns text language sql immutable as $$
  select case when u in ('RO', 'BB', 'HB', 'FB', 'AI', 'UAI') then u when u ~ 'ULTRA' then 'UAI' when u ~ 'ALL ?INC' or p ~ 'شامل' then 'AI' when u ~ 'FULL' or p ~ 'كامل' then 'FB' when u ~ 'HALF' or p ~ 'نصف' then 'HB' when u ~ 'BREAK|B&B' or p ~ '(فطار|إفطار|افطار)' then 'BB' when u ~ 'ROOM|EP' or p ~ 'بدون' then 'RO' end from (select upper(btrim(coalesce(p, ''))) as u) x $$;
-- finds the destination, or opens it (their catalog says it exists)
create or replace function travel.ext_destination(p_agency uuid, p_name text, p_country text) returns uuid language plpgsql as $$
declare d uuid; begin
  if coalesce(btrim(p_name), '') = '' then return null; end if;
  d := travel.find_destination(p_agency, p_name); if d is not null then return d; end if;
  insert into travel.destinations (agency_id, name, country) values (p_agency, btrim(p_name), case when upper(btrim(coalesce(p_country, ''))) ~ '^[A-Z]{2}$' then upper(btrim(p_country)) else '' end) returning id into d; return d;
end $$;

create or replace function travel.upsert_external(p_agency uuid, p_source text, p_entity text, p_rows jsonb) returns jsonb
language plpgsql as $$
declare
  r jsonb; i int := 0; made int := 0; changed int := 0; skipped int := 0; errs jsonb := '[]'; is_new boolean; xid text; pid uuid; rid uuid; did uuid; cu uuid; n numeric; d0 date; d1 date; base text; tz text; ph text; pk uuid; st text;
begin
  select base_currency, timezone into base, tz from travel.agencies where id = p_agency;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1; is_new := null; pid := null; rid := null;
    begin
      r := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(r) e where e.value not in ('null', '""')), '{}');
      xid := nullif(btrim(r ->> 'id'), '');
      if xid is null and p_entity <> 'availability' then raise exception 'no id'; end if;
      if p_entity in ('destinations', 'suppliers', 'hotels', 'rooms', 'services', 'packages', 'customers') and nullif(btrim(r ->> 'name'), '') is null then raise exception 'no name'; end if;
      if p_entity in ('rates', 'availability', 'rooms') then
        select id into pid from travel.products where agency_id = p_agency and ext_source = p_source and ext_id = coalesce(r ->> 'hotel_id', r ->> 'service_id');
        if pid is null then raise exception 'unknown hotel or service %', coalesce(r ->> 'hotel_id', r ->> 'service_id', '(none given)'); end if;
        if p_entity <> 'rooms' and r ->> 'room_id' is not null then
          select id into rid from travel.room_types where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'room_id'; if rid is null then raise exception 'unknown room %', r ->> 'room_id'; end if;
        end if;
      end if;
      case p_entity
      when 'destinations' then
        insert into travel.destinations (agency_id, name, name_ar, country, kind, airport_codes, aliases) select p_agency, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), upper(coalesce(r ->> 'country', '')), case when r ->> 'kind' in ('country', 'city', 'region', 'island', 'resort_area') then r ->> 'kind' else 'city' end, travel.ext_list(r -> 'airports'), travel.ext_list(r -> 'aliases')
         where not exists (select 1 from travel.destinations where agency_id = p_agency and travel.norm(name) = travel.norm(r ->> 'name')); is_new := found;
      when 'suppliers' then
        insert into travel.suppliers (agency_id, name, kind, phone, whatsapp, email, country, city, payment_terms, ext_source, ext_id, synced_at)
        values (p_agency, r ->> 'name', case when r ->> 'kind' in ('hotel', 'airline', 'transport', 'dmc', 'restaurant', 'tour_operator', 'guide', 'visa', 'insurance', 'consolidator') then r ->> 'kind' else 'other' end, coalesce(r ->> 'phone', ''), coalesce(travel.phone(coalesce(r ->> 'whatsapp', r ->> 'phone')), ''), coalesce(r ->> 'email', ''), case when upper(r ->> 'country') ~ '^[A-Z]{2}$' then upper(r ->> 'country') else '' end, coalesce(r ->> 'city', ''), coalesce(r ->> 'payment_terms', ''), p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, phone = coalesce(nullif(excluded.phone, ''), suppliers.phone), whatsapp = coalesce(nullif(excluded.whatsapp, ''), suppliers.whatsapp), email = coalesce(nullif(excluded.email, ''), suppliers.email), synced_at = now() returning (xmax = 0) into is_new;
      when 'hotels' then
        did := travel.ext_destination(p_agency, r ->> 'destination', r ->> 'country');
        insert into travel.products (agency_id, kind, name, name_ar, destination_id, supplier_id, description, images, active, attributes, verified, ext_source, ext_id, synced_at)
        values (p_agency, 'hotel', btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), did, (select id from travel.suppliers where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'supplier_id'), coalesce(r ->> 'description', ''), travel.ext_list(r -> 'images'), travel.ext_flag(r ->> 'active', true),
                jsonb_strip_nulls(jsonb_build_object('stars', travel.as_num(r ->> 'stars'), 'address', r ->> 'address', 'facilities', case when r ? 'facilities' then to_jsonb(travel.ext_list(r -> 'facilities')) end, 'distance_to_haram_m', travel.as_num(r ->> 'distance_to_haram_m'))), false, p_source, xid, now())
        -- what the agency wrote here (description, checked facts, photos) is kept; their system leads on the rest
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, name_ar = coalesce(nullif(excluded.name_ar, ''), products.name_ar), destination_id = coalesce(excluded.destination_id, products.destination_id), supplier_id = coalesce(excluded.supplier_id, products.supplier_id), description = coalesce(nullif(products.description, ''), excluded.description),
            images = case when cardinality(products.images) > 0 then products.images else excluded.images end, active = excluded.active, attributes = excluded.attributes || products.attributes, synced_at = now(), updated_at = now() returning (xmax = 0) into is_new;
      when 'services' then
        did := travel.ext_destination(p_agency, r ->> 'destination', r ->> 'country');
        insert into travel.products (agency_id, kind, name, name_ar, destination_id, description, attributes, active, verified, ext_source, ext_id, synced_at)
        values (p_agency, case when r ->> 'kind' in ('transfer', 'activity', 'meal', 'visa', 'insurance', 'extra') then r ->> 'kind' else 'extra' end, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), did, coalesce(r ->> 'description', ''), jsonb_strip_nulls(jsonb_build_object('vehicle', r ->> 'vehicle', 'max_pax', travel.as_num(r ->> 'max_pax'), 'duration_hours', travel.as_num(r ->> 'duration_hours'))), travel.ext_flag(r ->> 'active', true), false, p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, destination_id = coalesce(excluded.destination_id, products.destination_id), active = excluded.active, attributes = excluded.attributes || products.attributes, synced_at = now(), updated_at = now() returning (xmax = 0) into is_new;
      when 'rooms' then
        insert into travel.room_types (agency_id, product_id, name, name_ar, max_adults, max_children, max_occupancy, beds, view, sharing, ext_source, ext_id, synced_at)
        values (p_agency, pid, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), least(12, greatest(1, coalesce(travel.as_num(r ->> 'max_adults'), travel.as_num(r ->> 'sharing'), 2)))::int, least(8, greatest(0, coalesce(travel.as_num(r ->> 'max_children'), 1)))::int, least(16, greatest(1, coalesce(travel.as_num(r ->> 'max_occupancy'), coalesce(travel.as_num(r ->> 'max_adults'), 2) + coalesce(travel.as_num(r ->> 'max_children'), 1))))::int, coalesce(r ->> 'beds', ''), coalesce(r ->> 'view', ''), travel.as_num(r ->> 'sharing')::int, p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, max_adults = excluded.max_adults, max_children = excluded.max_children, max_occupancy = excluded.max_occupancy, beds = coalesce(nullif(excluded.beds, ''), room_types.beds), view = coalesce(nullif(excluded.view, ''), room_types.view), synced_at = now() returning (xmax = 0) into is_new;
      when 'rates' then
        d0 := travel.as_date(r ->> 'valid_from'); d1 := travel.as_date(r ->> 'valid_to'); n := travel.as_num(r ->> 'cost');
        if d0 is null or d1 is null then raise exception 'no dates'; end if; if n is null then raise exception 'no cost'; end if;
        if r ->> 'meal_plan' is not null and travel.ext_meal(r ->> 'meal_plan') is null then raise exception 'unknown meal plan "%"', r ->> 'meal_plan'; end if;
        select kind into st from travel.products where id = pid;
        insert into travel.rate_plans (agency_id, product_id, room_type_id, name, meal_plan, currency, valid_from, valid_to, basis, cost, sell, single_cost, extra_adult_cost, min_nights, release_days, refundable, cancellation, active, ext_source, ext_id, synced_at)
        values (p_agency, pid, rid, coalesce(r ->> 'name', ''), travel.ext_meal(r ->> 'meal_plan'), upper(coalesce(r ->> 'currency', base)), d0, d1, case when r ->> 'basis' in ('room_night', 'person_night', 'person', 'vehicle', 'unit', 'booking') then r ->> 'basis' when st = 'hotel' then 'room_night' when st = 'transfer' then 'vehicle' when st in ('activity', 'meal', 'visa', 'insurance') then 'person' else 'unit' end,
                n, travel.as_num(r ->> 'sell'), travel.as_num(r ->> 'single_cost'), coalesce(travel.as_num(r ->> 'extra_adult_cost'), 0), greatest(1, coalesce(travel.as_num(r ->> 'min_nights'), 1))::int, greatest(0, coalesce(travel.as_num(r ->> 'release_days'), 0))::int, travel.ext_flag(r ->> 'refundable', true), coalesce(r ->> 'cancellation', ''), travel.ext_flag(r ->> 'active', true), p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set product_id = excluded.product_id, room_type_id = excluded.room_type_id, meal_plan = excluded.meal_plan, currency = excluded.currency, valid_from = excluded.valid_from, valid_to = excluded.valid_to, basis = excluded.basis, cost = excluded.cost, sell = excluded.sell, single_cost = excluded.single_cost, extra_adult_cost = excluded.extra_adult_cost, min_nights = excluded.min_nights, release_days = excluded.release_days, refundable = excluded.refundable, cancellation = excluded.cancellation, active = excluded.active, synced_at = now() returning (xmax = 0) into is_new;
      when 'availability' then
        d0 := travel.as_date(coalesce(r ->> 'date', r ->> 'from')); d1 := coalesce(travel.as_date(r ->> 'to'), d0); n := travel.as_num(r ->> 'left');
        if d0 is null then raise exception 'no date'; end if; if n is null then raise exception 'no number of rooms left'; end if;
        -- their number is what is left; what we have sold and they do not know about yet stays taken
        insert into travel.allotments (agency_id, product_id, room_type_id, day, total, sold, stop_sale, updated_by) select p_agency, pid, rid, g::date, greatest(0, n)::int, 0, travel.ext_flag(r ->> 'stop_sale', false), 'connector' from generate_series(d0, least(d1, d0 + 730), interval '1 day') g
        on conflict (product_id, coalesce(room_type_id, '00000000-0000-0000-0000-000000000000'::uuid), day) do update set total = excluded.total + allotments.sold, stop_sale = excluded.stop_sale, updated_by = 'connector', updated_at = now(); is_new := false;
      when 'flights' then
        if travel.as_num(r ->> 'cost') is null then raise exception 'no cost'; end if;
        insert into travel.flight_fares (agency_id, airline, airline_code, flight_no, origin, destination, depart_at, arrive_at, stops, cabin, baggage, currency, adult_cost, adult_sell, child_cost, infant_cost, seats_total, active, ext_source, ext_id, synced_at)
        values (p_agency, coalesce(r ->> 'airline', split_part(r ->> 'flight_no', ' ', 1), ''), coalesce(r ->> 'airline_code', ''), coalesce(r ->> 'flight_no', ''), upper(btrim(r ->> 'origin')), upper(btrim(r ->> 'destination')),
                case when r ->> 'depart_at' ~ '(Z|[+-]\d\d:?\d\d)$' then (r ->> 'depart_at')::timestamptz else (r ->> 'depart_at')::timestamp at time zone tz end, case when r ->> 'arrive_at' ~ '(Z|[+-]\d\d:?\d\d)$' then (r ->> 'arrive_at')::timestamptz else (r ->> 'arrive_at')::timestamp at time zone tz end,
                least(3, coalesce(travel.as_num(r ->> 'stops'), 0))::int, case when lower(r ->> 'cabin') in ('premium', 'business', 'first') then lower(r ->> 'cabin') else 'economy' end, coalesce(r ->> 'baggage', ''), upper(coalesce(r ->> 'currency', base)), travel.as_num(r ->> 'cost'), travel.as_num(r ->> 'sell'), travel.as_num(r ->> 'child_cost'), coalesce(travel.as_num(r ->> 'infant_cost'), 0), greatest(0, coalesce(travel.as_num(r ->> 'seats_left'), 0))::int, travel.ext_flag(r ->> 'active', true), p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set depart_at = excluded.depart_at, arrive_at = excluded.arrive_at, currency = excluded.currency, adult_cost = excluded.adult_cost, adult_sell = excluded.adult_sell, child_cost = excluded.child_cost, infant_cost = excluded.infant_cost, seats_total = excluded.seats_total + case when excluded.seats_total > 0 then flight_fares.seats_sold else 0 end, baggage = coalesce(nullif(excluded.baggage, ''), flight_fares.baggage), active = excluded.active, synced_at = now() returning (xmax = 0) into is_new;
      when 'packages' then
        did := travel.ext_destination(p_agency, r ->> 'destination', r ->> 'country');
        insert into travel.packages (agency_id, name, name_ar, type, destination_id, nights, summary, inclusions, currency, pricing_mode, person_prices, status, created_by, ext_source, ext_id, synced_at)
        values (p_agency, btrim(r ->> 'name'), coalesce(r ->> 'name_ar', ''), case when r ->> 'type' in ('honeymoon', 'family', 'luxury', 'budget', 'adventure', 'umrah', 'hajj', 'religious', 'business', 'weekend', 'group') then r ->> 'type' else 'leisure' end, did, least(90, greatest(1, coalesce(travel.as_num(r ->> 'nights'), 7)))::int, coalesce(r ->> 'summary', ''), travel.ext_list(r -> 'inclusions'), upper(coalesce(r ->> 'currency', base)), 'per_person',
                case when jsonb_typeof(r -> 'prices') = 'object' then (select jsonb_object_agg(e.key, travel.as_num(e.value #>> '{}')) from jsonb_each(r -> 'prices') e where travel.as_num(e.value #>> '{}') is not null) when travel.as_num(r ->> 'price') is not null then jsonb_build_object('double', travel.as_num(r ->> 'price')) else '{}' end,
                case when travel.ext_flag(r ->> 'active', true) then 'published' else 'archived' end, 'connector', p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set name = excluded.name, name_ar = coalesce(nullif(excluded.name_ar, ''), packages.name_ar), type = excluded.type, destination_id = coalesce(excluded.destination_id, packages.destination_id), nights = excluded.nights, currency = excluded.currency, person_prices = coalesce(nullif(excluded.person_prices, '{}'), packages.person_prices),
            summary = coalesce(nullif(packages.summary, ''), excluded.summary), inclusions = case when cardinality(packages.inclusions) > 0 then packages.inclusions else excluded.inclusions end, status = case when excluded.status = 'archived' then 'archived' when packages.status = 'archived' then 'published' else packages.status end, synced_at = now(), updated_at = now() returning (xmax = 0) into is_new;
      when 'departures' then
        select id into pk from travel.packages where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'package_id'; if pk is null then raise exception 'unknown package %', coalesce(r ->> 'package_id', '(none given)'); end if;
        d0 := travel.as_date(r ->> 'start_date'); if d0 is null then raise exception 'no date'; end if;
        n := coalesce(travel.as_num(r ->> 'seats_left'), travel.as_num(r ->> 'seats'), 0);
        insert into travel.departures (agency_id, package_id, start_date, end_date, seats_total, person_prices, status, ext_source, ext_id, synced_at) values (p_agency, pk, d0, travel.as_date(r ->> 'end_date'), greatest(0, n)::int, case when travel.as_num(r ->> 'price') is not null then jsonb_build_object('double', travel.as_num(r ->> 'price')) end, case when travel.ext_flag(r ->> 'active', true) then 'open' else 'closed' end, p_source, xid, now())
        on conflict (agency_id, ext_source, ext_id) where ext_id is not null do update set start_date = excluded.start_date, end_date = excluded.end_date, seats_total = excluded.seats_total + case when r ? 'seats_left' then departures.seats_sold else 0 end, person_prices = excluded.person_prices, status = case when departures.status in ('cancelled', 'departed') then departures.status else excluded.status end, synced_at = now() returning (xmax = 0) into is_new;
      when 'customers' then
        ph := travel.phone(r ->> 'phone');
        -- somebody who already wrote to us is linked, not doubled
        select id into cu from travel.customers where agency_id = p_agency and ext_source = p_source and ext_id = xid;
        if cu is null then select id into cu from travel.customers where agency_id = p_agency and merged_into is null and ext_id is null and ((ph is not null and phone = ph) or (r ->> 'email' is not null and email = lower(r ->> 'email'))) limit 1; end if;
        is_new := cu is null;
        if cu is null then insert into travel.customers (name_given, agency_id, name, phone, email, nationality, city, tags, kind, ext_source, ext_id, synced_at) values (true, p_agency, btrim(r ->> 'name'), ph, lower(r ->> 'email'), r ->> 'nationality', r ->> 'city', travel.ext_list(r -> 'tags'), 'customer', p_source, xid, now()) returning id into cu;
        else update travel.customers set name = case when name_given and name <> '' then name else coalesce(nullif(btrim(r ->> 'name'), ''), name) end, name_given = true, phone = coalesce(phone, ph), email = coalesce(email, lower(r ->> 'email')), nationality = coalesce(nationality, r ->> 'nationality'), city = coalesce(city, r ->> 'city'), ext_source = p_source, ext_id = xid, synced_at = now() where id = cu; end if;
        if ph is not null then insert into travel.customer_identities (agency_id, customer_id, kind, value) values (p_agency, cu, 'phone', ph) on conflict do nothing; end if;
      when 'bookings' then
        select id into cu from travel.customers where agency_id = p_agency and ext_source = p_source and ext_id = r ->> 'customer_id'; if cu is null then raise exception 'unknown customer %', coalesce(r ->> 'customer_id', '(none given)'); end if;
        st := case when r ->> 'status' in ('requested', 'confirming', 'awaiting_payment', 'confirmed', 'documents_issued', 'travelling', 'completed', 'cancelled') then r ->> 'status' when travel.as_date(r ->> 'end_date') < current_date then 'completed' else 'confirmed' end;
        select id into pid from travel.bookings where agency_id = p_agency and ext_source = p_source and ext_id = xid; is_new := pid is null;
        if pid is null then
          insert into travel.bookings (agency_id, number, customer_id, title, status, start_date, end_date, adults, currency, total, cost, source, ext_source, ext_id, synced_at, confirmed_at) values (p_agency, coalesce(nullif(r ->> 'number', ''), 'EXT-' || xid), cu, coalesce(r ->> 'title', 'Trip'), st, travel.as_date(r ->> 'start_date'), coalesce(travel.as_date(r ->> 'end_date'), travel.as_date(r ->> 'start_date')), coalesce(travel.as_num(r ->> 'adults'), 1)::int, upper(coalesce(r ->> 'currency', base)), coalesce(travel.as_num(r ->> 'total'), 0), coalesce(travel.as_num(r ->> 'cost'), 0), 'connector', p_source, xid, now(), case when st not in ('requested', 'confirming', 'awaiting_payment', 'cancelled') then now() end) returning id into pid;
          if coalesce(travel.as_num(r ->> 'paid'), 0) > 0 then insert into travel.payments (agency_id, booking_id, customer_id, direction, method, amount, currency, amount_booking, status, note) values (p_agency, pid, cu, 'in', 'other', travel.as_num(r ->> 'paid'), upper(coalesce(r ->> 'currency', base)), travel.as_num(r ->> 'paid'), 'received', 'imported'); end if;
        else update travel.bookings set status = st, start_date = travel.as_date(r ->> 'start_date'), end_date = coalesce(travel.as_date(r ->> 'end_date'), end_date), total = coalesce(travel.as_num(r ->> 'total'), total), synced_at = now(), updated_at = now() where id = pid; end if;
      else raise exception 'unknown kind of data "%"', p_entity; end case;
      if is_new then made := made + 1; else changed := changed + 1; end if;
    exception when others then
      skipped := skipped + 1; if jsonb_array_length(errs) < 25 then errs := errs || jsonb_build_object('row', i, 'id', r ->> 'id', 'why', left(sqlerrm, 200)); end if;
    end;
  end loop;
  return jsonb_build_object('read', i, 'created', made, 'updated', changed, 'skipped', skipped, 'errors', errs);
end $$;

-- what is waiting to go back, as one plain object their connector can map
create or replace function travel.sync_payload(p_entity text, p_id uuid) returns jsonb
language sql stable as $$
  select case p_entity
    when 'customer' then (select jsonb_build_object('id', id, 'ext_source', ext_source, 'ext_id', ext_id, 'name', name, 'phone', phone, 'email', email, 'nationality', nationality) from travel.customers where id = p_id)
    when 'lead' then (select jsonb_build_object('id', l.id, 'title', l.title, 'stage', l.stage, 'customer', c.name, 'phone', c.phone, 'email', c.email, 'customer_ext_source', c.ext_source, 'customer_ext_id', c.ext_id, 'destination', l.destination, 'start_date', l.start_date, 'nights', l.nights, 'adults', l.adults, 'children', cardinality(l.child_ages), 'budget', l.budget, 'currency', l.budget_currency, 'score', l.score) from travel.leads l join travel.customers c on c.id = l.customer_id where l.id = p_id)
    when 'booking' then (select jsonb_build_object('id', b.id, 'ext_source', b.ext_source, 'ext_id', b.ext_id, 'number', b.number, 'title', b.title, 'status', b.status, 'customer', c.name, 'phone', c.phone, 'email', c.email, 'customer_ext_source', c.ext_source, 'customer_ext_id', c.ext_id, 'start_date', b.start_date, 'end_date', b.end_date, 'adults', b.adults, 'children', cardinality(b.child_ages), 'currency', b.currency, 'total', b.total, 'cost', b.cost,
        'lines', (select jsonb_agg(jsonb_build_object('title', i.title, 'qty', i.qty, 'price', i.price, 'cost', i.cost, 'start_date', i.start_date, 'end_date', i.end_date) order by i.position) from travel.booking_items i where i.booking_id = b.id and i.status <> 'cancelled')) from travel.bookings b join travel.customers c on c.id = b.customer_id where b.id = p_id)
    when 'payment' then (select jsonb_build_object('id', p.id, 'booking', b.number, 'booking_ext_source', b.ext_source, 'booking_ext_id', b.ext_id, 'direction', p.direction, 'method', p.method, 'amount', p.amount, 'currency', p.currency, 'reference', p.reference, 'paid_at', p.paid_at) from travel.payments p join travel.bookings b on b.id = p.booking_id where p.id = p_id)
  end $$;


-- ==== 011_security.sql ====
-- =====================================================================
-- Everwake Travel · 011 · one agency never sees another
--
-- The dashboard works inside a transaction that first says who it is for:
--     set local role travel_app;  select set_config('travel.agency_id', '<uuid>', true);
-- From then on Postgres itself hides every other agency's rows, whatever the query says. A page opened by a
-- link (offer, trip, supplier) sets no agency at all: it can read nothing except through the functions made
-- for it, which take the link's secret.
-- n8n and the clock use the database's own user: they serve every agency.
-- =====================================================================
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'travel_app') then create role travel_app nologin; end if;
  execute format('grant travel_app to %I', current_user);
exception when insufficient_privilege then null;   -- somebody else made the role on this server; the next step says whether we may use it
end $$;
-- without it no page of the dashboard opens, so stop here and say what to do rather than fail later
do $$ begin
  set local role travel_app; reset role;
exception when insufficient_privilege or invalid_parameter_value or undefined_object then
  raise exception 'this database user may not use the role travel_app' using hint = format('As the server''s administrator, run:  create role travel_app nologin;  (when it does not exist yet)  grant travel_app to %I;  then run the migrations again.', current_user);
end $$;

create or replace function travel.me_agency() returns uuid language sql stable as $$ select nullif(current_setting('travel.agency_id', true), '')::uuid $$;

grant usage on schema travel to travel_app;
grant select, insert, update, delete on all tables in schema travel to travel_app;
grant usage, select on all sequences in schema travel to travel_app;
grant execute on all functions in schema travel to travel_app;
revoke all on travel.platform, travel.clock_log from travel_app;
revoke insert, update, delete on travel.default_templates, travel.airports, travel.model_prices from travel_app;

do $$
declare t text;
begin
  set local client_min_messages = warning;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped
            where n.nspname = 'travel' and c.relkind = 'r' loop
    execute format('alter table travel.%I enable row level security', t);
    execute format('drop policy if exists own_agency on travel.%I', t);
    execute format('create policy own_agency on travel.%I to travel_app using (agency_id = (select travel.me_agency())) with check (agency_id = (select travel.me_agency()))', t);
  end loop;
end $$;
alter table travel.agencies enable row level security;
drop policy if exists own_agency on travel.agencies;
create policy own_agency on travel.agencies to travel_app using (id = (select travel.me_agency())) with check (id = (select travel.me_agency()));
-- colleagues' names, never their password hashes: those are read by the sign-in code, as the database user
alter table travel.users enable row level security;
drop policy if exists colleagues on travel.users;
create policy colleagues on travel.users for select to travel_app using (exists (select 1 from travel.agency_members m where m.user_id = users.id and m.agency_id = (select travel.me_agency())));
revoke all on travel.users from travel_app;
grant select (id, username, name, email, phone, active, lang, created_at, last_login_at) on travel.users to travel_app;

-- a public page can call these, and only these, with the secret in its link
comment on function travel.quote_view(text, boolean) is 'public: /q/<token>';
comment on function travel.accept_quote(text, uuid[], jsonb, text) is 'public: /q/<token>';
comment on function travel.trip_view(text) is 'public: /t/<token>';
comment on function travel.supplier_request_view(text) is 'public: /c/<token>';
comment on function travel.supplier_portal(text) is 'public: /sp/<token>';


-- ==== 012_public.sql ====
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

reset client_min_messages;
select 'Everwake Travel is ready' as result, (select count(*) from pg_tables where schemaname = 'travel') as tables, (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'travel') as functions;
