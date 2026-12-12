# Connecting n8n to 2B Desk

Your two live workflows keep doing what they do today. You add three small
pieces to each, and import one new workflow.

```
Customer ──► n8n agent workflow ──► AI replies            (no human on this customer)
                   │
                   ├─ every message ─► POST /api/ingest/message ─► desk answers human_active
                   │                    true  → the AI stays silent (a person has it)
                   │                    false → the AI answers as today
                   │
                   └─ AI decides "a person should take this"
                        ─► tool handoff_to_human ─► POST /api/ingest/handoff
                                                    chat appears in an agent's queue

Agent replies in the dashboard ─► desk ─► "2B — Desk Outbound Sender" (n8n)
                                            ├─ WhatsApp  → Evolution API
                                            └─ FB / IG   → Graph API
```

Everything below is done in the n8n editor. Allow about 45 minutes.

> **Before you start:** deploy the desk first ([DEPLOY.md](DEPLOY.md)) so you have
> its address (called `https://YOUR-DESK-ADDRESS` below) and its
> `DESK_INGEST_SECRET`.

---

## Step 1 — Two credentials (5 min)

n8n → **Credentials → Add credential → Header Auth**, twice:

| Credential name | Header name | Value |
|---|---|---|
| `2B Desk ingest (X-Desk-Secret)` | `X-Desk-Secret` | the desk's `DESK_INGEST_SECRET` |
| `2B Desk → n8n (X-Desk-Secret)` | `X-Desk-Secret` | the desk's `N8N_SEND_SECRET` (another long random string) |

While you are here, check you have a **Header Auth** credential for the
Evolution API (`apikey` header). Your WhatsApp workflow currently types the
Evolution key directly into four HTTP nodes; a credential keeps it out of
exports and screenshots. The new sender workflow uses a credential.

## Step 2 — Import the sender (10 min)

1. **Workflows → Import from file** → `n8n/desk-outbound-sender.json`.
2. Open **Code: CONFIG** and fill in the five values. They are the same ones
   your agents already use:
   - `EVO_BASE_URL` and `EVO_INSTANCE` — from **HTTP: Send Text** in
     *2B — WhatsApp AI Sales Agent* (the URL is `EVO_BASE_URL/message/sendText/EVO_INSTANCE`).
   - `GRAPH_VERSION`, `FB_PAGE_ID`, `IG_USER_ID`, `IG_SEND_VIA_PAGE_ID` — from
     **Code: CONFIG** in *2B — Meta Comments & DM Agent*.
3. Pick credentials on the four marked nodes:
   - **Webhook: Desk Reply** → `2B Desk → n8n (X-Desk-Secret)`
   - **HTTP: Send WhatsApp** → your Evolution API key credential
   - **HTTP: Send Messenger / Instagram** → the page-token credential your Meta
     agent's **HTTP: Send DM** uses
   - **Postgres: Remember for the AI** → your 2B Postgres credential
4. **Activate** the workflow. Open the webhook node, copy the **Production URL**
   (ends in `/webhook/desk-send`) and put it in the desk's `N8N_SEND_URL`.
   Restart the desk.

`Postgres: Remember for the AI` writes the human's reply into the agent's
history (`agent.fn_log_outbound`), so when a chat is resolved and the AI takes
the customer back, it knows what your colleague said. If that function ever
changes signature the node simply logs an error; delivery is not affected.

## Step 3 — WhatsApp agent (15 min)

Open **2B — WhatsApp AI Sales Agent**. Make a copy first (⋯ → Duplicate) so you
can roll back in one click.

### 3a. Mirror every message to the desk

1. Open `n8n/whatsapp-agent-additions.json` in a text editor, select all, copy.
2. Click on an empty part of the canvas and paste (Ctrl/Cmd + V). Three nodes
   appear: **HTTP: Desk Mirror**, **Code: Desk Gate**, **handoff_to_human**.
3. In **HTTP: Desk Mirror** and **handoff_to_human**, replace
   `https://YOUR-DESK-ADDRESS` with your desk address, and choose the
   credential `2B Desk ingest (X-Desk-Secret)`.
4. Rewire:

| Before | After |
|---|---|
| Postgres: Upsert Customer → IF: Human Handoff? | Postgres: Upsert Customer → **HTTP: Desk Mirror** → **Code: Desk Gate** → IF: Human Handoff? |
| Postgres: Upsert Customer → HTTP: Typing Indicator | **IF: Human Handoff? (false)** → HTTP: Typing Indicator |

The second change stops the AI's "typing…" indicator from showing while one of
your colleagues has the customer.

**Code: Desk Gate** copies the customer row and sets `handoff = true` while a
person has this customer, so **IF: Human Handoff?** works unchanged. If the desk
is unreachable, the mirror fails softly and the AI keeps answering — customers
are never left in silence because of the desk.

### 3b. Give the AI the hand-over tool

1. Connect **handoff_to_human** to the **AI Agent** node's *Tool* input (drag
   from the tool's top connector to the agent).
2. Disconnect **request_sales_handoff** from the agent (keep the node for now in
   case you want to switch back). Its job — telling a sales rep on WhatsApp —
   is now done by the desk, for sales *and* complaints and follow-ups.
3. The chain after the agent (**Postgres: Pending Handoff → IF: Notify Rep? →
   HTTP: Notify Sales Rep**) then does nothing; leave it or delete it.

### 3c. Update the AI's instructions

In the **AI Agent** node → *System Message*:

- In `# SAFETY / HONESTY FLOOR`, the line *"Existing orders, refunds,
  complaints, broken devices -> hand off warmly and stop selling."* now has a
  real hand-off behind it. Leave it.
- Replace the whole `# CLOSING — WHEN THEY SAY THEY WILL BUY` section (from that
  heading down to *"…leave it there."*) with the block in
  [Step 5](#step-5--the-prompt-block).

## Step 4 — Meta agent (Facebook + Instagram) (10 min)

Open **2B — Meta Comments & DM Agent (FB + IG)**, duplicate it first, then:

1. Paste `n8n/meta-agent-additions.json` the same way and set the address and
   credential on **HTTP: Desk Mirror** and **handoff_to_human**.
2. Rewire: **Postgres: Upsert Customer → HTTP: Desk Mirror → Code: Desk Gate →
   IF: Human Handoff?** (instead of Upsert → IF directly).
3. Connect **handoff_to_human** to the **AI Agent** as a tool; disconnect
   **request_sales_handoff**.
4. In the system message, replace the `# CLOSING` section with the block below.

**Good news for Messenger and Instagram:** the old flow had to ask these
customers for a WhatsApp number, because the sales rep worked on WhatsApp. Your
agents now answer them in the same Messenger or Instagram thread, so that step
— and the customers it lost — is gone.

Comments: when someone comments on a post, the AI still sends the public and
private replies as today. If that customer already has an open chat with your
team, the comment text is added to the chat (shown as *💬 Comment on a post*)
and the AI stays quiet.

## Step 5 — The prompt block

Paste this in place of the `# CLOSING` section in both agents. Adjust the
opening hours line to 2B's real hours.

```text
# HANDING OVER TO A COLLEAGUE
You have the tool handoff_to_human(category, summary). A real colleague from the
2B team then continues this same chat. Call it, then STOP:

- complaint: something arrived broken, late or wrong; double charge; refund;
  rude delivery; or the customer is clearly upset. Hand over IMMEDIATELY —
  do not troubleshoot, do not sell.
- followup: they ask about an EXISTING order, delivery, replacement or refund.
  If they have not given the order number, ask for it once, then hand over.
- sales: they clearly commit to buying ("هاخده", "عايز اشتريه", "احجزهولي",
  "ابعتلي اللينك وهشتري", "ينفع اجي الفرع اشتريه"). Call get_product_link first
  and put the link on its own line in your reply, then hand over.
  NOT for "بكام", "بفكر", "ايه رأيك" — keep helping them yourself.
- inquiry: they ask for a person / employee / customer service, or you could
  not answer the same question after two tries.

summary = 1 to 3 short Arabic lines for your colleague: what they want, the order
number or product, budget, and their mood.

On Messenger / Instagram: never ask for a phone number to hand over.
If CHANNEL says "first private reply after their comment", answer the comment
first; hand over only once you are in a real DM conversation.

What to tell the customer, from the tool's answer:
- assigned = true          → one warm line: a colleague (زميلي) is with them now.
- assigned = false and agents_ready > 0
                           → a colleague will reply within a few minutes.
- agents_ready = 0         → the team answers from 10:00 to 22:00 [EDIT]; they
                             will get a reply as soon as the team is back.
Then stop. No new question, no upsell. While a colleague has the chat you will
not be called at all.

NEVER mention tools, systems, queues, dashboards or "handoff". From the
customer's side a colleague is simply taking over.
```

## Step 6 — Test before switching on for everyone (10 min)

With the desk running and you signed in as an agent (status **Ready**):

1. From your own phone, WhatsApp 2B and complain: *"الأوردر وصل مكسور"*.
   - The AI answers once (warm line) and the chat appears in your queue with a
     sound, category **Complaint**, the AI's note on top.
2. Write again from your phone. The message appears in the desk; the AI says
   nothing.
3. Reply from the desk. Your phone receives it on WhatsApp; the desk shows ✓.
4. Press **Resolve**. Write again from your phone: the AI answers again, and
   knows what your colleague said.
5. Repeat 1–3 from an Instagram account and from Messenger.
6. In n8n → **Executions**, the sender workflow shows one green run per reply.

If a reply shows **Not delivered** in the desk, hover it to see why (the n8n
error text is passed through), fix it, and press **Retry**.

---

## Reference — what the desk accepts

All requests need the header `X-Desk-Secret: <DESK_INGEST_SECRET>`.

`POST /api/ingest/message` — every inbound customer message.

```json
{ "channel": "whatsapp | messenger | instagram",
  "external_id": "201001234567@s.whatsapp.net  (or the PSID / IGSID)",
  "customer_ref": "agent.customers id, as text",
  "customer_name": "optional", "phone": "optional",
  "text": "the message", "external_message_id": "for de-duplication",
  "kind": "dm | comment" }
```
Answer: `{ "ok": true, "human_active": true, "conversation_id": 812 }` or
`{ "ok": true, "human_active": false }`.

`POST /api/ingest/handoff` — the AI hands a customer over.

```json
{ "channel": "...", "external_id": "...", "customer_ref": "...",
  "customer_name": "...", "phone": "...",
  "category": "sales | complaint | followup | inquiry",
  "summary": "note for the agent",
  "history": [ { "role": "customer | assistant", "text": "...", "at": "2026-10-11T09:12:00Z" } ] }
```
Answer: `{ "ok": true, "human_active": true, "conversation_id": 812,
"created": true, "assigned": true, "agents_ready": 14, "queue_position": 0 }`.

`GET /api/ingest/ping` — check the address and secret are right.

The desk calls `N8N_SEND_URL` with header `X-Desk-Secret: <N8N_SEND_SECRET>`:

```json
{ "message_id": 5512, "conversation_id": 812, "channel": "whatsapp",
  "external_id": "201001234567@s.whatsapp.net", "phone": "201001234567",
  "customer_ref": "9001", "customer_name": "Mostafa", "text": "...",
  "agent": { "id": 14, "name": "Nour Ali", "employee_id": "2B-006" } }
```
and expects `{ "ok": true, "external_message_id": "..." }` or
`{ "ok": false, "error": "why" }`.

## AI agents V4 — exact AI costs and one reply per burst (20 min)

V4 of both agents calls OpenAI itself, from a small loop of normal n8n nodes, instead
of n8n's AI Agent node. Same system message, same tools, same model settings; what
changes:

- **Exact costs, no collector.** Every OpenAI answer carries the tokens OpenAI billed
  (input, cached, cache write, output, thinking). At the end of each turn the agent
  sends one record to the desk (`POST /api/ingest/ai-runs`, same `X-Desk-Secret`
  credential as the mirror), so the **AI costs** page fills in as replies go out.
  n8n no longer needs to keep successful executions.
- **The prompt is laid out for OpenAI's cache.** The instructions come first, then
  the chat in blocks that read the same on the next turn, then this turn's facts.
- **Replies are saved again.** The old *Postgres: Log Outbound* never ran
  `fn_log_outbound` (Postgres skips a `WITH` part nobody reads), so Ziad's replies
  were missing from the agent's own history. Fixed in both agents.
- **WhatsApp: one reply per burst.** The wait drops from 20 to 10 seconds. If the
  customer writes again while a reply is being written, that reply is dropped (its
  queued photos are not sent and "already shared" goes back to how it was) and the
  next one answers everything at once. Dropped replies show on the costs page with
  what they cost.

The files are built from your own exports by `n8n/agent/build.mjs` (see
`n8n/agent/README.md`), so they keep your addresses and credentials.

1. Agent database: run `n8n/agent/agent-v4.sql` once (it only adds the `agent.turns`
   table and four functions; safe to run again).
2. Desk app: `AI_COSTS_USERS=your.username` in Environment Variables, redeploy.
3. n8n: open each agent → **⋯ → Import from File** → the V4 file → **Save**, keep it
   active. Click any node with a red warning and pick its credential again.
4. Send the agent a message. Within seconds the reply shows on **AI costs**.
5. **AI costs** → *1 USD = …*: set the exchange rate and check the prices.

Each reply is **Sent**, **Dropped** (written, then thrown away because the customer
wrote again before it went out; the next run answers everything) or **Failed** (the
model or the send failed; the fallback line went out).

## AI agents V5 — fewer paid rounds, lighter thinking (10 min)

V5 is built from your V4 files by `n8n/agent/build-v5.mjs` and keeps every node where
you put it. What changes:

- **Effort per message.** Small talk, thanks and simple questions ("فين الفرع؟")
  think at *low*; anything about choosing, budget, specs, price, a photo or a long
  message at *medium* (unsure means medium). The whole turn keeps one effort. The
  costs page shows each call's effort.
- **Photos, the link and the customer memory are hidden tags** in the reply
  (`[[photos:ID]]`, `[[link:ID]]`, `[[save:budget_max=30000|asked=use_case]]`)
  instead of tool calls, so they need no extra paid round. *Code: Reply Tags* reads
  them out and *Postgres: Reply Actions* does them in one call
  (`agent.fn_reply_actions`), after the last "did they write again?" check; the
  link takes the tag's place. The three tool nodes are gone.
- **The product in focus comes with the chat** (`agent.fn_product_card`: main specs,
  stock, warranty, what was already shared), so a follow-up question about it needs
  no `product_details` call. Its price shows only once it was told.
- **WhatsApp: a ❤️ instead of a reply.** "شكرا", "تمام", 👍 after a message of Ziad's
  that asked nothing gets a ❤️ on the customer's message and no AI call at all.
- **Tool results as short lines**: a product search or a product's details reach the
  model in about half the tokens.
- **FB/IG: the chat goes first** in the prompt, in the same cache-friendly blocks as
  WhatsApp (40 messages instead of 25, most of them read from the cache).

1. Agent database: run `n8n/agent/agent-v5.sql` once (two functions; safe to run again).
2. n8n: open each agent → **⋯ → Import from File** → the V5 file → **Save**, keep it
   active.

### The costs page: by customer, and why each tool ran

**AI costs** opens on **By customer**: one row per customer who got AI replies in the
period, with what their chat cost then and since it started. Clicking a customer opens
the whole conversation (earlier days included): each message, the reply, and under
every reply what it cost, its model calls, tokens and time. **Details** lists each tool
with what it was asked (`find_products — category: gaming-laptops · budget max:
45,000`) and what it answered (`→ 3 found: #61 ASUS TUF…`). Tags are marked *in the
reply · no extra call*, and a photo tag says whether the photos really went or had
already been sent. **Every reply** is the old list, one row per reply.

The tool details come from *Code: AI Run Record*. If you imported V5 before this
change, update that one node in each agent (open it, replace its code with the one
from the rebuilt file, **Save**) or import the rebuilt V5 file again. Older replies
keep showing tool names only.

## AI agents V6 — the same agents, cheaper (10 min)

V6 is built from your V5 files by `n8n/agent/build-v6.mjs`. No node is added, removed
or moved; only these change:

- **Thinking: low.** Every reply thinks at *low* (V5 thought at *medium* for anything
  about shopping), and small talk ("مساء الخير", "تمام", "فين الفرع؟") doesn't think at
  all (*none*). Most of what a reply writes is its thinking, so this is the biggest
  saving. The costs page shows each call's effort.
- **The product search widens itself** (`agent.fn_find_products`). When the customer's
  words match fewer than 3 products, close ones without those words are added (then,
  if still nothing, without the brand), marked with what differs: *Close, but does
  not match "TUF"*. Before, the model searched a second time to widen, one more paid
  round of the whole prompt. A real requirement (category, budget, RAM, graphics card)
  is never dropped, and words alone never widen to the whole catalog.
- **A product's details come back shorter**: the spec sheet as `key: value`, without
  empty values (N/A, -) or what the specs line already says; the description capped
  at about 350 characters, marketing and options at about 300.
- **WhatsApp voice notes: gpt-4o-mini-transcribe** instead of whisper-1, about half the
  price a minute. The costs page prices it ($1.25 / $5 per 1M tokens) even if you saved
  your own prices before, once the desk is redeployed.
- **WhatsApp photos: at most 3 short lines** (model numbers, prices and error text
  still copied exactly), with a lower cap on what the photo call may write.

1. Agent database: run `n8n/agent/agent-v6.sql` once (one function; safe to run again).
2. Redeploy the desk (the voice model's price).
3. n8n: open each agent → **⋯ → Import from File** → the V6 file → **Save**, keep it
   active.

The first replies after the import write the prompt to OpenAI's cache again (its tools
changed), once. To compare, look at **AI costs** for a few days before and after.

To turn a part back, open *Code: Agent Request* and edit its first line (`const CONFIG
= {…}`):

- small talk back to *low* thinking: `"efforts":["none","low"]` → `"efforts":["low"]`;
- shopping back to *medium*: `"efforts":["low","medium"]` and `"effort_map":{}`.

Voice notes back to whisper-1: in *Transcribe Voice Note (OpenAI)* set the body
parameter `model` to `whisper-1`, and in *Attachment interpretation*'s first line
`"voice_model":"whisper-1"`.

## AI agents V7 — fewer paid rounds per reply (10 min)

Every tool call sends the whole prompt to OpenAI again. V7 cuts the calls a reply needs.
It is built from your V6 files by `n8n/agent/build-v7.mjs` together with a playbook (the
system message) you review first. No node is added, removed or moved.

- **Products are presented from the search.** Its lines already have the price, the
  price before a discount, the main specs and stock, so the model no longer calls
  *product_details* for each product it presents. That call is now only for what a
  line doesn't show: warranty terms, ports, weight, battery, instalments, the
  description.
- **A new hidden tag, `[[shown:ID]]`.** It is written once for each product whose price
  the reply gives. It records the price as told and puts the first one in focus, which
  is what the *product_details* call used to do. On WhatsApp, a product whose photos go
  out counts as shown too. The costs page lists it as *shown_product*.
- **The chat comes with up to 3 product cards** (`agent.fn_focus_cards`): the product
  in focus, then the ones shown last. Each card has its price, the price before a
  discount, and whether the price was told. Questions like "قبل الخصم كام" or
  "أنهي أحسن؟" then need no tool call.
- **FB/IG: the first reply after a comment** writes from the post product's card,
  instead of calling *product_details* before the first word.
- **A shorter playbook and shorter tool descriptions**, with the same rules. A greeting,
  a question back or small talk calls no tool.

1. Agent database: run `n8n/agent/agent-v7.sql` once. It adds two read-only functions
   and gives `fn_reply_actions` the `[[shown]]` part. It is safe to run again, and V5/V6
   replies work with it as before.
2. n8n: open each agent → **⋯ → Import from File** → the V7 file → **Save**, and keep it
   active.

The first replies after the import write the prompt to OpenAI's cache again (the
playbook changed), once. To compare, run the same test chat as before and open it on
**AI costs**: fewer calls per reply, and a lower cost for the whole chat.

To go back, import the V6 file. `agent-v7.sql` can stay. To change the playbook later,
edit `instructions` in the first line of *Code: Agent Request*, or rebuild from your V6
file with the edited playbook.

## Known limits (next steps)

- **Voice notes and images** from a customer who is with a colleague: the
  WhatsApp workflow drops non-text messages before they reach the desk
  (`IF: Should Process?`). Forwarding them is the natural next addition.
- **Meta's 24-hour window**: Messenger / Instagram replies must go out within
  24 hours of the customer's last message. With Meta's *Human Agent* permission
  approved for your app, set `USE_HUMAN_AGENT_TAG: true` in the sender's CONFIG
  to get 7 days.
- **Message length**: the desk enforces each channel's limit (Instagram 1,000,
  Messenger 2,000 characters) and tells the agent to split longer replies.
