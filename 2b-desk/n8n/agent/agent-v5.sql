-- =====================================================================
-- 2B agent — V5
-- Run once on the agent database (the one both agents' "Postgres account"
-- credential points at), BEFORE importing the V5 workflows. Needs V4's
-- agent-v4.sql to have run already. It only adds two functions; it changes
-- no data and is safe to run again.
--
--   fn_product_card    the product in focus in one line (main specs, stock,
--                      warranty, what was already shared), read with the chat
--                      each turn, so a follow-up question about that product
--                      needs no product_details call. Read only.
--   fn_reply_actions   does what the reply's hidden tags ask, in one call:
--                      [[save:...]] → fn_update_profile, [[photos:ID]] →
--                      fn_queue_images, [[link:ID]] → fn_get_link (its link
--                      replaces the tag). A tag that fails is skipped; the
--                      others still happen.
-- =====================================================================

CREATE OR REPLACE FUNCTION agent.fn_product_card(p_customer_id bigint, p_product_id bigint)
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
    CASE WHEN sh.types @> ARRAY['price']
         THEN 'price already told: ' || to_char(round(p.price_effective), 'FM999,999,990') || ' ' || COALESCE(NULLIF(p.currency, ''), 'EGP')
              || ' (do not repeat it unless they ask)'
         ELSE 'price not told yet: call product_details before you say it' END,
    'already shared: ' || COALESCE(array_to_string(sh.types, ', '), 'nothing')
  )
  FROM products p
  LEFT JOIN LATERAL (
    SELECT array_agg(s.artifact_type ORDER BY s.artifact_type) AS types
      FROM sent_artifacts s
     WHERE s.customer_id = p_customer_id AND s.product_id = p.id
  ) sh ON TRUE
  WHERE p.id = p_product_id;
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
      || CASE WHEN jsonb_array_length(v_errors) > 0 THEN jsonb_build_object('errors', v_errors) ELSE '{}'::jsonb END;
END $function$;
