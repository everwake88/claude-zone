# Accounts and keys the founder provides

Put secrets in the places listed, never in chat or in git. The builder can start phase 0–1 with only
items 1–3; everything else is mocked until it arrives.

| # | What | Why | Where the secret goes | Needed by phase |
|---|---|---|---|---|
| 1 | **GitHub repo** (private) holding this folder | Cloud sessions and Vercel build from it | — | 0 |
| 2 | **Supabase project**, region Frankfurt: project URL, anon key, service-role key, database password (or a Supabase access token for the CLI) | Database, auth, realtime | Vercel env + cloud environment env | 0 |
| 3 | **Vercel** account, repo imported as a project | Hosting | Vercel dashboard | 0 |
| 4 | **n8n**: n8n Cloud, or a VPS with Docker + a domain (e.g. `n8n.everwake.tech`); n8n URL + API key | AI agent and all messaging automations | n8n credentials; API key in cloud env | 2 |
| 5 | **Anthropic API key** | Report organizer, AI agent model | Vercel env + n8n credential | 3 |
| 6 | **Meta Business** (verified), WhatsApp Business Account, a phone number registered on the Cloud API, permanent system-user token, phone number ID, WABA ID, app secret | WhatsApp in/out | n8n credentials | 2 |
| 7 | Instagram professional account + Facebook Page linked to the same Meta app; App Review for messaging permissions | Instagram/Messenger inbox and agent | n8n credentials | 3 |
| 8 | **STT provider key** (start with Soniox; final pick after the bake-off) | Live consultation typing | Vercel env | 5 |
| 9 | DNS access for everwake.tech (e.g. `book.` and `desk.` subdomains) | Clean URLs | Vercel domains | any |
| 10 | **Pilot clinic data**: doctors, specialties, weekly schedules, fees, procedures + prices, lab tests with prices, prep instructions, turnaround times and which are sensitive, FAQs, clinic logo | Real content for booking, agent and lab | Spreadsheet → seed/import | 1–6 |

## Cloud environment notes

- The cloud session needs outbound network access to: npm registry, GitHub, `*.supabase.co`,
  `api.vercel.com`, the n8n host, `api.anthropic.com`, `graph.facebook.com`, the STT provider.
- Env var names the code will read: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `ANTHROPIC_API_KEY`, `STT_PROVIDER`, `SONIOX_API_KEY`,
  `N8N_BASE_URL`, `N8N_API_KEY`, `N8N_WEBHOOK_SECRET`.

## Housekeeping

- The ElevenLabs API key used for the promo voiceover was pasted in a chat: delete it in ElevenLabs and make a new one.
