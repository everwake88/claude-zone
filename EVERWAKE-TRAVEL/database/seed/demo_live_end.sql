-- ---- in a live system: nothing the demo writes ever leaves ----------------------------------------------------------------
-- The clock treats the demo like any agency: reminders, follow-ups, campaigns. Its people are invented, so those messages are
-- marked sent the moment they are queued. A real channel added to the demo later answers real people as usual.
create or replace function travel.demo_keeps_quiet() returns trigger language plpgsql as $$
begin
  if new.channel_id is null or new.channel_id in (md5('sahab:wa')::uuid, md5('sahab:web')::uuid, md5('sahab:ig')::uuid) or new.to_address ~ '^\+?(20190555|20190556|90100000|96610500|97110500|960555)' or new.to_address like '%.example' then
    -- a colleague's own reply is in the chat already; anything else is written there now, as a real send does
    if new.source = 'staff' then update travel.outbox set status = 'sent', sent_at = now() where id = new.id; else perform travel.outbox_done(new.id, true, null, null); end if;
  end if;
  return null;
end $$;
drop trigger if exists demo_keeps_quiet on travel.outbox;
create trigger demo_keeps_quiet after insert on travel.outbox for each row when (new.status = 'queued' and new.agency_id = '8697f470-44f5-76c4-31e9-3db44915fbad') execute function travel.demo_keeps_quiet();
do $$ declare o record; begin for o in select id from travel.outbox where agency_id = md5('sahab:agency')::uuid and status = 'queued' order by id loop perform travel.outbox_done(o.id, true, null, null); end loop; end $$;

-- the reminders that are due now, so they too get a time in the past below
select travel.clock();

-- ---- not everything happened this minute -----------------------------------------------------------------------------------
do $$
declare g uuid := md5('sahab:agency')::uuid; f timestamptz := now() - interval '5 minutes'; x record;
begin
  -- the Umrah group signed up over the last two weeks
  for x in select b.id, b.conversation_id, b.quote_id, b.lead_id, b.customer_id, make_interval(days => 1 + (row_number() over (order by b.number desc))::int * 2, hours => (row_number() over (order by b.number))::int) as ago
             from travel.bookings b where b.agency_id = g and b.created_at > f and not exists (select 1 from travel.messages m where m.conversation_id = b.conversation_id and m.author = 'customer') loop
    update travel.bookings set created_at = created_at - x.ago, confirmed_at = confirmed_at - x.ago + interval '5 hours', updated_at = updated_at - x.ago + interval '5 hours' where id = x.id;
    update travel.booking_history set at = at - x.ago where booking_id = x.id; update travel.events set at = at - x.ago where booking_id = x.id or customer_id = x.customer_id;
    update travel.payments set created_at = created_at - x.ago + interval '3 hours', paid_at = paid_at - x.ago + interval '3 hours' where booking_id = x.id and status = 'received';
    update travel.supplier_requests set sent_at = sent_at - x.ago, answered_at = answered_at - x.ago + interval '4 hours' where booking_id = x.id;
    update travel.quotes set created_at = created_at - x.ago, sent_at = sent_at - x.ago, decided_at = decided_at - x.ago where id = x.quote_id; update travel.leads set created_at = created_at - x.ago where customer_id = x.customer_id; update travel.customers set created_at = created_at - x.ago, first_seen_at = first_seen_at - x.ago where id = x.customer_id;
    update travel.messages set created_at = created_at - x.ago where conversation_id = x.conversation_id; update travel.conversations set created_at = created_at - x.ago, last_outbound_at = last_outbound_at - x.ago where id = x.conversation_id;
  end loop;
  -- today's chats: spread over the last hours, a few minutes between the lines
  for x in select v.id, (row_number() over (order by (v.attention is not null) desc, v.id))::int as n from travel.conversations v where v.agency_id = g and greatest(v.last_inbound_at, v.last_outbound_at) > f loop
    update travel.messages m set created_at = now() - make_interval(mins => 4 + (x.n - 1) * 26 + k.back * 2, secs => case when m.direction = 'in' then 41 else 25 end) from (select id, (row_number() over (order by id desc))::int / 2 as back from travel.messages where conversation_id = x.id) k where k.id = m.id;
    update travel.conversations v set last_inbound_at = (select max(created_at) from travel.messages where conversation_id = v.id and direction = 'in'), last_outbound_at = (select max(created_at) from travel.messages where conversation_id = v.id and direction = 'out') where id = x.id;
  end loop;
  update travel.events e set at = now() - make_interval(mins => 3 + k.n * 7) from (select id, (row_number() over (order by id desc))::int as n from travel.events where agency_id = g and at > f) k where k.id = e.id;
  update travel.notifications e set created_at = now() - make_interval(mins => 5 + k.n * 17), read_at = case when k.n > 4 then now() - make_interval(mins => k.n * 9) end from (select id, (row_number() over (order by id desc))::int as n from travel.notifications where agency_id = g and created_at > f) k where k.id = e.id;
  update travel.tasks e set created_at = now() - make_interval(mins => 20 + k.n * 47) from (select id, (row_number() over (order by id desc))::int as n from travel.tasks where agency_id = g and created_at > f) k where k.id = e.id;
  update travel.documents e set created_at = now() - make_interval(mins => 35 + k.n * 52) from (select id, (row_number() over (order by id))::int as n from travel.documents where agency_id = g and created_at > f) k where k.id = e.id;
  update travel.supplier_requests set sent_at = now() - interval '7 hours' where agency_id = g and status in ('sent', 'viewed') and sent_at > f;
  update travel.leads e set updated_at = now() - make_interval(mins => 9 + k.n * 73) from (select id, (row_number() over (order by id))::int as n from travel.leads where agency_id = g and updated_at > f) k where k.id = e.id;
  update travel.payments set created_at = now() - interval '50 minutes', paid_at = now() - interval '55 minutes' where agency_id = g and status = 'to_check' and created_at > f;
end $$;
-- link codes nobody can read in the source
update travel.channels set webhook_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), name = name || ' (demo)' where agency_id = md5('sahab:agency')::uuid;
update travel.suppliers set portal_token = replace(gen_random_uuid()::text, '-', '') where agency_id = md5('sahab:agency')::uuid;
-- the invented colleagues are names on the screen: they have no password and no rights over other agencies
update travel.users set is_platform_admin = false where id in (select md5('sahab:u' || n)::uuid from generate_series(1, 5) n);
insert into travel.agency_members (agency_id, user_id, role, title, takes_assignments) select md5('sahab:agency')::uuid, id, 'owner', 'Everwake', false from travel.users where is_platform_admin and active on conflict (agency_id, user_id) do nothing;
reset search_path;
select 'Sahab Travel is ready' as result, (select count(*) from travel.customers where agency_id = a.id) as customers, (select count(*) from travel.bookings where agency_id = a.id) as bookings, (select count(*) from travel.messages where agency_id = a.id) as messages from travel.agencies a where slug = 'sahab';
