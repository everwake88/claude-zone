# Signing up an agency

## Before the first meeting

Ask for four things. They decide which of the two modes the agency starts in.

1. How they keep hotel prices today: Excel, Odoo, another system, or contracts in PDF.
2. Which number customers write to, and who answers it now.
3. Whether they sell Umrah or Hajj, and how many groups a season.
4. Their cancellation, payment and children policies, in whatever form they have them.

| They have | Start with |
|---|---|
| Excel files | Everwake is their system. Import the price list. |
| Odoo or another ERP | Everwake works on top. Connect it, read prices and availability, write bookings back. |
| Contracts in PDF | Everwake is their system. The contract reader turns each into prices, line by line. |

## Day 1: the account

1. **Platform → Open an agency.** Name in both languages, a short name for links, the
   currency they cost in and the one they quote in, and their owner's account. The owner
   gets a one-time password and chooses their own at the first sign-in.
2. **Settings → Agency.** Logo, colour, address, tourism licence, the phone during a trip,
   working hours, and how customers pay them (bank, InstaPay). These appear on every page
   their customers open. The *Getting ready* list beside it says what is still missing.
3. **Settings → Prices and money.** The markup, *Never earn less than* (the floor under every
   discount), the deposit, how long an offer is held, for how many hours availability is
   trusted, and the exchange rates.
4. **Integrations → Card payments**, if they have Paymob.
5. **Team and permissions.** One account each. Roles: owner, manager, sales, operations, finance, viewer.
   Single abilities can be switched per role, for example "sees cost and profit".

## Day 2: what they sell

- **Integrations → Import from Excel** for Excel or CSV. It recognises Arabic and English
  column names and shows what it understood before saving. The same file next month updates
  the same rows.
- **Hotels → a hotel → Read a contract** for a PDF or a photo. Every line is shown for
  checking; nothing is a price until someone saves it.
- **Integrations → Connect a system** for Odoo, a sheet, an API or a database:
  [CONNECTORS.md](CONNECTORS.md).

Then test five real requests with *What would it cost?* on each hotel's page against their own sheet. Do
not go on until all five agree to the pound.

## Day 3: the agent

1. **AI agent → Behaviour**: its name, tone, languages, a short description of the agency.
2. **AI agent → Knowledge**: paste their policies, or choose **From a document**. Each entry
   waits under *To check* before the agent uses it. Later, *Questions for you* collects what
   customers asked and it could not answer.
3. **Integrations → Add a channel → WhatsApp (Evolution)**: the server's address, the
   instance and its key. Show the code, scan it from their phone, press **Send its messages
   here**.
4. While you test, fill in *Answer only these numbers while testing*.
5. **AI agent → Talk to it as a customer.** Twenty questions their customers really ask, in
   their customers' words. Mark each answer good or wrong; a wrong one usually means a
   missing knowledge entry.

> Evolution uses an ordinary WhatsApp number through an unofficial route. It is right for a
> demo or a pilot; Meta can block such a number, and a campaign makes that more likely. Move
> a paying client to the Cloud API: same screen, their official number and approved
> templates.

## Day 4: open the door

Clear the test numbers, and stay with them for the first day. Watch **Today** and
**Conversations → Need a person**. *Take over* on any chat silences the agent there until
somebody gives it back, or until the hours set in *A chat you took goes back to it after*.

For their website, **Integrations → Add a channel → Website chat** gives one line to paste.
Write their site under *Your website addresses*: the bubble appears only there.

## A demo that sells (15 minutes)

Use the demo database, never a client's.

1. Write to the agent from your phone: a honeymoon in the Maldives in January, for two.
   Let the owner watch the inbox while it answers.
2. Ask for something cheaper, then send a **voice note**. Owners remember that one.
3. Open the offer link on the owner's own phone. Tick an extra; the total moves. Book.
4. Back on the dashboard: the booking is *requested*, not confirmed. Open the supplier's
   link on another phone, press Available, and watch it change.
5. Send a photo of a specimen passport. Show the reading, and that a person still approves.
6. Umrah agencies: open the group, the Makkah and Madinah rooms, and export the list.
7. Finish on **Analytics**: what the agent sold while the office was closed.
