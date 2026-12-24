-- The network (020): the restaurant's page and the directory, carts from AI assistants, delivery and pickup
-- checkout, cash confirmed on WhatsApp — and orders, stock and statuses with a cashier system
do $$
declare
  t    uuid := (select id from everwake.tenants where slug = 'nile_grill');
  zam  uuid := (select id from everwake.branches where code = 'zamalek' and tenant_id = (select id from everwake.tenants where slug = 'nile_grill'));
  k    text;                      -- the kofta's code
  it   uuid;
  z    everwake.delivery_zones%rowtype;
  b2   uuid;
  code text;
  r    jsonb; m jsonb; j jsonb; cart jsonb; ask jsonb;
  c    everwake.qr_checkouts%rowtype;
  o    everwake.orders%rowtype;
  tok  text;
  pc   uuid;
  n    int;
  base jsonb := jsonb_build_object('instance', 'nilegrill', 'token', 'demo-token');
  was  jsonb := (select settings from everwake.tenants where slug = 'nile_grill');
  st   text := (select status from everwake.tenants where slug = 'nile_grill');
begin
  update everwake.branches set hours = '{}'::jsonb, busy_until = null, accepting_orders = true, delivery_enabled = true, pickup_enabled = true where tenant_id = t;
  select x.code, x.id into k, it from everwake.menu_items x where x.tenant_id = t and x.name_ar = 'كفتة مشوية';
  update everwake.tenants set status = 'live' where id = t;

  -- off until the restaurant switches it on; on its own page, not in the directory; each place by its own switch
  assert not (everwake.network_restaurant('nile_grill') ->> 'ok')::boolean, 'off by default';
  assert (everwake.network_search('{}') ->> 'total')::int = 0;
  update everwake.tenants set settings = settings || '{"network": {"on": true, "cuisines": ["مشويات", "grill"], "about_en": "Charcoal grill"}}' where id = t;
  assert (everwake.network_restaurant('nile_grill') ->> 'ok')::boolean;
  assert (everwake.network_search('{}') ->> 'total')::int = 0, 'its page, not the directory';
  assert not (everwake.network_restaurant('nile_grill', 'assistants') ->> 'ok')::boolean, 'nor the assistants';
  assert not (everwake.web_cart_create(jsonb_build_object('slug', 'nile_grill', 'branch', 'zamalek', 'lines', '[{"code":"M001"}]'::jsonb)) ->> 'ok')::boolean;
  update everwake.tenants set settings = jsonb_set(settings, '{network}', settings -> 'network' || '{"listed": true, "assistants": true}') where id = t;
  update everwake.tenants set status = 'onboarding' where id = t;
  assert (everwake.network_search('{}') ->> 'total')::int = 0, 'only a live restaurant';
  update everwake.tenants set status = 'live' where id = t;

  -- the directory finds it by its name, its kitchen, a dish — and not by something it does not have
  assert (everwake.network_search('{"terms": ["nile"]}') ->> 'total')::int = 1;
  assert (everwake.network_search('{"terms": ["مشويات"]}') ->> 'total')::int = 1;
  r := everwake.network_search(jsonb_build_object('terms', jsonb_build_array('sushi', 'كفته')));
  assert (r ->> 'total')::int = 1 and jsonb_array_length(r -> 'restaurants' -> 0 -> 'dishes') > 0, 'spelled another way: ' || r::text;
  assert (everwake.network_search('{"terms": ["sushi"]}') ->> 'total')::int = 0;

  -- the area decides the branch, the fee and the minimum
  select * into z from everwake.delivery_zones where tenant_id = t and is_active and cardinality(areas) > 0 and branch_id = zam limit 1;
  assert z.id is not null, 'the demo has a zone';
  update everwake.delivery_zones set delivery_fee = 35, min_order = 150, eta_min = 30, eta_max = 45 where id = z.id;
  r := everwake.network_search(jsonb_build_object('area', z.areas[1], 'mode', 'delivery'));
  assert (r ->> 'total')::int = 1 and (r -> 'restaurants' -> 0 -> 'delivery_here' ->> 'fee')::numeric = 35, r::text;
  assert (everwake.network_search('{"area": "الإسكندرية", "mode": "delivery"}') ->> 'total')::int = 0, 'nobody delivers there';

  -- its menu online: the same dishes, its own code (one per branch), never the QR checkout
  m := everwake.network_menu('nile_grill', 'zamalek');
  code := m ->> 'code';
  assert (m ->> 'ok')::boolean and jsonb_array_length(m -> 'categories') > 0 and (m -> 'pay' ->> 'cash')::boolean, m::text;
  assert everwake.network_menu('nile_grill', 'zamalek') ->> 'code' = code;
  assert (everwake.qr_checkout_create(jsonb_build_object('code', code, 'cart', '{"items":[{}]}'::jsonb, 'payment_method', 'cash')) ->> 'error') = 'NOT_FOUND';

  -- an assistant's cart: dishes only, opened by the person on our page
  r := everwake.web_cart_create(jsonb_build_object('slug', 'nile_grill', 'branch', 'zamalek', 'channel', 'chatgpt', 'fulfilment', 'delivery', 'area', z.areas[1],
         'lines', jsonb_build_array(jsonb_build_object('code', k, 'quantity', 0.5))));
  assert (r ->> 'ok')::boolean, r::text;
  tok := r ->> 'token';
  assert everwake.web_cart_status(tok) ->> 'status' = 'checkout_not_opened';
  r := everwake.web_cart_open(tok);
  assert r ->> 'slug' = 'nile_grill' and r -> 'lines' -> 0 ->> 'code' = k and r ->> 'area' = z.areas[1], r::text;
  assert everwake.web_cart_status(tok) ->> 'status' = 'checkout_opened';

  -- the checkout: every refusal is one the page can explain
  cart := jsonb_build_object('items', jsonb_build_array(jsonb_build_object('code', k, 'item_name', 'كفتة مشوية',
            'display_name', 'كفتة مشوية', 'unit', 'kg', 'quantity', 0.5, 'unit_price', 480, 'line_total', 240)));
  ask := jsonb_build_object('code', code, 'cart', cart, 'payment_method', 'cash', 'fulfilment', 'delivery',
           'totals', jsonb_build_object('subtotal', 240, 'vat', 33.6, 'total', 273.6), 'cart_token', tok,
           'customer', jsonb_build_object('full_name', 'منى', 'phone', '01077778888'),
           'address', jsonb_build_object('area', z.areas[1], 'street', '26 يوليو', 'building', '12', 'floor', '3', 'apartment', '8'));
  assert everwake.online_checkout_create(ask || '{"customer": {"full_name": "منى", "phone": "123"}}') ->> 'error' = 'PHONE';
  assert everwake.online_checkout_create(ask || '{"customer": {"phone": "01077778888"}}') ->> 'error' = 'NAME';
  assert everwake.online_checkout_create(ask || jsonb_build_object('address', jsonb_build_object('area', z.areas[1]))) ->> 'error' = 'ADDRESS';
  assert everwake.online_checkout_create(ask || '{"address": {"area": "الإسكندرية", "street": "x", "building": "1"}}') ->> 'error' = 'OUT_OF_ZONE';
  assert everwake.online_checkout_create(ask || '{"totals": {"subtotal": 100, "total": 100}}') ->> 'error' = 'BELOW_MINIMUM';
  assert everwake.online_checkout_create(ask || '{"payment_method": "card"}') ->> 'error' = 'PAYMENT' or (m -> 'pay' ->> 'card')::boolean;
  assert everwake.online_checkout_create(ask || '{"fulfilment": "drone"}') ->> 'error' = 'FULFILMENT';

  -- cash: nothing for the kitchen until they confirm from their own WhatsApp; the fee is the zone's
  r := everwake.online_checkout_create(ask);
  assert (r ->> 'ok')::boolean and r ->> 'confirm' = 'whatsapp' and (r ->> 'total')::numeric = 308.6, r::text;
  select * into c from everwake.qr_checkouts where token = r ->> 'token';
  assert c.channel = 'chatgpt' and c.fulfilment = 'delivery' and c.zone_id = z.id and c.delivery_fee = 35, row_to_json(c)::text;
  assert not exists (select 1 from everwake.orders where checkout_id = c.id);
  assert everwake.qr_cashier_paid(c.id) ->> 'error' = 'ONLINE', 'never the cashier''s';
  r := everwake.qr_status(c.token);
  assert (r -> 'online' ->> 'confirm')::boolean and r -> 'online' ->> 'fulfilment' = 'delivery', r::text;
  r := everwake.web_cart_status(tok);
  assert r ->> 'status' = 'waiting_for_confirmation' and r::text not like '%01077778888%' and r::text not like '%منى%' and r::text not like '%يوليو%', 'nothing personal: ' || r::text;

  r := everwake.intake(base || jsonb_build_object('external_id', 'netconf1', 'wa_id', '201077778888', 'phone', '201077778888',
         'text', 'أكد طلبي (Q-' || substr(c.token, 1, 10) || ')'));
  assert r ->> 'route' = 'qr_linked' and r ->> 'order_no' is not null, r::text;
  select * into o from everwake.orders where checkout_id = c.id;
  assert o.source = 'chatgpt' and o.status = 'placed' and o.payment_status = 'none' and o.payment_method = 'cash' and o.paid_at is null
     and o.delivery_method = 'delivery' and o.delivery_fee = 35 and o.total = 308.6 and o.zone_id = z.id and o.wa_id = '201077778888'
     and o.address_text like '%26 يوليو%' and o.eta_text = '30–45 دقيقة', row_to_json(o)::text;
  assert exists (select 1 from everwake.customer_addresses a where a.customer_id = o.customer_id and a.street = '26 يوليو'), 'the address is remembered';
  assert exists (select 1 from everwake.outbox where wa_id = '201077778888' and body like '%' || o.order_no || '%'), 'told on WhatsApp';
  assert everwake.web_cart_status(tok) ->> 'status' = 'placed';
  -- the same message again makes no second order
  perform everwake.intake(base || jsonb_build_object('external_id', 'netconf2', 'wa_id', '201077778888', 'phone', '201077778888', 'text', 'Q-' || substr(c.token, 1, 10)));
  assert (select count(*) from everwake.orders where checkout_id = c.id) = 1;

  -- confirmed too late: no order, and they are told
  r := everwake.online_checkout_create(ask - 'cart_token');
  update everwake.qr_checkouts set expires_at = now() - interval '1 minute' where token = r ->> 'token' returning * into c;
  r := everwake.intake(base || jsonb_build_object('external_id', 'netconf3', 'wa_id', '201077778888', 'phone', '201077778888', 'text', 'Q-' || substr(c.token, 1, 10)));
  assert r ->> 'route' = 'qr_linked' and not exists (select 1 from everwake.orders where checkout_id = c.id), r::text;
  assert exists (select 1 from everwake.outbox where wa_id = '201077778888' and body like '%وقته خلص%');

  -- straight to the kitchen, when the restaurant chose so; a free-delivery offer takes the fee off
  update everwake.tenants set settings = jsonb_set(settings, '{network,cash_confirm}', '"direct"') where id = t;
  r := everwake.online_checkout_create(ask - 'cart_token' || jsonb_build_object('totals', jsonb_build_object('subtotal', 240, 'vat', 33.6, 'total', 273.6, 'delivery_discount', 500)));
  assert r ->> 'order_no' is not null and (r ->> 'total')::numeric = 273.6, r::text;
  select * into o from everwake.orders where order_no = r ->> 'order_no' and tenant_id = t;
  assert o.source = 'web' and o.delivery_fee = 0 and o.discount_total = 35 and o.payment_status = 'none', row_to_json(o)::text;
  -- pickup: no address, no fee
  r := everwake.online_checkout_create((ask - 'cart_token' - 'address') || '{"fulfilment": "pickup"}');
  select * into o from everwake.orders where order_no = r ->> 'order_no' and tenant_id = t;
  assert o.delivery_method = 'pickup' and o.total = 273.6 and o.address is null, row_to_json(o)::text;
  -- one number can't fill the list
  update everwake.tenants set settings = jsonb_set(settings, '{network,cash_confirm}', '"whatsapp"') where id = t;
  for n in 1..5 loop perform everwake.online_checkout_create(ask - 'cart_token'); end loop;
  assert everwake.online_checkout_create(ask - 'cart_token') ->> 'error' = 'TOO_MANY';

  -- the bill and the numbers name the channel; people who never chatted are not in "wrote → ordered"
  r := everwake.bill_statement(t, now() - interval '1 hour', now() + interval '1 hour');
  assert (r -> 'totals' ->> 'online_orders')::int = 3 and exists (select 1 from jsonb_array_elements(r -> 'rows') x where x ->> 'channel' = 'chatgpt'), (r -> 'totals')::text;
  assert everwake.from_chat('whatsapp_agent') and everwake.from_chat(null) and not everwake.from_chat('web') and not everwake.from_chat('qr');

  -- ---- a cashier system ------------------------------------------------------------
  set constraints all immediate;        -- the orders above are committed before it is connected
  set constraints all deferred;
  r := everwake.pos_save(t, jsonb_build_object('provider', 'foodics', 'name', 'Nile POS', 'secret', 'tok-123', 'status', 'on',
         'config', jsonb_build_object('origin', 'https://dash.example'), 'branches', jsonb_build_object(zam::text, jsonb_build_object('id', 'b-1', 'name', 'Zamalek')),
         'catalog', jsonb_build_array(jsonb_build_object('id', 'p-1', 'name', 'كفته مشويه', 'price', 480), jsonb_build_object('id', 'p-2', 'name', 'Something else', 'price', 10))));
  pc := (r ->> 'id')::uuid;
  assert everwake.pos_connection(pc) ->> 'secret' = 'tok-123', 'its key, for the server';
  assert everwake.pos_view(t)::text not like '%tok-123%' and not (everwake.pos_view(t) -> 0) ? 'hook_token', 'and nobody else';
  r := everwake.pos_match(pc);
  assert (r ->> 'matched')::int = 1 and (select pos_id from everwake.pos_items where connection_id = pc and item_code = k) = 'p-1', r::text;

  update everwake.tenants set settings = jsonb_set(settings, '{network,cash_confirm}', '"direct"') where id = t;
  update everwake.qr_checkouts set status = 'expired' where tenant_id = t and status = 'awaiting_payment';
  r := everwake.online_checkout_create(ask - 'cart_token');
  select * into o from everwake.orders where order_no = r ->> 'order_no' and tenant_id = t;
  set constraints all immediate;        -- the queue fills at commit
  set constraints all deferred;
  assert everwake.push_due_origins() ? 'https://dash.example', 'the minute job wakes the dashboard';
  j := everwake.pos_claim(10);
  assert jsonb_array_length(j) = 1 and j -> 0 -> 'items' ->> k = 'p-1' and j -> 0 -> 'order' ->> 'order_no' = o.order_no
     and jsonb_array_length(j -> 0 -> 'order' -> 'items') = 1 and j -> 0 -> 'connection' ->> 'secret' = 'tok-123', j::text;
  assert jsonb_array_length(everwake.pos_claim(10)) = 0, 'claimed once';
  -- the internet dropped: it waits and goes again
  perform everwake.pos_result(jsonb_build_object('id', j -> 0 -> 'id', 'ok', false, 'error', 'timeout'));
  assert (select status = 'queued' and next_try_at > now() from everwake.pos_jobs where id = (j -> 0 ->> 'id')::bigint);
  update everwake.pos_jobs set next_try_at = now() where connection_id = pc;
  j := everwake.pos_claim(10);
  perform everwake.pos_result(jsonb_build_object('id', j -> 0 -> 'id', 'ok', true, 'pos_ref', 'f-9', 'pos_no', '118'));
  assert (select status from everwake.pos_jobs where pos_ref = 'f-9') = 'sent';

  -- the cashier moves it: forward only, "done" is what this order's done is
  r := everwake.pos_order_status(pc, 'f-9', 'ready');
  assert (select status from everwake.orders where id = o.id) = 'ready', r::text;
  assert (everwake.pos_order_status(pc, 'f-9', 'accepted') ->> 'same')::boolean, 'never backwards';
  r := everwake.pos_order_status(pc, 'f-9', 'done');
  assert (select status from everwake.orders where id = o.id) = 'delivered', r::text;
  assert everwake.pos_order_status(pc, 'nope', 'ready') ->> 'error' = 'NOT_FOUND';

  -- cancelled here after it was sent: told there
  r := everwake.online_checkout_create(ask - 'cart_token');
  select * into o from everwake.orders where order_no = r ->> 'order_no' and tenant_id = t;
  set constraints all immediate; set constraints all deferred;
  j := everwake.pos_claim(10);
  perform everwake.pos_result(jsonb_build_object('id', j -> 0 -> 'id', 'ok', true, 'pos_ref', 'f-10'));
  perform everwake.set_order_status(o.id, 'cancelled', 'test', false, null);
  set constraints all immediate; set constraints all deferred;
  j := everwake.pos_claim(10);
  assert j -> 0 ->> 'kind' = 'cancel' and j -> 0 ->> 'pos_ref' = 'f-10', j::text;
  -- something a retry can't fix: stops, and the branch hears about it
  update everwake.pos_jobs set kind = 'order' , order_id = (select min(id) from everwake.orders where tenant_id = t) where id = (j -> 0 ->> 'id')::bigint;
  perform everwake.pos_result(jsonb_build_object('id', j -> 0 -> 'id', 'ok', false, 'final', true, 'error', 'Not matched: x', 'error_ar', 'أصناف مش مربوطة: كفتة'));
  assert (select status from everwake.pos_jobs where id = (j -> 0 ->> 'id')::bigint) = 'failed';

  assert exists (select 1 from everwake.outbox where tenant_id = t and body like '%مش مربوطة: كفتة%'), 'the branch reads why, in Arabic';

  -- a look every five minutes; a notice from there brings it forward, but not a flood of them
  update everwake.pos_connections set next_pull_at = now(), status = 'on', config = config || '{"reference": 7788}' where id = pc;
  j := everwake.pos_pull_claim(5);
  assert exists (select 1 from jsonb_array_elements(j) e where e ->> 'id' = pc::text and jsonb_typeof(e -> 'open_refs') = 'array'), j::text;
  assert everwake.pos_nudge((select hook_token from everwake.pos_connections where id = pc)) = 0, 'just looked';
  update everwake.pos_connections set next_pull_at = now() + interval '4 minutes' where id = pc;
  assert everwake.pos_nudge('nobody') = 0 and everwake.pos_nudge(null) = 0 and everwake.pos_nudge('foodics', '1') = 0 and everwake.pos_nudge('foodics', null) = 0;
  assert everwake.pos_nudge('foodics', '7788') = (select count(*) from everwake.pos_connections where id = pc and provider = 'foodics');
  update everwake.pos_connections set next_pull_at = now() + interval '4 minutes' where id = pc;
  assert everwake.pos_nudge((select hook_token from everwake.pos_connections where id = pc)) = 1;

  -- stock: the first look only remembers what is there; sold out there is sold out here, and back again;
  -- a dish the team switched off here stays off while nothing changes there
  assert everwake.pos_stock(pc, '[{"pos_id": "p-1", "available": true}]') = 0;
  assert everwake.pos_stock(pc, '[{"pos_id": "p-1", "available": false}]') = 1;
  assert not (select is_available from everwake.menu_items where id = it), 'sold out here too';
  assert everwake.pos_stock(pc, '[{"pos_id": "p-1", "available": true}]') = 1;
  assert (select is_available from everwake.menu_items where id = it), 'and back';
  perform everwake.set_item_availability(it, false);
  assert everwake.pos_stock(pc, '[{"pos_id": "p-1", "available": true}]') = 0;
  assert not (select is_available from everwake.menu_items where id = it), 'ours stays off';
  perform everwake.set_item_availability(it, true);

  -- matched by hand stays through a new catalog; disconnecting takes its key with it
  perform everwake.pos_match_by_hand(pc, k, 'p-2');
  perform everwake.pos_match(pc);
  assert (select pos_id from everwake.pos_items where connection_id = pc and item_code = k) = 'p-2';
  perform everwake.pos_remove(pc);
  assert not exists (select 1 from everwake.pos_jobs where connection_id = pc) and not exists (select 1 from vault.secrets where name = 'everwake_pos_' || pc);

  update everwake.tenants set settings = was, status = st where id = t;
end $$;

-- a member of the restaurant never reads the connections or carts themselves
do $$
begin
  assert not has_table_privilege('authenticated', 'everwake.pos_connections', 'select');
  assert not has_table_privilege('authenticated', 'everwake.web_carts', 'select');
  assert not has_function_privilege('authenticated', 'everwake.pos_connection(uuid)', 'execute');
  assert not has_function_privilege('authenticated', 'everwake.pos_save(uuid, jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'everwake.pos_nudge(text, text)', 'execute');
  assert not has_function_privilege('authenticated', 'everwake.online_checkout_create(jsonb)', 'execute');
  assert has_function_privilege('authenticated', 'everwake.pos_view(uuid)', 'execute');
end $$;
