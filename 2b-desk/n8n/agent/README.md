# Agents V4 — our own OpenAI loop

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

## Test

```sh
node --test --test-concurrency=1 test/*.test.mjs
```

`loop.test.mjs` builds both agents from small stand-in workflows and runs their Code
nodes in a tiny n8n with made-up OpenAI answers. `turns.test.mjs` runs
`agent-v4.sql` against Postgres (`TEST_DATABASE_URL`, default the local `desk_test`).
