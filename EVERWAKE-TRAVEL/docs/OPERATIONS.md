# Running Everwake Travel

## What to watch

| Where | What it tells you |
|---|---|
| `https://your-dashboard/api/health` | `200` when the database answers and n8n's clock ran in the last 3 minutes, `503` with the part that did not. Point an uptime monitor at it. |
| **Platform** | each agency's chats, bookings and AI cost this month; a mark where a connection fails; messages waiting more than ten minutes |
| n8n → Executions | only failed runs are kept. An empty list is good news. |

The agency has its own view: **Today** for what needs a person, **Notifications** for what
happened, **AI agent → What it did** for every reply, including the ones that were rewritten
before sending.

## What runs by itself

n8n's outbox workflow runs once a minute:

- marks expired offers, and reminds a customer once before theirs ends
- follows up a customer who went quiet in the middle of a sale, as often as the agency allows
- asks for the balance and the missing papers before the trip, and writes to travelers
  before they leave, while they travel and after they return
- reminds a supplier who has not answered in a day
- sends campaigns in small batches
- deletes papers when their time is up (**Settings → Agency**, 90 days after the trip unless
  changed)
- asks the dashboard to read from and write to the agencies' own systems

Nothing goes out in quiet hours, to somebody who wrote *stop*, or from a paused agency. On the
official WhatsApp channel, a message outside the 24-hour window needs an approved template;
without one it is held and the team is told.

## When something is wrong

| You see | Look at |
|---|---|
| *The engine stopped…* on Platform | n8n is down, or the outbox workflow is not published. Messages wait and go out when it returns. |
| The agent does not answer one agency | Is the agent on (**AI agent**)? Are test numbers still filled in on the channel? Did a colleague take the chat? Is the WhatsApp line connected (**Integrations**, the channel, *Check*)? |
| It does not answer anybody | OpenAI's status and balance. The failed run in n8n shows the answer. Customers get one short "one moment" and the team a task. |
| *Not delivered* under a message | the reason is beside it: usually the line, or a template |
| Prices look old | **Integrations**, the connection's last round |
| A wrong price | the hotel's page, *What would it cost?* shows which line of the price list was used |
| Somebody cannot sign in | **Team and permissions** → *New one-time password*. An owner: `npm run create-user -- name --reset` |

## Money and AI cost

Every AI call is written to `travel.ai_usage` with its tokens and price. The prices are in
`travel.model_prices`; change them there when OpenAI does. A monthly budget for each agency is
set on Platform. Past it the AI buttons in their dashboard stop and the team is told, but
customers are still answered.

## Backups

The database holds everything, encrypted papers included. `deploy/backup.sh` makes a checked
copy, keeps 14 days and sends one elsewhere when `BACKUP_REMOTE` is set:

```sh
15 3 * * * /opt/everwake/EVERWAKE-TRAVEL/deploy/backup.sh
```

`FILE_KEY` is not in the backup. Keep it somewhere else: without it the papers cannot be opened.

To restore into an empty database, make the role first, then load the copy as the user that
will own it:

```sh
psql "$ADMIN_URL" -c "create role travel_app nologin" -c "grant travel_app to everwake_travel"
```
```sh
pg_restore --no-owner -d "$DATABASE_URL" travel-2027-01-31_0315.dump
```

Try it once before you need it.

## Updating

1. `./backup.sh`
2. `./database/migrate.sh` (safe to repeat; new columns and functions only)
3. deploy the dashboard
4. import the workflow again if `engine/dist` changed, pick the credentials, publish

In that order: the new dashboard may ask for something the old database does not have.

## Closing an agency

**Platform → the agency → Closed**: nobody signs in and nothing is sent. Nothing is deleted, so
give them their exports first (**Business reports**). To erase an agency for good, delete its row
in `travel.agencies`; everything that belongs to it goes with it. There is no way back.

## Safety

- Customers' and suppliers' links carry a long random secret and are kept out of search engines.
- A number read from a passport or a receipt is never put into the chat the AI model sees. Files
  about people are encrypted with AES-256, and every opening is written down with a name.
- *Make a new secret* on Platform replaces the one between n8n and the dashboard at once. Both
  read it from the database.
- `ALLOW_PRIVATE_HOSTS` stays empty unless an agency's system is on your own network.
