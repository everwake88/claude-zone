-- What each AI reply cost: one row per n8n execution of an AI agent workflow
-- that called the model. Filled by the "2B — AI Cost Collector" workflow.

CREATE TABLE desk.ai_runs (
  execution_id   bigint PRIMARY KEY,            -- the n8n execution id
  workflow_id    text NOT NULL,
  agent          text NOT NULL,                 -- whatsapp | meta
  channel        text NOT NULL,                 -- whatsapp | messenger | instagram
  external_id    text,                          -- WhatsApp JID or Meta PSID
  customer_ref   text,                          -- agent.customers id
  customer_name  text,
  started_at     timestamptz NOT NULL,
  finished_at    timestamptz,
  duration_ms    integer,
  -- sent:    the reply reached the customer
  -- dropped: the customer wrote again before it was sent; a later run answered everything
  -- failed:  the model or the send failed (a fallback line may have gone out)
  outcome        text NOT NULL CHECK (outcome IN ('sent', 'dropped', 'failed')),
  fallback_sent  boolean NOT NULL DEFAULT false,
  messages_in    integer,
  incoming_text  text,
  reply_text     text,
  tools          jsonb NOT NULL DEFAULT '[]',
  -- one entry per paid call: {node, model, input, cached, cache_write, output, reasoning, estimated}
  calls          jsonb NOT NULL DEFAULT '[]',
  llm_calls      integer NOT NULL DEFAULT 0,
  model          text,
  input_tokens   integer NOT NULL DEFAULT 0,
  cached_tokens  integer,                       -- NULL = n8n did not report it
  output_tokens  integer NOT NULL DEFAULT 0,
  reasoning_tokens integer,
  cost_usd       numeric(14, 8) NOT NULL DEFAULT 0, -- from desk.settings ai_prices, recomputed when prices change
  saved_usd      numeric(14, 8) NOT NULL DEFAULT 0, -- what the prompt cache saved (reads minus the write premium)
  unpriced       text[] NOT NULL DEFAULT '{}',  -- models with no price set
  error          text,
  received_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_runs_started_idx ON desk.ai_runs (started_at);
CREATE INDEX ai_runs_chat_idx ON desk.ai_runs (channel, external_id, started_at);

-- Where the collector stopped reading each workflow's executions.
CREATE TABLE desk.ai_cursors (
  workflow_id    text PRIMARY KEY,
  last_execution_id bigint NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
