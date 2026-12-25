begin; \i tests/_setup.sql
do $$
declare q jsonb; r jsonb; cu uuid := pg_temp.id('c:1'); d date := current_date + 60; q1 travel.quotes%rowtype; q2 travel.quotes%rowtype; b1 jsonb; b2 jsonb; spec jsonb; lowest numeric; left0 int; v jsonb; n int;
begin
  perform pg_temp.fill('coral', 'water', d, 7, 1);
  spec := jsonb_build_object('customer_id', cu, 'adults', 2, 'items', jsonb_build_array(jsonb_build_object('kind', 'hotel', 'product_id', pg_temp.id('h:coral'), 'room_type_id', pg_temp.id('r:coral:water'), 'meal_plan', 'HB', 'check_in', d, 'nights', 7), jsonb_build_object('kind', 'extra', 'product_id', pg_temp.id('x:decor'), 'date', d, 'optional', true)));
  q := travel.create_quote(pg_temp.ag(), spec); assert (q ->> 'ok')::boolean, 'quote ' || q::text;
  select * into q1 from travel.quotes where id = (q ->> 'quote_id')::uuid;
  assert q1.total = 3751 and q1.deposit = ceil(3751 * 0.3), 'the extra is not in the total: ' || q1.total;
  -- a line that cannot be priced means no offer at all, and the reason
  r := travel.create_quote(pg_temp.ag(), jsonb_set(spec, '{items,0,nights}', '1')); assert not (r ->> 'ok')::boolean and r -> 'problems' -> 0 ->> 'reason' = 'min_nights', 'problems ' || r::text;
  -- somebody else's product
  r := travel.create_quote(pg_temp.ag(), jsonb_build_object('customer_id', cu, 'items', jsonb_build_array(jsonb_build_object('kind', 'hotel', 'product_id', gen_random_uuid())))); assert r -> 'problems' -> 0 ->> 'reason' = 'not_in_catalog', 'not ours ' || r::text;
  -- the agent cannot write a line of its own
  r := travel.create_quote(pg_temp.ag(), jsonb_build_object('customer_id', cu, 'items', '[{"kind": "custom", "title": "Gift", "price": 1}]'::jsonb), 'agent'); assert not (r ->> 'ok')::boolean, 'custom lines are for staff';

  -- a lower price: half the room, then the rest, then no
  lowest := ceil(greatest(q1.cost / 0.92, 3751 * 0.95));
  r := travel.ask_discount(q1.id, 3000, 'too expensive'); assert (r ->> 'ok')::boolean and (r ->> 'new_total')::numeric > lowest, 'first ' || r::text;
  r := travel.ask_discount(q1.id, 3000, 'still'); assert (r ->> 'new_total')::numeric = lowest, 'second ' || r::text || ' ' || lowest;
  r := travel.ask_discount(q1.id, 3000, 'again'); assert not (r ->> 'ok')::boolean and r ->> 'reason' = 'no_more_room', 'third ' || r::text;
  r := travel.ask_discount(q1.id, 3000, 'staff', pg_temp.id('u2')); assert r ->> 'reason' = 'below_minimum_margin', 'sales cannot go under the margin';
  r := travel.ask_discount(q1.id, 3400, 'manager', pg_temp.id('u1'), true); assert (r ->> 'ok')::boolean and (select total from travel.quotes where id = q1.id) = 3400, 'a manager can ' || r::text;

  -- the customer's page: no costs; opening it counts
  v := travel.quote_view(q1.token, true); assert v::text !~* '"(cost|source_cost|markup_pct|priced)"' and (select views from travel.quotes where id = q1.id) = 1, 'public page ' || v::text;
  assert travel.quote_view('nonsense', true) is null, 'wrong link';

  -- a change keeps the number
  q := travel.create_quote(pg_temp.ag(), spec || jsonb_build_object('replaces', q1.id)); select * into q2 from travel.quotes where id = (q ->> 'quote_id')::uuid;
  assert q2.number = q1.number and q2.version = 2 and (select status from travel.quotes where id = q1.id) = 'replaced', 'version 2';
  assert not (travel.book_quote(q1.id) ->> 'ok')::boolean, 'the old version cannot be booked';

  -- pressed twice: one booking. The last villa goes with it, and the extra only when chosen
  b1 := travel.accept_quote(q2.token, array(select id from travel.quote_items where quote_id = q2.id and optional)); b2 := travel.accept_quote(q2.token);
  assert (b1 ->> 'ok')::boolean and b2 ->> 'number' = b1 ->> 'number' and (b2 ->> 'already')::boolean, 'twice ' || b1::text || b2::text;
  assert (select count(*) from travel.booking_items i join travel.bookings b on b.id = i.booking_id where b.number = b1 ->> 'number') = 2, 'with the extra';
  assert (select min(total - sold) from travel.allotments where room_type_id = pg_temp.id('r:coral:water') and day between d and d + 6) = 0, 'the villa is held';
  assert not b1 ? 'booking_id', 'no internal ids on a public page';
  -- our villas are gone, the hotel may have more: still offered, but said to be on request
  r := travel.create_quote(pg_temp.ag(), spec || jsonb_build_object('customer_id', pg_temp.id('c:2'))); assert (r ->> 'to_confirm')::boolean, 'to be confirmed ' || r::text;
  -- a stop-sale is a no
  update travel.allotments set stop_sale = true where room_type_id = pg_temp.id('r:coral:water') and day = d + 2;
  r := travel.create_quote(pg_temp.ag(), spec || jsonb_build_object('customer_id', pg_temp.id('c:2'))); assert not (r ->> 'ok')::boolean and r::text ~ 'sold_out', 'stop sale ' || r::text;
  update travel.allotments set stop_sale = false where room_type_id = pg_temp.id('r:coral:water') and day = d + 2;
  -- cancelled: it is free again
  r := travel.set_booking_status((select id from travel.bookings where number = b1 ->> 'number'), 'cancelled', pg_temp.id('u1'), 'changed their mind'); assert (r ->> 'ok')::boolean, 'cancel ' || r::text;
  assert (select min(total - sold) from travel.allotments where room_type_id = pg_temp.id('r:coral:water') and day between d and d + 6) = 1, 'the villa is back';

  -- two offers for one villa: the first to book holds it, the second is asked of the hotel
  q := travel.create_quote(pg_temp.ag(), spec || jsonb_build_object('customer_id', pg_temp.id('c:2'))); r := travel.create_quote(pg_temp.ag(), spec || jsonb_build_object('customer_id', pg_temp.id('c:4')));
  b1 := travel.book_quote((q ->> 'quote_id')::uuid); b2 := travel.book_quote((r ->> 'quote_id')::uuid);
  assert (select held from travel.booking_items where booking_id = (b1 ->> 'booking_id')::uuid and kind = 'hotel') and not (select held from travel.booking_items where booking_id = (b2 ->> 'booking_id')::uuid and kind = 'hotel'), 'one villa, held once';
  assert (select max(sold - total) from travel.allotments where room_type_id = pg_temp.id('r:coral:water') and day between d and d + 6) = 0, 'never oversold';

  -- expired
  q := travel.create_quote(pg_temp.ag(), jsonb_build_object('customer_id', cu, 'adults', 2, 'items', jsonb_build_array(jsonb_build_object('kind', 'hotel', 'product_id', pg_temp.id('h:nabq'), 'room_type_id', pg_temp.id('r:nabq:std'), 'meal_plan', 'AI', 'check_in', d, 'nights', 3))));
  update travel.quotes set valid_until = now() - interval '1 minute' where id = (q ->> 'quote_id')::uuid; assert travel.accept_quote(q ->> 'token') ->> 'reason' = 'quote_expired', 'expired';
end $$; rollback;
