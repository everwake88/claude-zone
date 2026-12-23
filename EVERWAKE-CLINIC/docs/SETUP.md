# Accounts and keys the founder provides

Put secrets in the places listed, never in chat or in git. The builder can start phase 0–1 with only
items 1–3; everything else is mocked until it arrives.

| # | What | Why | Where the secret goes | Needed by phase |
|---|---|---|---|---|
| 1 | **GitHub repo** holding this folder. `claude-zone` is **public**, so no key, password or patient detail may ever be committed | Cloud sessions and Vercel build from it | — | 0 |
| 2 | **Supabase project**, region Frankfurt: project URL, anon key, service-role key, database password (or a Supabase access token for the CLI) | Database, auth, realtime | Vercel env + cloud environment env | 0 |
| 3 | **Vercel** account, repo imported as a project | Hosting | Vercel dashboard | 0 |
| 4 | **n8n**, self-hosted with Coolify on the founder's VPS: its public https address + an API key | AI agent and all messaging automations | n8n credentials; API key in cloud env | 2 |
| 5 | **Anthropic API key** | Report organizer, AI agent model | Vercel env + n8n credential | 3 |
| 6 | **Meta Business** (verified), WhatsApp Business Account, a phone number registered on the Cloud API, permanent system-user token, phone number ID, WABA ID, app secret | WhatsApp in/out | n8n credentials | 2 |
| 7 | Instagram professional account + Facebook Page linked to the same Meta app; App Review for messaging permissions | Instagram/Messenger inbox and agent | n8n credentials | 3 |
| 8 | **STT provider key** (start with Soniox; final pick after the bake-off) | Live consultation typing | Vercel env | 5 |
| 9 | DNS access for everwake.tech (e.g. `book.` and `desk.` subdomains) | Clean URLs | Vercel domains | any |
| 10 | **Pilot clinic data**: doctors, specialties, weekly schedules, fees, procedures + prices, lab tests with prices, prep instructions, turnaround times and which are sensitive, FAQs, clinic logo | Real content for booking, agent and lab | Spreadsheet → seed/import | 1–6 |

## Going live with phases 0 and 1

Supabase and Vercel run in the cloud. n8n runs on the VPS through Coolify; the Postgres next to it is
n8n's own storage and never holds clinic data.

This app takes over the address of an older clinic app, which is being retired. Do step 1, then
"Retiring the older clinic app" below, which includes the Vercel step.

**1. Supabase** (a new, empty project, region Frankfurt; the setup refuses one that has tables)

- Database: open SQL Editor, paste all of `supabase/setup.sql`, press Run. It creates the tables, the
  permissions and the demo clinic, and it is all or nothing. Later changes: `npm run db:push` with a
  `SUPABASE_ACCESS_TOKEN` set in the environment, never in a file.
- Authentication → Sign In / Providers: turn **off** "Allow new users to sign up". Accounts are made
  by the clinic owner from the desk.
- Authentication → URL Configuration: Site URL = the Vercel address, and add
  `https://<that address>/desk/callback` to the redirect URLs. "نسيت كلمة السر" needs it.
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

**4. n8n, when phase 2 starts**: set `N8N_BASE_URL` (the https address Coolify gives it) and
`N8N_WEBHOOK_SECRET` (any long random text, the same in n8n) on Vercel. The contract is in
`n8n/README.md`. Without them, messages are written on the appointment and marked «تجريبي».

## Retiring the older clinic app

Built in November 2026: branch `claude/tender-edison-0z17qq`, folder `EVERWAKE-CLINIC/dashboard`, with its
own Supabase project and its own n8n workflows. The website is only one of its parts, so in this order:

1. **Look for real patients first.** Sign in and check its calendar for coming appointments. Anyone booked
   there stops getting reminders, and the links in messages already sent stop working. Move those bookings
   by hand, and download a backup of the old database if it holds real records.
2. **Stop its WhatsApp assistant in n8n.** Deactivate "Everwake Clinic — Main (Brain + Agent)" and
   "Everwake Clinic — Outbox + Housekeeping". Otherwise it keeps answering patients and booking them into a
   database nobody reads. Then remove the webhook from the clinic's instance in Evolution.
3. **Delete its visit recordings.** Old Supabase project → Storage → `clinic-recordings`: empty it. They were
   removed after 30 days by an hourly call that ends with step 2, and this product never stores audio.
4. **Switch the website**: step 2 above, "Vercel". To go back, open Deployments, pick the last one from the
   old branch and choose Instant Rollback.
5. **Pause the old Supabase project** once the new app has run for a while. Pausing also ends its keys' use.
   Delete it only when you are sure nothing in it is needed.
6. Revoke the older app's OpenAI key if nothing else uses it.

Keep the old branch as the archive. Don't merge it: both apps use the folder `EVERWAKE-CLINIC`.

## Cloud environment notes

- The cloud session needs outbound network access to: npm registry, GitHub, `*.supabase.co`,
  `api.vercel.com`, the n8n host, `api.anthropic.com`, `graph.facebook.com`, the STT provider.
- Env var names the code will read: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ACCESS_TOKEN` (only for `npm run db:push`), `ANTHROPIC_API_KEY`, `STT_PROVIDER`, `SONIOX_API_KEY`,
  `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_WEBHOOK_SECRET`.

## Housekeeping

- The ElevenLabs API key used for the promo voiceover was pasted in a chat: delete it in ElevenLabs and make a new one.
