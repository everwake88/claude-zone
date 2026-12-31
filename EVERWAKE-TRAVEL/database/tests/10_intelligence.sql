begin; \i tests/_setup.sql
do $$
declare a jsonb; f jsonb; ov jsonb; k uuid; r jsonb; g uuid := pg_temp.ag(); u uuid := pg_temp.id('u2'); t numeric;
begin
  ov := travel.overview(g); assert (ov ->> 'waiting_chats')::int >= 1 and (ov ->> 'questions')::int = 1 and jsonb_array_length(ov -> 'sales_days') = 30, 'overview ' || left(ov::text, 400);
  a := travel.analytics(g, current_date - 200, travel.today(g)); select sum(travel.to_base(g, total, currency)) into t from travel.bookings where status <> 'cancelled'; assert (a ->> 'sales')::numeric = t and (a ->> 'profit')::numeric < t, 'sales';
  assert (a -> 'funnel' ->> 'leads')::int >= (a -> 'funnel' ->> 'quoted')::int and (a -> 'funnel' ->> 'quoted')::int >= (a -> 'funnel' ->> 'booked')::int, 'the funnel narrows';
  assert (select sum((x ->> 'sales')::numeric) from jsonb_array_elements(a -> 'types') x) = t, 'types add up to sales';
  f := travel.forecast(g); assert (f ->> 'enough')::boolean and (f -> 'monthly' ->> 'low')::numeric <= (f -> 'monthly' ->> 'expected')::numeric, 'forecast ' || f::text;
  delete from travel.bookings where created_at < now() - interval '40 days'; f := travel.forecast(g); assert not (f ->> 'enough')::boolean and f -> 'monthly' = 'null', 'two months is not enough to say';
  -- the copilot looks things up
  assert jsonb_array_length(travel.copilot_read(g, 'find_customers', '{"text": "حسن رجب"}')) = 1 and jsonb_array_length(travel.copilot_read(g, 'find_bookings', '{"missing_documents": true}')) >= 5 and travel.copilot_read(g, 'today', '{}') ? 'departures', 'reads';
  assert travel.copilot_read(g, 'drop_tables', '{}') ? 'error', 'only what it may';
  -- and changes nothing until somebody presses Confirm, once
  insert into travel.copilot_actions (agency_id, user_id, action, args) values (g, u, 'create_task', '{"title": "Call the visa desk", "due_date": "2027-01-10"}') returning id into k; assert not exists (select 1 from travel.tasks where title = 'Call the visa desk'), 'only proposed';
  assert travel.copilot_run(k, pg_temp.id('u3')) ->> 'reason' = 'already_decided', 'not somebody else''s';
  r := travel.copilot_run(k, u); assert (r ->> 'ok')::boolean and exists (select 1 from travel.tasks where title = 'Call the visa desk'), 'done ' || r::text; r := travel.copilot_run(k, u); assert not (r ->> 'ok')::boolean and exists (select 1 from travel.audit_log where action = 'copilot_create_task'), 'done once, on the record';
  insert into travel.copilot_actions (agency_id, user_id, action, args) values (g, u, 'move_lead', '{"lead_id": "nope", "stage": "flying"}') returning id into k; assert not (travel.copilot_run(k, u) ->> 'ok')::boolean, 'nonsense fails cleanly';
end $$; rollback;
