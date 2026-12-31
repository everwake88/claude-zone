-- the website chat: what a visitor's browser may read, and what a token on a public page may not do
\set ON_ERROR_STOP on
begin;
do $$
declare r jsonb; v text := repeat('a1b2c3d4', 4); w text := repeat('z9y8x7w6', 4); ag uuid; ch uuid; c uuid; cu uuid; other uuid; j jsonb;
begin
  select agency_id, id into ag, ch from travel.channels where webhook_token = 'demo-web-token';
  -- a visitor writes, the agent answers, and their browser reads both
  r := travel.intake(jsonb_build_object('provider', 'web', 'token', 'demo-web-token', 'thread_key', v, 'reply_to', v, 'identities', jsonb_build_array(jsonb_build_object('kind', 'web', 'value', v)), 'text', 'Do you have Sharm?', 'kind', 'text', 'external_id', 'w-1'));
  assert r ->> 'route' = 'agent', r::text; c := (r ->> 'conversation_id')::uuid; cu := (r ->> 'customer_id')::uuid;
  j := travel.chat_view('demo-web-token', v); assert (j ->> 'busy')::boolean and jsonb_array_length(j -> 'messages') = 1 and j #>> '{messages,0,by}' = 'me' and j #>> '{messages,0,ext}' = 'w-1', j::text;
  perform travel.log_reply(jsonb_build_object('conversation_id', c, 'upto_message_id', r -> 'message_id', 'text', 'We do. When?'));
  j := travel.chat_view('demo-web-token', v); assert not (j ->> 'busy')::boolean and j #>> '{messages,1,by}' = 'agent' and j #>> '{messages,1,text}' = 'We do. When?', j::text;
  assert jsonb_array_length(travel.chat_view('demo-web-token', v, (j #>> '{messages,0,id}')::bigint) -> 'messages') = 1, 'only what is new';
  -- nothing private travels with it, and nobody else sees it
  assert not (j -> 'agency' -> 'profile' ?| array['bank', 'instapay', 'permissions', 'quick_replies', 'tone', 'about']), j::text;
  assert travel.chat_view('demo-web-token', w) -> 'messages' = '[]' and travel.chat_view('demo-web-token', '') -> 'messages' = '[]' and travel.chat_view('demo-web-token', 'web-4410') -> 'messages' = '[]', 'short numbers can be guessed: never answered';
  assert travel.chat_view('demo-whatsapp-token', v) is null and travel.chat_view('nope', v) is null, 'only a website chat has a page';
  -- the public token does not pass for WhatsApp
  assert travel.intake(jsonb_build_object('provider', 'evolution', 'token', 'demo-web-token', 'thread_key', '201009990009', 'identities', '[{"kind": "phone", "value": "201009990009"}]'::jsonb, 'text', 'my bookings?', 'external_id', 'x1')) ->> 'route' = 'bad_token';
  -- a number typed in the chat is a hint: the person who really has it starts their own record, and staff decide
  perform travel.tool_update_trip(x, '{"phone": "01009990077"}') from travel.conversations x where x.id = c;
  assert (select phone from travel.customers where id = cu) = '201009990077' and not exists (select 1 from travel.customer_identities where kind = 'phone' and value = '201009990077');
  r := travel.intake('{"provider": "evolution", "token": "demo-whatsapp-token", "thread_key": "201009990077", "identities": [{"kind": "phone", "value": "201009990077"}], "text": "hello", "external_id": "x2"}'); other := (r ->> 'customer_id')::uuid;
  assert other <> cu, 'not joined by a typed number'; assert exists (select 1 from travel.merge_suggestions where keep_id = cu and merge_id = other), 'staff are asked';
  r := travel.intake('{"provider": "evolution", "token": "demo-whatsapp-token", "thread_key": "201009990077", "identities": [{"kind": "phone", "value": "201009990077"}], "text": "again", "external_id": "x3"}'); assert (r ->> 'customer_id')::uuid = other, 'and stays themselves';
  -- but a customer brought in from the agency's old system is recognised at once
  insert into travel.customers (agency_id, name, phone) values (ag, 'From Excel', '201009990088') returning id into cu;
  r := travel.intake('{"provider": "evolution", "token": "demo-whatsapp-token", "thread_key": "201009990088", "identities": [{"kind": "phone", "value": "201009990088"}], "text": "hello", "external_id": "x4"}'); assert (r ->> 'customer_id')::uuid = cu, r::text;
end $$;
-- the page's own role can call it, and nothing underneath it
set local role travel_app; select set_config('travel.agency_id', '', true);
do $$ begin
  assert travel.chat_view('demo-web-token') -> 'agency' ->> 'name' is not null; assert (select count(*) from travel.messages) = 0 and (select count(*) from travel.channels) = 0;
  assert travel.public_lang('p', 'sahab/umrah-premium') = 'ar' and travel.public_lang('t', 'nope') is null and travel.invoice_view('nope') is null;
end $$;
rollback;
