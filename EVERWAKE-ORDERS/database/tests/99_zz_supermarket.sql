-- Supermarkets (021): a shop from sign-up to its first sales — barcodes, one stock for online orders, the till
-- and the cashier program, deliveries, low-stock alerts, the ordering page's limits, reports, and who may see what
create or replace function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated')::text end, false)
$$;
do $$
declare
  t uuid; b1 uuid; b2 uuid; milk uuid; rice uuid; bread uuid; tom uuid;
  c_milk text; c_rice text; c_tom text; slug text; code text;
  r jsonb; j jsonb; o everwake.orders%rowtype; n int; pc uuid; oid bigint; sale bigint; doc bigint; rev bigint;
  owner_id uuid := gen_random_uuid(); cashier uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  base jsonb;
begin
  -- a supermarket is its own kind: no agent, its own words, its own checklist; a restaurant stays what it was
  t := everwake.create_tenant('سوبر ماركت الهدى', 'Al Huda Market', p_kind => 'supermarket');
  assert (select kind = 'supermarket' and not agent_enabled from everwake.tenants where id = t);
  assert (select kind from everwake.tenants x where x.slug = 'nile_grill') = 'restaurant';
  assert everwake.merged_settings((select settings from everwake.tenants where id = t)) -> 'templates' ->> 'status_accepted_ar' not like '%👨%';
  assert (select count(*) from jsonb_array_elements(everwake.onboarding_checklist(t) -> 'items') i where i ->> 'key' in ('knowledge', 'menu_pages', 'profile')) = 0;
  insert into everwake.tenant_members (tenant_id, user_id, role, email) values (t, owner_id, 'owner', 'o@x.eg'), (t, cashier, 'staff', 'c@x.eg');
  insert into everwake.branches (tenant_id, code, name_ar, name_en, address_ar, delivery_enabled, pickup_enabled, delivery_fee, ops_whatsapp, sort)
  values (t, 'main', 'الرئيسي', 'Main', 'شارع النصر', true, true, 15, '201000000001', 1) returning id into b1;
  insert into everwake.branches (tenant_id, code, name_ar, name_en, delivery_enabled, pickup_enabled, sort) values (t, 'two', 'التاني', 'Second', true, true, 2) returning id into b2;
  update everwake.tenant_members set branch_ids = array[b1] where user_id = cashier;
  select x.slug into slug from everwake.tenants x where x.id = t;

  -- products from a file: categories, barcodes (12 digits = its 13-digit form), quantities at one branch
  r := everwake.products_import(t, '[{"name":"لبن كامل الدسم 1 لتر","name_en":"Full cream milk 1 L","barcode":"6221000000017","category":"ألبان","price":"42","quantity":"30","case_size":"12"},
    {"name":"رز مصري 1 كيلو","barcode":"622100000002","category":"بقالة","price":"35","quantity":"8","low_at":"6"},
    {"name":"عيش فينو","category":"مخبوزات","price":"15"},
    {"name":"طماطم","category":"خضار","price":"20","unit":"kg","quantity":"12.5"},
    {"name":"طماطم","category":"خضار","price":"22","unit":"kg","quantity":"12.5"}]', b1);
  assert (r ->> 'created')::int = 4 and (r ->> 'categories')::int = 4 and (r ->> 'counted')::int = 3, r::text;
  select id, x.code into milk, c_milk from everwake.menu_items x where tenant_id = t and name_en like 'Full%';
  select id, x.code into rice, c_rice from everwake.menu_items x where tenant_id = t and barcodes = array['0622100000002'];
  select id into bread from everwake.menu_items x where tenant_id = t and name_ar = 'عيش فينو';
  select id, x.code into tom, c_tom from everwake.menu_items x where tenant_id = t and name_ar = 'طماطم';
  assert rice is not null and (select price from everwake.menu_items where id = tom) = 22, 'the last line of a product listed twice';
  assert (select unit from everwake.menu_items where id = bread) = 'piece';
  -- again, with a new price: by barcode even when the name changed; quantities untouched without a branch
  r := everwake.products_import(t, '[{"name":"لبن جهينة 1 لتر","barcode":"6221000000017","price":"45","quantity":"99"}]');
  assert (r ->> 'created')::int = 0 and (r ->> 'updated')::int = 1 and (r ->> 'counted')::int = 0;
  assert (select price = 45 and name_ar = 'لبن جهينة 1 لتر' from everwake.menu_items where id = milk);
  assert (select qty from everwake.stock_levels where item_id = milk and branch_id = b1) = 30;
  -- two sizes with one name stay two products
  r := everwake.products_import(t, '[{"name":"عيش فينو","barcode":"111111"},{"name":"عيش فينو","barcode":"222222","price":"25"}]');
  assert (r ->> 'created')::int = 1 and (r ->> 'updated')::int = 1, r::text;
  assert (select barcodes from everwake.menu_items where id = bread) = array['111111'];
  -- the thousandth product has a code of its own, by hand and from a file
  update everwake.tenants set item_seq = 999 where id = t;
  insert into everwake.menu_items (tenant_id, name_ar) values (t, 'صنف الألف') returning menu_items.code into code;
  assert code = 'M1000', code;
  perform everwake.products_import(t, '[{"name":"صنف بعد الألف"}]');
  assert (select x.code from everwake.menu_items x where tenant_id = t and name_ar = 'صنف بعد الألف') = 'M1001';
  update everwake.menu_items x set is_active = false where tenant_id = t and x.code in ('M1000', 'M1001');
  -- a barcode belongs to one product
  begin
    update everwake.menu_items set barcodes = barcodes || array['6221000000017'] where id = bread;
    assert false, 'taken';
  exception when unique_violation then null; end;

  -- the page: what is left is said when it is little; enough is not a number for everyone
  update everwake.tenants set status = 'live' where id = t;
  update everwake.stock_levels set alerted_at = now() where tenant_id = t;
  r := everwake.network_menu(slug, 'main');
  code := r ->> 'code';
  assert r -> 'restaurant' ->> 'kind' = 'supermarket';
  select i into j from jsonb_array_elements(r -> 'categories') c, jsonb_array_elements(c -> 'items') i where i ->> 'code' = c_rice;
  assert (j ->> 'left')::numeric = 8 and (j ->> 'available')::boolean;
  select i into j from jsonb_array_elements(r -> 'categories') c, jsonb_array_elements(c -> 'items') i where i ->> 'code' = c_milk;
  assert j ->> 'left' is null and (j ->> 'available')::boolean;
  -- the cart's prices: only its own products travel, with what is left of them
  r := everwake.qr_pricing_context(code, null, null, array[c_rice, 'M999']);
  assert (select count(*) from jsonb_object_keys(r -> 'items')) = 1 and (r -> 'stock' ->> c_rice)::numeric = 8, r::text;
  assert (select count(*) from jsonb_object_keys(everwake.qr_pricing_context(code) -> 'items')) >= 5;

  -- more than there is: refused, and it says of what. The last ones: sold, and gone from the page at once, with no new menu
  base := jsonb_build_object('code', code, 'fulfilment', 'pickup', 'payment_method', 'cash', 'customer', '{"full_name":"سارة","phone":"01011112222"}'::jsonb,
    'totals', '{"subtotal":280,"total":280}'::jsonb);
  r := everwake.online_checkout_create(base || jsonb_build_object('cart', jsonb_build_object('items', jsonb_build_array(
    jsonb_build_object('code', c_rice, 'quantity', 5, 'item_id', rice), jsonb_build_object('code', c_rice, 'quantity', 4, 'item_id', rice)))));
  assert r ->> 'error' = 'NOT_ENOUGH' and (r -> 'items' -> 0 ->> 'left')::numeric = 8, r::text;
  select menu_rev into rev from everwake.tenants where id = t;
  r := everwake.online_checkout_create(base || jsonb_build_object('cart', jsonb_build_object('items', jsonb_build_array(
    jsonb_build_object('code', c_rice, 'quantity', 3, 'item_id', rice, 'display_name', 'رز', 'unit', 'piece', 'unit_price', 35, 'line_total', 105),
    jsonb_build_object('code', (select x.code from everwake.menu_items x where x.id = bread), 'quantity', 2, 'item_id', bread, 'display_name', 'عيش', 'unit', 'piece', 'unit_price', 15, 'line_total', 30)))));
  assert (r ->> 'ok')::boolean, r::text;
  select x.* into o from everwake.orders x where x.tenant_id = t order by id desc limit 1;
  assert o.id is not null and o.status = 'placed', 'no WhatsApp number: the order goes straight in';
  set constraints all immediate; set constraints all deferred;
  assert (select qty from everwake.stock_levels where item_id = rice and branch_id = b1) = 5, 'taken from the shelf';
  assert (select menu_rev from everwake.tenants where id = t) = rev, 'a sale does not rebuild the menu';
  assert exists (select 1 from everwake.stock_moves where item_id = bread and order_id = o.id and qty = -2 and left_after is null), 'a product nobody counted still records its sale';
  -- running low: one alert on the branch's WhatsApp, not two
  assert (select low_since is not null and alerted_at is null from everwake.stock_levels where item_id = rice and branch_id = b1);
  assert everwake.stock_low_count(t) = 1;
  assert everwake.stock_alerts() = 1 and everwake.stock_alerts() = 0;
  -- moving along takes nothing more; cancelling gives it back, once
  perform everwake.set_order_status(o.id, 'accepted', null, false, null);
  set constraints all immediate; set constraints all deferred;
  assert (select qty from everwake.stock_levels where item_id = rice and branch_id = b1) = 5;
  perform everwake.set_order_status(o.id, 'cancelled', 'x', false, null);
  set constraints all immediate; set constraints all deferred;
  update everwake.orders set status = 'rejected' where id = o.id;
  set constraints all immediate; set constraints all deferred;
  assert (select qty = 8 and low_since is null from everwake.stock_levels where item_id = rice and branch_id = b1), 'back on the shelf, once';

  -- the team: a delivery (once per request), damaged goods, a count, and taking a delivery back
  perform pg_temp.as_user(cashier);
  r := everwake.stock_change(t, jsonb_build_object('branch_id', b1, 'kind', 'delivery', 'ref', 'd1', 'supplier', 'شركة النور', 'total_cost', 500, 'lines', jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', 24), jsonb_build_object('item_id', bread, 'qty', 10))));
  doc := (r ->> 'id')::bigint;
  assert (r -> 'left' ->> rice::text)::numeric = 32 and (r -> 'left' ->> bread::text)::numeric = 10, r::text;
  assert (everwake.stock_change(t, jsonb_build_object('branch_id', b1, 'kind', 'delivery', 'ref', 'd1', 'lines', jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', 24)))) ->> 'already')::boolean;
  assert everwake.stock_change(t, jsonb_build_object('branch_id', b1, 'kind', 'waste', 'lines', jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', -2)))) ->> 'error' = 'QUANTITY';
  perform everwake.stock_change(t, jsonb_build_object('branch_id', b1, 'kind', 'waste', 'note', 'كيس مقطوع', 'lines', jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', 2))));
  assert (select qty from everwake.stock_levels where item_id = rice and branch_id = b1) = 30;
  perform everwake.stock_undo(doc); perform everwake.stock_undo(doc);
  assert (select qty from everwake.stock_levels where item_id = rice and branch_id = b1) = 6;
  assert not exists (select 1 from everwake.stock_levels where item_id = bread), 'only that delivery knew the bread: not counted again, not sold out';
  assert (select (d ->> 'undone')::boolean and d ->> 'total_cost' is null and jsonb_array_length(d -> 'lines') = 2 from jsonb_array_elements(everwake.stock_docs_list(t)) d where (d ->> 'id')::bigint = doc), 'staff see no cost';
  begin
    perform everwake.stock_change(t, jsonb_build_object('branch_id', b2, 'kind', 'count', 'lines', jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', 5))));
    assert false, 'another branch';
  exception when insufficient_privilege then null; end;
  perform everwake.stock_change(t, jsonb_build_object('branch_id', b1, 'kind', 'count', 'lines', jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', 5))));
  assert (select low_since is not null and alerted_at is not null from everwake.stock_levels where item_id = rice and branch_id = b1), 'whoever counted it knows';
  -- the cashier sees no money for the whole shop, only their own till
  assert everwake.shop_today(t) -> 'online' ->> 'total' is null;
  perform pg_temp.as_user(null);

  -- the till: sold even when the count says no, saved once, given back when cancelled
  r := everwake.till_save(jsonb_build_object('tenant_id', t, 'branch_id', b1, 'user_id', cashier, 'ref', 's1', 'paid_by', 'cash', 'subtotal', 255, 'total', 255, 'lines', jsonb_build_array(
    jsonb_build_object('code', c_milk, 'quantity', 1, 'unit', 'piece', 'unit_price', 45, 'line_total', 45, 'display_name', 'لبن'), jsonb_build_object('code', c_rice, 'quantity', 6, 'unit', 'piece', 'unit_price', 35, 'line_total', 210, 'display_name', 'رز'))));
  sale := (r ->> 'id')::bigint;
  assert (r ->> 'ok')::boolean and (everwake.till_save(jsonb_build_object('tenant_id', t, 'branch_id', b1, 'ref', 's1', 'paid_by', 'cash', 'subtotal', 1, 'total', 1, 'lines', '[]'::jsonb)) ->> 'already')::boolean;
  assert (select qty from everwake.stock_levels where item_id = rice and branch_id = b1) = -1, 'the count was wrong; the sale is real';
  r := everwake.network_menu(slug, 'main');
  select i into j from jsonb_array_elements(r -> 'categories') c, jsonb_array_elements(c -> 'items') i where i ->> 'code' = c_rice;
  assert not (j ->> 'available')::boolean and (j ->> 'left')::numeric = 0, 'and it is off the page';
  perform pg_temp.as_user(cashier);
  r := everwake.till_day(t, b1);
  assert (r ->> 'count')::int = 1 and (r ->> 'cash')::numeric = 255 and (r -> 'sales' -> 0 ->> 'can_void')::boolean, r::text;
  assert (select count(*) from jsonb_array_elements(everwake.till_catalog(t, b1) -> 'items') i where i ->> 'code' = c_milk and i -> 'barcodes' ? '6221000000017' and (i ->> 'left')::numeric = 29) = 1;
  perform everwake.till_void(sale, 'غلطة'); perform everwake.till_void(sale);
  assert (select qty from everwake.stock_levels where item_id = rice and branch_id = b1) = 5;
  assert (everwake.till_day(t, b1) ->> 'total')::numeric = 0;
  perform pg_temp.as_user(null);

  -- the stock page: what sold (a cancelled order and a cancelled sale don't count), what to order, in cartons
  perform everwake.till_save(jsonb_build_object('tenant_id', t, 'branch_id', b1, 'ref', 's2', 'paid_by', 'card', 'subtotal', 1125, 'total', 1125, 'lines', jsonb_build_array(jsonb_build_object('code', c_milk, 'quantity', 25, 'unit', 'piece', 'unit_price', 45, 'line_total', 1125))));
  select i into j from jsonb_array_elements(everwake.stock_board(t, b1) -> 'items') i where i ->> 'id' = milk::text;
  assert (j ->> 'left')::numeric = 5 and (j ->> 'sold')::numeric = 25 and j ->> 'state' = 'low' and (j ->> 'order')::numeric % 12 = 0 and (j ->> 'order')::numeric >= 12, j::text;
  select i into j from jsonb_array_elements(everwake.stock_board(t) -> 'items') i where i ->> 'id' = rice::text;
  assert j ->> 'sold' is null and (j ->> 'left')::numeric = 5, j::text;
  assert (everwake.shop_today(t) -> 'till' ->> 'total')::numeric = 1125 and (everwake.shop_today(t) ->> 'low')::int = 2, everwake.shop_today(t)::text;
  r := everwake.shop_report(t, now() - interval '7 days', now() + interval '1 minute');
  assert (r -> 'till' ->> 'total')::numeric = 1125 and r -> 'top_items' -> 0 ->> 'name' = 'لبن جهينة 1 لتر' and (r ->> 'cancelled')::int = 1, r::text;
  assert everwake.report_text(t, now() - interval '1 day', now() + interval '1 minute') like '%محتاج يتطلب: 2 صنف%';

  -- a new low-level number is not a new alert
  update everwake.stock_levels set alerted_at = now() where tenant_id = t and low_since is not null;
  update everwake.menu_items set low_at = 40 where id = tom;
  assert (select low_since is not null and alerted_at is not null from everwake.stock_levels where item_id = tom), 'low now, and whoever changed it knows';

  -- their cashier program: matched by barcode; its count is the shelf, less our orders it hasn't got yet
  pc := (everwake.pos_save(t, jsonb_build_object('provider', 'loyverse', 'status', 'on', 'branches', jsonb_build_object(b1, '{"id":"st1","name":"Main"}'::jsonb), 'options', '{"stock":true,"send_orders":true}'::jsonb,
    'catalog', '[{"id":"v1","name":"Milk","price":45,"barcode":"6221000000017"},{"id":"v2","name":"طماطم","price":22}]'::jsonb)) ->> 'id')::uuid;
  assert (everwake.pos_match(pc) ->> 'matched')::int = 2;
  assert (select everwake.stock_settings(settings) ->> 'cashier' from everwake.tenants where id = t) = 'program', 'its till is there from now on';
  assert (everwake.pos_connection(pc) ->> 'shop')::boolean;
  r := everwake.pos_view(t) -> 0;
  assert r -> 'catalog' = '[]' and r -> 'items' = '{}' and (r -> 'products' ->> 'there')::int = 2 and (r -> 'products' ->> 'matched')::int = 2 and (r -> 'products' ->> 'more')::int = 0
     and jsonb_array_length(r -> 'products' -> 'open') = least(12, (r -> 'products' ->> 'ours')::int - 2), (r -> 'products')::text;
  assert jsonb_array_length(everwake.pos_catalog(pc)) = 2 and not (everwake.pos_catalog(pc) -> 0) ? 'taxes';
  update everwake.pos_connections set next_pull_at = now() + interval '4 minutes 30 seconds' where id = pc;
  assert everwake.pos_nudge((select hook_token::text from everwake.pos_connections where id = pc)) = 0, 'it looked half a minute ago';
  assert everwake.pos_stock(pc, jsonb_build_array(jsonb_build_object('pos_id', 'v1', 'place', b1, 'available', false, 'quantity', 40), jsonb_build_object('pos_id', 'v2', 'place', b1, 'available', true, 'quantity', 12.5))) = 1;
  assert (select qty from everwake.stock_levels where item_id = milk and branch_id = b1) = 40;
  assert (select kind from everwake.stock_moves where item_id = milk order by id desc limit 1) = 'pos_in';
  r := everwake.online_checkout_create(base || jsonb_build_object('cart', jsonb_build_object('items', jsonb_build_array(jsonb_build_object('code', c_milk, 'quantity', 4, 'item_id', milk, 'unit_price', 45, 'line_total', 180)))));
  set constraints all immediate; set constraints all deferred;
  select x.id into oid from everwake.orders x where x.tenant_id = t order by id desc limit 1;
  assert everwake.pos_stock(pc, jsonb_build_array(jsonb_build_object('pos_id', 'v1', 'place', b1, 'available', true, 'quantity', 40))) = 0, 'our order is not in its count yet';
  assert (select qty from everwake.stock_levels where item_id = milk and branch_id = b1) = 36;
  insert into everwake.pos_jobs (tenant_id, connection_id, order_id, kind, status, pos_ref) values (t, pc, oid, 'order', 'sent', 'R-1') on conflict (connection_id, order_id, kind) do update set status = 'sent', pos_ref = 'R-1';
  perform everwake.pos_stock(pc, jsonb_build_array(jsonb_build_object('pos_id', 'v1', 'place', b1, 'available', true, 'quantity', 33)));
  assert (select qty from everwake.stock_levels where item_id = milk and branch_id = b1) = 33, 'it has our 4 now, and sold 3 more';
  assert (select kind = 'pos' and qty = -3 from everwake.stock_moves where item_id = milk order by id desc limit 1);
  assert (everwake.shop_today(t) ->> 'program')::numeric = 135;
  assert everwake.pos_sales(pc, jsonb_build_array(jsonb_build_object('ref', 'R-1', 'branch_id', b1, 'lines', '[{"pos_id":"v1","quantity":4}]'::jsonb), jsonb_build_object('ref', 'R-2', 'branch_id', b1, 'lines', '[{"pos_id":"v1","quantity":2}]'::jsonb))) = 1, 'ours is not counted twice';
  assert (select qty from everwake.stock_levels where item_id = milk and branch_id = b1) = 31;
  update everwake.pos_connections set catalog = '[{"id":"v1","name":"Milk","price":50,"adds_tax":true,"tax_added":14},{"id":"v2","name":"طماطم","price":0}]'::jsonb where id = pc;
  assert everwake.pos_prices(pc) = 1;
  assert (select price from everwake.menu_items where id = milk) = 57 and (select price from everwake.menu_items where id = tom) = 22, 'the price there, with the tax the till adds';
  update everwake.menu_items set price = 45 where id = milk;
  perform everwake.pos_remove(pc);

  -- any other program, over the API: a sale once per receipt, a quantity, by barcode
  r := everwake.api_sale(t, '{"branch_code":"main","ref":"A1","lines":[{"barcode":"6221000000017","quantity":1},{"barcode":"999","quantity":1}]}');
  assert (r ->> 'ok')::boolean and r -> 'not_found' ->> 0 = '999' and (everwake.api_sale(t, '{"branch_code":"main","ref":"A1","lines":[{"barcode":"6221000000017","quantity":1}]}') ->> 'already')::boolean;
  assert everwake.api_sale(t, '{"ref":"A2","lines":[{"barcode":"6221000000017","quantity":1}]}') ->> 'error' = 'BRANCH_NOT_FOUND', 'two branches: it must say which';
  assert (everwake.api_set_stock(t, '{"barcode":"6221000000017","branch_code":"main","quantity":12}') ->> 'ok')::boolean;
  assert (select (i ->> 'quantity')::numeric = 12 and i -> 'barcodes' ->> 0 = '6221000000017' from jsonb_array_elements(everwake.api_menu(t, 'main') -> 'items') i where i ->> 'code' = c_milk);

  -- a message on its WhatsApp: the page's link, once
  insert into everwake.whatsapp_channels (tenant_id, instance_name, is_active, status) values (t, 'huda', true, 'connected');
  r := everwake.intake(jsonb_build_object('instance', 'huda', 'token', (select webhook_token from everwake.whatsapp_channels where instance_name = 'huda'), 'wa_id', '201099998888', 'phone', '201099998888', 'reply_to', '201099998888@s.whatsapp.net', 'text', 'عندكم لبن؟', 'message_key', 'k1', 'kind', 'text'));
  assert r ->> 'route' = 'paused' and (r ->> 'send_apology')::boolean and r ->> 'apology_text' like '%/eat/' || slug || '%', r::text;
  r := everwake.intake(jsonb_build_object('instance', 'huda', 'token', (select webhook_token from everwake.whatsapp_channels where instance_name = 'huda'), 'wa_id', '201099998888', 'phone', '201099998888', 'reply_to', '201099998888@s.whatsapp.net', 'text', 'طيب', 'message_key', 'k2', 'kind', 'text'));
  assert not (r ->> 'send_apology')::boolean;

  -- not in the directory of restaurants, whatever its settings say
  update everwake.tenants set settings = jsonb_set(settings, '{network,listed}', 'true') where id = t;
  assert not exists (select 1 from jsonb_array_elements(everwake.network_search('{}') -> 'restaurants') x where x ->> 'slug' = slug);

  -- someone else's stock is not theirs
  perform pg_temp.as_user(other);
  begin perform everwake.stock_board(t); assert false; exception when insufficient_privilege then null; end;
  begin perform everwake.till_catalog(t, b1); assert false; exception when insufficient_privilege then null; end;
  begin perform everwake.products_import(t, '[]'); assert false; exception when insufficient_privilege then null; end;
  perform pg_temp.as_user(null);
end $$;

do $$
begin
  assert not has_function_privilege('authenticated', 'everwake.till_save(jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'everwake.stock_move(uuid, uuid, uuid, text, numeric, boolean, bigint, bigint, bigint, uuid)', 'execute');
  assert not has_function_privilege('authenticated', 'everwake.pos_levels(uuid, jsonb)', 'execute');
  assert not has_function_privilege('authenticated', 'everwake.api_sale(uuid, jsonb)', 'execute');
  assert not has_table_privilege('authenticated', 'everwake.stock_levels', 'update');
  assert not has_table_privilege('authenticated', 'everwake.till_sales', 'select');
  assert has_function_privilege('authenticated', 'everwake.create_tenant(text, text, text, text, text, text, text, text)', 'execute');
  assert has_function_privilege('authenticated', 'everwake.stock_change(uuid, jsonb)', 'execute');
end $$;
