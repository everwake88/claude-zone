-- Everwake Clinic: tables.
-- Every row carries clinic_id, and every reference between two clinic-owned rows is a
-- composite key (clinic_id, id). A row can therefore never point at another clinic's row,
-- whatever the calling code does.

create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Helpers that must not be callable through the API live here.
create schema if not exists private;
revoke all on schema private from public;

create type public.staff_role as enum ('owner', 'secretary', 'doctor', 'lab_staff', 'lab_doctor');
create type public.appointment_status as enum
  ('booked', 'confirmed', 'cancelled', 'arrived', 'in_consultation', 'done', 'no_show');
create type public.appointment_type as enum ('new', 'follow_up');
create type public.booking_source as enum
  ('web', 'qr', 'instagram', 'facebook', 'whatsapp', 'messenger', 'agent', 'desk', 'follow_up');
create type public.channel as enum ('whatsapp', 'instagram', 'messenger');
create type public.lab_item_status as enum
  ('ordered', 'collected', 'processing', 'review', 'ready', 'delivered');

-- ---------------------------------------------------------------- clinic and staff

create table public.clinics (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  about text,
  address text,
  map_url text check (map_url ~ '^https://'),
  phone text,
  logo_url text,
  timezone text not null default 'Africa/Cairo',
  -- booking_days_ahead, booking_lead_minutes, reminder and morning-schedule times
  settings jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  clinic_id uuid not null references public.clinics (id),
  role public.staff_role not null,
  name text not null,
  phone text,
  active boolean not null default true,
  -- True until the person replaces the one-time password. RLS gives no data until then.
  must_change_password boolean not null default true,
  created_at timestamptz not null default now(),
  unique (clinic_id, id)
);

create table public.specialties (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  -- What patients actually type: "ضغط", "سكر", "ركبة"
  keywords text[] not null default '{}',
  sort int not null default 0,
  active boolean not null default true,
  unique (clinic_id, id),
  unique (clinic_id, slug)
);

create table public.doctors (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  specialty_id uuid not null,
  profile_id uuid unique,
  name text not null,
  title text not null,
  bio text not null default '',
  photo_url text,
  fee integer not null check (fee >= 0),
  avg_consult_minutes integer not null default 15 check (avg_consult_minutes between 1 and 240),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (clinic_id, id),
  foreign key (clinic_id, specialty_id) references public.specialties (clinic_id, id),
  foreign key (clinic_id, profile_id) references public.profiles (clinic_id, id)
);
create index on public.doctors (clinic_id, specialty_id);

create table public.doctor_schedules (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  doctor_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday, as in extract(dow)
  start_time time not null,
  end_time time not null, -- 24:00 is allowed for clinics that close at midnight
  slot_minutes smallint not null default 20 check (slot_minutes between 5 and 240),
  check (end_time > start_time),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id) on delete cascade,
  unique (doctor_id, weekday, start_time)
);

create table public.schedule_exceptions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  doctor_id uuid, -- null: the whole clinic (a public holiday)
  date date not null,
  closed boolean not null default true,
  start_time time,
  end_time time,
  slot_minutes smallint check (slot_minutes between 5 and 240),
  reason text,
  check (closed or (doctor_id is not null and start_time is not null and end_time > start_time)),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id) on delete cascade
);
create index on public.schedule_exceptions (clinic_id, date);

-- ---------------------------------------------------------------- patients and bookings

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  name text not null,
  -- Normalised name. Families share one mobile, so a patient is phone + name: matching on
  -- the phone alone would file a child's visits in the mother's medical history.
  name_key text not null,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  birth_year smallint check (birth_year between 1900 and 2100),
  consent_at timestamptz,
  wa_id text,
  ig_id text,
  fb_psid text,
  -- Seeded people. Messaging adapters never contact them.
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (clinic_id, id),
  unique (clinic_id, phone, name_key)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  doctor_id uuid not null,
  patient_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status public.appointment_status not null default 'booked',
  type public.appointment_type not null default 'new',
  source public.booking_source not null default 'web',
  fee integer not null default 0 check (fee >= 0), -- price on the day it was booked
  -- Sent by the browser, so a double tap or a retry on bad 4G returns the same booking.
  request_id uuid unique,
  reminder_24h_at timestamptz,
  reminder_2h_at timestamptz,
  queue_position integer,
  called_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (clinic_id, id),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id),
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id),
  -- The database itself refuses two live bookings for one doctor at one time.
  constraint appointments_no_overlap exclude using gist (
    doctor_id with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status not in ('cancelled', 'no_show'))
);
create index on public.appointments (clinic_id, starts_at);
create index on public.appointments (patient_id);

-- What the patient wrote about their symptoms. Its own table because the secretary sees the
-- appointment but not this (SPEC: "No medical content").
create table public.appointment_complaints (
  appointment_id uuid primary key,
  clinic_id uuid not null,
  complaint text not null check (char_length(complaint) between 1 and 2000),
  foreign key (clinic_id, appointment_id) references public.appointments (clinic_id, id) on delete cascade
);

-- The secret in the patient's "manage my booking" link. No policy: server only.
create table public.appointment_tokens (
  appointment_id uuid primary key,
  clinic_id uuid not null,
  token text not null unique,
  foreign key (clinic_id, appointment_id) references public.appointments (clinic_id, id) on delete cascade
);

create table public.booking_attempts (
  id bigint generated always as identity primary key,
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index on public.booking_attempts (ip_hash, created_at);

create table public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  doctor_id uuid not null,
  patient_id uuid not null,
  preference text,
  from_date date,
  to_date date,
  status text not null default 'waiting'
    check (status in ('waiting', 'offered', 'booked', 'missed', 'cancelled')),
  offered_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id) on delete cascade,
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id) on delete cascade
);
create index on public.waitlist_entries (doctor_id, status);

-- ---------------------------------------------------------------- consultation

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  appointment_id uuid not null unique,
  doctor_id uuid not null,
  patient_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  transcript jsonb not null default '[]'::jsonb, -- text turns only; audio is never stored
  report jsonb,
  report_status text not null default 'draft' check (report_status in ('draft', 'saved')),
  follow_up_date date, -- only ever set by the doctor
  saved_at timestamptz,
  unique (clinic_id, id),
  check (report_status = 'draft' or saved_at is not null),
  foreign key (clinic_id, appointment_id) references public.appointments (clinic_id, id),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id),
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id)
);
create index on public.visits (doctor_id, patient_id, started_at desc);

create table public.patient_doctor_summaries (
  clinic_id uuid not null,
  patient_id uuid not null,
  doctor_id uuid not null,
  summary text not null,
  updated_at timestamptz not null default now(),
  primary key (patient_id, doctor_id),
  foreign key (clinic_id, doctor_id) references public.doctors (clinic_id, id),
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id)
);

-- ---------------------------------------------------------------- lab

create table public.lab_tests (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  code text not null,
  name text not null,
  price integer not null check (price >= 0),
  prep_instructions text,
  turnaround_hours integer not null check (turnaround_hours > 0),
  sensitive boolean not null default false, -- collected at the lab only, never on WhatsApp
  active boolean not null default true,
  unique (clinic_id, id),
  unique (clinic_id, code)
);

create table public.lab_orders (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  visit_id uuid not null unique, -- one order per visit
  patient_id uuid not null,
  ordering_doctor_id uuid not null,
  status text not null default 'ordered' check (status in ('ordered', 'in_progress', 'ready', 'cancelled')),
  created_at timestamptz not null default now(),
  unique (clinic_id, id),
  foreign key (clinic_id, visit_id) references public.visits (clinic_id, id),
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id),
  foreign key (clinic_id, ordering_doctor_id) references public.doctors (clinic_id, id)
);
create index on public.lab_orders (clinic_id, created_at desc);

create table public.lab_order_items (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  order_id uuid not null,
  test_id uuid not null,
  sample_code text,
  status public.lab_item_status not null default 'ordered',
  collected_at timestamptz,
  expected_at timestamptz,
  unique (clinic_id, id),
  unique (order_id, test_id),
  unique (clinic_id, sample_code),
  foreign key (clinic_id, order_id) references public.lab_orders (clinic_id, id) on delete cascade,
  foreign key (clinic_id, test_id) references public.lab_tests (clinic_id, id)
);

-- Values sit apart from the item, so the ordering doctor can follow a sample's progress
-- without seeing numbers the lab doctor has not approved.
create table public.lab_results (
  item_id uuid primary key,
  clinic_id uuid not null,
  values jsonb not null default '{}'::jsonb,
  file_path text,
  entered_by uuid references public.profiles (id),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((approved_by is null) = (approved_at is null)),
  foreign key (clinic_id, item_id) references public.lab_order_items (clinic_id, id) on delete cascade
);

create table public.result_links (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  order_id uuid not null,
  token_hash text not null unique,
  otp_hash text,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts smallint not null default 0 check (attempts <= 5),
  created_at timestamptz not null default now(),
  foreign key (clinic_id, order_id) references public.lab_orders (clinic_id, id) on delete cascade
);

-- ---------------------------------------------------------------- inbox and agent

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  channel public.channel not null,
  external_thread_id text not null,
  patient_id uuid,
  mode text not null default 'bot' check (mode in ('bot', 'human', 'closed')),
  assigned_to uuid,
  tags text[] not null default '{}',
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  unique (clinic_id, id),
  unique (clinic_id, channel, external_thread_id),
  foreign key (clinic_id, patient_id) references public.patients (clinic_id, id),
  foreign key (clinic_id, assigned_to) references public.profiles (clinic_id, id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null,
  conversation_id uuid not null,
  direction text not null check (direction in ('in', 'out')),
  author text not null check (author in ('patient', 'bot', 'staff')),
  staff_id uuid references public.profiles (id),
  body text,
  media jsonb,
  external_id text,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'delivered', 'read', 'failed', 'received')),
  created_at timestamptz not null default now(),
  unique (clinic_id, external_id),
  check ((direction = 'in') = (author = 'patient')),
  foreign key (clinic_id, conversation_id) references public.conversations (clinic_id, id) on delete cascade
);
create index on public.messages (conversation_id, created_at);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  name text not null,
  description text,
  price integer check (price >= 0),
  active boolean not null default true,
  unique (clinic_id, name)
);

create table public.faqs (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  question text not null,
  answer text not null,
  active boolean not null default true,
  unique (clinic_id, question)
);

-- ---------------------------------------------------------------- outgoing messages and access

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  type text not null,
  appointment_id uuid,
  order_id uuid,
  channel public.channel not null default 'whatsapp',
  template text not null,
  recipient text not null,
  body text not null,
  -- One message per event, however many times the event is delivered.
  dedupe_key text not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'mock')),
  external_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (clinic_id, dedupe_key),
  foreign key (clinic_id, appointment_id) references public.appointments (clinic_id, id) on delete cascade,
  foreign key (clinic_id, order_id) references public.lab_orders (clinic_id, id) on delete cascade
);
create index on public.notifications (appointment_id);

-- Compliance only. Not shown to anyone in the product (SPEC rule 6).
create table public.access_log (
  id bigint generated always as identity primary key,
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  profile_id uuid not null,
  subject text not null check (subject in ('visit', 'lab_result', 'patient_summary')),
  subject_id uuid not null,
  at timestamptz not null default now()
);

-- Live lists on the desk. Realtime applies the same row policies as a normal read.
alter publication supabase_realtime add table public.appointments;
