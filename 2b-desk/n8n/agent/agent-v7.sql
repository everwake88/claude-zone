-- =====================================================================
-- 2B agent — V7
-- Run once on the agent database (the one both agents' "Postgres account"
-- credential points at), BEFORE importing the V7 workflows. Needs V4's,
-- V5's and V6's SQL files to have run already. It changes no data and is
-- safe to run again.
--
-- V7 presents products straight from the search lines, without a
-- product_details call for each one (one paid round of the whole prompt less
-- every time). So:
--   fn_price_card      one product in one line: main specs, stock, warranty,
--                      its price (and the price before a discount), and
--                      whether that price was already told to this customer.
--   fn_focus_cards     the cards read with the chat each turn: the products
--                      given first (the one in focus; on FB/IG the post's
--                      product), then the ones shown most recently, 3 at most.
--                      A follow-up ("قبل الخصم كام", "أنهي أحسن؟") is answered
--                      from them with no tool call.
--   fn_reply_actions   as in V5, plus [[shown:ID]]: the reply gave that
--                      product's price, so its price counts as told and the
--                      first one shown becomes the product in focus (what
--                      product_details did before). Replies without the tag
--                      (V5, V6) work as before.
-- =====================================================================

CREATE OR REPLACE FUNCTION agent.fn_price_card(p_customer_id bigint, p_product_id bigint)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'agent', 'public'
AS $function$
  SELECT concat_ws(' | ',
    '#' || p.id || ' ' || p.name_en,
    NULLIF(p.brand, ''),
    NULLIF(concat_ws(', ',
      NULLIF(concat_ws(' ', p.cpu_family, p.cpu_model), ''),
      CASE WHEN p.ram_gb IS NOT NULL THEN p.ram_gb || 'GB RAM' END,
      CASE WHEN p.storage_gb IS NOT NULL THEN concat_ws(' ', p.storage_gb || 'GB', p.storage_type) END,
      NULLIF(concat_ws(' ', p.gpu_model, CASE WHEN p.gpu_vram_gb IS NOT NULL THEN p.gpu_vram_gb || 'GB' END), ''),
      NULLIF(concat_ws(' ',
        CASE WHEN p.screen_size_in IS NOT NULL
             THEN regexp_replace(regexp_replace(p.screen_size_in::text, '(\.\d*?)0+$', '\1'), '\.$', '') || '"' END,
        p.screen_res,
        CASE WHEN p.screen_hz IS NOT NULL THEN p.screen_hz || 'Hz' END,
        p.screen_panel), ''),
      NULLIF(p.os_name, ''),
      NULLIF(p.color, '')), ''),
    CASE WHEN p.in_stock THEN concat_ws(' ', 'in stock', NULLIF(p.stock_label, '')) ELSE 'OUT OF STOCK' END,
    'warranty: ' || NULLIF(left(btrim(p.warranty), 80), ''),
    CASE WHEN p.price_effective IS NOT NULL THEN
      'price: ' || to_char(round(p.price_effective), 'FM999,999,990') || ' ' || COALESCE(NULLIF(p.currency, ''), 'EGP')
      || CASE WHEN p.price_regular > p.price_effective
              THEN ' (was ' || to_char(round(p.price_regular), 'FM999,999,990')
                   || CASE WHEN p.discount_pct > 0 THEN ', -' || round(p.discount_pct) || '%' ELSE '' END || ')'
              ELSE '' END
      || CASE WHEN told.yes THEN ', already told: do not repeat it unless they ask' ELSE ', not told yet' END
    END
  )
  FROM products p
  CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM sent_artifacts s
                    WHERE s.customer_id = p_customer_id AND s.product_id = p.id AND s.artifact_type = 'price') AS yes
  ) told
  WHERE p.id = p_product_id;
$function$;

CREATE OR REPLACE FUNCTION agent.fn_focus_cards(p_customer_id bigint, p_first bigint[] DEFAULT '{}'::bigint[])
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'agent', 'public'
AS $function$
  WITH wanted AS (
    -- the products given first, in their order
    SELECT f.id, f.ord AS rank
      FROM unnest(COALESCE(p_first, '{}'::bigint[])) WITH ORDINALITY AS f(id, ord)
     WHERE f.id IS NOT NULL
    UNION ALL
    -- then the ones shown to this customer most recently
    SELECT r.product_id, 1000 + row_number() OVER (ORDER BY r.last_at DESC, r.product_id DESC)
      FROM (SELECT s.product_id, max(s.last_sent_at) AS last_at
              FROM sent_artifacts s
             WHERE s.customer_id = p_customer_id
             GROUP BY s.product_id) r
  ),
  picked AS (
    SELECT w.id, min(w.rank) AS rank
      FROM wanted w
      JOIN products p ON p.id = w.id
     GROUP BY w.id
     ORDER BY min(w.rank)
     LIMIT 3
  )
  SELECT NULLIF(string_agg(fn_price_card(p_customer_id, picked.id), E'\n' ORDER BY picked.rank), '')
    FROM picked;
$function$;

CREATE OR REPLACE FUNCTION agent.fn_reply_actions(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'agent', 'public'
AS $function$
DECLARE
  v_cid    bigint := NULLIF(p->>'customer_id', '')::bigint;
  v_batch  uuid   := NULLIF(p->>'batch_id', '')::uuid;
  v_links  jsonb  := '{}'::jsonb;
  v_photos jsonb  := '[]'::jsonb;
  v_shown  jsonb  := '[]'::jsonb;
  v_focus  bigint;
  v_saves  int    := 0;
  v_errors jsonb  := '[]'::jsonb;
  v_pid    bigint;
  x        jsonb;
BEGIN
  IF v_cid IS NULL THEN
    RETURN jsonb_build_object('error', 'no customer_id');
  END IF;

  -- [[save:...]] first: a link below moves the stage to post_link after it
  FOR x IN SELECT e FROM jsonb_array_elements(COALESCE(p->'saves', '[]'::jsonb)) e LOOP
    BEGIN
      PERFORM fn_update_profile(v_cid,
        NULLIF(x->>'stage', ''), NULLIF(x->>'category', ''),
        NULLIF(x->>'budget_min', '')::numeric, NULLIF(x->>'budget_max', '')::numeric,
        NULLIF(x->>'use_cases', ''), NULLIF(x->>'priorities', ''), NULLIF(x->>'asked', ''),
        NULLIF(x->>'fact_key', ''), NULLIF(x->>'fact_value', ''),
        NULLIF(x->>'rejected_id', '')::bigint);
      v_saves := v_saves + 1;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('save', x, 'error', SQLERRM));
    END;
  END LOOP;

  -- [[shown:ID]] (V7): its price was told in this reply; the first one is now in focus
  FOR x IN SELECT e FROM jsonb_array_elements(COALESCE(p->'shown', '[]'::jsonb)) e LOOP
    BEGIN
      v_pid := (x #>> '{}')::bigint;
      IF EXISTS (SELECT 1 FROM products WHERE id = v_pid) THEN
        INSERT INTO sent_artifacts (customer_id, product_id, artifact_type)
        VALUES (v_cid, v_pid, 'price')
        ON CONFLICT (customer_id, product_id, artifact_type)
        DO UPDATE SET times_sent = sent_artifacts.times_sent + 1, last_sent_at = now();
        v_shown := v_shown || to_jsonb(v_pid);
        v_focus := COALESCE(v_focus, v_pid);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('shown', x, 'error', SQLERRM));
    END;
  END LOOP;
  IF v_focus IS NOT NULL THEN
    UPDATE customers SET current_product_id = v_focus WHERE id = v_cid;
  END IF;

  -- [[photos:ID]]: queued with this turn's batch, sent right after the text
  FOR x IN SELECT e FROM jsonb_array_elements(COALESCE(p->'photos', '[]'::jsonb)) e LOOP
    BEGIN
      v_pid := (x->>'product_id')::bigint;
      v_photos := v_photos || jsonb_build_array(jsonb_build_object('product_id', v_pid,
        'result', fn_queue_images(v_cid, v_pid, COALESCE((x->>'force')::boolean, FALSE), 3, v_batch)));
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('photos', x, 'error', SQLERRM));
    END;
  END LOOP;

  -- [[link:ID]]: the model wrote the tag, so the link goes in (force)
  FOR x IN SELECT e FROM jsonb_array_elements(COALESCE(p->'links', '[]'::jsonb)) e LOOP
    BEGIN
      v_pid := (x #>> '{}')::bigint;
      v_links := v_links || jsonb_build_object(v_pid::text, fn_get_link(v_cid, v_pid, TRUE));
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('link', x, 'error', SQLERRM));
    END;
  END LOOP;

  RETURN jsonb_build_object('links', v_links, 'photos', v_photos, 'saves', v_saves)
      || CASE WHEN p ? 'shown' THEN jsonb_build_object('shown', v_shown) ELSE '{}'::jsonb END
      || CASE WHEN jsonb_array_length(v_errors) > 0 THEN jsonb_build_object('errors', v_errors) ELSE '{}'::jsonb END;
END $function$;
