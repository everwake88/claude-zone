# Everwake Travel

The operating system for a travel agency, sold as one product to many agencies.
An AI travel consultant answers customers on WhatsApp, Instagram, Messenger, the
agency's website and email, in Egyptian Arabic and English. Behind it, the whole
agency runs in one place: customers, offers, bookings, hotels and prices, Umrah
groups, suppliers, papers, money and reports.

```
Customer ─ WhatsApp · Instagram · Messenger · website chat · email
              │
              ▼
        n8n (engine/)  ── the agent: GPT-6 Luna with 13 tools and a check on every reply
              │
              ▼
   PostgreSQL, schema "travel" (database/)  ── prices, offers, bookings, rules, who sees what
              ▲
              │
     Dashboard (dashboard/)  ── staff screens, and the pages customers and suppliers open by a link
              │
              ├── Odoo · Google Sheet · any REST API · PostgreSQL   (the agency's own system)
              └── Paymob · OpenAI (voice notes, passports, receipts, contracts)
```

## What it does

| For the customer | For the agency |
|---|---|
| Answers day and night in the chat, with exact prices from the agency's own list | One inbox for every channel, with summaries, suggested replies and a take-over button |
| A branded offer by link: the route, pictures, extras to tick, one button to book | Leads board, follow-ups that respect opt-out and quiet hours, discounts with a floor |
| A trip page: route, papers to send, what is paid, receipts, emergency number | Bookings where each part is confirmed by its supplier before anything is called confirmed |
| Sends passports and receipts as photos, in the chat or on the trip page | Passports read by AI, checked by arithmetic on the printed code, and approved by a person |
| Rates the trip; a low rating reaches a person the same minute | Umrah and Hajj groups: rooming lists for both cities, buses, visas, group leader's page |
| | Hotels, seasons, allotments, flights, transfers, meals, tours, packages with live prices |
| | Suppliers answer by link and keep their own rooms and prices up to date |
| | Payments, receipts to check, supplier balances, invoices, Excel exports |
| | Analytics, forecast, campaigns, landing pages, and a copilot that asks before it writes |

Two ways to sell it: **as their system** (they have Excel files today), or **on top of
theirs** (they have Odoo or another ERP; Everwake reads prices and availability from it
and writes customers, leads, bookings and payments back).

## Rules that never bend

These are enforced in the database, not in a prompt.

- **A price comes from the pricing function.** The model never calculates one. A reply
  with an amount, a link or a "confirmed" that the tools did not return goes back to be
  rewritten before anybody sees it.
- **Asked for is not confirmed.** A booking is confirmed only when every part is.
- **An offer is frozen.** The price that was sent stays until it expires.
- **A discount has a floor.** Below the agency's minimum margin only a permitted person
  can go, and it is written down.
- **Old data is not sold as certain.** Availability older than the agency's limit is
  quoted "to be confirmed".
- **One agency never sees another.** Row-level security in PostgreSQL, tested.

## Where to go next

| | |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | database, dashboard, n8n, first sign-in |
| [docs/ONBOARDING.md](docs/ONBOARDING.md) | signing up an agency, day by day; what to show in a demo |
| [docs/CONNECTORS.md](docs/CONNECTORS.md) | Odoo, sheets, REST and PostgreSQL |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | what to watch, backups, updates, what to do when something breaks |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | how it is built and why |
| [dashboard/DESIGN.md](dashboard/DESIGN.md) | the design system: read it before touching a screen |

## Tests

```sh
PGPASSWORD=postgres ./database/tests/run.sh                    # 12 files, a throwaway database
```
```sh
cd engine && PGPASSWORD=postgres PGUSER=postgres PGHOST=localhost npm test
```
```sh
cd dashboard && npm run typecheck && npm test && npm run build
```

Two more, against a demo database. The first asks PostgreSQL to parse every query in the
dashboard without running it; the second signs in and opens every kind of page and side
panel that person can reach (it needs Playwright with Chromium, and a running dashboard):

```sh
cd dashboard && DATABASE_URL=postgres://… DATABASE_SSL=disable npm run check-sql
```
```sh
cd dashboard && BASE=http://localhost:3400 PASSWORD=… npm run crawl -- layan ar 390
```

Run the database tests and the engine tests one after the other: both build the same
test database.

## Demo data

`database/seed/demo.sql` builds *Sahab Travel*, a fictional agency with hotels, prices,
35 bookings, five group departures and conversations in every state. Its hotels, airlines and
people are invented. Load it only in a demo database: its link codes can be read here, and its
reminders would be sent.

For a live system use `everwake_travel_demo.sql` instead (made by `database/make-demo.sh`): the same
agency with a year of history, 429 customers and 201 bookings, that never sends a message.
`everwake_travel_demo_remove.sql` removes it.

Then draw the specimen passports and the transfer receipt that wait to be checked, so
**Documents** and **Payments** have something to show:

```sh
cd dashboard && DATABASE_URL=postgres://… DATABASE_SSL=disable npm run demo-papers
```
