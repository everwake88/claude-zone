# n8n

Workflows are exported to `workflows/` as JSON, without credentials. They arrive in phase 2. Until then
the app runs a mock (`src/lib/adapters/mock-workflows.ts`) that writes each message on the appointment.

## What the app sends

`POST {N8N_BASE_URL}/webhook/everwake-clinic`, after the booking is already saved:

```json
{ "type": "booking.received", "clinicId": "uuid", "appointmentId": "uuid", "siteUrl": "https://…" }
```

`type` is `booking.received`, `booking.confirmed` or `booking.cancelled`. No names, numbers or medical
text are in the call: the workflow reads what it needs from Supabase with its own credential.

## What the workflow must do

1. **Check the signature.** `x-everwake-signature` is the hex HMAC-SHA256 of
   `{x-everwake-timestamp}.{raw body}` with `N8N_WEBHOOK_SECRET`. Reject a wrong one, and a timestamp
   more than five minutes old. Turn on "Raw body" in the Webhook node.
2. **Write to `notifications` first**, with `dedupe_key` = `{type}:{appointmentId}`. The key is unique per
   clinic, so if the insert conflicts the message was already handled: stop there.
3. Send the approved WhatsApp template, then set `status` to `sent` or `failed`.

Sample patients (`patients.is_demo`) never reach n8n: the app keeps them on the mock.

## On Coolify

Set `WEBHOOK_URL` to n8n's public https address and `N8N_ENCRYPTION_KEY` to a value you keep a copy of:
losing it loses every saved credential. n8n's own Postgres holds workflows and run history only. Set
`EXECUTIONS_DATA_PRUNE=true` so patient details don't pile up in old runs.
