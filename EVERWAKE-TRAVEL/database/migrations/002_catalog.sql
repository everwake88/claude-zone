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
