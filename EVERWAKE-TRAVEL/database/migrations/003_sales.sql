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
