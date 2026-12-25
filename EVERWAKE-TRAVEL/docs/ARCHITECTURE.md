# How Everwake Travel is built

## The idea

A model is good at understanding what somebody wants and saying it well. It is bad at prices,
availability and promises. So the product is split along that line: **the model talks, the
database decides.** Everything that costs money or makes a promise is a SQL function with a
test, and the model can only ask for it.

| Part | What it is | Why |
|---|---|---|
| `database/` | PostgreSQL, schema `travel`, 64 tables, about 140 functions, 12 migration files | One set of rules for the agent, the staff, the public pages and the clock. None of them can skip a rule the others obey. |
| `engine/` | three n8n workflows, built from `src/` | Channels, retries and scheduling, with every run visible. The same n8n serves Orders and Salary. |
| `dashboard/` | Next.js 16, React 19, no component library | Staff screens and the pages opened by a link, Arabic and English. |

## A message, from arrival to answer

1. A channel posts to `/webhook/everwake-travel?token=…`. The token says which agency and
   channel.
2. **Intake** (`travel.intake_all`) finds or makes the customer, saves the message once however
   often it is delivered, and says who answers: the agent or the person who took the chat.
3. A voice note, picture or file goes to the dashboard, which reads it with the AI, files
   passports and receipts, and writes what it understood on the message.
4. The workflow waits 5 seconds. If the customer writes again, the newer run answers both.
5. **Agent**: the model gets the agency's instructions, what is known about the trip, and 13
   tools. Each round runs all its tool calls in one trip to the database (`travel.agent_tools`).
6. **Check Reply** compares the text with what the tools answered: every amount, every link,
   every "confirmed". What does not match goes back once to be rewritten; if it is still wrong, the
   customer gets a short honest line and a person gets a task.
7. The reply is sent and logged with its cost.

## Prices

`travel.price_spec` takes a trip (rooms, dates, ages, flights, services) and returns cost,
price and the reason for every line: the season's rate for each night, supplements, children's
rules, the markup rule that matched, the exchange rate, the rounding. `create_quote` freezes the
result with a version and an expiry. A discount is refused under the minimum margin unless the
person asking may go lower.

Availability has four answers: *yes*, *no*, *on request* and *old*. Old means the last reading
is past the agency's limit; it is offered as "to be confirmed" and never as certain.

## Sales and bookings are two things

A **lead** moves through a board: new, collecting, options, quoted, negotiating, won or lost. A **booking** starts
when an offer is accepted, and has its own life: requested, confirming, awaiting payment, confirmed,
documents issued, travelling, completed or cancelled. Each part of it is confirmed by its own supplier. The booking becomes
confirmed by itself, only when every part is and the agency's payment rule is met.

## Who sees what

- Staff pages run as the role `travel_app` with the agency's id set for that transaction.
  Row-level security hides every other agency, whatever the query says.
- Pages opened by a link set no agency. They can read nothing except through functions made for
  them, which take the link's secret (`quote_view`, `trip_view`, `supplier_portal`…).
- What a colleague may do comes from their role plus the owner's changes to it, checked in every
  action on the server. Cost and profit are left out of the data, not hidden on the page.
- The copilot has the same abilities as the person using it. It cannot write SQL, and everything
  it wants to change is shown as a card to confirm.

## The agencies' own systems

`dashboard/src/lib/connect`: a *source* (Odoo, sheet, REST, PostgreSQL) gives plain rows, the
mapping turns them into Everwake's shape, and `travel.upsert_external` puts them in place, matching by
the other system's code first and by name second. Going out, a change is queued by the database
itself, so nothing depends on which screen it came from.

## Files

Passports, visas and receipts are encrypted before they reach the database (AES-256-GCM, a key
only the dashboard has). A passport is read by the AI, then its machine-readable lines are
checked by arithmetic: a wrong digit, an expiry too close to the return date or a name that is
not the traveler's is shown before a person approves it. The bytes are deleted when their time
is up; the record that a paper was seen stays.

## Decisions worth knowing

| Decision | Because |
|---|---|
| Rules in SQL | The agent, five kinds of screens and the clock share them, and they are tested in seconds. |
| No live search of flights or hotel banks yet | It needs contracts in each agency's name. Their own system or price list is the first source. |
| Supplier answers by link, no account | A hotel's reservations desk will not learn a new system to say yes. |
| One dashboard address for all agencies | One deployment to update. Their name, logo and colour are on everything a customer sees. |
| Files in the database | One backup holds everything, and row-level security covers them too. Move them to object storage when they pass some tens of gigabytes. |
| `travel.default_templates` and settings, not code | An agency changes its own words and rules without a release. |

## Where things are

| To change | Look in |
|---|---|
| How the agent speaks | `engine/prompts/agent.md` |
| What it can do | `engine/tools.mjs` and `travel.agent_tool` in `007_engine.sql` |
| What it may not say | `engine/src/main/check_reply.js` |
| Prices | `004_pricing.sql` |
| Booking and supplier rules | `006_bookings.sql` |
| Reminders and follow-ups | `travel.clock` in `007_engine.sql` |
| Umrah groups | `008_groups.sql` |
| Who may do what | `dashboard/src/lib/perms.ts` |
| Words on screens | beside each screen, as `t('English', 'عربي')` |
