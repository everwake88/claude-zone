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
  app/mic/                          phone microphone page (F12); app/mic/[code] pairs it
  app/api/...                       server routes: STT token, report organizer, n8n callbacks
supabase/migrations/      SQL schema, RLS policies, views, seed
supabase/seed.sql         demo clinic "مركز النور الطبي" with the doctors seen in the video
n8n/workflows/*.json      exported n8n workflows, importable
docs/                     this spec
```

One Next.js app keeps auth, types and deploys simple. Split later only if needed.

## Data model (Postgres, every row has `clinic_id`)

- `clinics` (name, slug, timezone `Africa/Cairo`, settings jsonb: reminder times, morning schedule time, days before a follow-up)
- `profiles` (auth user → clinic, role: owner|secretary|doctor|lab_staff|lab_doctor, name, phone)
- `specialties`; `doctors` (profile_id, specialty_id, title, bio, photo_url, fee, follow_up_fee)
- `doctor_schedules` (doctor, weekday, start, end, slot_minutes); `schedule_exceptions` (doctor, date, closed | custom hours)
- `patients` (name, phone E.164 unique per clinic, age or birth year, consent_at, channels: wa_id, ig_id, fb_psid)
- `appointments` (doctor, patient, starts_at, ends_at, status: booked|confirmed|cancelled|arrived|in_consultation|done|no_show,
  type: new|follow_up, source: qr|instagram|facebook|whatsapp|messenger|agent|desk|follow_up, complaint,
  reminder_24h_at, reminder_2h_at, arrived_at, called_at, finished_at, turn_at). Exclusion constraint prevents overlapping
  active appointments per doctor.
- `waitlist_entries` (doctor, patient, preference text + date range, status)
- `visits` (appointment, doctor, patient, started_at, ended_at, transcript jsonb, report jsonb, report_status: draft|saved,
  follow_up_date, saved_at) → **RLS: only `doctor_id = current doctor`**
- `follow_ups` (visit, doctor, patient, date, the time being kept and until when, reminded_at, appointment, token): written by the database when a report with a
  follow-up date is saved. It holds the day and nothing of the visit → same RLS
- `patient_doctor_summaries` (patient, doctor, summary text, updated_at): the "since last visit" summary → same RLS
- `diagnoses`, `treatments` can live inside `report` jsonb for v1; promote to tables if reporting needs them
- `lab_tests` (name, code, price, prep_instructions, turnaround_hours, sensitive, active, fields jsonb: the lines of its result with unit and normal range)
- `lab_orders` (visit, patient, ordering_doctor, status); `lab_order_items` (order, test, sample_code, status:
  ordered|collected|processing|review|ready|delivered, expected_at); `lab_results` (item, values jsonb, file_path, approved_by, approved_at)
- `result_links` (order, token_hash, otp_hash, view_hash, expires_at, attempts)
- `conversations` (channel, external_thread_id, patient, mode: bot|human|closed, assigned_to, tags text[])
- `messages` (conversation, direction in|out, author: patient|bot|staff, body, media, external_id, status, created_at)
- `services` (procedures with prices), `faqs` → the agent's knowledge
- `notifications` (type, appointment/order, channel, template, sent_at, external_id, error) for idempotency and debugging
- `access_log` (who read which visit/result, when): internal compliance only, not shown on the owner dashboard (SPEC rule 6)
- The dashboard has no tables: `owner_dashboard(days)` counts when it is asked

### RLS summary

- Everyone: only rows of their `clinic_id`.
- `visits`, `patient_doctor_summaries`: only the treating doctor. Not the owner, not the secretary.
- Lab tables: lab_staff, lab_doctor, and the ordering doctor for their own orders; secretary sees order status only.
- Conversations/messages: secretary, owner. Doctors don't need the inbox.
- The owner's numbers come from one function that returns counts and sums only, and refuses everyone but the owner.
- n8n never holds a database key. It reaches the app with a shared key, and only the app's server uses the service-role key.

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

## The consultation, as built in phase 5

**The visit.** `start_visit()` is the doctor's «ابدأ»: it lets the patient in, in the same step as the queue, and opens one `visits` row per
appointment. `end_visit()` and `resume_visit()` close it and take that back. Only the treating doctor can read or write the row
(RLS). Opening a visit writes to `access_log`.

**Listening (F12).** Vercel functions can't hold a long connection, so sound never passes through the app:

1. The device with the microphone asks `/api/stt/token` for a key: doctor only, own visit, still open. The key opens one stream, within a minute.
2. The browser turns the microphone into 16 kHz pieces of 120 ms (`public/mic-worklet.js`) and sends them straight to Soniox. There is no
   recorder and no file. Pieces stay in memory until their words are final, 20 seconds at most, so a dropped connection resends
   them and loses nothing.
3. Settled lines are written into the visit every two seconds by the device that heard them (`put_turns()`), so a closed laptop or a dead
   phone loses a line at most. Grey words only pass through the live channel.
4. The states a room can produce (silence, a phone call, no network, no permission, a refused key) each have a sentence on both screens,
   and the listener goes on by itself when it can (`src/lib/listen/listener.ts`).
5. If the desk moves the line on, listening pauses and says so: the next patient's words must not land in this one's visit.

**Whose words.** Soniox numbers the voices, afresh on each connection. In each stretch the voice that asks is the doctor (`whoSaid()`); Claude
corrects single lines from the content, and the doctor can tap a name to swap it.

**The phone.** The desk shows a code: two minutes, one use, bound to the visit and the doctor. The phone must be signed in as that doctor, and one
that isn't comes back to the code after signing in. After one tap it stays ready, and the desk starts and stops it for each patient. The two screens talk on
a private Realtime channel, `doctor:<id>`. It is one per doctor, not one per visit, so the phone doesn't pair again for every
patient. Policies on `realtime.messages` let only that doctor join, and nothing said on it is stored. A public
channel with the same name is a different channel and hears nothing.

**The report (F13).** `/api/visits/[id]/organize` sends Claude the numbered turns, the specialty and the last summary, never a name or a phone
number, and takes back fixed fields. The answer is then held against the talk in code (`heldToTheTalk()`): a line that cites no turn is dropped, so
is a diagnosis, finding, plan or test that cites none of the doctor's own words, and a number or Latin name that isn't in the cited turns is marked for
the doctor to check. A date is kept only if the doctor said when to come back. If the model refuses, stops halfway or is down, the doctor gets an empty report
and the talk beside it, never half a report.

**Draft and saved.** The talk and the draft wait in the `visits` row, where only the treating doctor can see them, so closing the page
loses nothing. They are not in the patient's file, and a waiting one is listed on the doctor's own pages, until the doctor presses save. «امسح الكلام»
deletes both. On save the summary is written at once from the report's own words, then replaced by a better one read from every saved report, if
every number and name in it is in those reports.

**Screens.** No copy, export or print, and the doctor's name faintly across the page. A browser can't block screenshots; the Android app will.

**Lab results in the file** are read from `lab_results.values`: `{"items": [{"label", "value", "unit", "range", "flag": "high" | "low"}]}`, and only
once approved.

**Without keys** a written conversation and its report (`demo-talk.ts`) play for sample patients only. A real patient never gets either.

## The lab, as built in phase 6

**The order (F14).** `order_tests()` takes the whole list each time, from the treating doctor, for a visit of the last three days. There is one order per visit; a test whose
sample was drawn stays in it. Codes are `1042-2`: the order, and which of its samples. A number is never used twice, so an old label can't come to mean another
test. Tests named in the report are offered first in the picker, but only the doctor's tick orders one.

**The board (F15).** A sample moves one step at a time through `move_samples()`, `save_result()` and `approve_results()`, and nobody writes the tables directly. The
expected time is counted from when the sample was drawn, plus the test's turnaround. Lab staff can't approve. The lab doctor can send back with a
reason, and take back an approval: the result then leaves the doctor's screen and the patient's page until it is approved again.

**Who sees what.** The lab gets a name, an age and who asked, never a phone number, a transcript or a report. The ordering doctor gets approved results only. The
secretary and the owner get an order's status, and neither the tests nor the values: those tables have no policy for them.

**Files.** A PDF goes from the browser straight to a private bucket (`lab-results`, PDF only, 10 MB) with a permission for that one file, because a
Vercel function [takes no more than 4.5 MB](https://vercel.com/docs/functions/limitations). The bucket has no policies, so no account can list or open anything in it. The server
checks who is asking and hands out an address that lasts a minute.

**The patient's messages.** Instructions go out as soon as the doctor orders, and again if the list changes. «نتيجتك جاهزة» goes once everything in the order is approved, not before nine in the
morning. If every test in it is collect-only, the message has no link. No message names a sensitive test or carries a value.

**The link and the code.** The link holds a random token, lasts three days, and shows nothing by itself, not even a name. «ابعتلي الكود» sends six digits to the
patient's own number: ten minutes, five tries, a minute apart, five codes to a link. The right code opens the result for half an hour on that phone only.
When the link has run out the page can ask for a new one, which also goes to the patient's number, twice a day at most. Token, code and session are kept as hashes. The
message rows need the real ones until they are sent; no account can read that column, and the next round after sending empties it.

**Sample patients** see their code on the page, because no message is sent. A real patient never does.

## The follow-up and the owner's numbers, as built in phase 7

**The date (F16).** Only a saved report makes a follow-up, from the date the doctor left in it. Changing the date starts over, and clearing it takes the follow-up back. If the
doctor doesn't work that day the report says so while it is being written, and saves it anyway: the doctor may know better.

**The reminder.** Some days before (two, unless the owner changes it), between nine in the morning and ten at night, `due_follow_ups()` looks for a time on that day, near the hour of the last visit. If there is one it is
kept for the patient, and nobody else can book it until the hour the message names. «تأكيد الميعاد» books it, already confirmed. «ميعاد تاني» answers with a link to that doctor's
times, with the patient's details already in hand. If the day is full or closed, the message says so and asks them to choose. A patient who already has a later booking with the doctor hears nothing.
Both buttons are replies, not a link and a reply, because WhatsApp on a computer hides a mix of the two.

**What it never says.** The message has the doctor's name, the clinic and the time. Nothing of why.

**The price.** A booking made from a follow-up takes the doctor's follow-up price if it falls within the days the owner set after the visit (14), and the full price after that. The page
says which before the patient confirms, and the price stays with the booking.

**The numbers (F17).** `owner_dashboard()` takes 1, 7 or 30 days, ending today. For 7 and 30 it counts the period before as well, up to the same hour. Income is the price of the visits that happened and
of the lab tests that were approved; it is what the work was worth, not what the till took, because payments are outside v1. Someone marked as arrived and never closed counts as seen once the day
is over. Someone never marked at all counts as neither, and the page asks for that day to be closed. The share who didn't come is out of those marked, one way or the other.
There is no name, complaint, diagnosis or test in what it returns, and nothing about who opened which file.

## Ready for a real clinic, as built in phase 8

**The clinic's data.** One Excel file, both ways: `clinic_data()` fills it, `src/lib/clinic-file/` reads it back and lists the problems by page and line, and `import_clinic()` saves it, all or nothing,
only if the data is still what the owner was shown. A doctor, a specialty or a test is never deleted by leaving its line out, because bookings and results hang on them; hours, services and answers are
what the file says. Pictures are made smaller in the browser and kept in a public bucket, `clinic-media`.

**Days off.** A closed day is a row in `schedule_exceptions`, for one doctor or the whole clinic. Its bookings are not cancelled: each patient gets `doctor_away`, once, with a link to choose another
time, and the desk lists who hasn't yet. Opening the day again names the patients who were already told. The reason a secretary writes is never sent.

**Speed.** Measured with three clinics and 90,000 bookings each (`scripts/load/`), on one machine: the desk's pages open in 0.2 seconds or less, and of 50 people pressing the same time at the same
moment exactly one gets it. `private.next_free()` looks three days ahead first, because that is where a free time usually is.

**Backups** (`backup/`). A nightly container on the clinic's own server: `pg_dump` of the rows and the staff accounts, and every stored file once, each locked with AES-256-GCM under a key made from
`BACKUP_PASSWORD`. Beside each one is a small open list: when, how many rows in each table, and the files' random names. The tables and permissions are not in the backup; a restore builds them from `supabase/migrations/`,
so it can also bring an older backup up to today's version. `backup/drill.sh` empties a local database, restores it and compares every row, permission, function and file, on every push.

## n8n workflows

All twelve rows are built, as the six files in `n8n/workflows/`. The database webhooks and cron queries the table names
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
  lab_prep, lab_result_ready, result_link_code, waitlist_slot_offer, follow_up_reminder, follow_up_open, doctor_away. The full list is `TEMPLATES` in `src/lib/adapters/whatsapp.ts`, readable in `docs/MESSAGES.md`.
- The clinic's WhatsApp number must be registered on the Cloud API (it can't stay on the normal WhatsApp app).
- Instagram/Messenger messaging permissions need Meta App Review before going live for real clinics.

## Security and compliance

- Egypt's Personal Data Protection Law (151/2020) treats health data as sensitive: consent at booking,
  minimum access (RLS), encryption in transit/at rest (Supabase default), access log, data agreements
  with processors (Supabase, Anthropic, STT provider, Meta).
- Secrets only in Vercel env, n8n credentials and the cloud environment's env vars. Never in git.
- Result links: random tokens, stored hashed, three days; a six-digit code to the patient's own number, five tries ("The lab" above).

## Build phases (each ends deployed and demoable)

0. Scaffold: Next.js + Supabase schema/RLS/seed + Vercel deploy + brand (RTL, fonts, colors). CI: typecheck, lint, tests.
1. Booking web app (F2–F4) + desk login/roles + appointments list.
2. WhatsApp via n8n: confirmation, reminders, cancel/free slot, waitlist (F7–F8), doctor morning schedule (F10).
3. Unified inbox + AI agent + handover (F5–F6).
4. Queue + live WhatsApp position (F9).
5. Consultation: «ابدأ» history (F11), live STT with phone pairing (F12), report organizer + patient summary (F13).
6. Lab: orders + prep (F14), board, approval, notifications, secure link (F15).
7. Follow-up reminders (F16) + owner dashboard (F17).
8. Pilot hardening: real-clinic data import, days off, Arabic copy review, load test, backups.

Work that needs external accounts (Meta, STT) runs against a mock adapter until the keys exist, so phases
never block on approvals.
