# n8n

n8n carries messages between the app and Meta, and runs the assistant's model. It decides nothing and holds no
key to the database: the app says who gets what and when, writes the assistant's instructions, runs its tools and
checks every reply.

| File in `workflows/` | What it does | Runs |
|---|---|---|
| `1-send.json` | Asks the app what is due, sends it on WhatsApp, Instagram or Messenger, reports what Meta said | When the app calls, and every 5 minutes |
| `2-whatsapp-in.json` | Hands WhatsApp messages, button taps and receipts to the app | When WhatsApp calls |
| `3-instagram-messenger-in.json` | The same for Instagram and Messenger, with the writer's name | When Meta calls |
| `4-assistant.json` | The assistant: Claude with six tools | When a patient writes and nobody has taken over |
| `5-files.json` | Opens a photo or voice note a patient sent on WhatsApp | When someone opens it on the desk |
| `6-set-up.json` | Submits the message texts for approval, and connects WhatsApp and the Page so messages arrive | By hand, once, and after a text changes |

Together they cover rows 1 to 11 of the table in `docs/ARCHITECTURE.md`.

You can stop after any step: WhatsApp alone works without Instagram, and everything works without the assistant
(the secretary then gets every conversation).

## Setting it up

**1. Credentials** in n8n. The first three are for WhatsApp, the fourth is the assistant, the last two are Instagram and
Messenger.

| Type in n8n | Name it | What goes in |
|---|---|---|
| Header Auth | `Clinic app key` | Name `x-everwake-key`, value = the same text as `N8N_WEBHOOK_SECRET` on Vercel |
| WhatsApp API | `Clinic WhatsApp` | The permanent system-user token, and the WhatsApp Business Account id |
| WhatsApp OAuth API | `Clinic Meta app` | The Meta app's id (Client ID) and app secret (Client Secret) |
| Anthropic | `Clinic Claude` | An API key from the Claude Console |
| Bearer Auth | `Clinic Page` | The Page access token. Made from a *long-lived* user token it doesn't expire; made from a short one it dies within an hour |
| Facebook Graph API (App) | `Clinic Meta app (Page)` | Access Token = the app's id, a `\|`, then the app secret (`123456\|abcdef`). App Secret = the app secret |

**2. Import the six files** (Workflows → Import from File). In each: open **Settings** and put the app's address in
`app_url`, then pick the credential in every node that asks for one. The yellow note in each workflow lists them. In
"Instagram and Messenger in", also put the Meta app's id in the two triggers.

If you imported the three files of phase 2 before, delete those workflows first. These replace them.

**3. Choose the model** in "assistant": open the **Claude** node, pick the credential, and choose from the list. Start with
the newest Opus. If the run then fails with a 400 on that model, this n8n is older than the model: update n8n, or
pick the Opus before it.

**4. Run "set up"** and read the last node of each row. All nineteen texts should say `PENDING` or `APPROVED`, and both connections
`success: true`. Meta usually approves texts in minutes, sometimes a day. A text is not delivered before it is approved.
The Page row also shows the Instagram account's id for step 6.
If you ran it before phase 4, run it again: `queue_update` and `your_turn_next` are new.
If you ran it before phase 6, run it again too: the four texts of the lab are new.
If you ran it before phase 7, once more: `follow_up_reminder` and `follow_up_open` are new. 
If you ran it before phase 8, once more: `doctor_away` is new, for a day the clinic had to close.

**5. Publish the other five.** Publishing registers the webhooks with Meta by itself. One Meta app can feed only one
trigger of each kind, so the clinic needs a Meta app of its own.

**6. Give the clinic its accounts**, in Supabase → SQL Editor. Leave out the ones you don't have yet.

```sql
update public.clinics set
  wa_phone_id   = 'PHONE_NUMBER_ID',      -- Meta's id for the number, not the phone number
  fb_page_id    = 'PAGE_ID',
  ig_account_id = 'INSTAGRAM_ACCOUNT_ID'
where slug = 'alnoor';
```

The desk's settings page then shows each one as «متوصل». Before that, or without the two values on Vercel, every
message is only written down. Sample patients are never messaged: their numbers are made up and could be somebody's.

**7. Try it:** on the desk, المحادثات → «جرّب المساعد». A trial goes through the real assistant here, and nothing of
it reaches Meta. Then write to the clinic from your own phone.

### Instagram and Messenger

- The Instagram account must be professional and linked to the Page. In the Instagram app: Settings → Messages →
  Message controls → Connected tools → allow access to messages.
- The Page token needs `pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`, `pages_show_list`, `instagram_basic`
  and `instagram_manage_messages`.
- Until Meta's App Review, messages arrive only from people with a role in the Meta app (admins, developers, testers).
  Enough to test, not enough for patients. Ask in the same review for **Human Agent**, which lets the secretary answer up to
  seven days later instead of one, and **Business Asset User Profile Access**, which gives Messenger names.

## On Coolify

- `WEBHOOK_URL` = n8n's public https address. Meta calls it.
- `N8N_ENCRYPTION_KEY` = a value you keep a copy of. Losing it loses every saved credential.
- `EXECUTIONS_DATA_PRUNE=true`. Runs hold names, numbers and messages, so the workflows keep only the failed ones. n8n
  marks the others for deletion at once and clears them, files included, every 15 minutes. With pruning off they stay.

Written and tested on n8n 2.45.3.

## When something fails

- **Nothing arrives:** run "set up" again and look at the connections. Then check that "in" is published.
- **The secretary gets «المساعد مقدرش يرد» on every message:** in "assistant" → Executions, open a failed run and then the node
  in red. The usual ones are no credit left on the Claude account, or no model chosen.
- **A reply is red on the desk:** the reason is under it, in Meta's words.

## The contract

Every call carries `x-everwake-key`, in both directions. Without the right key the app answers 401.

| Call | Body | Answer |
|---|---|---|
| App → `POST {n8n}/webhook/everwake-clinic-send` | none | at once |
| App → `POST {n8n}/webhook/everwake-clinic-assistant` | `{ message }`: the id of what the patient wrote, not the text | at once |
| App → `POST {n8n}/webhook/everwake-clinic-media` | `{ id }`: Meta's id | the file, or 404 |
| n8n → `POST {app}/api/automation/next` | none | `{ messages: [{ id, via, from, payload }] }`, at most 20. `via` is `whatsapp` or `page`: which token to use. `payload` goes to Meta as it is |
| n8n → `POST {app}/api/automation/result` | `{ id, status, answer }`: Meta's HTTP status and body, or `{ error }` | `{ sent }` |
| n8n → `POST {app}/api/automation/inbound` | from WhatsApp, one `value` of its webhook; from the others `{ channel, entry, profile }` | `{ ok }` |
| n8n → `GET {app}/api/automation/templates` | | `{ templates: [...] }`, the bodies Meta wants |
| n8n → `POST {app}/api/automation/assistant/turn` | `{ message }` | `{ skip: true }`, or `{ system, text }` for the model |
| n8n → `POST {app}/api/automation/assistant/tool` | `{ message, tool, input }` | what the model reads next |
| n8n → `POST {app}/api/automation/assistant/reply` | `{ message, text }`, or `{ message, error }` | `{ outcome }`: `sent`, `dropped` or `handed_over` |

How a message is sent once and only once:

- Each has a key in `notifications` (for example `reminder_24h:{booking}:{time}`), unique per clinic.
- `next` hands a message to one caller only, however many ask together.
- If Meta was busy or could not be reached, the message waits five minutes and goes again, three times at most.
- If the line dropped after sending, nobody knows whether it arrived. It is marked as failed and **not** repeated;
  the desk shows it in red so the secretary can call.
- News about a patient's place is dropped after ten minutes, here and at Meta, and as soon as the patient goes in.
- A follow-up reminder is keyed by the day the doctor set. If the doctor changes the day, one that wasn't sent yet is dropped and the new day gets its own.
- A code for a lab result is dropped after ten minutes, when it stops working. It and the result's link are wiped from the message's row at the
  next round after sending; the desk's log only says that a code went out.
- Meta repeats taps it thinks were lost. The second one changes nothing and gets no second answer.

How a patient gets one answer, from one voice:

- "assistant" waits five seconds, then asks for its turn. If the patient wrote again meanwhile, the older message's turn is
  skipped and the newer one answers for both.
- Tools and replies name the message, never the patient. The app looks up whose it is, so the model can't reach another
  person's conversation or booking.
- As soon as somebody replies from the desk, or from the Instagram or Messenger app itself, the assistant's turn is over,
  even if it is in the middle of writing.
- A run that fails goes to the secretary at once, and the patient is told. If nothing came back at all for three minutes, the
  conversation goes to them at the next five-minute round, or as soon as anyone opens the inbox.

The texts live in `src/lib/adapters/whatsapp.ts`. Meta treats a changed text as a new template, so give it a new
name there and run workflow 6 again. The assistant's instructions are in `src/lib/assistant/brief.ts`.
