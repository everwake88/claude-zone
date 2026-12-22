begin; \i tests/_setup.sql
do $$
declare m jsonb; m2 jsonb; c uuid; r jsonb; x jsonb; d date := current_date + 60; q jsonb; h text; n int; other uuid; tid bigint;
begin
  assert travel.intake('{"token": "wrong", "thread_key": "2010"}') ->> 'route' = 'bad_token' and travel.intake('{"thread_key": "2010"}') ->> 'route' = 'bad_token', 'a webhook without the secret is nothing';
  assert travel.intake('{"provider": "evolution", "token": "demo-whatsapp-token", "external_key": "someone-else", "thread_key": "2010"}') ->> 'route' = 'bad_token', 'another instance';
  m := pg_temp.say('201009990001', 'أهلاً', 'X1'); c := (m ->> 'conversation_id')::uuid; assert m ->> 'route' = 'agent', 'agent ' || m::text;
  assert pg_temp.say('201009990001', 'أهلاً', 'X1') ->> 'route' = 'duplicate', 'delivered twice';
  -- three quick messages, one reply
  m2 := pg_temp.say('201009990001', 'عايز أنطاليا'); assert not (travel.claim_turn(c, (m ->> 'message_id')::bigint) ->> 'go')::boolean and (travel.claim_turn(c, (m2 ->> 'message_id')::bigint) ->> 'go')::boolean, 'only the last one answers';
  assert (travel.still_newest(c, (m2 ->> 'message_id')::bigint) ->> 'go')::boolean, 'still newest';

  -- what it wants to know next
  r := travel.agent_tool(c, 'update_trip', '{"destination": "انطاليا", "customer_name": "Test Person", "children_without_age": 1, "budget": "٤٠٠٠", "budget_currency": "usd"}');
  assert r -> 'still_unknown' ? 'travel date' and r -> 'still_unknown' ? 'the children''s ages' and not r -> 'still_unknown' ? 'destination' and (r ->> 'we_sell_this_destination')::boolean, 'missing ' || r::text;
  assert (select budget from travel.leads where conversation_id = c) = 4000, 'arabic digits';
  r := travel.agent_tool(c, 'search_hotels', jsonb_build_object('destination', 'انطاليا', 'check_in', d, 'nights', 7, 'adults', 2)); h := r -> 'hotels' -> 0 -> 'options' -> 0 ->> 'ref'; assert h ~ '^H\d+$', 'refs ' || r::text;
  assert r::text !~ pg_temp.id('h:citrus')::text and r::text !~* '"(cost|supplier)', 'no ids, no costs';
  x := travel.agent_tool(c, 'search_hotels', jsonb_build_object('destination', 'انطاليا', 'check_in', d, 'nights', 7, 'adults', 2)); assert x -> 'hotels' -> 0 -> 'options' -> 0 ->> 'ref' = h, 'the same thing keeps its name';
  assert travel.agent_tool(c, 'build_offer', '{"options": ["H99"]}') ->> 'error' ~ 'no option H99', 'an invented option';
  assert travel.agent_tool(c, 'book_offer', '{"offer": "Q-2026-9999", "customer_said_yes": true}') ? 'error', 'an invented offer';
  -- another customer's offer cannot be reached from this chat
  assert travel.agent_tool(c, 'book_offer', jsonb_build_object('offer', (select number from travel.quotes where status = 'viewed' limit 1), 'customer_said_yes', true)) ? 'error', 'someone else''s offer';
  q := travel.agent_tool(c, 'build_offer', jsonb_build_object('options', jsonb_build_array(h))); assert q ->> 'offer' ~ '^Q-' and q ->> 'link' ~ '/q/', 'offer ' || q::text;
  -- a different party cannot be mixed into one offer
  r := travel.agent_tool(c, 'search_services', jsonb_build_object('destination', 'انطاليا', 'date', d, 'adults', 4)); assert travel.agent_tool(c, 'build_offer', jsonb_build_object('options', jsonb_build_array(h, r -> 'services' -> 0 -> 'ref'))) ->> 'error' ~ 'different number', 'party ' || r::text;
  assert not (travel.agent_tool(c, 'book_offer', jsonb_build_object('offer', q ->> 'offer')) ->> 'ok')::boolean is true, 'needs a yes';
  assert (select status from travel.quotes where number = q ->> 'offer') = 'draft', 'not sent until the link is';
  r := travel.log_reply(jsonb_build_object('conversation_id', c, 'upto_message_id', m2 -> 'message_id', 'text', 'العرض: ' || (q ->> 'link'), 'tools', '[{"name": "build_offer"}]'::jsonb, 'ai', '[{"step": "agent", "model": "gpt-6-luna-2026-10-01", "input": 10000, "cached": 8000, "written": 1000, "output": 400}, {"step": "transcribe", "model": "gpt-transcribe", "seconds": 30}]'::jsonb));
  assert (select status from travel.quotes where number = q ->> 'offer') = 'sent' and (select stage from travel.leads where conversation_id = c) = 'quoted', 'sent with its link';
  assert not exists (select 1 from travel.messages where conversation_id = c and direction = 'in' and not answered), 'answered';
  assert (select sum(cost_usd) from travel.ai_usage where conversation_id = c) = round((1000 * 0.10 + 8000 * 0.01 + 1000 * 0.125 + 400 * 0.5) / 1e6 + 0.5 * 0.0045, 6), 'cost ' || (select sum(cost_usd) from travel.ai_usage where conversation_id = c);
  m := pg_temp.say('201009990001', 'موافق احجز'); r := travel.agent_tool(c, 'book_offer', jsonb_build_object('offer', q ->> 'offer', 'customer_said_yes', true)); assert (r ->> 'ok')::boolean and r ->> 'status' ~ 'NOT confirmed', 'booked ' || r::text;
  assert (travel.agent_tool(c, 'book_offer', jsonb_build_object('offer', q ->> 'offer', 'customer_said_yes', true)) ->> 'booking') = r ->> 'booking', 'once';
  x := travel.turn_context(c, (m ->> 'message_id')::bigint); assert x -> 'bookings' -> 0 ->> 'booking' = r ->> 'booking' and x -> 'history' -> -1 ->> 'new' = 'true' and x::text !~* '"(cost|profit|supplier_owed)"', 'context ' || left(x::text, 600);
  assert travel.agent_tool(c, 'delete_everything', '{}') ? 'error' and travel.agent_tool(c, 'search_hotels', '{"check_in": "tomorrow-ish", "nights": 3}') is not null, 'nonsense does not crash';

  -- a person takes over: the agent is quiet, and comes back
  perform travel.staff_send(c, 'معاك كريم من المبيعات', pg_temp.id('u2')); assert (select mode = 'human' and human_user_id = pg_temp.id('u2') from travel.conversations where id = c), 'taken over';
  m := pg_temp.say('201009990001', 'تمام'); assert m ->> 'route' = 'human' and not (travel.claim_turn(c, (m ->> 'message_id')::bigint) ->> 'go')::boolean, 'the agent waits';
  update travel.conversations set human_since = now() - interval '5 hours', last_outbound_at = now() - interval '5 hours' where id = c; assert pg_temp.say('201009990001', 'حد موجود؟') ->> 'route' = 'agent', 'nobody answered for two hours: the agent is back';
  -- typed on the agency's phone; and our own message coming back is not a person
  r := travel.intake(jsonb_build_object('provider', 'evolution', 'token', 'demo-whatsapp-token', 'thread_key', '201009990001', 'text', 'أيوة يا فندم معاك', 'external_id', 'P1', 'from_me', true, 'identities', '[{"kind": "phone", "value": "201009990001"}]'::jsonb)); assert r ->> 'route' = 'from_me' and (select mode from travel.conversations where id = c) = 'human', 'the phone';
  perform travel.hand_back(c, pg_temp.id('u2')); assert (select mode from travel.conversations where id = c) = 'ai', 'handed back';
  r := travel.intake(jsonb_build_object('provider', 'evolution', 'token', 'demo-whatsapp-token', 'thread_key', '201009990001', 'text', 'العرض: ' || (q ->> 'link'), 'external_id', 'P2', 'from_me', true, 'identities', '[]'::jsonb)); assert r ->> 'route' in ('own_echo', 'from_me'), 'echo';

  -- the agent asks the team; the answer wakes the chat
  perform travel.agent_tool(c, 'ask_team', '{"question": "هل في غرف متصلة؟"}'); select id into tid from travel.team_questions where conversation_id = c and answer is null; assert (select attention from travel.conversations where id = c) = 'question', 'waiting';
  update travel.conversations set mode = 'ai' where id = c; r := travel.answer_question(tid, 'أيوة متاحة', pg_temp.id('u3')); assert (r ->> 'wake')::boolean, 'wake';
  r := travel.intake(jsonb_build_object('provider', 'wake', 'token', 'demo-whatsapp-token', 'conversation_id', c)); assert r ->> 'route' = 'agent', 'woken ' || r::text;
  x := travel.turn_context(c, (r ->> 'message_id')::bigint); assert x -> 'team' -> 'answers' -> 0 ->> 'answer' = 'أيوة متاحة', 'the answer is in front of it';
  perform travel.log_reply(jsonb_build_object('conversation_id', c, 'upto_message_id', r -> 'message_id', 'text', 'الغرف المتصلة متاحة')); assert travel.intake(jsonb_build_object('provider', 'wake', 'token', 'demo-whatsapp-token', 'conversation_id', c)) ->> 'route' = 'nothing_to_say', 'told once';

  -- the same person on the website gives a number we know: suggested, not merged
  r := travel.intake('{"provider": "web", "token": "demo-web-token", "thread_key": "w-1", "name": "T", "text": "hi", "external_id": "w1", "identities": [{"kind": "web", "value": "w-1"}]}'); perform travel.agent_tool((r ->> 'conversation_id')::uuid, 'update_trip', '{"phone": "01009990001"}');
  assert exists (select 1 from travel.merge_suggestions where status = 'open' and merge_id = (r ->> 'customer_id')::uuid), 'suggested';
  assert travel.merge_customers((select customer_id from travel.conversations where id = c), (r ->> 'customer_id')::uuid), 'merged by staff'; assert (select customer_id from travel.conversations where id = (r ->> 'conversation_id')::uuid) = (select customer_id from travel.conversations where id = c), 'one person now';
  -- a merged person writing again stays one person
  r := travel.intake('{"provider": "web", "token": "demo-web-token", "thread_key": "w-1", "text": "again", "external_id": "w2", "identities": [{"kind": "web", "value": "w-1"}]}'); assert (r ->> 'customer_id')::uuid = (select customer_id from travel.conversations where id = c), 'still one';
  -- while onboarding, only test numbers
  update travel.agencies set status = 'onboarding' where id = pg_temp.ag(); assert pg_temp.say('201009990009', 'hi') ->> 'route' = 'not_live', 'not live';
  update travel.channels set test_numbers = '{01009990009}' where id = pg_temp.id('wa'); assert pg_temp.say('201009990009', 'hi again') ->> 'route' = 'agent', 'a test number';
  perform pg_temp.say('201009990009', 'STOP'); assert (select opted_out from travel.customers where phone = '201009990009'), 'opted out';
end $$; rollback;
