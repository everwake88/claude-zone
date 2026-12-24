# Accounts and keys the founder provides

Put secrets in the places listed, never in chat or in git. The builder can start phase 0–1 with only
items 1–3; everything else is mocked until it arrives.

| # | What | Why | Where the secret goes | Needed by phase |
|---|---|---|---|---|
| 1 | **GitHub repo** holding this folder. `claude-zone` is **public**, so no key, password or patient detail may ever be committed | Cloud sessions and Vercel build from it | — | 0 |
| 2 | **Supabase project**, region Frankfurt: project URL, anon key, service-role key, database password (or a Supabase access token for the CLI) | Database, auth, realtime | Vercel env + cloud environment env | 0 |
| 3 | **Vercel** account, repo imported as a project | Hosting | Vercel dashboard | 0 |
| 4 | **n8n**, self-hosted with Coolify on the founder's VPS: its public https address + an API key | AI agent and all messaging automations | n8n credentials; API key in cloud env | 2 |
| 5 | **Anthropic API key**, with credit on the account. Two are better, one for n8n and one for Vercel, so each has its own limit | The assistant (phase 3), the report organizer (phase 5) | n8n credential; Vercel env | 3 |
| 6 | **Meta Business** (verified), WhatsApp Business Account, a phone number registered on the Cloud API, permanent system-user token, phone number ID, WABA ID, app secret | WhatsApp in/out | n8n credentials | 2 |
| 7 | Instagram professional account + Facebook Page linked to the same Meta app; App Review for messaging permissions, Human Agent and Business Asset User Profile Access | Instagram/Messenger inbox and agent | n8n credentials | 3 |
| 8 | **Soniox API key**, allowed to make temporary keys (final pick after the bake-off) | Live consultation typing | Vercel env | 5 |
| 9 | DNS access for everwake.tech (e.g. `book.` and `desk.` subdomains) | Clean URLs | Vercel domains | any |
| 10 | **Pilot clinic data**: doctors, specialties, weekly schedules, fees, procedures + prices, lab tests with prices, prep instructions, turnaround times and which are sensitive, FAQs, clinic logo | Real content for booking, agent and lab | The clinic's Excel file (step 9), **never in git** | 1–6 |

## Going live

Supabase and Vercel run in the cloud. n8n runs on the VPS through Coolify; the Postgres next to it is
n8n's own storage and never holds clinic data.

This app takes over the address of an older clinic app, which is being retired. Do step 1, then
"Retiring the older clinic app" below, which includes the Vercel step.

**1. Supabase** (a new, empty project, region Frankfurt; the setup refuses one that has tables)

- Database: open SQL Editor, paste all of `supabase/setup.sql`, press Run. It creates the tables, the
  permissions and the demo clinic, and it is all or nothing. Later changes: `npm run db:push` with a
  `SUPABASE_ACCESS_TOKEN` set in the environment, never in a file.
- If you already ran an earlier version of `setup.sql`, don't run it again. Paste the files from `supabase/migrations/`
  that came after it, one at a time and in this order:
  - after phase 1: `20261223000100_messages.sql`, `20261223000200_waitlist.sql`, `20261224000100_inbox.sql`,
    `20261225000100_queue.sql`, `20261226000100_visits.sql`, `20261227000100_lab.sql`, `20261228000100_follow_ups.sql`,
    `20261229000100_clinic_data.sql`, `20261229000200_days_off.sql`, `20261229000300_speed.sql`;
  - after phase 2: the last eight of those;
  - after phase 3: the last seven;
  - after phase 4: the last six;
  - after phase 5: the last five;
  - after phase 6: the last four;
  - after phase 7: the last three.
- Authentication → Sign In / Providers: turn **off** "Allow new users to sign up". Accounts are made
  by the clinic owner from the desk.
- Authentication → URL Configuration: Site URL = the Vercel address, and add
  `https://<that address>/desk/callback` to the redirect URLs. "نسيت كلمة السر" needs it.
- Realtime → Settings: leave "Allow public access" on. The desk's lists update through it, and every row still passes the
  permission rules. The consultation has a private channel of its own, which only the treating doctor can join.
- Before a real clinic uses it: add an SMTP sender (Authentication → Emails). The built-in one only
  sends a few messages an hour.

**2. Vercel** (the existing project `everwake-clinic`)

- Settings → Build and Deployment → Root Directory: change `EVERWAKE-CLINIC/dashboard` to `EVERWAKE-CLINIC`.
- Settings → Environment Variables: **replace** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  and `SUPABASE_SERVICE_ROLE_KEY` with the new project's values (Production and Preview). The older app used
  the same names, so leaving them would connect this app to the old database.
- In the same place, delete what only the older app used: `N8N_BASE_URL`, `N8N_OUTBOX_SECRET`,
  `OPENAI_API_KEY`, `CATALOG_AI_MODEL`, and every name starting with `SCRIBE_` or `ASSISTANT_`.
- Settings → Environments → Production → Branch Tracking: the branch this app is on. The repo's default
  branch is not called `main`.
- Deployments → the newest one from that branch → Redeploy. If a key is missing, every page says which.

**3. Demo accounts and bookings**: `npm run demo` with the same three values in the environment. It
prints one-time passwords once. `npm run demo -- --bookings` freshens the calendar before a demo; it
replaces only the sample patients' bookings.

**4. WhatsApp.** Everything works without it, with messages written on the desk's messages page and marked
«تجربة، متبعتتش». To send them for real:

- Meta: a verified business, a Meta app with WhatsApp, a number registered on the Cloud API (it can't stay on the
  normal WhatsApp app), and a permanent system-user token with `whatsapp_business_messaging` and
  `whatsapp_business_management`.
- Vercel: set `N8N_BASE_URL` (the https address Coolify gives n8n) and `N8N_WEBHOOK_SECRET` (any long random
  text), then redeploy.
- n8n: credentials, six files to import, the templates, and the clinic's number, step by step in `n8n/README.md`.
- Desk → الإعدادات: each doctor's own WhatsApp number, for the morning list.

Submit the templates only when the app has its final address: the address is part of the buttons Meta approves.
**Read every text first**, in `docs/MESSAGES.md`: changing one after it is approved means asking Meta again.
`result_link_code`, the one-time code for a lab result, is an *authentication* template, because Meta
[takes one-time codes on no other kind](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization).
Meta writes its words itself, and may ask for the business to be verified first. We could not check beforehand that it accepts `ar_EG` for this kind:
if "set up" shows a language error on that one text, tell the builder. Until it is approved, patients hear that the result is ready but can't open it from the link,
and collect it at the lab.
Meta decides the category of every text, and may file the waitlist offer or the two follow-up texts under *marketing* instead of
*utility*. They still work, but cost more per message and people can opt out of them.

**What WhatsApp costs.** Meta charges the clinic, not this app. Since 1 October 2026 it also charges for utility templates sent while
the patient's 24-hour window is open, and for ordinary replies after the first 1,000 a month on a number
([Meta's pricing page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)). So add a payment method to
the WhatsApp Business Account before going live: without one, messages past the free part are not delivered. On the day of the visit a patient gets at
most four messages about their place, plus «الدور الجاي دورك». Desk → الإعدادات turns them off; the live page keeps working.

**5. The assistant.** Works on the desk without any key, as a script («جرّب المساعد»). For the real one:

- An API key from the Claude Console, in n8n only (`Clinic Claude`). Each answer is a few calls to the model, so set a monthly
  limit there and look at the first week's cost before going wide.
- Publish the "assistant" workflow and choose the model: steps 2, 3 and 5 of `n8n/README.md`.
- Desk → الإعدادات → إجابات المساعد: the questions patients really ask, with the clinic's own answers. What isn't there, or in the
  doctors, services and lab tests, the assistant doesn't answer; it hands over. This list is what makes it useful.
- Before real patients: have the secretary and one doctor try it for a day from «جرّب المساعد», on the clinic's real prices.

**6. Instagram and Messenger.** The account, the token and the review are under "Instagram and Messenger" in `n8n/README.md`.
Start the App Review early: until it passes, only people with a role in the Meta app can write to the clinic there.

**7. The consultation.** The patient's file, the report by hand, and the whole path with sample patients work without any key.
For real patients:

- **Soniox** (the words, as they are said): make a project and an API key that has the "Temporary API keys" permission. Vercel:
  `SONIOX_API_KEY`, then redeploy. Sound goes from the doctor's phone straight to Soniox, never through this app, and Soniox
  [keeps nothing from real-time sessions](https://docs.soniox.com/security-and-privacy). It costs about
  [$0.12 an hour](https://soniox.com/pricing) of listening.
  The normal project is in the US. Theirs in the EU [has to be asked for](https://docs.soniox.com/data-residency); with one, also set `SONIOX_API_URL` and
  `SONIOX_STREAM_URL` to the addresses they give.
- **Claude** (the report, and the lines about the last visit): `ANTHROPIC_API_KEY` and `REPORT_MODEL` on Vercel, then redeploy. Pick the
  model from [the models page](https://platform.claude.com/docs/en/about-claude/models/overview), and check there how long it keeps what it is sent: some
  models need 30 days' retention, which matters for medical text. Set a monthly limit in the Console.
- Sign a data agreement with both before the first real patient (`docs/ARCHITECTURE.md`, "Security and compliance").
- **Try it in the real room first**: two people, the fan or the air conditioner on, the phone on the desk, drug names in English.
  Compare the tick «الأوضة فيها دوشة» on and off. That trial decides whether Soniox stays; the code can take another
  provider in one file, `src/lib/adapters/stt.ts`.

**8. The lab.** Needs no key. Before the first real order, the lab doctor goes through `/desk/tests`:

- **The normal ranges are examples.** They came with the demo clinic so that high and low have something to show. Each lab has its own, by
  machine and by patient, and the screen marks a value from what is written there. One range per line: where it differs for men, women or children,
  leave it empty and the lab marks the result by hand.
- Preparation instructions: they go to the patient word for word.
- Tick «تحليل حساس» on every sensitive test. Those results are never sent, and never named in a message.
- Labels are 50 by 25 mm, one per page: pick that size once in the label printer's settings. An ordinary printer works for trying.

**9. The pilot clinic's own data.** The demo clinic stays for demos; a real one is opened beside it.

- `npm run clinic -- --slug shifa --name "مركز الشفا" --owner "د. سمير عادل" --email owner@…`, with the project's address and service-role key
  in the environment. It prints the owner's one-time password once.
- The owner signs in and opens الإعدادات ← بيانات العيادة ← «نزّل الملف». The Excel file has a page for each kind of thing: specialties, doctors, their
  weekly hours, prices, lab tests with their normal ranges, and questions with their answers. The second line of each page says what goes where.
- Upload it again. Mistakes are listed with their page and line, and nothing changes. When it is clean, the page shows everything that is going to change,
  and saves only after «احفظ التغييرات». Later changes go the same way, or one by one from the desk.
- On the same page: the logo and the doctors' photos. Then `/desk/staff` for everyone's accounts.
- Holidays and leave: `/desk/appointments` → «أيام الإجازة». Patients already booked get an apology with a link to pick another time.
- **Don't put the filled-in file in this folder.** The repo is public.

**10. Backups.** Before the first real patient, both of these:

- **The Pro plan at Supabase.** On the free plan
  [a quiet project is paused after a week](https://supabase.com/docs/guides/platform/free-project-pausing) and there are
  [no backups to download](https://supabase.com/docs/guides/deployment/going-into-prod). Pro backs the database up every day and
  [keeps seven](https://supabase.com/docs/guides/platform/backups). Those backups don't include stored files, which here means the lab's PDFs and the
  photos, and deleting the project deletes them too.
- **A copy of our own, every night, on the VPS.** `backup/` is a small container that takes all of it at 3:30 in the morning Cairo time: every row, the staff accounts, the PDFs
  and the photos. It locks them with a password, reads the copy back before counting it, and keeps the last 14 nights and the first of each month for a year. In Coolify:
  1. New → Public repository, this repo and its branch. Build pack **Dockerfile**, Base Directory `/EVERWAKE-CLINIC`, Dockerfile Location `/backup/Dockerfile`. No domain.
  2. Environment variables (needed when it runs, not when it is built): `DATABASE_URL` (Supabase → Connect → **Session pooler**, with the database password in it), `SUPABASE_URL`,
     `SUPABASE_SERVICE_ROLE_KEY`, and `BACKUP_PASSWORD`, 20 characters or more.
  3. Persistent storage: a volume with the destination `/backups`. **Without it every redeploy starts from nothing.**
  4. Healthcheck: leave Coolify's own one off, so that ours counts. The container shows as unhealthy when the newest backup is more than 26 hours old.
     To be told: [Coolify → Notifications](https://coolify.io/docs/core/notifications/events), a channel such as email or Telegram, and the event **Resource status changes**. Coolify reports a container that
     stops, not one that is unhealthy, so after a day without a backup this one stops itself and is started again.
  5. Deploy. The log says `… rows and … files` within a minute.
- **Keep `BACKUP_PASSWORD` somewhere else too**, on paper or in a password manager. Without it nobody can open a backup, us included. Whoever has both the password and
  the folder can read everything, the consultations too, so only the owner should.
- The VPS is one machine. Copy the folder to a second place now and then; the files are locked, so any storage will do.

**Putting a backup back.** Only into a new, empty Supabase project: it refuses one that has anything in it. Stop first and look: if someone deleted something yesterday, a restore also
undoes everything since. In the container's terminal in Coolify:

```bash
node backup/backup.mjs list
```

```bash
TO_DATABASE_URL='…' TO_SUPABASE_URL='…' TO_SUPABASE_SERVICE_ROLE_KEY='…' node backup/backup.mjs restore 2027-01-15T013000Z
```

It checks that every file opens, puts back the tables, the permissions, the rows and the files, and counts them. Don't run `setup.sql` first. Then repeat the Authentication settings of step 1 in the
new project, and give Vercel and n8n its address and keys. Everyone signs in again with the same password.
**Rehearse it once before the pilot**, with a second project that you delete afterwards.

**11. Before opening day.** `npm run load -- --site https://… --clinic alnoor` sends a crowd to the live site: people looking at times, and people booking at once. It books only in the demo clinic,
as sample patients, so nobody gets a message.

## Retiring the older clinic app

Built in November 2026, with its own Supabase project, n8n workflows and branch
(`claude/tender-edison-0z17qq`). It only ever held made-up data, and the founder decided to delete all of it.
In this order, because the last steps can't be undone:

1. **n8n: delete these five workflows**, and no others:
   - `Everwake Clinic — Main (Brain + Agent)`
   - `Everwake Clinic — Outbox + Housekeeping`
   - `Everwake Clinic — Test Runner`
   - `Everwake Clinic — Tool: manage_booking`
   - `Everwake Clinic — Tool: staff_action`

   Then delete two credentials: `Everwake Clinic DB` and `Everwake Clinic Outbox Secret`.
2. **Evolution:** delete the clinic's instance only.
3. **Vercel:** switch the website (step 2 of "Going live") and check that the new app opens.
4. **Old Supabase project: delete it**, with its records and recordings. First open its Table Editor and look at
   the schema list. `clinic` should be the only one with tables of yours. If `salary` or anything else you know
   is there, another system uses this project: stop, and delete only the `clinic` schema.
5. **GitHub:** delete the old branch from the repo's Branches page. Cloud sessions are not allowed to.

**Keep these.** The restaurant and salary agents run on them, and the names are close:

- every workflow starting with `Everwake — ` (no "Clinic") or `Everwake Salary — `;
- the credentials `OpenAi account`, `Everwake DB`, `Everwake Outbox Secret` and `Everwake Salary DB`. `OpenAi account`
  was shared with the old clinic, so don't revoke its key;
- the Evolution server itself, and its other instances.

## Cloud environment notes

- The cloud session needs outbound network access to: npm registry, GitHub, `*.supabase.co`,
  `api.vercel.com`, the n8n host, `api.anthropic.com`, `graph.facebook.com`, the STT provider.
- Env var names the code will read: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ACCESS_TOKEN` (only for `npm run db:push`), `ANTHROPIC_API_KEY`, `REPORT_MODEL`, `SONIOX_API_KEY`,
  `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_WEBHOOK_SECRET`.

## Housekeeping

- The ElevenLabs API key used for the promo voiceover was pasted in a chat: delete it in ElevenLabs and make a new one.
