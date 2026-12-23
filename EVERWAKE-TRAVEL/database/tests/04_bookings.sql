begin; \i tests/_setup.sql
do $$
declare q jsonb; r jsonb; bk uuid; b travel.bookings%rowtype; d date := current_date + 60; s travel.supplier_requests%rowtype; v jsonb; its jsonb; pid uuid; ck jsonb; ms int;
begin
  q := travel.create_quote(pg_temp.ag(), jsonb_build_object('customer_id', pg_temp.id('c:1'), 'conversation_id', null, 'adults', 2, 'child_ages', '[1]'::jsonb, 'items', jsonb_build_array(
     jsonb_build_object('kind', 'hotel', 'product_id', pg_temp.id('h:citrus'), 'room_type_id', pg_temp.id('r:citrus:std'), 'meal_plan', 'UAI', 'check_in', d, 'nights', 7), jsonb_build_object('kind', 'transfer', 'product_id', pg_temp.id('x:ayt-van'), 'date', d))));
  r := travel.book_quote((q ->> 'quote_id')::uuid, 'staff', pg_temp.id('u2')); bk := (r ->> 'booking_id')::uuid; assert r ->> 'status' = 'requested', 'a request, not a booking';
  assert (select count(*) from travel.booking_travelers where booking_id = bk) = 3 and (select count(*) from travel.booking_travelers where booking_id = bk and kind = 'infant') = 1, 'a line for each person';
  -- nobody can type "confirmed"
  assert travel.set_booking_status(bk, 'confirmed', pg_temp.id('u1')) ->> 'reason' = 'confirmed_only_by_suppliers_and_payment', 'confirmed cannot be set';
  assert not (travel.set_booking_status(bk, 'travelling', pg_temp.id('u1')) ->> 'ok')::boolean, 'nor skipped to';
  -- money first: still not confirmed
  perform travel.record_payment(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'method', 'cash', 'amount', (select deposit from travel.bookings where id = bk)), pg_temp.id('u5'));
  assert (select status from travel.bookings where id = bk) = 'requested', 'a deposit alone confirms nothing';
  -- two suppliers, two messages, each with its own lines
  r := travel.ask_suppliers(bk, pg_temp.id('u4')); assert (r ->> 'asked')::int = 2 and (select status from travel.bookings where id = bk) = 'confirming', 'asked ' || r::text;
  assert (select count(*) from travel.outbox where source = 'supplier' and ref ->> 'booking_id' = bk::text) = 2, 'two messages';
  select * into s from travel.supplier_requests where booking_id = bk and supplier_id = pg_temp.id('s:citrus');
  v := travel.supplier_request_view(s.token); assert jsonb_array_length(v -> 'items') = 1 and v -> 'items' -> 0 ->> 'net' = '896.00' and v::text !~ '"price"', 'the supplier sees what we pay, not what we sell for ' || v::text;
  assert v::text !~ 'IBAN|iban|EG00', 'nor our bank details';
  -- every line needs an answer; a line of another supplier is ignored
  assert travel.supplier_answer(s.token, '{"items": {}}', '', '', '') ->> 'reason' = 'answer_every_line', 'half an answer';
  r := travel.supplier_answer(s.token, jsonb_build_object('items', jsonb_build_object(s.item_ids[1], 'confirmed', (select item_ids[1] from travel.supplier_requests where booking_id = bk and supplier_id = pg_temp.id('s:anat')), 'declined')), 'CB-1', '', 'Elif'); assert (r ->> 'ok')::boolean and (r ->> 'declined')::int = 0, 'answered ' || r::text;
  assert travel.supplier_answer(s.token, '{}', '', '', '') ->> 'reason' = 'already_confirmed', 'once';
  assert (select status from travel.bookings where id = bk) = 'confirming', 'one of two';
  select * into s from travel.supplier_requests where booking_id = bk and supplier_id = pg_temp.id('s:anat'); perform travel.supplier_answer(s.token, jsonb_build_object('items', jsonb_build_object(s.item_ids[1], 'declined')), '', 'no van that day', '');
  assert (select status from travel.bookings where id = bk) = 'confirming' and exists (select 1 from travel.tasks where booking_id = bk and title like 'Find an alternative%'), 'declined: a task';
  perform travel.set_item(s.item_ids[1], 'confirmed', 'AG-2', pg_temp.id('u4')); select * into b from travel.bookings where id = bk; assert b.status = 'confirmed' and b.confirmed_at is not null, 'both confirmed and the deposit is in';

  -- a transfer sent by the customer waits for a person
  r := travel.record_payment(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'method', 'bank_transfer', 'amount', 20000, 'currency', 'EGP', 'status', 'to_check')); pid := (r ->> 'payment_id')::uuid;
  assert (r -> 'money' ->> 'to_check')::numeric = 410 and (r -> 'money' ->> 'paid')::numeric = b.deposit, 'not counted yet ' || r::text;
  perform travel.check_payment(pid, true, '', pg_temp.id('u5')); assert (travel.booking_money(bk) ->> 'paid')::numeric = b.deposit + 410, 'counted, in the booking''s currency';
  assert not (travel.check_payment(pid, true) ->> 'ok')::boolean, 'once';
  assert travel.record_payment(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'direction', 'refund', 'amount', 99999)) ->> 'reason' = 'more_than_was_paid', 'refund more than was paid';
  assert travel.record_payment(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'amount', 100, 'currency', 'JPY')) ->> 'reason' = 'no_exchange_rate', 'unknown currency';
  r := travel.issue_invoice(bk); assert (r ->> 'ok')::boolean and (travel.issue_invoice(bk) ->> 'already')::boolean, 'one invoice';
  assert (select sum((l ->> 'amount')::numeric) from travel.invoices i, jsonb_array_elements(i.lines) l where i.id = (r ->> 'id')::uuid) = b.total, 'lines add up';

  -- documents: 3 people × passport + photo
  ck := travel.doc_checklist(bk); assert (ck ->> 'needed')::int = 6 and (ck ->> 'missing')::int = 6, 'checklist ' || ck::text;
  update travel.booking_travelers set full_name = 'MONA AHMED ALI' where booking_id = bk and position = 1;
  r := travel.file_document(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'kind', 'passport', 'extracted', jsonb_build_object('full_name', 'Mona Ahmed Ali Hassan', 'number', 'a1234567', 'birth_date', '1994-03-02', 'expiry_date', d + 40, 'sex', 'F', 'nationality', 'EGY')));
  assert r ->> 'traveler' = 'MONA AHMED ALI' and r -> 'warnings' ? 'expires_within_6_months_of_return', 'filed under the right person, with a warning ' || r::text;
  assert (select passport_no = 'A1234567' and gender = 'f' and verified_at is null from travel.booking_travelers where booking_id = bk and position = 1), 'read, but not verified';
  perform travel.check_document((r ->> 'document_id')::uuid, true, '', pg_temp.id('u4')); assert (select verified_at is not null from travel.booking_travelers where booking_id = bk and position = 1), 'a person verified it';
  -- a name that is nobody's: left for staff
  update travel.booking_travelers set full_name = 'AHMED SALEM OMAR' where booking_id = bk and position = 0; update travel.booking_travelers set full_name = 'LINA AHMED SALEM' where booking_id = bk and position = 2;
  r := travel.file_document(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'kind', 'passport', 'extracted', '{"full_name": "John Smith"}'::jsonb)); assert not (r ->> 'filed_under_traveler')::boolean, 'never guessed ' || r::text;
  -- sent under a traveler, but with somebody else's name on it: kept, flagged, and nothing copied until a person has looked
  r := travel.file_document(pg_temp.ag(), jsonb_build_object('booking_id', bk, 'traveler_id', (select id from travel.booking_travelers where booking_id = bk and position = 2), 'kind', 'passport', 'extracted', '{"full_name": "John Smith", "number": "x99", "expiry_date": "2039-01-01"}'::jsonb));
  assert r -> 'warnings' ? 'name_differs' and (select passport_no is null from travel.booking_travelers where booking_id = bk and position = 2), 'a wrong name ' || r::text;
  perform travel.check_document((r ->> 'document_id')::uuid, true, '', pg_temp.id('u4')); assert (select passport_no = 'X99' from travel.booking_travelers where booking_id = bk and position = 2), 'copied once a person says it is right';
  update travel.booking_travelers set passport_no = null, passport_expiry = null, verified_at = null where booking_id = bk and position = 2; delete from travel.documents where id = (r ->> 'document_id')::uuid;

  -- the customer's page shows no cost and no profit
  v := travel.trip_view(b.token); assert v -> 'money' ? 'balance' and v::text !~* '"(cost|profit|supplier_owed|net)"', 'trip page';
  r := travel.add_special(pg_temp.ag(), jsonb_build_object('customer_id', b.customer_id, 'booking_id', bk, 'request', 'Cake', 'category', 'anniversary')); perform travel.answer_special((r ->> 'special_id')::uuid, 'confirmed', '', pg_temp.id('u4')); assert (select status from travel.special_requests where id = (r ->> 'special_id')::uuid) = 'confirmed', 'special';
  perform travel.set_booking_status(bk, 'documents_issued', pg_temp.id('u4')); assert (select status from travel.bookings where id = bk) = 'documents_issued', 'issued';
  -- cancelled after paying: a task to settle the refund
  perform travel.set_booking_status(bk, 'cancelled', pg_temp.id('u1')); assert exists (select 1 from travel.tasks where booking_id = bk and title like 'Settle the refund%' and status = 'open'), 'refund task';
end $$;
-- the supplier's own page
do $$
declare v jsonb; begin
  v := travel.supplier_portal('demo-supplier-citrus'); assert v -> 'supplier' ->> 'name' = 'Citrus Bay Resorts' and jsonb_array_length(v -> 'products') = 2, 'portal ' || left(v::text, 300);
  assert (travel.supplier_set_allotment('demo-supplier-citrus', pg_temp.id('h:citrus'), pg_temp.id('r:citrus:std'), current_date + 5, current_date + 7, 3, false) ->> 'days')::int = 3, 'their rooms';
  assert not (travel.supplier_set_allotment('demo-supplier-citrus', pg_temp.id('h:palm'), null, current_date, current_date, 3, false) ->> 'ok')::boolean, 'not another supplier''s hotel';
  perform travel.supplier_propose_rate('demo-supplier-citrus', pg_temp.id('h:citrus'), pg_temp.id('r:citrus:std'), 'UAI', current_date + 5, current_date + 90, 10, 'EUR'); assert not exists (select 1 from travel.rate_plans where cost = 10 and active), 'a proposed rate is off until somebody looks';
end $$; rollback;
