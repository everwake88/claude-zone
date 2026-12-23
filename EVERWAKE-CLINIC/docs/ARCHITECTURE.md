# Architecture

## Stack (chosen by the founder)

| Part | Tech | Hosts |
|---|---|---|
| Booking web app + desk | Next.js (App Router, TypeScript), Tailwind, RTL | Vercel |
| Database, auth, realtime, files | Supabase (Postgres, Auth, RLS, Realtime, Storage) | Supabase, region closest to Egypt (Frankfurt, `eu-central-1`) |
| AI agent + all messaging automations | n8n | n8n Cloud or a small VPS with Docker (n8n cannot run on Vercel) |
| Messaging channels | Meta WhatsApp Cloud API, Instagram Messaging API, Messenger Platform | Meta |
| Live speech-to-text | Provider picked by bake-off (Soniox / Speechmatics / ElevenLabs Scribe) | Provider, zero-retention on |
| Report organizer + agent model | Claude (Anthropic API) | Anthropic |

Check current Claude model IDs, structured-output support and pricing in the Claude API docs when you
write the code; don't rely on memory.

## Repo layout (proposed)

```
src/                      Next.js app: booking (public) + desk (authenticated) + /mic (phone pairing)
                          (at the folder root, because Vercel builds from EVERWAKE-CLINIC itself)
  app/(booking)/c/[clinic]/...      F2–F4
  app/(desk)/desk/...               inbox, queue, schedule, consultation, lab, dashboard, settings
  app/mic/[code]/                   phone microphone page (F12)
  app/api/...                       server routes: STT token, report organizer, n8n callbacks
supabase/migrations/      SQL schema, RLS policies, views, seed
supabase/seed.sql         demo clinic "مركز النور الطبي" with the doctors seen in the video
n8n/workflows/*.json      exported n8n workflows, importable
docs/                     this spec
```

One Next.js app keeps auth, types and deploys simple. Split later only if needed.

## Data model (Postgres, every row has `clinic_id`)

- `clinics` (name, slug, timezone `Africa/Cairo`, settings jsonb: reminder times, morning schedule time)
- `profiles` (auth user → clinic, role: owner|secretary|doctor|lab_staff|lab_doctor, name, phone)
- `specialties`; `doctors` (profile_id, specialty_id, title, bio, photo_url, fee)
- `doctor_schedules` (doctor, weekday, start, end, slot_minutes); `schedule_exceptions` (doctor, date, closed | custom hours)
- `patients` (name, phone E.164 unique per clinic, age or birth year, consent_at, channels: wa_id, ig_id, fb_psid)
- `appointments` (doctor, patient, starts_at, ends_at, status: booked|confirmed|cancelled|arrived|in_consultation|done|no_show,
  type: new|follow_up, source: qr|instagram|facebook|whatsapp|messenger|agent|desk|follow_up, complaint,
  reminder_24h_at, reminder_2h_at, arrived_at, called_at, finished_at, turn_at). Exclusion constraint prevents overlapping
  active appointments per doctor.
- `waitlist_entries` (doctor, patient, preference text + date range, status)
- `visits` (appointment, doctor, patient, started_at, ended_at, transcript jsonb, report jsonb, report_status: draft|saved,
  follow_up_date, saved_at) → **RLS: only `doctor_id = current doctor`**
- `patient_doctor_summaries` (patient, doctor, summary text, updated_at): the "since last visit" summary → same RLS
- `diagnoses`, `treatments` can live inside `report` jsonb for v1; promote to tables if reporting needs them
- `lab_tests` (name_ar, code, price, prep_instructions_ar, turnaround_hours, sensitive bool)
- `lab_orders` (visit, patient, ordering_doctor, status); `lab_order_items` (order, test, sample_code, status:
  ordered|collected|processing|review|ready|delivered, expected_at, values jsonb, file_path, approved_by, approved_at)
- `result_links` (order, token_hash, otp_hash, expires_at, used_at, attempts)
- `conversations` (channel, external_thread_id, patient, mode: bot|human|closed, assigned_to, tags text[])
- `messages` (conversation, direction in|out, author: patient|bot|staff, body, media, external_id, status, created_at)
- `services` (procedures with prices), `faqs` → the agent's knowledge
- `notifications` (type, appointment/order, channel, template, sent_at, external_id, error) for idempotency and debugging
- `access_log` (who read which visit/result, when): internal compliance only, not shown on the owner dashboard (SPEC rule 6)
- Views for the dashboard: bookings per doctor, no-show rate, revenue, lab turnaround, bookings by source

### RLS summary

- Everyone: only rows of their `clinic_id`.
- `visits`, `patient_doctor_summaries`: only the treating doctor. Not the owner, not the secretary.
- Lab tables: lab_staff, lab_doctor, and the ordering doctor for their own orders; secretary sees order status only.
- Conversations/messages: secretary, owner. Doctors don't need the inbox.
- Dashboard views expose aggregates only.
- n8n never holds a database key. It reaches the app with a shared key, and only the app's server uses the service-role key.

## Live speech-to-text (F12)

Vercel functions can't hold long-lived WebSockets, so audio must not stream through Vercel:

1. Desk asks `/api/stt/token` (server) for a **short-lived provider token** (all three candidates support
   temporary keys/JWTs). Server checks the user is the doctor on an active visit.
2. The mic device (doctor's phone via `/mic/[pairing-code]`, or the desk computer) opens the provider's
   WebSocket directly and streams 16 kHz PCM. Nothing is written to disk anywhere.
3. Transcript tokens go to the desk over a private Supabase Realtime broadcast channel for that visit
   (phone → desk). Interim text grey, final solid; speaker labels mapped to الدكتور/المريض (provider
   diarization, then Claude relabels by content in the report step).
4. Phone page: Screen Wake Lock, auto-reconnect after a call or network drop with a "paused" banner on the
   desk, echo-cancel/noise-suppression on and off configurable (test both on real phones).
5. Provider zero-retention / no-logging setting enabled. Provider code behind `SttProvider` interface.

Pairing: the desk shows a QR containing a one-time code (expires in 2 minutes, single use) bound to the
visit and doctor; the phone must also be logged in as that doctor.

## Report organizer (F13)

Server route `/api/visits/[id]/organize` → Claude with:
- the labeled transcript (turn ids), the doctor's specialty, previous summary for context;
- system rules: organize only what was said; no diagnosis, advice or inference; keep Egyptian wording for
  patient answers; mark important answers `bold: true`; every item cites `turn_ids`; follow-up date only if spoken;
- structured JSON output (schema in code). Result saved as `report_status = draft`; doctor edits; "save"
  flips to `saved`, regenerates the patient–doctor summary, and writes `follow_up_date` (→ F16).

## Messaging, as built in phase 2

One outbox. The database decides who is due (`due_messages()`: reminders, morning lists, waitlist offers), the app
writes the words into `notifications` (one row per message, unique key), and n8n carries them to WhatsApp and
brings the taps back. So a message can't be sent twice, a failed one is visible on the desk, and the same code runs
in test mode without n8n. The contract between the app and n8n is in `n8n/README.md`.

A freed time (`slot_openings`) is offered to the first three people waiting whose days and hours fit
(`waitlist_offers`). If none takes it within half an hour, the next three hear. The first to accept gets it, held by
a row lock and the no-overlap rule on `appointments`. Someone who already has a later booking is moved, not booked twice.

## Inbox and assistant, as built in phase 3

- **One path in.** WhatsApp, Instagram and Messenger all end in `receive_message()`, which keeps the message, finds the
  clinic by the account it was sent to, links the patient by phone, and says who should answer: `bot`, `human` or `closed`.
- **The model runs in n8n, everything that must be right runs here.** n8n's AI Agent node calls Claude. The app writes the
  instructions from the clinic's own data (`src/lib/assistant/brief.ts`), runs the six tools (`tools.ts`), and reads every
  reply before it goes out (`guard.ts`): a price the clinic never set, a foreign link, or a booking that doesn't exist stops
  the reply and calls the secretary. So the rules are in tested code, and changing the model can't loosen them.
- **Booking needs a yes.** `create_booking` refuses until the consent sentence (SPEC rule 10) was sent word for word and the
  patient has written since.
- **Handover is a state, not a promise.** `hand_over()` flips the conversation to `human`, tells the patient in fixed words, and
  leaves the reason and a one-line note for the desk. In that state the assistant gets no turn at all. A reply typed in the
  Instagram or Messenger app does the same.
- **Time limits.** After a day a WhatsApp reply needs the `reply_waiting` template, whose button reopens the day. Instagram and
  Messenger allow a person's reply for a week, with the Human Agent tag. The assistant never writes after a day.
- **Files** are opened through n8n when somebody looks at them. The app stores Meta's id or link, never the file.
- **Test mode.** Without n8n a scripted stand-in (`stand-in.ts`) uses the same tools, guard and handover.

## The line, as built in phase 4

- **Nothing is stored as a position.** `private.queue_line(doctor)` works the line out from who is here, who is inside and the booked
  times, so it can't go stale. `turn_at` holds a place only when it isn't the booked one: the patient came late, or was passed.
- **Order.** By booked time. Someone who came early can go in before a person who isn't here yet, until ten minutes before that person's own time. Someone more than 15 minutes late and not here leaves the line; when they arrive they go in after those whose time has come.
  Someone passed with «عدّيه» goes right after the next patient who is here.
- **The estimate** is the people ahead times the doctor's own pace: the average of their last 20 consultations between 2 and 90 minutes,
  once there are five, and the slot length until then. Someone still on the way is never told to come before the time they booked.
- **It says a time only while the line moves.** If nobody has gone in or out for three consultations' time (45 minutes at least), patients see their place without a time, get no
  messages, and the desk says the line has stopped.
- **Two people can press at once.** Every step names who is inside now and who goes in next. If the line moved meanwhile, nothing
  happens and the second person is told. The last step can be taken back for half an hour.
- **Messages** (`private.due_turns()`), through the same outbox: `queue_update` about an hour before (or on arrival), when only two are left, and when the
  expected time moves by 15 minutes or more; at most four per visit, never within ten minutes of another message. `your_turn_next` once, and again
  only if they were passed and are next again. They are useless late, so an unsent one is dropped after ten
  minutes, by us and by WhatsApp (`message_send_ttl_seconds`), and one still waiting when the patient goes in is never sent.
- **The day ends at 4 in the morning**, for clinics that work past midnight.
- The desk and the doctor see the same line. The doctor sees only their own, and can call, pass and finish, but not mark arrivals.

## n8n workflows

Rows 1 to 9 are built, as the six files in `n8n/workflows/`. The database webhooks and cron queries the table names
were replaced by the outbox above.

| # | Workflow | Trigger |
|---|---|---|
| 1 | WhatsApp inbound router: store message, link patient, route to agent (mode bot) or desk (mode human); handle template button replies (confirm / cancel / reschedule / waitlist accept / follow-up confirm) | Meta webhook |
| 2 | Instagram + Messenger inbound router (same as 1) | Meta webhook |
| 3 | AI agent (Claude chat model + tools: list_services, list_lab_tests, list_doctors, find_free_slots, create_booking, handover_to_secretary). Egyptian Arabic, clinic data only, no medical advice | Called by 1–2 |
| 4 | Outbound from desk: staff message row → send on the right channel, store external id/status | Supabase DB webhook |
| 5 | Booking confirmation after web/agent booking | DB webhook on insert |
| 6 | Reminders 24 h and 2 h (templates with 3 buttons), idempotent via `notifications` | Cron every 5 min |
| 7 | Cancellation → free slot, waitlist offers | DB webhook on status change |
| 8 | Live queue updates (position + ETA) to waiting patients | DB webhook on queue change |
| 9 | Doctor morning schedule | Cron, clinic time |
| 10 | Lab prep instructions on new order | DB webhook |
| 11 | Lab result ready → notify; optional secure link + OTP | DB webhook on approval |
| 12 | Follow-up reminder before the doctor-set date, one-tap confirm | Cron daily |

Export every workflow to `n8n/workflows/` so it's versioned and importable.

### WhatsApp constraints to design around

- Business-initiated messages (reminders, queue, results, schedules) need **Meta-approved templates**.
  Free-form replies are only allowed within 24 h of the patient's last message. Submit templates early:
  booking_confirmed, reminder_24h, reminder_2h, queue_update, your_turn_next, doctor_day_schedule,
  lab_prep, lab_result_ready, result_link_code, waitlist_slot_offer, follow_up_reminder.
- The clinic's WhatsApp number must be registered on the Cloud API (it can't stay on the normal WhatsApp app).
- Instagram/Messenger messaging permissions need Meta App Review before going live for real clinics.

## Security and compliance

- Egypt's Personal Data Protection Law (151/2020) treats health data as sensitive: consent at booking,
  minimum access (RLS), encryption in transit/at rest (Supabase default), access log, data agreements
  with processors (Supabase, Anthropic, STT provider, Meta).
- Secrets only in Vercel env, n8n credentials and the cloud environment's env vars. Never in git.
- Result links: random 32-byte tokens, stored hashed, expire (e.g. 48 h), OTP 6 digits, 5 attempts max.

## Build phases (each ends deployed and demoable)

0. Scaffold: Next.js + Supabase schema/RLS/seed + Vercel deploy + brand (RTL, fonts, colors). CI: typecheck, lint, tests.
1. Booking web app (F2–F4) + desk login/roles + appointments list.
2. WhatsApp via n8n: confirmation, reminders, cancel/free slot, waitlist (F7–F8), doctor morning schedule (F10).
3. Unified inbox + AI agent + handover (F5–F6).
4. Queue + live WhatsApp position (F9).
5. Consultation: «ابدأ» history (F11), live STT with phone pairing (F12), report organizer + patient summary (F13).
6. Lab: orders + prep (F14), board, approval, notifications, secure link (F15).
7. Follow-up reminders (F16) + owner dashboard (F17).
8. Pilot hardening: real-clinic data import, Arabic copy review, load test, backups.

Work that needs external accounts (Meta, STT) runs against a mock adapter until the keys exist, so phases
never block on approvals.
