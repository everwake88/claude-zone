begin; \i tests/_setup.sql
delete from travel.outbox;
do $$
declare m jsonb; c uuid; d date := current_date + 60; s jsonb; q jsonb; n jsonb; bk uuid; o record; f int; t timestamptz;
begin
  update travel.agencies set quiet_from = '00:00', quiet_to = '00:00' where id = pg_temp.ag(); update travel.conversations set last_inbound_at = now(), last_outbound_at = now() - interval '1 minute';
  m := pg_temp.say('201009990002', 'عايز شرم'); c := (m ->> 'conversation_id')::uuid; perform travel.agent_tool(c, 'update_trip', '{"destination": "شرم", "customer_name": "سيد حسن"}'); perform travel.log_reply(jsonb_build_object('conversation_id', c, 'upto_message_id', m -> 'message_id', 'text', 'إمتى؟'));
  perform travel.clock(); assert not exists (select 1 from travel.outbox where conversation_id = c), 'too early'; assert (select clock_at from travel.platform) = now(), 'the clock leaves its mark, so a stopped engine is noticed';
  update travel.conversations set last_inbound_at = now() - interval '26 hours', last_outbound_at = now() - interval '25 hours' where id = c; perform travel.clock(); perform travel.clock();
  assert (select count(*) from travel.outbox where conversation_id = c and source = 'follow_up') = 1 and (select 'gone_quiet' = any (signals) from travel.conversations where id = c), 'one follow-up';
  assert (select body from travel.outbox where conversation_id = c) ~ 'سيد' , 'by name';
  update travel.conversations set last_inbound_at = now() - interval '80 hours', last_outbound_at = now() - interval '49 hours' where id = c; perform travel.clock(); update travel.conversations set last_inbound_at = now() - interval '210 hours', last_outbound_at = now() - interval '200 hours' where id = c; perform travel.clock();
  assert (select count(*) from travel.outbox where conversation_id = c and source = 'follow_up') = 2, 'never more than two';
  perform pg_temp.say('201009990002', 'أهلاً'); assert (select follow_ups_sent = 0 from travel.conversations where id = c), 'they answered: counted from zero';
  update travel.customers set opted_out = true where id = (m ->> 'customer_id')::uuid; update travel.conversations set last_inbound_at = now() - interval '26 hours', last_outbound_at = now() - interval '25 hours' where id = c; perform travel.clock(); assert (select count(*) from travel.outbox where conversation_id = c and source = 'follow_up') = 2, 'opted out: nothing';
  -- at night it waits for the morning
  update travel.agencies set quiet_from = ((now() at time zone timezone) - interval '1 hour')::time, quiet_to = ((now() at time zone timezone) + interval '2 hours')::time where id = pg_temp.ag(); t := travel.polite_time(pg_temp.ag()); assert t between now() + interval '119 minutes' and now() + interval '121 minutes', 'quiet hours ' || t;
  update travel.agencies set quiet_from = '00:00', quiet_to = '00:00' where id = pg_temp.ag();

  -- a trip: a week before, the day before the flight, arrival, home again
  select id into bk from travel.bookings where status = 'confirmed' and trip_type = 'family' limit 1; if bk is null then select id into bk from travel.bookings where status = 'confirmed' and departure_id is null limit 1; end if;
  update travel.bookings set status = 'confirmed', conversation_id = c, start_date = travel.today(pg_temp.ag()) + 7, end_date = travel.today(pg_temp.ag()) + 14, balance_due_on = travel.today(pg_temp.ag()) + 2 where id = bk; update travel.booking_items set start_date = travel.today(pg_temp.ag()) + 7 where booking_id = bk; delete from travel.payments where booking_id = bk; delete from travel.clock_log; delete from travel.outbox;
  perform travel.clock(); assert exists (select 1 from travel.outbox where ref ->> 'key' = 'trip_soon') and exists (select 1 from travel.outbox where ref ->> 'key' = 'balance_due'), 'a week before, and the balance';
  f := (select count(*) from travel.outbox); perform travel.clock(); assert (select count(*) from travel.outbox) = f, 'said once';
  update travel.bookings set start_date = travel.today(pg_temp.ag()) where id = bk; update travel.booking_items set start_date = travel.today(pg_temp.ag()) where booking_id = bk and kind = 'hotel'; perform travel.clock(); assert (select status from travel.bookings where id = bk) = 'travelling' and exists (select 1 from travel.outbox where ref ->> 'key' = 'checkin_today'), 'arrival day';
  update travel.bookings set end_date = travel.today(pg_temp.ag()) - 1 where id = bk; perform travel.clock(); assert (select status from travel.bookings where id = bk) = 'completed' and exists (select 1 from travel.outbox where ref ->> 'key' = 'welcome_home'), 'home';

  -- the outbox: claimed once, retried, then reported
  delete from travel.outbox; perform travel.queue_message(c, 'test', 'status'); select travel.outbox_claim() as j into o; assert o.j ->> 'provider' = 'evolution' and o.j ->> 'to' = '201009990002', 'claimed ' || o.j::text; assert not exists (select 1 from travel.outbox_claim()), 'once';
  perform travel.outbox_done((o.j ->> 'id')::bigint, false, null, 'HTTP 500'); assert (select status = 'queued' and not_before > now() from travel.outbox), 'again later';
  update travel.outbox set attempts = 3, status = 'sending'; perform travel.outbox_done((o.j ->> 'id')::bigint, false, null, 'HTTP 500'); assert (select status from travel.outbox) = 'failed' and exists (select 1 from travel.notifications where kind = 'send_failed'), 'the team is told';
  -- the official WhatsApp: outside 24 hours only a template
  update travel.channels set provider = 'cloud' where id = pg_temp.id('wa'); update travel.conversations set last_inbound_at = now() - interval '30 hours' where id = c; delete from travel.outbox; perform travel.queue_message(c, 'late', 'follow_up', '{"key": "follow_up"}'); n := (select jsonb_agg(x) from travel.outbox_claim() x); assert n is null and (select status from travel.outbox) = 'failed', 'outside the window ' || n::text;
  update travel.channels set config = config || '{"templates": {"follow_up": {"name": "travel_follow_up", "language": "ar"}}}' where id = pg_temp.id('wa'); delete from travel.outbox; perform travel.queue_message(c, 'late', 'follow_up', '{"key": "follow_up"}'); assert (select x -> 'template' ->> 'name' from travel.outbox_claim() x) = 'travel_follow_up', 'with a template';

  -- an offer runs out
  update travel.quotes set valid_until = now() - interval '1 minute' where status in ('sent', 'viewed'); perform travel.clock(); assert not exists (select 1 from travel.quotes where status in ('sent', 'viewed') and valid_until < now()), 'expired';
  -- files past their date lose their contents
  insert into travel.files (agency_id, name, bytes, delete_after) values (pg_temp.ag(), 'old-passport.jpg', 'x', current_date - 1); perform travel.clock(); assert (select bytes is null from travel.files where name = 'old-passport.jpg'), 'purged';
  -- a campaign leaves out who said stop
  insert into travel.campaigns (agency_id, name, message, segment, send_at) values (pg_temp.ag(), 'T', 'أهلاً {name}', '{}', now() - interval '1 minute'); perform travel.clock(); assert (select status = 'sent' and recipients > 0 from travel.campaigns where name = 'T') and not exists (select 1 from travel.campaign_recipients r join travel.customers x on x.id = r.customer_id where x.opted_out), 'campaign';
end $$; rollback;
