-- 1. AI reply limit: the desk counts each customer's AI replies by customer
--    number too (a Facebook comment and a Messenger chat are the same person).
CREATE INDEX IF NOT EXISTS ai_runs_ref_idx ON desk.ai_runs (channel, customer_ref, started_at)
  WHERE customer_ref IS NOT NULL;
-- ...and when a person last resolved a chat with that customer.
CREATE INDEX IF NOT EXISTS conversations_ref_closed_idx ON desk.conversations (channel, customer_ref, closed_at)
  WHERE customer_ref IS NOT NULL;

-- 2. QA: the quality score of a resolved chat, against the QA card in
--    desk.settings "qa". Up to N chats per agent per day are picked at random
--    and scored by the AI; a supervisor can correct any point.
CREATE TABLE desk.qa_reviews (
  id              bigserial PRIMARY KEY,
  conversation_id bigint NOT NULL UNIQUE REFERENCES desk.conversations(id) ON DELETE CASCADE,
  user_id         int NOT NULL REFERENCES desk.users(id),  -- the agent scored: who wrote most of the replies
  day             date NOT NULL,                           -- the local day the chat was resolved
  -- pending: waiting for the scorer · scored · failed: gave up after 3 tries
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored', 'failed')),
  how             text NOT NULL DEFAULT 'sample' CHECK (how IN ('sample', 'top_up', 'asked')),
  score           numeric(5, 2),                           -- 0..100; NULL when nothing applied
  -- one entry per point of the card as it was when scored:
  -- {key, section, label, weight, pass: true|false|null (not applicable), reason, by: 'ai'|'human'}
  items           jsonb NOT NULL DEFAULT '[]',
  summary         text,
  model           text,
  input_tokens    integer,
  cached_tokens   integer,
  output_tokens   integer,
  reasoning_tokens integer,
  cost_usd        numeric(14, 8),
  attempts        integer NOT NULL DEFAULT 0,
  error           text,
  picked_at       timestamptz NOT NULL,
  scored_at       timestamptz,
  edited_by       int REFERENCES desk.users(id),
  edited_at       timestamptz
);
CREATE INDEX qa_reviews_user_day_idx ON desk.qa_reviews (user_id, day);
CREATE INDEX qa_reviews_day_idx ON desk.qa_reviews (day);
CREATE INDEX qa_reviews_pending_idx ON desk.qa_reviews (picked_at) WHERE status = 'pending';
