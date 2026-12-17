# Agents V4 / V5 / V6 / V7 / V8 / V9 — our own OpenAI loop

`build.mjs` turns your exported agent workflows into V4. It reads the AI Agent node's
system message, its connected tools and its OpenAI credential, and replaces the AI
Agent, its chat model and the tool sub-nodes with plain n8n nodes:

```
Build Agent Input → Code: Agent Request → HTTP: OpenAI (Responses API) → Code: Agent Step
   → Turn State → Switch: Which Tool? → <tool> → Code: Agent Tool Result → Turn State …
                                      → again → Code: Agent Request
                                      → done  → Code: Agent Finish → IF: Reply Ready?
… → Code: AI Run Record → HTTP: Desk AI Run      (end of every path)
```

- Each tool keeps its own query or request; `$fromAI('x', …)` becomes the argument
  the model gave (`$json.tool_args.x`), with the same default. The function schema
  the model sees comes from the tool's description and its `$fromAI` calls.
- Several tool calls in one answer run one after the other; a made-up tool, broken
  arguments or a failed tool go back to the model as `{"error": …}`. At most 10 rounds.
- `store: false` and the model's encrypted thinking is passed back between rounds.
- *Agent Finish* gives the same `output` and `intermediateSteps` the AI Agent node
  gave, so *Format & Chunk Reply* / *Format Social Reply* work as before.
- *AI Run Record* sends the turn to the desk: outcome, texts, tools, and every paid
  call (the agent's rounds, photo and voice-note reading) with OpenAI's exact usage.

WhatsApp only (`agent-v4.sql`, run once on the agent database): `fn_claim_turn` opens
one turn per customer, `fn_turn_superseded` is checked before each OpenAI call and
right before sending, `fn_drop_turn` undoes a dropped reply's tool effects,
`fn_finish_turn` closes the turn (in the same statement that logs the reply).

## Build

```sh
node build.mjs whatsapp "2B — WhatsApp AI Sales Agent V3.json" "WhatsApp V4.json"
node build.mjs meta     "2B — Meta Comments & DM Agent (FB + IG).json" "Meta V4.json"
```

Your exports and the files built from them contain your addresses and credential
ids: keep them out of git. Settings (model, effort, max tokens, rounds) are at the top
of `build.mjs`; the Code nodes' source is in `nodes/`.

## V5

`build-v5.mjs` turns your **V4** files into V5 without moving any node (new nodes go in
free space; only `send_product_photos`, `get_product_link` and
`update_customer_profile` are removed):

```
Build Agent Input → IF: Just Thanks? → HTTP: React With Heart → Postgres: Log Reaction   (WhatsApp)
                                    → Code: Agent Request → …the loop…
IF: Wrote Again Before Sending? / IF: Reply Ready? → Code: Reply Tags
   → Postgres: Reply Actions → Format & Chunk Reply / Format Social Reply
```

- `nodes/prompt_shared.js`: the cache-friendly chat blocks (both agents), the effort
  per turn and the product-in-focus block.
- `nodes/reply_tags.js` reads `[[photos:ID]]`, `[[link:ID]]`, `[[save:k=v|…]]`;
  `agent.fn_reply_actions` does them; `nodes/reply_apply.js` (pasted into the Format
  node) puts each link in its tag's place and lists what the tags did like tool calls.
- The system message: the sentences about the three tools are rewritten as tags and a
  *HIDDEN TAGS* section is added (`v5Instructions`).
- `agent-v5.sql`: `fn_product_card` (read only) and `fn_reply_actions`.

```sh
node build-v5.mjs whatsapp "2B — WhatsApp AI Sales Agent V4.json" "WhatsApp V5.json"
node build-v5.mjs meta     "2B — Meta Comments & DM Agent V4.json" "Meta V5.json"
```

## V6

`build-v6.mjs` turns your **V5** files into V6. No node is added, removed or moved;
only these change:

- *Code: Agent Request*: `effort: "low"`, `efforts: ["none", "low"]` and
  `effort_map: {low: "none", medium: "low"}` (the prompt node still sorts each turn
  into small talk or shopping; the map turns that into the effort used). With `none`
  no thinking is asked back (`include` is left out).
- *find_products*: `SELECT agent.fn_find_products($1::jsonb)` (`agent-v6.sql`), the
  same arguments. Fewer than 3 matches for the words → close products without them
  are added (then without the brand), each with `widened`; the tool description and
  the "widen the search" sentence of the system message say so (`v6Instructions`).
- *Code: Agent Tool Result* with `short_details: true`: the spec sheet as
  `key: value` without empty or already-said values, long texts capped.
- WhatsApp: *Transcribe Voice Note (OpenAI)* calls `gpt-4o-mini-transcribe`;
  *Attachment interpretation* gets `voice_model` so the costs page names it;
  *Prepare Media* asks for 3 short lines, `max_completion_tokens` 300.

```sh
node build-v6.mjs whatsapp "2B — WhatsApp AI Sales Agent V5.json" "WhatsApp V6.json"
node build-v6.mjs meta     "2B — Meta Comments & DM Agent V5.json" "Meta V6.json"
```

## V7

`build-v7.mjs` turns your **V6** files into V7 with a playbook (the system message) you
pass in. No node is added, removed or moved; only these change:

- *Code: Agent Request*: `instructions` is the playbook file (it must explain
  `[[shown:ID]]`, `[[link:ID]]`, `[[save:` and `PRODUCT_IN_FOCUS`). The tool
  descriptions are shorter (`V7_TOOLS`), with the same names, types and required
  arguments. Model, thinking and cache key stay the same.
- *Code: Reply Tags* with `shown: true`: `[[shown:ID]]` (and every product whose photos
  go out) goes to `fn_reply_actions` as `shown`. That records a `price` row in
  `sent_artifacts` and makes the first one the customer's `current_product_id`.
- *Postgres: Load Context*: `fn_focus_cards` instead of `fn_product_card`, up to 3
  `fn_price_card` lines. On FB/IG a comment puts the post's product first (the event's
  `product_id`, else `fn_social_last_post`), and a DM puts the one in focus first.
- Meta *Code: Agent Prompt*: `focus_on_comment`, so the cards are read on the first
  reply after a comment too. Meta *Code: Build Agent Input*: the post context says to
  write from the card, not to call *product_details* first. The build warns if your
  text differs.
- *Code: AI Run Record*: the `shown_product` tag, and a widened search counted right
  ("3 found (2 close, not exact)").

```sh
node build-v7.mjs whatsapp "2B — WhatsApp AI Sales Agent V6.json" "WhatsApp V7.json" "WhatsApp playbook V7.md"
node build-v7.mjs meta     "2B — Meta Comments & DM Agent V6.json" "Meta V7.json"     "Meta playbook V7.md"
```

The playbooks are the client's business text and stay out of git, like the workflow
files.

## V8

`build-v8.mjs` turns your **V7** files into V8. No node is added, removed or moved and
there is no SQL to run; only *Code: Agent Request*, *Code: Agent Step*, *Code: Reply Tags* and the prompt
node (WhatsApp *Code: Build Agent Input*, Meta *Code: Agent Prompt*) change:

- One thinking effort on every turn: `low` (default) or `none`. V6/V7 switched between
  `none` (small talk) and `low`; OpenAI's caching guide says changing `reasoning.effort`
  between requests can rewrite the hidden system instructions, so the cached start
  stopped matching whenever the kind of turn changed.
- While the whole chat fits the 40 messages *Load Context* reads, it starts at its first
  message every turn (`chatBlocks(…, whole)` in `nodes/prompt_shared.js`); V7 moved the
  start every few turns once the chat passed 20 messages.
- *Reply Tags* (`auto_shown`): a product whose price the reply gives counts as shown
  even without `[[shown:ID]]`. Its price is matched against this turn's search lines and
  details and the cards in `PRODUCT_IN_FOCUS`, so the next turn's cards hold what was
  just talked about.
- *Reply Tags* (`tidy`): no `* ` / `- ` / `• ` bullets and no lone `*` on a line
  (`* Acer Nitro V15* …` becomes `*Acer Nitro V15* …`).
- *Code: Agent Step* (`outputText` in `nodes/shared.js`): when the answer holds several
  messages only the one marked `final_answer` is sent, the same text only once, and a
  reply written twice in a row is kept once (seen with `none`).
- The playbook and the tool descriptions: a product with a card is already looked up;
  at most one *product_details* call per product; no list bullets. A sentence that is
  not found in your playbook is added under `# ALSO` at the end, and the build says so.

```sh
node build-v8.mjs whatsapp "2B — WhatsApp AI Sales Agent V7.json" "WhatsApp V8.json"        # low
node build-v8.mjs whatsapp "2B — WhatsApp AI Sales Agent V7.json" "WhatsApp V8 none.json" none
node build-v8.mjs meta     "2B — Meta Comments & DM Agent V7.json" "Meta V8.json"
```

## V9 (Kaza)

`build-v9.mjs` turns your **V8** files into V9, for Kaza's catalog of thousands of
products of every kind (laptops, TVs, fridges, washing machines, air conditioners,
phones...). No node is added, removed or moved. Run **`agent-v9.sql`** once on the agent
database first (it needs V4 to V7's SQL; V8 keeps working after it).

- *find_products* is one call for any kind of product (`fn_find_products_v9`):
  - the category in free text, English or Arabic ("fridge", "تلاجة", "شاشة"), so the
    model no longer calls *list_categories* first; that tool is no longer offered;
  - the words are matched one by one, with Arabic letters and digits normalised;
  - each line has an appliance's main specs, the warranty, and whether its price was
    already told;
  - `sort` (cheapest / priciest), `exclude_ids` for "other options", and how many match
    in all;
  - when nothing matches, the kinds of product the store sells.
  The searched text is normalised once when a product is saved (`search_norm`,
  `name_norm`, with trigram indexes): about 10–100 ms on 15,000 products.
- From the third round of a turn, a note at the end of the request asks for the reply
  now. It is not kept in the chat, so the next round's cached start does not change.
- The cache key is split into 16 groups by customer (`kaza-wa-agent-0` to `-15`, and
  `kaza-meta-agent-…`): OpenAI's caching guide advises keeping each key under about 15
  requests a minute.
- One thinking effort per build, `low` or `medium` (one file each, to compare on the AI
  costs page). Changing the effort between requests breaks the cache.
- Kaza: Ziad introduces himself from كازا, kaza.com.eg links are allowed (and 2b.com.eg),
  the store's fixed links in the playbook (branches, for example) are allowed, and a
  Facebook/Instagram post linking a Kaza product page is matched to it by the link.
- The playbook is given whole: Kaza's playbook with the customer-facing store
  information (branches, payment, delivery, returns, warranty) at its end. It must
  mention `[[shown:ID]]`, `[[save:`, *find_products* and *handoff_to_human*.
  Internal procedures do not go in it.

V9.1 (WhatsApp, and the Meta agent on medium, the effort chosen; Meta gets the handover
rules, the hand-off note and the sales check, not the swipe-replies or photos, which are
WhatsApp only):

- A message the customer swiped to reply to is kept with their text (*Code: Normalize
  Inbound*, `nodes/wa_normalize_inbound.js`) and read as `[replying to your photo «…» — it
  is about #ID name]`. `fn_quoted_products` finds the product of a quoted photo we sent (by
  the WhatsApp id *Postgres: Mark Media Sent* now keeps), of a quoted message of ours that
  names a product or gives its price, or of a photo's caption; *Postgres: Load Context*
  puts its card first. The desk shows `↩ «…»` above their text.
- Photos go again whenever the customer asks for them (*Code: Reply Tags*,
  `photos_on_ask`), and a product with no stored photos says "no photos" on its search
  line and card.
- The handover cases of Kaza's escalation table, in the tool description and the playbook:
  a complaint once its reason is known (at once when angry, a manager, the same thing
  more than twice, consumer protection, social media); late shipment, cancelling after
  shipping, invoice, instalment and balance problems; a way to pay the store information
  does not list (sales); a question nothing can answer.
- The hand-off note is written for the colleague to understand the case in seconds, in
  labelled lines (الطلب / المنتج / التفاصيل / اللي اتعمل / الحالة / المطلوب), the customer
  called by the name they wrote or العميل, never حضرتك. A sales handover needs the product
  they chose (`product`, a new required argument): *Code: Agent Step* answers the model
  "not yet, help them choose" when it is empty, so "I want to order, delivery" without a
  product is no longer handed over.

```sh
psql "$AGENT_DB" -f agent-v9.sql
node build-v9.mjs whatsapp "WhatsApp V8.json" "WhatsApp V9 low.json"    playbook-wa.md   low
node build-v9.mjs whatsapp "WhatsApp V8.json" "WhatsApp V9 medium.json" playbook-wa.md   medium
node build-v9.mjs meta     "Meta V8.json"     "Meta V9 medium.json"     playbook-meta.md medium
```

## Test

```sh
node --test --test-concurrency=1 test/*.test.mjs
```

`loop.test.mjs` builds both agents from small stand-in workflows and runs their Code
nodes in a tiny n8n with made-up OpenAI answers. `turns.test.mjs` runs
`agent-v4.sql` against Postgres (`TEST_DATABASE_URL`, default the local `desk_test`).
`v5.test.mjs` builds V5 from those V4 builds and runs its turns, and `agent-v5.sql`.
`v6.test.mjs` does the same for V6 and `agent-v6.sql`, `v7.test.mjs` for V7 and
`agent-v7.sql`, `v8.test.mjs` for V8, and `v9.test.mjs` for V9 and `agent-v9.sql` (on
made-up products of every kind).
