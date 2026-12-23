# n8n

n8n carries messages between the app and WhatsApp. It decides nothing and knows nothing about patients:
the app says who gets what and when, and n8n never holds a key to the database.

| File in `workflows/` | What it does | Runs |
|---|---|---|
| `1-send.json` | Asks the app what is due, sends it to WhatsApp, reports what WhatsApp said | When the app calls, and every 5 minutes |
| `2-receive.json` | Hands button taps, messages and receipts to the app | When WhatsApp calls |
| `3-set-up.json` | Submits the message texts to Meta for approval, and connects the WhatsApp account so replies arrive | By hand, once, and after a text changes |

Together they cover workflows 1 (WhatsApp, without the AI agent), 5, 6, 7 and 9 of `docs/ARCHITECTURE.md`.

## Setting it up

**1. Three credentials** in n8n:

| Type in n8n | Name it | What goes in |
|---|---|---|
| Header Auth | `Clinic app key` | Name `x-everwake-key`, value = the same text as `N8N_WEBHOOK_SECRET` on Vercel |
| WhatsApp API | `Clinic WhatsApp` | The permanent system-user token, and the WhatsApp Business Account id |
| WhatsApp OAuth API | `Clinic Meta app` | The Meta app's id (Client ID) and app secret (Client Secret) |

**2. Import the three files** (Workflows → Import from File). In each: open **Settings** and put the app's
address in `app_url`, then pick the credential in every node that asks for one. The yellow note in each
workflow lists them.

**3. Run "set up"** and read its two last nodes: every text should say `PENDING` or `APPROVED`, and the connection
`success: true`. Meta usually approves in minutes, sometimes a day. Nothing is delivered before a text is approved.

**4. Publish "send" and "replies"**. Publishing "replies" registers the webhook with Meta by itself. One Meta
app can feed only one trigger like this, so the clinic needs a Meta app of its own.

**5. Give the clinic its number**, in Supabase → SQL Editor. It is the *Phone number ID* from Meta, not the
phone number:

```sql
update public.clinics set wa_phone_id = 'PHONE_NUMBER_ID' where slug = 'alnoor';
```

The desk's settings page then says «متوصل وبيبعت». Before that, or without the two values on Vercel, every
message is only written on the messages page. Sample patients are never messaged: their numbers are made up
and could be somebody's.

## On Coolify

- `WEBHOOK_URL` = n8n's public https address. Meta calls it.
- `N8N_ENCRYPTION_KEY` = a value you keep a copy of. Losing it loses every saved credential.
- `EXECUTIONS_DATA_PRUNE=true`. "Send" and "replies" keep only failed runs, because runs hold names and numbers.

Written and tested on n8n 2.45.3.

## The contract

Every call carries `x-everwake-key`, in both directions. Without the right key the app answers 401.

| Call | Body | Answer |
|---|---|---|
| App → `POST {n8n}/webhook/everwake-clinic-send` | none | at once |
| n8n → `POST {app}/api/automation/next` | none | `{ messages: [{ id, from, payload }] }`, at most 20. `payload` goes to Meta as it is |
| n8n → `POST {app}/api/automation/result` | `{ id, status, answer }`: Meta's HTTP status and body, or `{ error }` | `{ sent }` |
| n8n → `POST {app}/api/automation/inbound` | one `value` from Meta's webhook | `{ ok }` |
| n8n → `GET {app}/api/automation/templates` | | `{ templates: [...] }`, the bodies Meta wants |

How a message is sent once and only once:

- Each has a key in `notifications` (for example `reminder_24h:{booking}:{time}`), unique per clinic.
- `next` hands a message to one caller only, however many ask together.
- If Meta was busy or could not be reached, the message waits five minutes and goes again, three times at most.
- If the line dropped after sending, nobody knows whether it arrived. It is marked as failed and **not** repeated;
  the desk shows it in red so the secretary can call.
- Meta repeats taps it thinks were lost. The second one changes nothing and gets no second answer.

The texts live in `src/lib/adapters/whatsapp.ts`. Meta treats a changed text as a new template, so give it a new
name there and run workflow 3 again.
