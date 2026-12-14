# Putting 2B Desk online

The plan: run the desk as one more app on the VPS that already runs n8n,
the Evolution API and Postgres (your service addresses look like Coolify's).
About 30 minutes.

```
Coolify project
├── n8n                (already there)
├── Evolution API      (already there)
├── Postgres (agent)   (already there — the AI's database, untouched)
├── Postgres (desk)    ← new: one click, for the desk's own data
└── 2B Desk            ← new: this folder, built from its Dockerfile
```

**No domain needed.** Coolify gives every app a free public HTTPS link on
`sslip.io`, the same kind of address your n8n already uses. You can even pick
a readable one: any name in front of your server's IP works, for example
`https://2b-desk.<your-server-ip>.sslip.io`. A real domain can be added later
in one field.

## Step 0 — A database for the desk (2 min)

In the same Coolify project: **+ New → Database → PostgreSQL** → Start.
Copy its **Postgres URL (internal)** — you need it in Step 2.

The desk keeps all its data in its own `desk` schema, so it can also share the
AI's existing Postgres if you prefer. A separate one is simpler: nothing to
look up, and the AI's database is never touched.

---

## Step 1 — Create the app (10 min)

In Coolify: **+ New → Application → (your GitHub source) →
`everwake88/claude-zone`**.

| Field | Value |
|---|---|
| Branch | the branch holding this folder (merge it to `main` first if you like) |
| Build pack | **Dockerfile** |
| Base directory | `/2b-desk` |
| Dockerfile location | `/Dockerfile` |
| Ports exposes | `8080` |
| Domains | `https://2b-desk.<your-server-ip>.sslip.io` (free, works at once — keep the `https://` so Coolify issues a certificate). Later: your own domain. |

If the repository is private, choose **Private Repository (with GitHub App)**
and give Coolify's GitHub App access to `claude-zone`.

Under **Advanced**, if the app cannot reach the Postgres by its internal name,
enable **Connect to predefined network** (it puts the app on the same Docker
network as the Postgres service).

## Step 2 — Environment variables (5 min)

In the app → **Environment Variables**:

| Name | Value |
|---|---|
| `DATABASE_URL` | the **Postgres URL (internal)** you copied in Step 0 |
| `DESK_INGEST_SECRET` | a long random string — on any Mac/Linux: `openssl rand -hex 24` |
| `N8N_SEND_SECRET` | another long random string |
| `N8N_SEND_URL` | leave empty for now (Step 5 of [N8N.md](N8N.md) gives it to you) |
| `ADMIN_USERNAME` | `admin` (or your own) |
| `ADMIN_PASSWORD` | a strong password, 8+ characters |
| `ADMIN_NAME` | your name |
| `AI_COSTS_USERS` | optional — usernames that see the **AI costs** page, e.g. `abdel_admin` |
| `DEVELOPER_USERNAMES` | optional — the hidden developer account, e.g. `abdel_admin` ([below](#the-developer-account)) |
| `OPENAI_API_KEY` | optional — turns on QA scoring of the team's chats (Developer → AI & QA). A key from platform.openai.com; keep it secret |
| `BRAND_NAME` | optional — the store's name for the QA scorer, `Kaza` by default |

Every setting is explained in `server/.env.example`.

While `N8N_SEND_URL` is empty the desk is in **demo mode**: replies are marked
as sent but do not reach customers. The server prints a warning at start-up.

## Step 3 — Deploy and sign in (5 min)

Click **Deploy**. When the health check is green:

1. Open the domain. Sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
2. Avatar menu → **Change password**.
3. In Coolify you can now blank `ADMIN_PASSWORD` (it is only used when the
   database has no users at all).

The first start creates the `desk` schema in your database. It never touches
the AI's `agent` schema.

## Step 4 — Add the team (10 min)

**One by one:** **Team → Add person**. The desk generates a **one-time
password**, shown once, ready to copy. It works for one sign-in (within 7
days); the person then chooses their own password, which nobody else ever sees,
not the supervisor and not the developer. Only its scrambled form (a hash) is
stored.

**Forgot password:** on the sign-in page, **Forgot your password?** sends a
request to the supervisors (a toast, and a list at the top of **Team**). They
press **Give a one-time password** and the cycle starts again. A supervisor can
do this for agents; an admin for everyone on the team.

**All 25 at once:** fill a CSV like `server/scripts/agents-example.csv`
(`employee_id, full_name, username, role, max_chats`), then in Coolify open the
app's **Terminal** and run:

```sh
cd server
node scripts/import-users.js /path/to/agents.csv
```

It creates everyone it does not know yet and writes `credentials-<date>.csv`
with each one-time password. Hand them out, then delete that file. Running it
again with new rows only adds the new people.

Roles: **agent** answers chats; **supervisor** also sees Live, Reports and Team
and can manage agents; **admin** can also change Settings and manage
supervisors.

## Step 5 — Connect n8n

Follow [N8N.md](N8N.md). When the sender workflow is active, paste its URL into
`N8N_SEND_URL` and redeploy. Demo mode ends.

## Step 6 — First shift checklist

- [ ] Every agent signs in once with their one-time password and chooses their own.
- [ ] Each agent clicks **Turn on** for desktop alerts (top banner), and keeps
      sounds on (avatar menu).
- [ ] Settings checked by an admin: 25 chats, 15 / 10 / 1 minutes, reminders 5 & 8.
- [ ] A supervisor keeps **Live** open on a second screen.
- [ ] End of the day: **Reports → Export agents (CSV)** if you want a file.

---

## The developer account

One account can be the **developer account** (Everwake). It sees everything a
supervisor sees, plus the account history, and nobody on the team sees it: it
has no Ready / Not ready, takes no chats, and is not in Team, Live, Reports or
Whispers. It only watches: it can open any chat but not reply, move or close it.

1. The account must already exist (e.g. `abdel_admin`).
2. Coolify → the desk → **Environment Variables** → add
   `DEVELOPER_USERNAMES` = `abdel_admin` → **Redeploy**. At start-up that
   account becomes the developer (remove the name and redeploy to turn it back
   into an admin).
3. Sign in as `abdel_admin` → **Developer** (lock icon) → **Developer key** →
   choose a **16-digit key** that only you know, and set it.

The **Developer** page has:

- **Accounts** — who created each account and when, where each password stands
  (one-time not used yet / used, choosing their own / their own, set on a date),
  online now, working hours. **Reset** or **Suspend** anyone, any role.
- **History** — every account event: created, one-time password used, own
  password chosen, sign-ins, failed sign-ins (and why), forgotten-password
  requests, resets, suspensions, dashboards opened outside working hours.
  **Show password** shows a one-time password after you type the 16-digit key.
- **Sign-ins** — every check-in and check-out, how it ended, IP and device, and
  which happened outside the person's working hours.
- **Working hours** — each person's shift (in the desk's time zone). A shift
  can run past midnight (e.g. 21:00 → 05:00).
- **AI & QA** — the **AI reply limit** (after how many AI replies a customer is
  handed to the team; 10 to start, 0 = no limit), what happens when nobody is
  Ready (hand over anyway, or keep the AI answering until somebody is), and the
  two messages the customer gets. Below it, **Quality scoring**: on/off, chats
  per agent per day (10), how much the scorer thinks, the QA card (points,
  sections, weights, what earns each point) and the **company reference**: paste
  the internal procedures here (payment, shipping, returns, warranty, order
  follow-up, cancellation, escalation). The scorer reads it; customers and the
  AI sales agent never see it. Scoring needs `OPENAI_API_KEY` in the desk's
  environment variables; the panel shows what scoring cost today and in the
  last 30 days.

What is and is not stored:

- One-time passwords are stored **encrypted** with a key that only your
  16-digit key unlocks. Ones issued before you set the key are not kept.
- Passwords people choose themselves are stored **only as a hash**. They cannot
  be shown to anyone, by design.
- The 16-digit key is stored only as a hash. Changing it needs the current one
  and keeps old one-time passwords readable.

If you lose the developer's **password**: in Coolify open the desk's
**Terminal** and run `cd server && npm run users:reset -- --username abdel_admin`.
It prints a one-time password.

If you lose the **16-digit key**: one-time passwords saved so far cannot be
shown any more. To start a new key, run this SQL on the desk database, then set
a new key on the Developer page:
`DELETE FROM desk.developer_key; UPDATE desk.auth_events SET secret_enc = NULL;`

## Updating

Push to the branch; in Coolify press **Redeploy** (or turn on automatic
deploys). Database changes run by themselves at start-up. Agents' pages pick
up the new version on their next refresh; their session is kept.

## Backups

The desk lives in your existing Postgres, so it is covered by whatever backs
that up. If nothing does yet, turn on **Scheduled Backups** on the Postgres
service in Coolify — the AI's customer data is in the same database.

## Hosting the page somewhere else (optional)

The server serves the dashboard itself, which is the simplest setup. If you
prefer to host the `web/` folder on Cloudflare Pages or Vercel Pro
(see [DECISIONS.md](DECISIONS.md) — Vercel's free plan is not allowed for client
work):

1. Deploy `2b-desk/web` as a static site (no build command; output directory
   is the folder itself).
2. In `web/config.js` set `apiUrl` to the desk server address, e.g.
   `https://desk-api.example.com`.
3. On the server set `CORS_ORIGINS` to the static site address and redeploy.

## Trying it on your own computer

With Docker Desktop installed, from the `2b-desk` folder:

```sh
docker compose up -d
docker compose exec desk node server/scripts/demo-seed.js --yes-wipe
DEMO_MODE=true docker compose up -d
```

Open <http://localhost:8080> and sign in with password `demo1234` as
`nour.ali` (agent), `heba.farouk` (supervisor) or `admin`. The seed creates
the 25-person team and two simulated days; `DEMO_MODE=true` keeps 20 virtual
colleagues working live around you. Never run the seed against the real
database — it wipes the `desk` schema first.

Without Docker: install Node 20+ and Postgres, then in `server/`:
`npm install`, `DATABASE_URL=postgres://… npm run demo:seed -- --yes-wipe`,
`DATABASE_URL=postgres://… DEMO_MODE=true npm start`.
