-- =====================================================================
-- 2B agent — V4: one reply per burst (WhatsApp)
-- Run once on the agent database (the one the WhatsApp agent's
-- "Postgres account" credential points at), BEFORE importing V4.
-- It only adds a table and four functions; it changes no existing data
-- and is safe to run again.
--
-- How a turn works with these:
--   fn_claim_turn       after the quiet wait: claims the customer's new messages and
--                       opens their turn — or answers 'later' (a newer message will
--                       claim them), 'busy' (another reply is still being written: wait
--                       a moment and try again) or 'empty' (nothing left to answer).
--   fn_turn_superseded  before each AI call and right before sending: did the customer
--                       write again since this turn claimed? Then the reply is dropped.
--   fn_drop_turn        undoes what the dropped reply had prepared: its queued photos are
--                       not sent, and "price/link/photos already shared", the stage, the
--                       product in focus and the questions asked go back to how they were.
--                       The next turn answers everything at once.
--   fn_finish_turn      the reply went out (or the fallback did): the turn closes.
-- =====================================================================

CREATE TABLE IF NOT EXISTS agent.turns (
  wa_jid        text PRIMARY KEY,
  batch_id      uuid        NOT NULL,
  max_buffer_id bigint      NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  seen_at       timestamptz NOT NULL DEFAULT now(),
  snapshot      jsonb       NOT NULL DEFAULT '{}'::jsonb
);

-- A turn that has not checked in for this long is treated as gone (its execution
-- crashed or was stopped), so the customer's next message is not kept waiting.
-- A live turn checks in before every AI call and before sending.
CREATE OR REPLACE FUNCTION agent.fn_turn_timeout()
 RETURNS interval LANGUAGE sql IMMUTABLE AS $$ SELECT interval '150 seconds' $$;

CREATE OR REPLACE FUNCTION agent.fn_claim_turn(p_jid text, p_my_id bigint, p_batch uuid)
 RETURNS TABLE(status text, claimed_count integer, merged_text text, customer_id bigint, batch_id uuid, max_buffer_id bigint)
 LANGUAGE plpgsql
 SET search_path TO 'agent', 'public'
AS $function$
#variable_conflict use_column
DECLARE
  v_count int;
  v_text  text;
  v_cid   bigint;
  v_max   bigint;
BEGIN
  -- one claim at a time per customer
  PERFORM pg_advisory_xact_lock(hashtext('agent.turn:' || p_jid));

  -- a newer message's execution will claim everything, this one included
  IF EXISTS (SELECT 1 FROM msg_buffer n
              WHERE n.wa_jid = p_jid AND n.processed = FALSE AND n.id > p_my_id) THEN
    RETURN QUERY SELECT 'later'::text, 0, NULL::text, NULL::bigint, p_batch, NULL::bigint;
    RETURN;
  END IF;

  -- another reply to this customer is still being written
  IF EXISTS (SELECT 1 FROM turns t
              WHERE t.wa_jid = p_jid AND t.seen_at > now() - fn_turn_timeout()) THEN
    RETURN QUERY SELECT 'busy'::text, 0, NULL::text, NULL::bigint, p_batch, NULL::bigint;
    RETURN;
  END IF;
  DELETE FROM turns t WHERE t.wa_jid = p_jid;

  WITH claimed AS (
    UPDATE msg_buffer b
       SET processed = TRUE, claimed_at = now(), batch_id = p_batch
     WHERE b.wa_jid = p_jid AND b.processed = FALSE
    RETURNING b.id, b.customer_id AS cid, b.wa_message_id, b.content
  ),
  logged AS (
    INSERT INTO messages (customer_id, wa_message_id, direction, msg_type, content, batch_id)
    SELECT c.cid, c.wa_message_id, 'in', 'text', c.content, p_batch
      FROM claimed c
      ON CONFLICT (wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::int,
         string_agg(c.content, E'\n' ORDER BY c.id),
         (array_agg(c.cid ORDER BY c.id))[1],
         max(c.id)
    INTO v_count, v_text, v_cid, v_max
    FROM claimed c;

  IF COALESCE(v_count, 0) = 0 THEN
    RETURN QUERY SELECT 'empty'::text, 0, NULL::text, NULL::bigint, p_batch, NULL::bigint;
    RETURN;
  END IF;

  -- what the reply may change, so a dropped reply can put it back
  INSERT INTO turns (wa_jid, batch_id, max_buffer_id, snapshot)
  SELECT p_jid, p_batch, v_max, jsonb_build_object(
           'customer', (SELECT jsonb_build_object(
                                 'stage', c.stage,
                                 'current_product_id', c.current_product_id,
                                 'asked_questions', c.profile->'asked_questions')
                          FROM customers c WHERE c.id = v_cid),
           'artifacts', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                          'product_id', s.product_id,
                                          'artifact_type', s.artifact_type,
                                          'times_sent', s.times_sent,
                                          'last_sent_at', s.last_sent_at))
                                    FROM sent_artifacts s WHERE s.customer_id = v_cid), '[]'::jsonb));

  RETURN QUERY SELECT 'claimed'::text, v_count, v_text, v_cid, p_batch, v_max;
END $function$;

-- true when the customer wrote again after this turn claimed its messages
CREATE OR REPLACE FUNCTION agent.fn_turn_superseded(p_jid text, p_max_id bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'agent', 'public'
AS $function$
BEGIN
  UPDATE turns SET seen_at = now() WHERE wa_jid = p_jid AND max_buffer_id = p_max_id;
  RETURN EXISTS (SELECT 1 FROM msg_buffer b WHERE b.wa_jid = p_jid AND b.id > p_max_id);
END $function$;

CREATE OR REPLACE FUNCTION agent.fn_drop_turn(p_jid text, p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'agent', 'public'
AS $function$
DECLARE
  v_turn    turns%ROWTYPE;
  v_cid     bigint;
  v_photos  int := 0;
  v_snap    jsonb;
BEGIN
  SELECT * INTO v_turn FROM turns WHERE wa_jid = p_jid AND batch_id = p_batch FOR UPDATE;
  SELECT id INTO v_cid FROM customers WHERE wa_jid = p_jid;

  -- photos this reply queued are not sent
  UPDATE media_outbox SET status = 'failed', error = 'dropped: the customer wrote again before the reply went out'
   WHERE batch_id = p_batch AND status = 'queued';
  GET DIAGNOSTICS v_photos = ROW_COUNT;

  IF v_turn.wa_jid IS NULL OR v_cid IS NULL THEN
    RETURN jsonb_build_object('dropped', true, 'photos_cancelled', v_photos, 'restored', false);
  END IF;
  v_snap := v_turn.snapshot;

  -- "already shared" goes back to before this reply
  DELETE FROM sent_artifacts s
   WHERE s.customer_id = v_cid
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_snap->'artifacts') a
                      WHERE (a->>'product_id')::bigint = s.product_id
                        AND a->>'artifact_type' = s.artifact_type);
  UPDATE sent_artifacts s
     SET times_sent = (a->>'times_sent')::int,
         last_sent_at = (a->>'last_sent_at')::timestamptz
    FROM jsonb_array_elements(v_snap->'artifacts') a
   WHERE s.customer_id = v_cid
     AND s.product_id = (a->>'product_id')::bigint
     AND s.artifact_type = a->>'artifact_type'
     AND (s.times_sent IS DISTINCT FROM (a->>'times_sent')::int
          OR s.last_sent_at IS DISTINCT FROM (a->>'last_sent_at')::timestamptz);

  -- the stage, the product in focus and the questions "asked" in the reply nobody saw
  UPDATE customers c
     SET stage = v_snap->'customer'->>'stage',
         current_product_id = (v_snap->'customer'->>'current_product_id')::bigint,
         profile = CASE
           WHEN v_snap->'customer'->'asked_questions' IS NULL OR jsonb_typeof(v_snap->'customer'->'asked_questions') = 'null'
             THEN COALESCE(c.profile, '{}'::jsonb) - 'asked_questions'
           ELSE jsonb_set(COALESCE(c.profile, '{}'::jsonb), '{asked_questions}', v_snap->'customer'->'asked_questions', true)
         END
   WHERE c.id = v_cid AND v_snap ? 'customer' AND jsonb_typeof(v_snap->'customer') = 'object';

  DELETE FROM turns WHERE wa_jid = p_jid AND batch_id = p_batch;
  RETURN jsonb_build_object('dropped', true, 'photos_cancelled', v_photos, 'restored', true);
END $function$;

CREATE OR REPLACE FUNCTION agent.fn_finish_turn(p_jid text, p_batch uuid)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'agent', 'public'
AS $function$
  WITH gone AS (DELETE FROM agent.turns WHERE wa_jid = p_jid AND batch_id = p_batch RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM gone);
$function$;
