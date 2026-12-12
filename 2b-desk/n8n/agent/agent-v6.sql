-- =====================================================================
-- 2B agent — V6
-- Run once on the agent database (the one both agents' "Postgres account"
-- credential points at), BEFORE importing the V6 workflows. Needs V4's
-- agent-v4.sql and V5's agent-v5.sql to have run already. It only adds one
-- function; it changes no data and is safe to run again.
--
--   fn_find_products   the find_products tool in one call, and it widens
--                      itself: the search is the same as before; when the
--                      customer's words match fewer than 3 products, close
--                      products without those words are added (then, if
--                      still nothing, without the brand), each marked with
--                      what differs. Before, the model searched again by
--                      itself to widen — one more paid round of the whole
--                      prompt each time.
--                      Nothing at all → the same "nothing in budget" answer
--                      with the cheapest products, as before.
-- =====================================================================

CREATE OR REPLACE FUNCTION agent.fn_find_products(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'agent', 'public'
AS $function$
DECLARE
  v_kw     text    := NULLIF(btrim(p->>'keywords'), '');
  v_cat    text    := NULLIF(btrim(p->>'category'), '');
  v_use    text    := NULLIF(btrim(p->>'use_case'), '');
  v_min    numeric := NULLIF(btrim(p->>'budget_min'), '')::numeric;
  v_max    numeric := NULLIF(btrim(p->>'budget_max'), '')::numeric;
  v_brand  text    := NULLIF(btrim(p->>'brand'), '');
  v_ram    int     := NULLIF(btrim(p->>'min_ram_gb'), '')::int;
  v_gpu    boolean := NULLIF(btrim(p->>'needs_gpu'), '')::boolean;
  -- something besides the words narrows the search, so dropping them still
  -- gives products close to what was asked (never the whole catalog)
  v_narrow boolean := v_cat IS NOT NULL OR v_min IS NOT NULL OR v_max IS NOT NULL;
  v_found  jsonb;
  v_more   jsonb;
  v_ids    bigint[];
BEGIN
  v_found := COALESCE(agent.fn_search_products(v_kw, v_cat, v_use, v_max, 5000, v_brand, v_ram, v_gpu,
                                               TRUE, '{}'::bigint[], 5, v_min), '[]'::jsonb);

  -- 1. too few match the words: add close ones without them
  IF jsonb_array_length(v_found) < 3 AND v_kw IS NOT NULL AND (v_narrow OR v_brand IS NOT NULL) THEN
    v_ids := ARRAY(SELECT (e->>'id')::bigint FROM jsonb_array_elements(v_found) e);
    v_more := COALESCE(agent.fn_search_products(NULL, v_cat, v_use, v_max, 5000, v_brand, v_ram, v_gpu,
                                                TRUE, v_ids, 5 - jsonb_array_length(v_found), v_min), '[]'::jsonb);
    v_found := v_found || COALESCE((SELECT jsonb_agg(e || jsonb_build_object('widened', 'does not match "' || v_kw || '"'))
                                      FROM jsonb_array_elements(v_more) e), '[]'::jsonb);
  END IF;

  -- 2. still nothing and a brand was asked for: the closest from other brands
  IF jsonb_array_length(v_found) = 0 AND v_brand IS NOT NULL AND v_narrow THEN
    v_more := COALESCE(agent.fn_search_products(NULL, v_cat, v_use, v_max, 5000, NULL, v_ram, v_gpu,
                                                TRUE, '{}'::bigint[], 5, v_min), '[]'::jsonb);
    v_found := COALESCE((SELECT jsonb_agg(e || jsonb_build_object('widened',
                 CASE WHEN v_kw IS NULL THEN 'not ' || v_brand
                      ELSE 'not ' || v_brand || ', does not match "' || v_kw || '"' END))
                 FROM jsonb_array_elements(v_more) e), '[]'::jsonb);
  END IF;

  IF jsonb_array_length(v_found) > 0 THEN
    RETURN v_found;
  END IF;

  -- 3. nothing at all: as before
  RETURN jsonb_build_object(
    'nothing_in_budget', TRUE,
    'instruction', 'NOTHING exists at this budget. Tell the customer plainly and honestly that you have nothing at that price, then present the cheapest thing you DO have, with its real price, as the honest starting point. Never pretend it is close to their budget.',
    'cheapest_available', agent.fn_search_cheapest(v_cat, 3));
END $function$;
