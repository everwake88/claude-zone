-- Guests who come back (019): the welcome gift and its code, the code at checkout, "ready" on a locked phone,
-- feedback, bring a friend, the WhatsApp follow-ups, STOP, and the numbers for the analytics page
do $$
declare
  t    uuid := (select id from everwake.tenants where slug = 'nile_grill');
  zam  uuid := (select id from everwake.branches where code = 'zamalek' and tenant_id = (select id from everwake.tenants where slug = 'nile_grill'));
  q    text;
  qt   text;
  gift uuid;
  ref_gift uuid;
  r    jsonb; r2 jsonb; ctx jsonb;
  c    everwake.qr_checkouts%rowtype;
  o    everwake.orders%rowtype;
  v_kofta text;
  v_code text; v_code2 text; v_ref text;
  v_cust bigint; v_friend bigint;
  cart jsonb;
  n    int;
  base jsonb := jsonb_build_object('instance', 'nilegrill', 'token', 'demo-token');
  s    jsonb;
begin
  update everwake.branches set hours = '{}'::jsonb, busy_until = null, accepting_orders = true where id = zam;
  insert into everwake.qr_codes (tenant_id, branch_id) values (t, zam) returning code into q;
  insert into everwake.qr_codes (tenant_id, branch_id, table_label) values (t, zam, '12') returning code into qt;
  select code into v_kofta from everwake.menu_items where tenant_id = t and name_ar = 'كفتة مشوية';

  -- ---- settings: the defaults, and a stored part only changes what it names ----
  s := everwake.retention_settings('{}'::jsonb);
  assert (s -> 'ready_alert' ->> 'push')::boolean and (s -> 'ready_alert' ->> 'whatsapp')::boolean
     and not (s -> 'ready_alert' ->> 'call')::boolean, s -> 'ready_alert';
  assert not (s -> 'welcome' ->> 'on')::boolean and s -> 'welcome' ->> 'usable' = 'next_visit', 'the gift waits for an offer';
  s := everwake.retention_settings('{"retention": {"welcome": {"valid_days": 30}, "followups": {"winback": {"after_days": 45}}, "feedback": null}}');
  assert (s -> 'welcome' ->> 'valid_days')::int = 30 and s -> 'welcome' ->> 'usable' = 'next_visit'
     and (s -> 'followups' -> 'winback' ->> 'after_days')::int = 45 and s -> 'followups' -> 'winback' ->> 'text_ar' is not null
     and (s -> 'followups' -> 'expiry' ->> 'on')::boolean and (s -> 'feedback' ->> 'on')::boolean, s::text;

  -- ---- no gift yet: the menu shows none and a claim is refused ----
  r := everwake.qr_menu(q);
  assert r -> 'retention' ->> 'welcome' is null and (r -> 'retention' -> 'ready_alert' ->> 'push')::boolean, r -> 'retention';
  assert everwake.qr_claim_reward(q, '{"name":"منى","phone":"01055550001"}') ->> 'error' = 'NO_GIFT';

  -- ---- the restaurant picks a gift (a reward-only offer: its code is hidden) and switches it on ----
  insert into everwake.offers (tenant_id, title_ar, title_en, kind, scope, value, promo_code)
  values (t, 'خصم 50ج على زيارتك الجاية', '50 EGP off your next visit', 'amount_off', 'order', 50, 'RW-' || substr(md5(random()::text), 1, 10))
  returning id into gift;
  insert into everwake.offers (tenant_id, title_ar, title_en, kind, scope, value, promo_code)
  values (t, 'خصم 20%', '20% off', 'percent_off', 'order', 20, 'RW-' || substr(md5(random()::text), 1, 10))
  returning id into ref_gift;
  update everwake.tenants
     set settings = settings || jsonb_build_object('retention', jsonb_build_object(
           'welcome', jsonb_build_object('on', true, 'offer_id', gift, 'valid_days', 14, 'usable', 'next_visit'),
           'feedback', jsonb_build_object('google_url', 'https://g.page/r/nilegrill/review'),
           'referral', jsonb_build_object('offer_id', ref_gift),
           'quiet_hours', jsonb_build_object('from', '00:00', 'to', '00:00'),
           'site_url', 'https://orders.example'),
           'ops_whatsapp', '01099990000')
   where id = t;
  perform everwake.rebuild_snapshot(t, true);
  r := everwake.qr_menu(q);
  assert r -> 'retention' -> 'welcome' ->> 'title_ar' = 'خصم 50ج على زيارتك الجاية' and (r -> 'retention' -> 'welcome' ->> 'valid_days')::int = 14, r -> 'retention';
  assert not exists (select 1 from jsonb_array_elements(r -> 'offers') x where x ->> 'title_ar' like 'خصم 50ج%'), 'a reward offer is not on the menu';

  -- ---- claiming: checked, then a personal code, from the next visit, on WhatsApp too ----
  assert everwake.qr_claim_reward(q, '{"name":"منى","phone":"123"}') ->> 'error' = 'BAD_PHONE';
  assert everwake.qr_claim_reward(q, '{"name":"","phone":"01055550001"}') ->> 'error' = 'NAME';
  assert everwake.qr_claim_reward(q, '{"name":"منى","phone":"01055550001","birthday":"2090-01-01"}') ->> 'error' = 'BAD_BIRTHDAY';
  assert everwake.qr_claim_reward(q, '{"name":"منى","phone":"01055550001","email":"nope"}') ->> 'error' = 'BAD_EMAIL';
  r := everwake.qr_claim_reward(q, '{"name":"منى علي","phone":"01055550001","birthday":"1995-03-14","email":"Mona@Example.com","opt_in":true}');
  assert (r ->> 'ok')::boolean and r ->> 'code' ~ '^[A-HJKMNP-Z2-9]{6}$' and not (r ->> 'usable_now')::boolean and (r ->> 'whatsapp')::boolean, r::text;
  v_code := r ->> 'code';
  select customer_id into v_cust from everwake.rewards where code = v_code;
  assert (select birthday = '1995-03-14' and email = 'mona@example.com' and marketing_opt_in and full_name = 'منى علي'
            from everwake.customers where id = v_cust), 'the guest is saved';
  assert exists (select 1 from everwake.outbox where purpose = 'followup' and to_jid = '201055550001' and body like '%' || v_code || '%'),
         'the code on WhatsApp';
  r2 := everwake.qr_claim_reward(q, '{"name":"منى","phone":"+20 105 555 0001"}');
  assert (r2 ->> 'already')::boolean and r2 ->> 'code' = v_code, 'asking again shows the same code: ' || r2::text;
  assert everwake.reward_check(t, lower(v_code)) ->> 'error' = 'NOT_YET', 'from the next visit';

  -- ---- usable today: priced into the cart, used by the order, free again if it is cancelled ----
  update everwake.tenants set settings = jsonb_set(settings, '{retention,welcome,usable}', '"today"') where id = t;
  r := everwake.qr_claim_reward(q, '{"name":"سارة","phone":"01055550002","opt_in":false}');
  assert (r ->> 'usable_now')::boolean, r::text;
  v_code2 := r ->> 'code';
  ctx := everwake.qr_pricing_context(q, null, v_code2);
  assert (ctx -> 'reward' ->> 'ok')::boolean and ctx -> 'reward' ->> 'promo_code' like 'RW-%'
     and (ctx -> 'reward' ->> 'offer_id')::uuid = gift, ctx -> 'reward';
  assert everwake.qr_pricing_context(q, null, 'ZZZZZZ') -> 'reward' ->> 'error' = 'NOT_FOUND';
  assert everwake.qr_pricing_context(q, null) -> 'reward' is null or everwake.qr_pricing_context(q, null) -> 'reward' = 'null'::jsonb;

  cart := jsonb_build_object('reward_code', v_code2, 'items', jsonb_build_array(jsonb_build_object('code', v_kofta, 'item_name', 'كفتة مشوية',
            'display_name', 'كفتة مشوية', 'unit', 'kg', 'quantity', 0.5, 'unit_price', 480, 'line_total', 240)));
  r := everwake.qr_checkout_create(jsonb_build_object('code', q, 'cart', cart, 'payment_method', 'cash',
         'totals', jsonb_build_object('subtotal', 240, 'discount_total', 50, 'total', 190,
                                      'applied_offers', jsonb_build_array(jsonb_build_object('id', gift, 'title', 'خصم 50ج', 'amount', 50))),
         'customer', jsonb_build_object('full_name', 'سارة', 'phone', '01055550002')));
  select * into c from everwake.qr_checkouts where token = r ->> 'token';
  r := everwake.qr_cashier_paid(c.id);
  select * into o from everwake.orders where id = (r ->> 'order_id')::bigint;
  assert (select redeemed_order_id from everwake.rewards where code = v_code2) = o.id, 'the gift is used';
  assert everwake.reward_check(t, v_code2) ->> 'error' = 'USED';
  perform everwake.set_order_status(o.id, 'cancelled', 'test', false, null);
  assert (select redeemed_at is null from everwake.rewards where code = v_code2), 'cancelled: the gift is theirs again';
  -- a code whose offer did not apply (not in the order's offers) is not used up
  r := everwake.qr_checkout_create(jsonb_build_object('code', q, 'cart', cart, 'payment_method', 'cash',
         'totals', jsonb_build_object('subtotal', 240, 'total', 240)));
  perform everwake.qr_cashier_paid((select id from everwake.qr_checkouts where token = r ->> 'token'));
  assert (select redeemed_at is null from everwake.rewards where code = v_code2), 'not applied, not used';

  -- ---- "ready" on a locked phone: a push, and one reminder unless they saw it ----
  r := everwake.qr_checkout_create(jsonb_build_object('code', qt, 'cart', cart - 'reward_code', 'payment_method', 'cash',
         'totals', jsonb_build_object('subtotal', 240, 'total', 240), 'customer', jsonb_build_object('full_name', 'منى', 'phone', '01055550001')));
  select * into c from everwake.qr_checkouts where token = r ->> 'token';
  assert everwake.qr_push_subscribe(c.token, '{"endpoint":"http://x"}', 'ar') ->> 'error' = 'BAD_SUBSCRIPTION';
  r := everwake.qr_push_subscribe(c.token, '{"endpoint":"https://fcm.googleapis.com/fcm/send/abc","keys":{"p256dh":"BPk","auth":"xyz"}}', 'ar',
                                  'https://orders.example');
  assert (r ->> 'ok')::boolean, r::text;
  assert (everwake.qr_status(c.token) ->> 'pushed')::boolean and (everwake.qr_status(c.token) -> 'alerts' ->> 'push')::boolean;
  r := everwake.qr_cashier_paid(c.id);
  select * into o from everwake.orders where id = (r ->> 'order_id')::bigint;
  assert not exists (select 1 from everwake.push_queue where order_id = o.id), 'nothing to ring for yet';
  perform everwake.set_order_status(o.id, 'ready', null, true, null);
  assert (select count(*) from everwake.push_queue where order_id = o.id) = 2, 'the push and its reminder';
  assert (select body from everwake.push_queue where order_id = o.id and kind = 'ready') like '%ترابيزة 12%', 'it comes to the table';
  assert everwake.push_due_origins() ? 'https://orders.example', 'the minute job knows which dashboard to wake';
  assert (everwake.housekeeping() -> 'push_origins') ? 'https://orders.example';
  r := everwake.push_claim(50);
  assert jsonb_array_length(r) = 1 and r -> 0 ->> 'kind' = 'ready'
     and r -> 0 -> 'subs' -> 0 ->> 'endpoint' = 'https://fcm.googleapis.com/fcm/send/abc', 'the reminder waits: ' || r::text;
  assert jsonb_array_length(everwake.push_claim(50)) = 0, 'claimed once';
  perform everwake.push_done((r -> 0 ->> 'id')::bigint, true);
  assert (select sent_at is not null from everwake.push_queue where id = (r -> 0 ->> 'id')::bigint);
  perform everwake.qr_push_seen(c.token);
  assert not exists (select 1 from everwake.push_queue where order_id = o.id and kind = 'reminder'), 'they saw it';
  -- a phone that is gone is forgotten
  perform everwake.push_done((r -> 0 ->> 'id')::bigint, false, 'gone', array['https://fcm.googleapis.com/fcm/send/abc']);
  assert not exists (select 1 from everwake.push_subscriptions where token = c.token);
  -- the restaurant switched the push off: nothing queued
  update everwake.tenants set settings = jsonb_set(settings, '{retention,ready_alert}', '{"push": false}') where id = t;
  assert everwake.queue_ready_push(o) = 0;
  update everwake.tenants set settings = jsonb_set(settings, '{retention,ready_alert}', '{"push": true}') where id = t;

  -- ---- the table's WhatsApp message says it is coming to the table ----
  assert everwake.render_template(everwake.merged_settings('{}') -> 'templates' ->> 'status_ready_table_ar',
           '{"order_no":"NG-1","table":"12"}') like '%ترابيزة 12%';

  -- ---- feedback: happy → Google; unhappy → the owner hears ----
  r := everwake.qr_feedback(c.token, 5, null);
  assert (r ->> 'ok')::boolean and r ->> 'google_url' = 'https://g.page/r/nilegrill/review' and not (r ->> 'low')::boolean, r::text;
  perform everwake.qr_feedback_google(c.token);
  assert (select google_clicked_at is not null from everwake.feedback where order_id = o.id);
  assert (everwake.qr_status(c.token) -> 'feedback' ->> 'stars')::int = 5;
  r := everwake.qr_checkout_create(jsonb_build_object('code', q, 'cart', cart - 'reward_code', 'payment_method', 'cash',
         'totals', jsonb_build_object('subtotal', 240, 'total', 240), 'customer', jsonb_build_object('full_name', 'منى', 'phone', '01055550001')));
  select * into c from everwake.qr_checkouts where token = r ->> 'token';
  r := everwake.qr_cashier_paid(c.id);
  select * into o from everwake.orders where id = (r ->> 'order_id')::bigint;
  assert everwake.qr_feedback(c.token, 2, 'x') ->> 'error' = 'TOO_SOON';
  perform everwake.set_order_status(o.id, 'ready', null, true, null);
  assert everwake.qr_feedback(c.token, 9, null) ->> 'error' = 'STARS';
  r := everwake.qr_feedback(c.token, 2, 'الأكل وصل بارد');
  assert (r ->> 'low')::boolean and r ->> 'google_url' is null, r::text;
  assert (everwake.qr_status(c.token) -> 'feedback' ->> 'low')::int = 3
     and (everwake.qr_status(c.token) -> 'feedback' ->> 'stars')::int = 2, everwake.qr_status(c.token) -> 'feedback';
  assert exists (select 1 from everwake.outbox where purpose = 'feedback_alert' and to_jid = '201000000051'
                   and body like '%2/5%' and body like '%بارد%' and body like '%' || o.order_no || '%'), 'the branch hears (its own number first)';
  perform everwake.qr_feedback(c.token, 1, null);
  assert (select count(*) from everwake.outbox where purpose = 'feedback_alert' and body like '%' || o.order_no || '%') = 1, 'told once';

  -- ---- bring a friend: the friend's gift, and the guest's when the friend's is used ----
  r := everwake.qr_referral(c.token);
  -- the friend's link opens the branch's counter code, not the guest's table
  assert (r ->> 'ok')::boolean and r ->> 'you_get_ar' = 'خصم 20%'
     and exists (select 1 from everwake.qr_codes where code = r ->> 'qr' and branch_id = zam and table_label is null), r::text;
  v_ref := r ->> 'ref';
  assert (everwake.qr_referral_info(q, v_ref) ->> 'from') = 'منى', everwake.qr_referral_info(q, v_ref)::text;
  r := everwake.qr_claim_reward(q, jsonb_build_object('name', 'منى', 'phone', '01055550001', 'ref', v_ref));
  assert (r ->> 'already')::boolean, 'their own link: they already have their gift';
  r := everwake.qr_claim_reward(q, jsonb_build_object('name', 'كريم', 'phone', '01055550003', 'ref', v_ref, 'opt_in', true));
  assert r ->> 'source' = 'friend', r::text;
  select customer_id into v_friend from everwake.rewards where code = r ->> 'code';
  assert exists (select 1 from everwake.referral_uses where referrer_id = v_cust and friend_id = v_friend);
  cart := jsonb_set(cart, '{reward_code}', to_jsonb(r ->> 'code'));
  r := everwake.qr_checkout_create(jsonb_build_object('code', q, 'cart', cart, 'payment_method', 'cash',
         'totals', jsonb_build_object('subtotal', 240, 'discount_total', 50, 'total', 190,
                                      'applied_offers', jsonb_build_array(jsonb_build_object('id', gift, 'amount', 50))),
         'customer', jsonb_build_object('full_name', 'كريم', 'phone', '01055550003')));
  perform everwake.qr_cashier_paid((select id from everwake.qr_checkouts where token = r ->> 'token'));
  assert exists (select 1 from everwake.rewards where customer_id = v_cust and source = 'referral' and offer_id = ref_gift), 'the guest gets theirs';
  assert exists (select 1 from everwake.outbox where purpose = 'followup' and to_jid = '201055550001' and body like '%كريم%'), 'and hears about it';

  -- ---- follow-ups ----
  delete from everwake.followups_sent where tenant_id = t;       -- this test's own messages don't count against the weekly limit
  -- the gift is about to expire (a week left)
  update everwake.rewards set expires_at = now() + interval '5 days', created_at = now() - interval '9 days', usable_from = now() - interval '8 days'
   where code = v_code;
  -- a birthday in 3 days, a guest we have not seen for 40 days, one who said STOP
  update everwake.customers set birthday = (current_date + 3 - interval '30 years')::date where id = v_friend;
  insert into everwake.customers (tenant_id, wa_id, phone, full_name, marketing_opt_in, last_order_at, orders_count)
  values (t, '201055550004', '201055550004', 'هالة', true, now() - interval '40 days', 2),
         (t, '201055550005', '201055550005', 'علا', true, now() - interval '40 days', 2);
  update everwake.customers set marketing_opt_out = true where tenant_id = t and wa_id = '201055550005';
  n := everwake.retention_followups();
  assert exists (select 1 from everwake.followups_sent where customer_id = v_cust and kind = 'expiry'), 'expiry reminder';
  assert exists (select 1 from everwake.followups_sent where customer_id = v_friend and kind = 'birthday'), 'birthday';
  assert exists (select 1 from everwake.rewards where customer_id = v_friend and source = 'birthday'), 'with a birthday gift';
  assert exists (select 1 from everwake.followups_sent f join everwake.customers cu on cu.id = f.customer_id
                  where cu.wa_id = '201055550004' and f.kind = 'winback'), 'we miss you';
  assert not exists (select 1 from everwake.followups_sent f join everwake.customers cu on cu.id = f.customer_id
                      where cu.wa_id = '201055550005'), 'STOP means stop';
  assert exists (select 1 from everwake.outbox where purpose = 'followup' and to_jid = '201055550004' and body like '%STOP%'
                   and not_before > now()), 'paced, with the way out';
  -- each goes once
  assert everwake.retention_followups() = 0 or not exists (
    select 1 from everwake.followups_sent group by tenant_id, customer_id, kind having count(*) > 1 and kind in ('expiry', 'birthday', 'winback'));
  -- never at night
  delete from everwake.followups_sent where tenant_id = t and kind = 'winback';
  update everwake.tenants set settings = jsonb_set(settings, '{retention,quiet_hours}', '{"from": "00:00", "to": "23:59"}') where id = t;
  assert everwake.retention_followups() = 0 or extract(hour from now() at time zone 'Africa/Cairo') * 60 + extract(minute from now() at time zone 'Africa/Cairo') >= 1439,
         'quiet hours';
  update everwake.tenants set settings = jsonb_set(settings, '{retention,quiet_hours}', '{"from": "00:00", "to": "00:00"}') where id = t;

  -- ---- STOP / START on WhatsApp ----
  r := everwake.intake(base || jsonb_build_object('external_id', 'stop1', 'wa_id', '201055550004', 'phone', '201055550004', 'text', 'STOP'));
  assert r ->> 'route' = 'opted_out', r::text;
  assert (select marketing_opt_out and not marketing_opt_in from everwake.customers where tenant_id = t and wa_id = '201055550004');
  assert exists (select 1 from everwake.messages where wa_id = '201055550004' and direction = 'outbound' and body like '%START%'), 'the STOP is answered';
  r := everwake.intake(base || jsonb_build_object('external_id', 'start1', 'wa_id', '201055550004', 'phone', '201055550004', 'text', 'start'));
  assert r ->> 'route' = 'opted_in', r::text;
  assert (select not marketing_opt_out and marketing_opt_in from everwake.customers where tenant_id = t and wa_id = '201055550004');
  r := everwake.intake(base || jsonb_build_object('external_id', 'start2', 'wa_id', '201055550004', 'phone', '201055550004', 'text', 'start'));
  assert r ->> 'route' <> 'opted_in', 'START only means something after STOP';

  -- ---- on WhatsApp the guest's own codes reach the cart ----
  r := everwake.intake(base || jsonb_build_object('external_id', 'hi1', 'wa_id', '201055550001', 'phone', '201055550001', 'text', 'عايز اطلب'));
  ctx := everwake.cart_context(t, '201055550001', null);
  assert exists (select 1 from jsonb_array_elements(ctx -> 'rewards') x where x ->> 'code' = v_code and x ->> 'promo_code' like 'RW-%'), ctx -> 'rewards';
  -- a WhatsApp order whose cart carries the code uses it when placed
  update everwake.rewards set expires_at = now() + interval '5 days' where code = v_code;
  insert into everwake.orders (tenant_id, order_no, wa_id, customer_id, branch_id, status, source, cart, applied_offers, total)
  values (t, 'RW-T1', '201055550001', v_cust, zam, 'draft', 'whatsapp_agent', jsonb_build_object('items', '[]'::jsonb, 'reward_code', v_code),
          jsonb_build_array(jsonb_build_object('id', gift, 'amount', 50)), 190)
  returning * into o;
  assert (select redeemed_at is null from everwake.rewards where code = v_code), 'a draft does not use it';
  update everwake.orders set status = 'placed', placed_at = now() where id = o.id;
  assert (select redeemed_order_id from everwake.rewards where code = v_code) = o.id, 'placed: used';

  -- ---- the analytics page ----
  r := everwake.retention_stats(t, now() - interval '1 day', now() + interval '1 day');
  assert (r -> 'ratings' ->> 'count')::int = 2 and (r -> 'ratings' ->> 'average')::numeric = 3
     and (r -> 'ratings' -> 'by_star' ->> '5')::int = 1 and (r -> 'ratings' -> 'by_star' ->> '1')::int = 1
     and (r -> 'ratings' ->> 'google_clicks')::int = 1 and jsonb_array_length(r -> 'ratings' -> 'latest_low') = 1, r -> 'ratings';
  assert (r -> 'rewards' ->> 'claimed')::int = 2 and (r -> 'rewards' ->> 'redeemed')::int >= 2 and (r -> 'rewards' ->> 'revenue')::numeric > 0, r -> 'rewards';
  assert (r -> 'referrals' ->> 'friends')::int = 1 and (r -> 'referrals' ->> 'friends_ordered')::int = 1, r -> 'referrals';
  assert (r -> 'followups' ->> 'sent')::int >= 2 and r -> 'followups' -> 'by_kind' ? 'birthday', r -> 'followups';   -- (the win-back row was cleared for the quiet-hours check)
end $$;

-- who may see it: a member reads their restaurant's gifts and ratings, a stranger nothing
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
do $$
begin
  assert (select count(*) from everwake.push_subscriptions) = 0;
exception when insufficient_privilege then null;     -- not even the table
end $$;
reset role;
select set_config('request.jwt.claims', '', false);
