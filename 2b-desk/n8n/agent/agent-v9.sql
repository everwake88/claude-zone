-- =====================================================================
-- Agent — V9 (Kaza)
-- Run once on the agent database (the one both agents' "Postgres account"
-- credential points at), BEFORE importing the V9 workflows. Needs V4 to V7's
-- SQL to have run already. It adds functions and replaces two; it changes no
-- data and is safe to run again. V8 keeps working after it.
--
--   fn_norm_text        lower case, Arabic letters normalised (أ إ آ → ا,
--                       ة → ه, ى → ي, no tashkeel or tatweel), Arabic digits
--                       → 0-9: "تلاجة" and "ثلاجه" are matched the same way.
--   fn_category_slugs   the kind of product the customer wants, in any words
--                       ("fridge", "refrigerator", "تلاجة", "TV", "شاشة"),
--                       to the matching category slugs, their sub-categories
--                       included. NULL when nothing matches.
--   fn_key_specs        a product's main specs from its spec sheet, in one
--                       short line: capacity, size, type, inverter, energy...
--                       For the products with no CPU (TVs, fridges, washing
--                       machines, air conditioners, phones...).
--   fn_find_products_v9 the find_products tool in one call, for a catalog of
--                       thousands of products of every kind:
--                         - the category in free text (above), so the model no
--                           longer calls list_categories first;
--                         - the words matched one by one (at least half must
--                           be in the name), ranked by how many match;
--                         - a product the customer named that is out of stock
--                           is still found, marked, so they hear it honestly;
--                         - sort = cheapest / priciest, exclude_ids for "other
--                           options", and how many match in all;
--                         - the main specs of an appliance, the warranty, and
--                           whether its price was already told;
--                         - it widens itself as in V6, and nothing at all →
--                           the cheapest of that kind, as before.
--   fn_price_card       (replaced) the product cards read with the chat each
--                       turn also give an appliance's main specs.
--   fn_social_resolve_post (replaced) a post that links to a product's page
--                       (kaza.com.eg or 2b.com.eg) is matched to that product
--                       by the link itself; before, only by the link's words.
--   products.search_norm, products.name_norm: the searched text normalised once
--                       when a product is saved, with trigram indexes.
--
-- V9.1 (WhatsApp: a reply to a message, photos):
--   media_outbox.wa_message_id  the WhatsApp id of each photo we send, so a
--                       customer who swipes a photo to reply to it is known
--                       to mean that photo's product.
--   fn_quoted_products  the products of the messages the customer replied to
--                       (a photo we sent, or a message of ours that names a
--                       product or gives its price); their cards are read first.
--   fn_find_products_v9, fn_price_card: "no photos" when none are stored, so
--                       the agent never promises photos it cannot send.
-- =====================================================================

CREATE OR REPLACE FUNCTION agent.fn_norm_text(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT btrim(regexp_replace(regexp_replace(
           translate(lower(COALESCE(p, '')),
                     'أإآٱىة٠١٢٣٤٥٦٧٨٩ـ',
                     'اااايه0123456789'),
           '[\u064B-\u0652]', '', 'g'),
         '\s+', ' ', 'g'));
$function$;

-- The searched text, normalised once when a product is saved (not on every
-- search): 15,000 products are searched in a few milliseconds. Adding the
-- columns rewrites the table once; the catalog sync needs no change.
ALTER TABLE agent.products
  ADD COLUMN IF NOT EXISTS search_norm text GENERATED ALWAYS AS (agent.fn_norm_text(
    COALESCE(search_text, '') || ' ' || COALESCE(name_en, '') || ' ' || COALESCE(name_ar, '') || ' '
    || COALESCE(brand, '') || ' ' || COALESCE(category_path, ''))) STORED;
ALTER TABLE agent.products
  ADD COLUMN IF NOT EXISTS name_norm text GENERATED ALWAYS AS (agent.fn_norm_text(name_en)) STORED;
CREATE INDEX IF NOT EXISTS idx_products_norm_trgm ON agent.products USING gin (search_norm gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_name_norm_trgm ON agent.products USING gin (name_norm gin_trgm_ops);

-- ---------------------------------------------------------------------
-- The kind of product → category slugs (with their sub-categories)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agent.fn_category_slugs(p_text text)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'agent', 'public'
AS $function$
DECLARE
  v_q     text := agent.fn_norm_text(p_text);
  v_pats  text[];
  v_acc   boolean;
  v_slugs text[];
BEGIN
  IF v_q = '' THEN
    RETURN NULL;
  END IF;
  v_acc := v_q ~ '(accessor|اكسسوار|charger|شاحن|cable|كابل|cover|جراب|case\M|mount|حامل|spare|قطع غيار|filter|فلتر)';

  -- what to look for in the category names: the words asked, plus the usual
  -- other names of that kind of product (the first rule that matches wins)
  v_pats := ARRAY[v_q] || ARRAY(SELECT w FROM regexp_split_to_table(v_q, '[^[:alnum:]]+') w WHERE length(w) >= 3)
            -- and each longer word without its plural or -y ending ("accessory" → "accessor")
            || ARRAY(SELECT regexp_replace(w, '(ies|es|s|y)$', '') FROM regexp_split_to_table(v_q, '[^[:alnum:]]+') w
                      WHERE length(w) >= 6 AND w ~ '(ies|es|s|y)$');
  v_pats := v_pats || CASE
    WHEN v_q ~ '(dish ?wash|غساله اطباق|غسالة اطباق|اطباق)'                     THEN ARRAY['dish', 'اطباق']
    WHEN v_q ~ '(gaming ?(laptop|notebook)|لابتوب جيمنج|لاب توب جيمنج)'          THEN ARRAY['gaming-laptop', 'gaming laptop', 'gaming notebook']
    WHEN v_q ~ '(laptop|notebook|لابتوب|لاب توب|نوت بوك)'                        THEN ARRAY['laptop', 'notebook', 'لابتوب', 'لاب توب']
    WHEN v_q ~ '(freezer|فريزر)'                                                  THEN ARRAY['freezer', 'فريزر']
    WHEN v_q ~ '(fridge|refrigerat|ثلاج|تلاج)'                                    THEN ARRAY['refrigerat', 'fridge', 'ثلاج', 'تلاج']
    WHEN v_q ~ '(dryer|مجفف|نشاف)'                                                THEN ARRAY['dryer', 'مجفف']
    WHEN v_q ~ '(washing|washer|غساله|غسالة|غسالات)'                              THEN ARRAY['washing', 'washer', 'غسال']
    WHEN v_q ~ '(air ?condition|\mac\M|split|تكييف|تكيف|مكيف)'                    THEN ARRAY['air-cond', 'air cond', 'conditioner', 'تكييف', 'تكيف', 'مكيف']
    WHEN v_q ~ '(microwave|ميكروويف|مايكرويف|ميكرويف)'                            THEN ARRAY['microwave', 'ميكرو']
    WHEN v_q ~ '(cooker|stove|\moven|\mgas\M|بوتاجاز|بوتجاز|فرن|افران)'          THEN ARRAY['cooker', 'stove', 'oven', 'بوتاجاز', 'فرن', 'افران']
    WHEN v_q ~ '(water ?heater|heater|سخان)'                                      THEN ARRAY['heater', 'سخان']
    WHEN v_q ~ '(vacuum|مكنس)'                                                    THEN ARRAY['vacuum', 'مكنس']
    WHEN v_q ~ '(\mtvs?\M|television|تلفزيون|تليفزيون|تلفاز|شاشه تلفزيون|smart screen)' THEN ARRAY['tv', 'televi', 'تلفزيون', 'تليفزيون']
    WHEN v_q ~ '(monitor|مونيتور|شاشه كمبيوتر|شاشة كمبيوتر)'                      THEN ARRAY['monitor', 'مونيتور']
    WHEN v_q ~ '(\mscreens?\M|شاشه|شاشات)'                                        THEN ARRAY['tv', 'televi', 'screen', 'شاش']
    WHEN v_q ~ '(tablet|ipad|تابلت|ايباد)'                                        THEN ARRAY['tablet', 'تابلت']
    WHEN v_q ~ '(headphone|earphone|earbud|airpod|headset|سماع|ايربود)'           THEN ARRAY['headphone', 'earphone', 'earbud', 'headset', 'audio', 'سماع']
    WHEN v_q ~ '(speaker|soundbar|sound bar|ساوند|سبيكر)'                         THEN ARRAY['speaker', 'soundbar', 'audio', 'سماع']
    WHEN v_q ~ '(smart ?watch|\mwatch|ساعه|ساعات)'                                THEN ARRAY['watch', 'ساع']
    WHEN v_q ~ '(smart ?phone|\mphones?\M|mobile|موبايل|موبيل|تليفون|فون|جوال)'   THEN ARRAY['mobile', 'phone', 'موبايل', 'موبيل']
    WHEN v_q ~ '(printer|طابع)'                                                   THEN ARRAY['printer', 'طابع']
    WHEN v_q ~ '(desktop|\mpc\M|all ?in ?one|كمبيوتر|بي سي)'                     THEN ARRAY['desktop', 'computer', 'all-in-one', 'كمبيوتر']
    WHEN v_q ~ '(console|playstation|\mps[45]\M|xbox|nintendo|بلايستيشن|بلاي ستيشن)' THEN ARRAY['console', 'playstation', 'gaming', 'بلايستيشن']
    WHEN v_q ~ '(camera|كاميرا)'                                                  THEN ARRAY['camera', 'كاميرا']
    WHEN v_q ~ '(\mfans?\M|مروح)'                                                 THEN ARRAY['fan', 'مروح']
    WHEN v_q ~ '(\miron|مكوا|مكواه)'                                              THEN ARRAY['iron', 'مكوا']
    WHEN v_q ~ '(blender|mixer|خلاط|عجان|كبه|مفرمه|food processor|محضر)'          THEN ARRAY['blender', 'mixer', 'food', 'kitchen', 'خلاط']
    WHEN v_q ~ '(kettle|غلايه|كاتل)'                                              THEN ARRAY['kettle', 'غلاي']
    WHEN v_q ~ '(coffee|قهوه)'                                                    THEN ARRAY['coffee', 'قهوه']
    WHEN v_q ~ '(fryer|قلايه)'                                                    THEN ARRAY['fryer', 'قلاي']
    WHEN v_q ~ '(hair|groom|shaver|شعر|حلاق|استشوار)'                             THEN ARRAY['hair', 'groom', 'shav', 'personal', 'شعر', 'عنايه']
    WHEN v_q ~ '(small appliance|kitchen|اجهزه صغيره|مطبخ)'                       THEN ARRAY['small', 'kitchen', 'مطبخ', 'صغير']
    WHEN v_q ~ '(home appliance|large appliance|اجهزه منزليه)'                    THEN ARRAY['appliance', 'منزلي']
    WHEN v_q ~ '(router|network|wifi|راوتر)'                                      THEN ARRAY['router', 'network', 'راوتر']
    WHEN v_q ~ '(storage|flash|hard ?disk|\mssd\M|هارد|فلاش)'                    THEN ARRAY['storage', 'flash', 'hard', 'ssd']
    WHEN v_q ~ '(accessor|اكسسوار)'                                               THEN ARRAY['accessor', 'اكسسوار']
    ELSE ARRAY[]::text[] END;

  -- each category scored by how well it matches: 3 = it is that word, 2 = it
  -- starts with it, 1 = it contains it. Accessories and spare parts only when
  -- that is what they asked for. Only the best scoring categories are kept.
  WITH RECURSIVE scored AS (
    SELECT c.slug,
           max(CASE
                 WHEN agent.fn_norm_text(c.slug) IN (pat, pat || 's', replace(pat, ' ', '-'), replace(pat, ' ', '-') || 's')
                   OR agent.fn_norm_text(c.name_en) IN (pat, pat || 's', pat || 'es')
                   OR agent.fn_norm_text(c.name_ar) = pat THEN 3
                 WHEN agent.fn_norm_text(c.slug) LIKE replace(pat, ' ', '-') || '%'
                   OR agent.fn_norm_text(c.name_en) LIKE pat || '%'
                   OR agent.fn_norm_text(c.name_ar) LIKE pat || '%' THEN 2
                 WHEN length(pat) >= 3 AND (
                      agent.fn_norm_text(c.slug) LIKE '%' || replace(pat, ' ', '-') || '%'
                   OR agent.fn_norm_text(c.name_en) LIKE '%' || pat || '%'
                   OR agent.fn_norm_text(c.name_ar) LIKE '%' || pat || '%') THEN 1
                 ELSE 0 END)
           - CASE WHEN NOT v_acc AND agent.fn_norm_text(concat_ws(' ', c.slug, c.name_en, c.name_ar))
                         ~ '(accessor|اكسسوار|spare|قطع غيار|parts|cover|جراب|mount|حامل|filter|فلتر)'
                  THEN 2 ELSE 0 END AS score
      FROM categories c
      CROSS JOIN unnest(v_pats) pat
     WHERE c.is_active IS NOT FALSE AND pat <> ''
     GROUP BY c.slug, c.name_en, c.name_ar
  ),
  best AS (SELECT max(score) AS b FROM scored WHERE score > 0),
  tree AS (
    SELECT s.slug, 0 AS depth FROM scored s JOIN best ON s.score = best.b
    UNION
    SELECT c.slug, t.depth + 1 FROM categories c JOIN tree t ON c.parent_slug = t.slug
     WHERE c.is_active IS NOT FALSE AND t.depth < 3
       -- "mobile" is not its chargers: sub-categories of accessories only when asked
       AND (v_acc OR agent.fn_norm_text(concat_ws(' ', c.slug, c.name_en, c.name_ar))
                     !~ '(accessor|اكسسوار|spare|قطع غيار|parts|cover|جراب|mount|حامل|filter|فلتر)')
  )
  SELECT array_agg(DISTINCT slug) INTO v_slugs FROM tree;
  RETURN v_slugs;  -- NULL when nothing matched
END $function$;

-- ---------------------------------------------------------------------
-- A product's main specs, from its spec sheet, in one short line
-- (the sheet can be {"key": value}, {"group": {"key": value}} or
--  [{"label": "key", "value": value}])
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agent.fn_key_specs(p_specs jsonb, p_max integer DEFAULT 6)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  WITH flat AS (
    -- {"key": value}
    SELECT e.key AS k, e.value AS v, 1 AS lvl
      FROM jsonb_each(CASE WHEN jsonb_typeof(p_specs) = 'object' THEN p_specs ELSE '{}'::jsonb END) e
    UNION ALL
    -- {"group": {"key": value}}
    SELECT i.key, i.value, 2
      FROM jsonb_each(CASE WHEN jsonb_typeof(p_specs) = 'object' THEN p_specs ELSE '{}'::jsonb END) e
      CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(e.value) = 'object' THEN e.value ELSE '{}'::jsonb END) i
    UNION ALL
    -- [{"label": "key", "value": value}]
    SELECT COALESCE(a->>'label', a->>'name', a->>'key', a->>'attribute', a->>'title', a->>'code'),
           COALESCE(a->'value', a->'val', a->'text', a->'values'), 1
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_specs) = 'array' THEN p_specs ELSE '[]'::jsonb END) a
     WHERE jsonb_typeof(a) = 'object'
  ),
  vals AS (
    SELECT btrim(k) AS k,
           btrim(regexp_replace(CASE jsonb_typeof(v)
                                  WHEN 'array' THEN (SELECT string_agg(x #>> '{}', ', ') FROM jsonb_array_elements(v) x
                                                      WHERE jsonb_typeof(x) IN ('string', 'number', 'boolean'))
                                  ELSE v #>> '{}' END, '\s+', ' ', 'g')) AS v,
           lvl
      FROM flat
     WHERE v IS NOT NULL AND jsonb_typeof(v) IN ('string', 'number', 'boolean', 'array')
  ),
  picked AS (
    SELECT k, CASE WHEN length(v) > 40 THEN left(v, 39) || '…' ELSE v END AS v,
           CASE WHEN lower(k) ~ '(capacity|size|liter|litre|feet|\mft\M|cubic|\mkg\M|weight capacity|load|inch|resolution|refresh|panel|display|screen|smart|technology|inverter|energy|class|horse|\mhp\M|cool|heat|frost|door|program|cycle|spin|rpm|speed|power|watt|burner|grill|install|camera|battery|mah|storage|\mram\M|memory|processor|chip|sim|5g|wifi|type)'
                  OR k ~ '(سعه|سعة|مقاس|حجم|لتر|قدم|كيلو|بوصه|بوصة|دقه|دقة|نوع|تقنيه|تقنية|انفرتر|طاقه|طاقة|حصان|تبريد|تدفئه|تدفئة|فريزر|ابواب|أبواب|برامج|سرعه|سرعة|قدره|قدرة|وات|شعله|شعلة|كاميرا|بطاريه|بطارية|ذاكره|ذاكرة|معالج)'
                THEN 0 ELSE 1 END AS pri,
           lvl
      FROM vals
     WHERE k IS NOT NULL AND k <> '' AND v IS NOT NULL AND v <> ''
       AND v !~* '^(n/?a|na|null|none|undefined|-+|—|\.|0)$'
       AND lower(k) !~ '(sku|barcode|\mean\M|\mupc\M|\mmodel|brand|manufacturer|\mname\M|title|description|warranty|guarantee|price|\murl|link|image|photo|country|origin|box|package|weight of)'
       AND k !~ '(الضمان|ضمان|الوصف|السعر|الماركه|الماركة|موديل|الموديل|بلد)'
  )
  SELECT NULLIF(string_agg(k || ': ' || v, '; ' ORDER BY rn), '')
    FROM (SELECT k, v, row_number() OVER (ORDER BY pri, lvl, k) AS rn
            FROM (SELECT DISTINCT ON (lower(k)) k, v, pri, lvl FROM picked ORDER BY lower(k), pri, lvl) d) r
   WHERE rn <= GREATEST(p_max, 1);
$function$;

-- ---------------------------------------------------------------------
-- find_products (V9)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agent.fn_find_products_v9(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'agent', 'public'
AS $function$
DECLARE
  v_cid    bigint  := NULLIF(btrim(COALESCE(p->>'customer_id', '')), '')::bigint;
  v_kw     text    := NULLIF(btrim(COALESCE(p->>'keywords', '')), '');
  v_cat    text    := NULLIF(btrim(COALESCE(p->>'category', '')), '');
  v_use    text    := lower(NULLIF(btrim(COALESCE(p->>'use_case', '')), ''));
  v_min    numeric := NULLIF(regexp_replace(COALESCE(p->>'budget_min', ''), '[^0-9.]', '', 'g'), '')::numeric;
  v_max    numeric := NULLIF(regexp_replace(COALESCE(p->>'budget_max', ''), '[^0-9.]', '', 'g'), '')::numeric;
  v_brand  text    := NULLIF(btrim(COALESCE(p->>'brand', '')), '');
  v_ram    int     := NULLIF(regexp_replace(COALESCE(p->>'min_ram_gb', ''), '[^0-9]', '', 'g'), '')::int;
  v_gpu    boolean := CASE lower(btrim(COALESCE(p->>'needs_gpu', '')))
                        WHEN 'true' THEN TRUE WHEN 'yes' THEN TRUE WHEN 'false' THEN FALSE WHEN 'no' THEN FALSE END;
  v_sort   text    := lower(btrim(COALESCE(p->>'sort', '')));
  v_ex     bigint[] := ARRAY(SELECT x::bigint FROM regexp_split_to_table(COALESCE(p->>'exclude_ids', ''), '[^0-9]+') x WHERE x <> '');
  v_slugs  text[];
  v_catpat text;
  v_words  text[];
  v_kwn    text;
  v_long   text;
  v_n      int;
  v_need   int;
  v_stretch numeric;
  v_hi     numeric;
  v_lo     numeric;
  v_items  jsonb;
  v_more   jsonb;
  v_total  int;
  v_ids    bigint[];
  v_cats   text;
BEGIN
  -- the kind of product: category slugs, or else words to find in the category path
  IF v_cat IS NOT NULL THEN
    v_slugs := agent.fn_category_slugs(v_cat);
    IF v_slugs IS NULL THEN
      v_catpat := agent.fn_norm_text(v_cat);
    END IF;
  END IF;

  -- the words: each one counts; at least half must be in the product
  IF v_kw IS NOT NULL THEN
    v_words := ARRAY(SELECT DISTINCT w FROM regexp_split_to_table(agent.fn_norm_text(v_kw), '[^[:alnum:].+]+') w
                      WHERE length(w) >= 2);
    v_n := COALESCE(array_length(v_words, 1), 0);
    IF v_n = 0 THEN v_kw := NULL; END IF;
    v_kwn := agent.fn_norm_text(v_kw);
    -- the words of 3 letters or more, as one pattern the trigram index can use:
    -- a product must have one of them (or a name close to the words) to be read
    v_long := (SELECT string_agg(regexp_replace(w, '([.+])', '\\\1', 'g'), '|') FROM unnest(v_words) w WHERE length(w) >= 3);
  END IF;
  v_need := GREATEST(1, ceil(COALESCE(v_n, 0) / 2.0)::int);

  -- a smart upgrade: up to 15% above the budget, 5,000 EGP at most
  v_stretch := CASE WHEN v_max IS NULL THEN 0 ELSE LEAST(5000, GREATEST(300, round(v_max * 0.15))) END;
  v_hi := v_max + v_stretch;
  v_lo := v_min * 0.80;

  WITH base AS (
    SELECT p.*, p.search_norm AS hay
      FROM products p
     WHERE p.is_active
       AND (v_slugs IS NULL OR p.category_slug = ANY (v_slugs))
       AND (v_catpat IS NULL OR p.search_norm LIKE '%' || v_catpat || '%')
       AND (v_brand IS NULL OR lower(p.brand) = lower(v_brand))
       AND (v_ram IS NULL OR p.ram_gb >= v_ram)
       AND (v_gpu IS NULL OR v_gpu = FALSE OR p.gpu_tier > 0)
       AND (v_hi IS NULL OR p.price_effective <= v_hi)
       AND (v_lo IS NULL OR p.price_effective >= v_lo)
       AND NOT (p.id = ANY (v_ex))
       AND (v_long IS NULL OR p.search_norm ~ v_long OR p.name_norm % v_kwn)
  ),
  hit AS (
    SELECT b.*,
           CASE WHEN v_kw IS NULL THEN 0
                ELSE (SELECT count(*) FROM unnest(v_words) w WHERE b.hay LIKE '%' || w || '%') END::int AS hits,
           CASE WHEN v_kw IS NULL THEN 0 ELSE similarity(b.name_norm, v_kwn) END AS sim
      FROM base b
  ),
  ok AS (
    SELECT h.*,
      ( CASE WHEN v_kw IS NULL THEN 0
             ELSE 45.0 * h.hits / v_n + 25 * h.sim
                  + CASE WHEN h.hay LIKE '%' || v_kwn || '%' THEN 15 ELSE 0 END END
      + CASE v_use
          WHEN 'gaming'   THEN COALESCE(h.score_gaming, 0)
          WHEN 'render'   THEN COALESCE(h.score_render, 0)
          WHEN 'montage'  THEN COALESCE(h.score_montage, 0)
          WHEN 'design'   THEN COALESCE(h.score_design, 0)
          WHEN 'coding'   THEN COALESCE(h.score_coding, 0)
          WHEN 'office'   THEN COALESCE(h.score_office, 0)
          WHEN 'portable' THEN COALESCE(h.score_portable, 0)
          ELSE COALESCE(h.score_value, 0) * 0.3 END
      + CASE WHEN h.in_stock THEN 12 ELSE -40 END
      + CASE WHEN v_max IS NULL THEN 0
             WHEN h.price_effective <= v_max THEN 10
             ELSE -8 * ((h.price_effective - v_max) / GREATEST(v_stretch, 1)) END
      + CASE WHEN v_min IS NULL OR v_max IS NULL THEN 0
             WHEN h.price_effective BETWEEN v_min AND v_max THEN 25
             WHEN h.price_effective < v_min THEN -20 * ((v_min - h.price_effective) / GREATEST(v_min, 1))
             ELSE 0 END
      + COALESCE(h.discount_pct, 0) * 0.25
      + LEAST(COALESCE(h.review_count, 0), 50) * 0.05 + COALESCE(h.rating, 0)
      ) AS rank
      FROM hit h
     WHERE (v_kw IS NULL OR h.hits >= v_need OR h.sim > 0.35)
       -- out of stock only when they named it (every word matches)
       AND (h.in_stock OR (v_kw IS NOT NULL AND h.hits = v_n))
  ),
  counted AS (
    SELECT o.*, count(*) FILTER (WHERE o.in_stock) OVER () AS n_all,
           row_number() OVER (PARTITION BY o.in_stock ORDER BY o.rank DESC) AS nth_in_stock_group
      FROM ok o
  ),
  top AS (
    SELECT * FROM counted
     WHERE in_stock OR nth_in_stock_group <= 2
     ORDER BY CASE WHEN v_sort = 'cheapest' AND in_stock THEN price_effective END ASC NULLS LAST,
              CASE WHEN v_sort IN ('priciest', 'dearest', 'highest') AND in_stock THEN price_effective END DESC NULLS LAST,
              rank DESC, price_effective DESC
     LIMIT 5
  )
  SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'id', t.id, 'name', t.name_en, 'brand', t.brand, 'category', t.category_slug,
           'price', t.price_effective, 'price_before', t.price_regular, 'discount_pct', t.discount_pct,
           'in_stock', t.in_stock,
           'cpu_family', t.cpu_family, 'cpu_model', t.cpu_model, 'ram_gb', t.ram_gb,
           'storage_gb', t.storage_gb, 'storage_type', t.storage_type,
           'gpu_model', t.gpu_model, 'gpu_vram_gb', t.gpu_vram_gb,
           'screen_size_in', t.screen_size_in, 'screen_res', t.screen_res, 'screen_hz', t.screen_hz, 'screen_panel', t.screen_panel,
           'os_name', t.os_name, 'color', t.color,
           'key_specs', CASE WHEN NULLIF(t.cpu_model, '') IS NULL THEN agent.fn_key_specs(t.specs, 6) END,
           'warranty', NULLIF(left(btrim(COALESCE(t.warranty, '')), 60), ''),
           'no_photos', CASE WHEN NOT EXISTS (SELECT 1 FROM product_images pi
                                               WHERE pi.product_id = t.id AND pi.download_ok) THEN TRUE END,
           'above_budget', CASE WHEN v_max IS NOT NULL AND t.price_effective > v_max THEN TRUE END,
           'overshoot_egp', CASE WHEN v_max IS NOT NULL AND t.price_effective > v_max THEN round(t.price_effective - v_max) END,
           'price_told', CASE WHEN v_cid IS NOT NULL AND EXISTS (
                                SELECT 1 FROM sent_artifacts s WHERE s.customer_id = v_cid AND s.product_id = t.id
                                   AND s.artifact_type = 'price') THEN TRUE END
         )) ORDER BY
           CASE WHEN v_sort = 'cheapest' AND t.in_stock THEN t.price_effective END ASC NULLS LAST,
           CASE WHEN v_sort IN ('priciest', 'dearest', 'highest') AND t.in_stock THEN t.price_effective END DESC NULLS LAST,
           t.rank DESC, t.price_effective DESC), '[]'::jsonb),
         COALESCE(max(t.n_all), 0)
    INTO v_items, v_total
    FROM top t;

  -- 1. too few match the words: add close ones without them (same kind, budget)
  IF jsonb_array_length(v_items) < 3 AND v_kw IS NOT NULL
     AND (v_slugs IS NOT NULL OR v_catpat IS NOT NULL OR v_max IS NOT NULL OR v_min IS NOT NULL OR v_brand IS NOT NULL) THEN
    v_ids := v_ex || ARRAY(SELECT (e->>'id')::bigint FROM jsonb_array_elements(v_items) e);
    v_more := agent.fn_find_products_v9(p - 'keywords' || jsonb_build_object('exclude_ids', array_to_string(v_ids, ',')));
    v_items := v_items || COALESCE((SELECT jsonb_agg(e || jsonb_build_object('widened', 'does not match "' || v_kw || '"'))
                                      FROM (SELECT e FROM jsonb_array_elements(COALESCE(v_more->'items', '[]'::jsonb)) e
                                             LIMIT 5 - jsonb_array_length(v_items)) x), '[]'::jsonb);
  END IF;

  -- 2. still nothing and a brand was asked for: the closest from other brands
  IF jsonb_array_length(v_items) = 0 AND v_brand IS NOT NULL
     AND (v_slugs IS NOT NULL OR v_catpat IS NOT NULL OR v_max IS NOT NULL OR v_min IS NOT NULL) THEN
    v_more := agent.fn_find_products_v9(p - 'brand' - 'keywords');
    v_items := COALESCE((SELECT jsonb_agg(e || jsonb_build_object('widened',
                 CASE WHEN v_kw IS NULL THEN 'not ' || v_brand ELSE 'not ' || v_brand || ', does not match "' || v_kw || '"' END))
                 FROM jsonb_array_elements(COALESCE(v_more->'items', '[]'::jsonb)) e), '[]'::jsonb);
  END IF;

  IF jsonb_array_length(v_items) > 0 THEN
    SELECT string_agg(DISTINCT COALESCE(NULLIF(c.name_en, ''), c.slug), ', ') INTO v_cats
      FROM categories c WHERE c.slug = ANY (COALESCE(v_slugs, '{}'::text[]));
    RETURN jsonb_strip_nulls(jsonb_build_object('total', v_total, 'kind', left(v_cats, 200), 'items', v_items));
  END IF;

  -- 3. nothing of this kind in this budget: the cheapest of this kind
  IF v_max IS NOT NULL OR v_min IS NOT NULL THEN
    v_more := agent.fn_find_products_v9(p - 'budget_max' - 'budget_min' - 'keywords' - 'brand' || jsonb_build_object('sort', 'cheapest'));
    IF jsonb_array_length(COALESCE(v_more->'items', '[]'::jsonb)) > 0 THEN
      RETURN jsonb_build_object(
        'nothing_in_budget', TRUE,
        'instruction', 'NOTHING exists at this budget. Tell the customer plainly and honestly that you have nothing at that price, then present the cheapest thing you DO have, with its real price, as the honest starting point. Never pretend it is close to their budget.',
        'cheapest_available', (SELECT jsonb_agg(e) FROM (SELECT e FROM jsonb_array_elements(v_more->'items') e LIMIT 3) x));
    END IF;
  END IF;

  -- 4. nothing at all: say so, with the kinds of product there are
  --    ("Home Appliances: Refrigerators, Washing Machines; TVs; ...")
  RETURN jsonb_build_object(
    'nothing_found', TRUE,
    'kinds_we_sell', (
      WITH stocked AS (
        SELECT DISTINCT x.category_slug AS slug FROM products x WHERE x.is_active AND x.in_stock
      ),
      top AS (
        SELECT c.slug, COALESCE(NULLIF(c.name_en, ''), c.slug) AS name, c.sort_order
          FROM categories c
         WHERE c.is_active IS NOT FALSE
           AND (NULLIF(c.parent_slug, '') IS NULL OR NOT EXISTS (SELECT 1 FROM categories pc WHERE pc.slug = c.parent_slug))
      )
      SELECT left(string_agg(t.name || COALESCE(': ' || kids.names, ''), '; ' ORDER BY t.sort_order, t.slug), 1500)
        FROM top t
        LEFT JOIN LATERAL (
          SELECT string_agg(COALESCE(NULLIF(k.name_en, ''), k.slug), ', ' ORDER BY k.sort_order, k.slug) AS names,
                 bool_or(k.slug IN (SELECT slug FROM stocked)) AS any_stock
            FROM categories k
           WHERE k.parent_slug = t.slug AND k.is_active IS NOT FALSE
             AND (k.slug IN (SELECT slug FROM stocked)
                  OR EXISTS (SELECT 1 FROM categories g WHERE g.parent_slug = k.slug AND g.slug IN (SELECT slug FROM stocked)))
        ) kids ON TRUE
       WHERE t.slug IN (SELECT slug FROM stocked) OR kids.names IS NOT NULL));
END $function$;

-- ---------------------------------------------------------------------
-- fn_price_card (V7) + an appliance's main specs, and "no photos" (V9.1)
-- ---------------------------------------------------------------------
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
    CASE WHEN NULLIF(p.cpu_model, '') IS NULL THEN agent.fn_key_specs(p.specs, 6) END,
    CASE WHEN p.in_stock THEN concat_ws(' ', 'in stock', NULLIF(p.stock_label, '')) ELSE 'OUT OF STOCK' END,
    'warranty: ' || NULLIF(left(btrim(p.warranty), 80), ''),
    CASE WHEN NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = p.id AND pi.download_ok)
         THEN 'no photos' END,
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

-- ---------------------------------------------------------------------
-- fn_social_resolve_post: as before; a link to kaza.com.eg in the post is
-- matched like a 2b.com.eg one (the only change)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agent.fn_social_resolve_post(p_platform text, p_post_id text, p_ad_id text, p_ad_title text, p_caption text, p_permalink text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_existing agent.social_posts%ROWTYPE;
  v_text  text;
  v_url   text;
  v_hit   jsonb;
  v_slug  text;
  v_kw    text;
  v_words text[];
  v_res   jsonb;
  v_first jsonb;
  v_pid   bigint;
  v_pname text;
  v_how   text := 'none';
  v_conf  numeric := 0;
BEGIN
  SELECT * INTO v_existing
    FROM agent.social_posts
   WHERE platform = p_platform AND post_id = p_post_id;

  IF FOUND AND (v_existing.locked OR v_existing.product_id IS NOT NULL) THEN
    RETURN to_jsonb(v_existing);
  END IF;

  v_text := concat_ws(' ', COALESCE(p_caption,''), COALESCE(p_ad_title,''), COALESCE(p_permalink,''));
  v_url  := (regexp_match(v_text, '(https?://[^[:space:]]*(?:2b|kaza)\.com\.eg/[^[:space:]")]+)'))[1];  -- V9: kaza.com.eg too

  -- (a0) V9: the link is a product's own page (its url_ar, url_en or url_key)
  IF v_url IS NOT NULL THEN
    SELECT p.id, p.name_en INTO v_pid, v_pname
      FROM agent.products p
     WHERE p.is_active
       AND (lower(rtrim(split_part(p.url_ar, '?', 1), '/')) = lower(rtrim(split_part(v_url, '?', 1), '/'))
            OR lower(rtrim(split_part(p.url_en, '?', 1), '/')) = lower(rtrim(split_part(v_url, '?', 1), '/'))
            OR (length(p.url_key) >= 3 AND lower(p.url_key) = agent.fn_social_url_slug(v_url)))
     ORDER BY p.in_stock DESC, p.id
     LIMIT 1;
    IF v_pid IS NOT NULL THEN
      v_how  := 'url_exact';
      v_conf := 1.0;
    END IF;
  END IF;

  -- (a) EXACT: the link in the post is a link we already store on a product
  IF v_pid IS NULL AND v_url IS NOT NULL THEN
    BEGIN
      v_hit := agent.fn_social_product_by_url(v_url);
      IF (v_hit->>'found')::boolean THEN
        v_pid   := (v_hit->>'product_id')::bigint;
        v_pname := v_hit->>'product_name';
        v_how   := 'url_exact';
        v_conf  := 1.0;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'url match failed: %', SQLERRM;
    END;
  END IF;

  -- (b) the link's slug as search keywords
  IF v_pid IS NULL AND v_url IS NOT NULL THEN
    v_slug := replace(replace(COALESCE(agent.fn_social_url_slug(v_url),''), '-', ' '), '_', ' ');
    IF length(trim(v_slug)) > 2 THEN
      v_kw   := trim(v_slug);
      v_how  := 'link';
      v_conf := 0.9;
    END IF;
  END IF;

  -- (c) the caption as search keywords
  IF v_pid IS NULL AND v_kw IS NULL THEN
    v_kw := regexp_replace(COALESCE(p_caption,'') || ' ' || COALESCE(p_ad_title,''),
                           'https?://[^[:space:]]+', ' ', 'g');
    v_kw := regexp_replace(v_kw, '#[^[:space:]]+', ' ', 'g');
    v_kw := regexp_replace(v_kw, '[^[:alnum:][:space:].+-]', ' ', 'g');
    v_words := regexp_split_to_array(trim(v_kw), '[[:space:]]+');
    IF v_words IS NOT NULL AND array_length(v_words,1) > 0 THEN
      v_kw   := array_to_string(v_words[1:16], ' ');
      v_how  := 'caption';
      v_conf := 0.5;
    ELSE
      v_kw := NULL;
    END IF;
  END IF;

  IF v_pid IS NULL AND v_kw IS NOT NULL AND length(v_kw) > 2 THEN
    BEGIN
      v_res := agent.fn_search_products(
                 v_kw, NULL, NULL, NULL, 0,
                 NULL, NULL, NULL, TRUE, '{}'::bigint[], 3, NULL);
      IF jsonb_typeof(v_res) = 'array' AND jsonb_array_length(v_res) > 0 THEN
        v_first := v_res -> 0;
        v_pid   := NULLIF(COALESCE(v_first->>'id', v_first->>'product_id', ''), '')::bigint;
        v_pname := COALESCE(v_first->>'name', v_first->>'product_name', v_first->>'title');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'keyword search failed: %', SQLERRM;
    END;
  END IF;

  IF v_pid IS NULL THEN
    v_how := 'none'; v_conf := 0;
  END IF;

  INSERT INTO agent.social_posts AS sp
        (platform, post_id, ad_id, ad_title, product_id, product_name,
         resolved_by, confidence, caption, permalink, updated_at)
  VALUES (p_platform, p_post_id, p_ad_id, p_ad_title, v_pid, v_pname,
          v_how, v_conf, left(COALESCE(p_caption,''), 4000), p_permalink, now())
  ON CONFLICT (platform, post_id) DO UPDATE
     SET ad_id        = COALESCE(EXCLUDED.ad_id, sp.ad_id),
         ad_title     = COALESCE(EXCLUDED.ad_title, sp.ad_title),
         product_id   = COALESCE(EXCLUDED.product_id, sp.product_id),
         product_name = COALESCE(EXCLUDED.product_name, sp.product_name),
         resolved_by  = CASE WHEN EXCLUDED.product_id IS NOT NULL
                             THEN EXCLUDED.resolved_by ELSE sp.resolved_by END,
         confidence   = GREATEST(EXCLUDED.confidence, sp.confidence),
         caption      = COALESCE(NULLIF(EXCLUDED.caption,''), sp.caption),
         permalink    = COALESCE(EXCLUDED.permalink, sp.permalink),
         updated_at   = now()
   WHERE NOT sp.locked
  RETURNING * INTO v_existing;

  IF v_existing.id IS NULL THEN
    SELECT * INTO v_existing FROM agent.social_posts
      WHERE platform = p_platform AND post_id = p_post_id;
  END IF;

  RETURN to_jsonb(v_existing);
END $function$;

-- ---------------------------------------------------------------------
-- V9.1: a reply to a message (WhatsApp)
-- ---------------------------------------------------------------------
-- The WhatsApp id of each photo we send (Postgres: Mark Media Sent keeps it).
ALTER TABLE agent.media_outbox ADD COLUMN IF NOT EXISTS wa_message_id text;
CREATE INDEX IF NOT EXISTS idx_outbox_waid ON agent.media_outbox (customer_id, wa_message_id)
  WHERE wa_message_id IS NOT NULL;

-- The products of the messages the customer swiped to reply to, from this turn's
-- text: each [[2BQUOTE:<id>:<ours|theirs|unknown>:<kind>:<its text>]] (Code: Normalize
-- Inbound). n is the quote's place in the text (1 = first). how:
--   photo        a photo we sent, found by its WhatsApp id;
--   named        a message of ours (or a caption) that names it or gives its price,
--                among the products talked about with this customer;
--   caption      a photo's caption that is a product's name;
--   last_photos  a photo we can't place otherwise: the last product whose photos
--                we sent them (a guess, said as one).
-- Their own messages name no product of ours and are skipped.
CREATE OR REPLACE FUNCTION agent.fn_quoted_products(p_customer_id bigint, p_text text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'agent', 'public'
AS $function$
DECLARE
  v_out   jsonb := '[]'::jsonb;
  v_n     int := 0;
  v_pid   bigint;
  v_how   text;
  v_snip  text;
  v_dig   text;
  v_found boolean;
  m       text[];
  r       record;
BEGIN
  IF p_customer_id IS NULL OR p_text IS NULL OR strpos(p_text, '[[2BQUOTE:') = 0 THEN
    RETURN v_out;
  END IF;
  FOR m IN SELECT regexp_matches(p_text, '\[\[2BQUOTE:([A-Za-z0-9_-]*):(ours|theirs|unknown):([a-z]+):([^\]]*)\]\]', 'g') LOOP
    v_n := v_n + 1;
    v_pid := NULL;
    v_how := NULL;
    v_found := FALSE;

    -- 1. a photo we sent, by its WhatsApp id
    IF m[1] <> '' THEN
      SELECT mo.product_id INTO v_pid FROM media_outbox mo
       WHERE mo.customer_id = p_customer_id AND mo.wa_message_id = m[1]
       ORDER BY mo.id DESC LIMIT 1;
      IF v_pid IS NOT NULL THEN v_how := 'photo'; END IF;
    END IF;
    CONTINUE WHEN v_pid IS NULL AND m[2] = 'theirs';

    -- 2. the products its text names or gives the price of, among those talked about
    IF v_pid IS NULL THEN
      v_snip := fn_norm_text(m[4]);
      -- "19,000" / "19٬000" / "19 000" → "19000"
      v_dig := regexp_replace(v_snip, '(\d)[,٬'' ](?=\d{3}(\D|$))', '\1', 'g');
      IF length(v_snip) >= 3 THEN
        FOR r IN
          WITH talked AS (
            SELECT s.product_id, max(s.last_sent_at) AS last_at
              FROM sent_artifacts s
             WHERE s.customer_id = p_customer_id
             GROUP BY s.product_id
          ),
          scored AS (
            SELECT p.id, t.last_at, NULLIF(strpos(v_snip, p.name_norm), 0) AS pos,
                   CASE WHEN length(p.name_norm) >= 4 AND strpos(v_snip, p.name_norm) > 0 THEN 1.0
                        ELSE word_similarity(p.name_norm, v_snip) END
                   + CASE WHEN p.price_effective >= 100
                           AND v_dig ~ ('(^|[^0-9])' || round(p.price_effective)::text || '([^0-9]|$)') THEN 0.5 ELSE 0 END AS sc
              FROM talked t JOIN products p ON p.id = t.product_id
          )
          SELECT s.id FROM scored s
           WHERE s.sc >= 0.5 AND s.sc >= (SELECT max(x.sc) FROM scored x) - 0.15
           ORDER BY s.sc DESC, s.pos NULLS LAST, s.last_at DESC
           LIMIT 3
        LOOP
          v_out := v_out || jsonb_build_array(jsonb_build_object('n', v_n, 'product_id', r.id, 'how', 'named'));
          v_found := TRUE;
        END LOOP;
        CONTINUE WHEN v_found;
        -- 3. a photo whose caption is a product's name (the first photo of each product)
        IF m[3] = 'image' THEN
          SELECT p.id INTO v_pid FROM products p WHERE p.name_norm = v_snip ORDER BY p.in_stock DESC, p.id LIMIT 1;
          IF v_pid IS NOT NULL THEN v_how := 'caption'; END IF;
        END IF;
      END IF;
    END IF;

    -- 4. a photo of ours with nothing else to go on: the last product whose photos they got
    IF v_pid IS NULL AND m[3] = 'image' THEN
      SELECT mo.product_id INTO v_pid FROM media_outbox mo
       WHERE mo.customer_id = p_customer_id AND mo.status = 'sent'
       ORDER BY mo.sent_at DESC NULLS LAST, mo.id DESC LIMIT 1;
      IF v_pid IS NOT NULL THEN v_how := 'last_photos'; END IF;
    END IF;

    IF v_pid IS NOT NULL THEN
      v_out := v_out || jsonb_build_array(jsonb_build_object('n', v_n, 'product_id', v_pid, 'how', v_how));
    END IF;
  END LOOP;

  -- with each product's name, for the line the agent reads
  RETURN COALESCE((
    SELECT jsonb_agg(e || jsonb_build_object('name', p.name_en) ORDER BY o)
      FROM jsonb_array_elements(v_out) WITH ORDINALITY AS q(e, o)
      JOIN products p ON p.id = (e->>'product_id')::bigint), '[]'::jsonb);
END $function$;
