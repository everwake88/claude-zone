# Connecting an agency's own system

**Integrations → Connect a system.** Each connection says what it reads, how often, and
whether bookings are written back. Passwords and keys are stored encrypted and never shown
again.

| | Reads | Writes back | Needs |
|---|---|---|---|
| **Odoo** 14 or newer | yes | customers, leads, bookings, payments | address, database, user, API key |
| **Google Sheet or CSV link** | yes | no | a link anyone can open, or a published CSV |
| **REST API** | yes | yes, where a path is given | address, key, paths |
| **PostgreSQL** | yes | no | a user that can only read |
| **Excel or CSV file** | on upload | no | the file |

## Matching their fields

After the connection test passes, choose what to bring in: destinations, suppliers, hotels,
rooms, services, prices, availability, flights, packages, departures, customers, bookings.
For each, point at their table and press *Read its columns*. What can be recognised from the
names is filled in, *Match the rest* asks the AI for the others, and nothing runs until you
save.

- They are read in that order, because a room needs its hotel and a price needs its room.
- A hotel already typed in here is recognised by name and adopted, so the first import does
  not make a twin.
- Each row keeps the other system's code. The next round updates it.
- *The same value for all…* sets a fixed one, for example USD when their table has no currency
  column.
- A row that does not fit is skipped and listed with the reason. The rest goes in.

## How fresh is fresh

Every connection has an interval, from 5 minutes. Availability carries the time it was
read. Once it is older than the limit in **Settings → Prices and money**, the agent offers
it as "to be confirmed" and the supplier is asked, instead of promising a room that may be
gone.

## Odoo

- Create a user for Everwake with rights to Sales, CRM and Contacts, and an API key for it
  (*profile → Account Security → New API Key*).
- A customer is matched by phone, then by email, before a new contact is made.
- A booking becomes a **quotation** in Sales, with one line for each part and the booking
  number as the customer reference. Your accountant confirms it; Everwake never posts to the
  ledger.
- A payment is written as a **note** on that order. Registering it in accounting stays with
  the accountant. If the booking is older than the connection, it is sent first.

## REST

For reading, give the path of each list; when the list sits inside the answer, name the
field that holds it. For writing back, give one path for each of customer, lead, booking and
payment. Everwake sends JSON by `POST` with an `Idempotency-Key`, so a repeated call is
recognisable. If the answer has an `id`, it is kept. In a booking's `lines`, `price` and `cost`
are for the whole line, not for one of `qty`.

## When a connection fails

The connection shows the last error in words, and **Integrations** carries a mark. Reading
goes on with whatever still works. A write-back is tried six times, then marked as failed;
fix the cause and press *Try again*.

## Later

Nusuk, flight systems (GDS) and hotel banks are not connected yet. Each needs a contract
and an account in the agency's name. They would arrive the same way: another source that
fills hotels, prices, availability and flights.
