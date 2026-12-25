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
