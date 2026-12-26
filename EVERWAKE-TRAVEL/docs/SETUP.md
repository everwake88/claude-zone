# Setting up Everwake Travel

Three pieces: the database, the dashboard and the workflows in n8n. Do them in this
order. The keys in step 2 are yours to keep: `FILE_KEY` above all.

## 1. The database

PostgreSQL 16 (what it is tested on; no extensions to install).

1. Create a database and a user that owns it. The user must be allowed to create a role
   once: the migrations make `travel_app`, the restricted role every page runs as. If it may
   not, the migration stops and prints the two lines an administrator has to run.

   ```sql
   create role everwake_travel login password 'A-LONG-PASSWORD' createrole;
   create database everwake owner everwake_travel;
   ```
2. Build the tables and functions. Run the same command after every update; it is safe to
   repeat.

   ```sh
   DATABASE_URL='postgres://everwake_travel:PASSWORD@db.example.com:5432/everwake' ./database/migrate.sh
   ```
   **On Supabase** no terminal is needed: open **SQL Editor**, paste all of
   [`everwake_travel_setup.sql`](../everwake_travel_setup.sql) and press **Run**. It is the same
   migrations in one file. The last line answers *Everwake Travel is ready*, 64 tables.
   **In a project another product already uses**, then run
   [`database/supabase_user.sql`](../database/supabase_user.sql) the same way. It gives Travel its
   own user, which reads nothing outside `travel`, and shows its password once. In the pooler
   addresses, write `everwake_travel.PROJECT-REF` in place of `postgres.PROJECT-REF`. Run it again after every update.
3. Let the dashboard and n8n reach it, over TLS. If your host's addresses change (Vercel's
   do), use a strong password and TLS, or a pooler such as PgBouncer in **transaction** mode.

**To show it full:** paste [`everwake_travel_demo.sql`](../everwake_travel_demo.sql) into the SQL editor.
It adds *Sahab Travel*, an invented agency with a year of business, beside the real ones, and makes the
platform admin its owner (switch with the agency's name at the top of the menu). Nothing it queues is ever
sent. [`everwake_travel_demo_remove.sql`](../everwake_travel_demo_remove.sql) takes it out again.

Do **not** load `database/seed/demo.sql` itself into the database your clients use: its link codes can be
read in this repository, and its reminders would be sent.

## 2. The dashboard

### On Vercel

1. **Add New → Project**, import this repository, and set **Root Directory** to
   `EVERWAKE-TRAVEL/dashboard`. Next.js is detected; leave the build command alone.
2. Add the variables:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the address from step 1 |
   | `DATABASE_SSL` | `require` (a valid certificate), `no-verify` (self-signed), `disable` (private network only) |
   | `SESSION_SECRET` | `openssl rand -hex 32` |
   | `FILE_KEY` | `openssl rand -hex 32`. Passports, receipts and connector passwords are encrypted with it. **Keep a copy outside Vercel.** Without it, none of them can be opened again. |
   | `OPENAI_API_KEY` | reads voice notes, passports, receipts and contracts, and writes the drafts staff approve |
   | `AI_MODEL` | optional, `gpt-6-luna` |
   | `TRANSCRIBE_MODEL` | optional, `gpt-transcribe` |

3. Deploy. Reading media takes up to 90 seconds and the connector clock up to 60;
   `vercel.json` asks for that, so use Fluid compute or a plan that allows it.
   `vercel.json` also pins the region to Dublin (`dub1`): change it to the one nearest
   your database.

### On your own server

`deploy/docker-compose.yml` runs PostgreSQL and the dashboard side by side; put your
existing Caddy, Traefik or Coolify in front for https.

```sh
cd EVERWAKE-TRAVEL/deploy
cp env.example .env     # fill it in
docker network create everwake
docker compose run --rm migrate
docker compose up -d --build
```

The proxy forwards your address to `127.0.0.1:3400`. n8n on the same server joins the
`everwake` network and reaches the database at `db:5432` (user `everwake_travel`, database
`everwake`, no TLS inside the network). Put `backup.sh` in cron:
[OPERATIONS.md](OPERATIONS.md#backups).

Set `ALLOW_PRIVATE_HOSTS=1` only when an agency's own system sits on the same private
network. Without it, the dashboard refuses to call private addresses, which is what stops
a typed-in address from reaching your internal services.

### Your account

From your own machine; it asks for the password.

```sh
cd EVERWAKE-TRAVEL/dashboard && npm install
```
```sh
DATABASE_URL='postgres://…' npm run create-user -- yourname "Your Name" --platform
```

On Supabase, without a terminal: run [`database/first_account.sql`](../database/first_account.sql) in the SQL
Editor. It makes the account `everwake` and shows a one-time code to sign in with.

With Docker, on the server instead (it asks for the password):

```sh
cd EVERWAKE-TRAVEL/deploy && docker compose exec dashboard node scripts/create-user.mjs yourname "Your Name" --platform
```

`--platform` gives the account the **Platform** page, where you add agencies. The first time
you sign in, the system is empty and asks you to open the first agency. Make it your own:
you try everything there and show it to clients. Then open **Platform** and fill in:

- **Address of this dashboard**, e.g. `https://travel.everwake.tech`. Every offer, trip and
  supplier link starts with it.
- **Address of n8n**, e.g. `https://n8n.everwake.tech`.

## 3. The workflows (n8n)

n8n 2.x (tested on 2.10 and 2.49; Orders runs 2.45), on a public https address. Version 1 does not
know one of the node versions used and refuses to switch the workflows on. `EVERWAKE-ORDERS/deploy` sets up such a
server if you do not have one.

1. **Credentials:**
   - **Postgres**, named *Everwake Travel DB*: the address from step 1. On Supabase: the session
     pooler, *Ignore SSL Issues* on, and *Maximum Number of Connections* 5.
   - **OpenAI**, named *OpenAi account*. The one Orders and Salary use is fine.
   - **SMTP**, named *Everwake Travel SMTP*: only if agencies send email.
2. **Import** from `engine/dist/`:

   | File | What it is |
   |---|---|
   | `everwake-travel-main.json` | the agent, on every channel |
   | `everwake-travel-outbox.json` | everything else that is sent, and the clock that runs each minute |
   | `everwake-travel-email.json` | optional, one copy for each mailbox |

3. Pick the credential on one marked node; n8n fills in the others that use it. No email yet? Select
   **Send Email** in the outbox and press **D** to switch it off, because n8n does not publish while a node
   is marked. Then **publish** the first two.
4. Check it: within a minute the Platform page says *The engine's clock is running*, and
   `https://your-dashboard/api/health` answers `{"ok":true,…}`. Give that address to an uptime
   monitor.

The secret between n8n and the dashboard is made by the database and read by both. There is
nothing to copy.

To change the agent, edit `engine/prompts/agent.md` or `engine/src/`, then:

```sh
cd EVERWAKE-TRAVEL/engine && npm install && npm run build
```

and import the changed file again. `TRV_MODEL`, `TRV_EFFORT` and `TRV_WAIT_SECONDS` set
the model, how hard it thinks and how long it waits for a second message.

## 4. The first agency

On **Platform → Open an agency**. Then follow [ONBOARDING.md](ONBOARDING.md).
