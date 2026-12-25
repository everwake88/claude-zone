-- =====================================================================
-- Everwake Travel · 009 · knowing how the business is doing
--
--   overview           the dashboard's first screen: what needs somebody now, what happens this week
--   analytics          a period: sales, profit, conversion step by step, destinations, channels, people, the AI
--   forecast           next months, from what is already booked and what past months did — or "not enough data yet"
--   copilot_read       what the staff copilot may look up
--   copilot_run        what it may do, once a person has pressed Confirm
-- Amounts are in the agency's base currency.
-- =====================================================================

create or replace function travel.to_base(p_agency uuid, p_amount numeric, p_currency text) returns numeric
language sql stable as $$ select round(p_amount * coalesce(travel.fx(p_agency, p_currency, (select base_currency from travel.agencies where id = p_agency)), 0), 2) $$;

create or replace function travel.overview(p_agency uuid) returns jsonb
language sql stable as $$
  with a as (select *, travel.today(id) as d, (now() at time zone timezone)::date as n from travel.agencies where id = p_agency),
  day0 as (select (a.d::timestamp at time zone a.timezone) as t from a),
  bk as (select b.*, travel.booking_money(b.id) as m from travel.bookings b where b.agency_id = p_agency and b.status not in ('cancelled', 'completed'))
  select jsonb_build_object('currency', a.base_currency, 'today', a.d,
    'waiting_chats', (select count(*) from travel.conversations where agency_id = p_agency and attention is not null) + (select count(*) from travel.conversations c where c.agency_id = p_agency and c.mode = 'human' and c.last_inbound_at > coalesce(c.last_outbound_at, '-infinity')),
    'questions', (select count(*) from travel.team_questions where agency_id = p_agency and answer is null),
    'payments_to_check', (select count(*) from travel.payments where agency_id = p_agency and status = 'to_check'),
    'documents_to_check', (select count(*) from travel.documents where agency_id = p_agency and status = 'received' and direction = 'in'),
    'to_verify', (select count(*) from bk where status = 'requested'), 'suppliers_waiting', (select count(*) from travel.supplier_requests where agency_id = p_agency and status in ('sent', 'viewed')),
    'declined_items', (select count(*) from travel.booking_items i join bk on bk.id = i.booking_id where i.status = 'declined'),
    'tasks_open', (select count(*) from travel.tasks where agency_id = p_agency and status = 'open'), 'tasks_late', (select count(*) from travel.tasks where agency_id = p_agency and status = 'open' and due_at < now()),
    'today_messages', (select count(*) from travel.messages, day0 where agency_id = p_agency and direction = 'in' and created_at >= day0.t),
    'today_leads', (select count(*) from travel.leads, day0 where agency_id = p_agency and created_at >= day0.t),
    'today_offers', (select count(*) from travel.quotes, day0 where agency_id = p_agency and sent_at >= day0.t),
    'today_bookings', (select count(*) from travel.bookings, day0 where agency_id = p_agency and created_at >= day0.t and status <> 'cancelled'),
    'today_received', (select coalesce(sum(travel.to_base(p_agency, amount, currency)), 0) from travel.payments, day0 where agency_id = p_agency and direction = 'in' and status = 'received' and paid_at >= day0.t),
    'month_sales', (select coalesce(sum(travel.to_base(p_agency, total, currency)), 0) from travel.bookings where agency_id = p_agency and status <> 'cancelled' and (created_at at time zone a.timezone)::date >= date_trunc('month', a.d)::date),
    'month_profit', (select coalesce(sum(travel.to_base(p_agency, total - cost, currency)), 0) from travel.bookings where agency_id = p_agency and status <> 'cancelled' and (created_at at time zone a.timezone)::date >= date_trunc('month', a.d)::date),
    -- the same number of days of last month, so the comparison is fair
    'last_month_sales', (select coalesce(sum(travel.to_base(p_agency, total, currency)), 0) from travel.bookings where agency_id = p_agency and status <> 'cancelled' and (created_at at time zone a.timezone)::date between (date_trunc('month', a.d) - interval '1 month')::date and (a.d - interval '1 month')::date),
    'to_collect', (select coalesce(sum(travel.to_base(p_agency, (m ->> 'balance')::numeric, currency)), 0) from bk where status in ('awaiting_payment', 'confirmed', 'documents_issued')),
    'travelling_now', (select count(*) from bk where status = 'travelling'), 'travellers_now', (select coalesce(sum(adults + cardinality(child_ages)), 0) from bk where status = 'travelling'),
    'departures', (select coalesce(jsonb_agg(x order by x ->> 'start_date'), '[]') from (select jsonb_build_object('id', b.id, 'number', b.number, 'title', b.title, 'customer', c.name, 'start_date', b.start_date, 'status', b.status, 'people', b.adults + cardinality(b.child_ages), 'balance', b.m -> 'balance', 'currency', b.currency, 'documents_missing', travel.doc_checklist(b.id) -> 'missing') as x
                     from bk b join travel.customers c on c.id = b.customer_id where b.start_date between a.d and a.d + 14 order by b.start_date limit 8) s),
    'hot_leads', (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('id', l.id, 'customer', c.name, 'customer_id', c.id, 'title', l.title, 'stage', l.stage, 'score', l.score, 'reasons', l.score_reasons, 'conversation_id', l.conversation_id, 'budget', l.budget, 'budget_currency', l.budget_currency) as x
                     from travel.leads l join travel.customers c on c.id = l.customer_id where l.agency_id = p_agency and l.stage not in ('won', 'lost') and l.score >= 45 order by l.score desc, l.updated_at desc limit 6) s),
    'sales_days', (select jsonb_agg(jsonb_build_object('day', d, 'sales', coalesce((select sum(travel.to_base(p_agency, b.total, b.currency)) from travel.bookings b where b.agency_id = p_agency and b.status <> 'cancelled' and (b.created_at at time zone a.timezone)::date = d), 0), 'bookings', (select count(*) from travel.bookings b where b.agency_id = p_agency and b.status <> 'cancelled' and (b.created_at at time zone a.timezone)::date = d)) order by d)
                      from (select generate_series(a.d - 29, a.d, interval '1 day')::date as d) g))
    from a
$$;

create or replace function travel.analytics(p_agency uuid, p_from date, p_to date) returns jsonb
language sql stable as $$
  with a as (select * from travel.agencies where id = p_agency),
  t as (select p_from::timestamp at time zone timezone as f, (p_to + 1)::timestamp at time zone timezone as u from a),
  b as (select x.*, travel.to_base(p_agency, x.total, x.currency) as sale, travel.to_base(p_agency, x.total - x.cost, x.currency) as gain from travel.bookings x, t where x.agency_id = p_agency and x.created_at >= t.f and x.created_at < t.u),
  ok as (select * from b where status <> 'cancelled'),
  l as (select x.*, exists (select 1 from travel.quotes q where q.lead_id = x.id) as quoted, exists (select 1 from travel.quotes q where q.lead_id = x.id and q.viewed_at is not null) as opened, exists (select 1 from travel.bookings k where k.lead_id = x.id and k.status <> 'cancelled') as booked
          from travel.leads x, t where x.agency_id = p_agency and x.created_at >= t.f and x.created_at < t.u),
  -- how long a customer waited: from their message to the next thing we sent
  waits as (select m.id, r.author, extract(epoch from r.created_at - m.created_at) as s from travel.messages m, t, lateral (select author, created_at from travel.messages x where x.conversation_id = m.conversation_id and x.direction = 'out' and x.id > m.id and x.author in ('agent', 'staff') order by x.id limit 1) r
             where m.agency_id = p_agency and m.direction = 'in' and m.author = 'customer' and m.created_at >= t.f and m.created_at < t.u
               and not exists (select 1 from travel.messages y where y.conversation_id = m.conversation_id and y.id = (select max(z.id) from travel.messages z where z.conversation_id = m.conversation_id and z.id < m.id) and y.direction = 'in'))
  select jsonb_build_object('currency', a.base_currency, 'from', p_from, 'to', p_to,
    'sales', (select coalesce(sum(sale), 0) from ok), 'profit', (select coalesce(sum(gain), 0) from ok), 'bookings', (select count(*) from ok), 'cancelled', (select count(*) from b where status = 'cancelled'), 'confirmed', (select count(*) from ok where confirmed_at is not null),
    'average', (select coalesce(round(avg(sale), 0), 0) from ok), 'travellers', (select coalesce(sum(adults + cardinality(child_ages)), 0) from ok),
    'received', (select coalesce(sum(travel.to_base(p_agency, amount, currency)) filter (where direction = 'in'), 0) from travel.payments, t where agency_id = p_agency and status = 'received' and paid_at >= t.f and paid_at < t.u),
    'refunded', (select coalesce(sum(travel.to_base(p_agency, amount, currency)) filter (where direction = 'refund'), 0) from travel.payments, t where agency_id = p_agency and status = 'received' and paid_at >= t.f and paid_at < t.u),
    'paid_out', (select coalesce(sum(travel.to_base(p_agency, amount, currency)) filter (where direction = 'out'), 0) from travel.payments, t where agency_id = p_agency and status = 'received' and paid_at >= t.f and paid_at < t.u),
    'discounts', (select coalesce(sum(travel.to_base(p_agency, d.granted, q.currency)), 0) from travel.discount_log d join travel.quotes q on q.id = d.quote_id, t where d.agency_id = p_agency and d.created_at >= t.f and d.created_at < t.u),
    'funnel', (select jsonb_build_object('leads', count(*), 'quoted', count(*) filter (where quoted), 'opened', count(*) filter (where opened), 'booked', count(*) filter (where booked), 'lost', count(*) filter (where stage = 'lost')) from l),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'sales', s, 'profit', g, 'bookings', n) order by m), '[]') from (select date_trunc('month', created_at at time zone a.timezone) as m, sum(sale) as s, sum(gain) as g, count(*) as n from ok group by 1) x),
    'destinations', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'name_ar', name_ar, 'bookings', n, 'sales', s, 'profit', g, 'leads', leads) order by s desc nulls last, leads desc), '[]') from (
        select d.name, coalesce(nullif(d.name_ar, ''), d.name) as name_ar, (select count(*) from ok join travel.leads y on y.id = ok.lead_id where y.destination_id = d.id) as n, (select coalesce(sum(ok.sale), 0) from ok join travel.leads y on y.id = ok.lead_id where y.destination_id = d.id) as s,
               (select coalesce(sum(ok.gain), 0) from ok join travel.leads y on y.id = ok.lead_id where y.destination_id = d.id) as g, (select count(*) from l where l.destination_id = d.id) as leads
          from travel.destinations d where d.agency_id = p_agency) x where n > 0 or leads > 0),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('type', ty, 'bookings', n, 'sales', s, 'profit', g) order by s desc), '[]') from (select coalesce(trip_type, 'other') as ty, count(*) as n, sum(sale) as s, sum(gain) as g from ok group by 1) x),
    'channels', (select coalesce(jsonb_agg(jsonb_build_object('channel', source, 'leads', n, 'booked', w) order by n desc), '[]') from (select source, count(*) as n, count(*) filter (where booked) as w from l group by 1) x),
    'made_by', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'bookings', n, 'sales', s)), '[]') from (select source, count(*) as n, sum(sale) as s from ok group by 1) x),
    'lost', (select coalesce(jsonb_agg(jsonb_build_object('reason', r, 'n', n) order by n desc), '[]') from (select coalesce(nullif(lost_reason, ''), 'not_said') as r, count(*) as n from l where stage = 'lost' group by 1) x),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', coalesce(nullif(u.name, ''), u.username), 'role', m.role, 'leads', (select count(*) from l where assigned_to = u.id), 'bookings', (select count(*) from ok where assigned_to = u.id), 'sales', (select coalesce(sum(sale), 0) from ok where assigned_to = u.id),
          'messages', (select count(*) from travel.messages x, t where x.agency_id = p_agency and x.user_id = u.id and x.created_at >= t.f and x.created_at < t.u), 'tasks_done', (select count(*) from travel.tasks x, t where x.agency_id = p_agency and x.done_by = u.id and x.done_at >= t.f and x.done_at < t.u),
          'tasks_late', (select count(*) from travel.tasks x where x.agency_id = p_agency and x.assignee_id = u.id and x.status = 'open' and x.due_at < now())) order by m.created_at), '[]') from travel.agency_members m join travel.users u on u.id = m.user_id where m.agency_id = p_agency and m.active),
    'suppliers', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'asked', n, 'confirmed', c, 'hours', h, 'spend', sp) order by sp desc), '[]') from (select r.supplier_id, count(*) as n, count(*) filter (where r.status = 'confirmed') as c, round(avg(extract(epoch from r.answered_at - r.sent_at) / 3600)::numeric, 1) as h, coalesce((select sum(travel.to_base(p_agency, i.cost, k.currency)) from travel.booking_items i join ok k on k.id = i.booking_id where i.supplier_id = r.supplier_id), 0) as sp
          from travel.supplier_requests r, t where r.agency_id = p_agency and r.sent_at >= t.f and r.sent_at < t.u and r.status <> 'cancelled' group by 1) x join travel.suppliers s on s.id = x.supplier_id),
    'ai', jsonb_build_object('turns', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.created_at >= t.f and x.created_at < t.u), 'conversations', (select count(distinct conversation_id) from travel.messages x, t where x.agency_id = p_agency and x.author = 'agent' and x.created_at >= t.f and x.created_at < t.u),
          'handoffs', (select count(*) from travel.events x, t where x.agency_id = p_agency and x.kind = 'handoff' and x.at >= t.f and x.at < t.u), 'repaired', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.repaired and x.created_at >= t.f and x.created_at < t.u),
          'cost_usd', (select coalesce(sum(cost_usd), 0) from travel.ai_usage x, t where x.agency_id = p_agency and x.at >= t.f and x.at < t.u), 'by_step', (select coalesce(jsonb_agg(jsonb_build_object('step', step, 'calls', n, 'cost_usd', c) order by c desc), '[]') from (select step, count(*) as n, sum(cost_usd) as c from travel.ai_usage x, t where x.agency_id = p_agency and x.at >= t.f and x.at < t.u group by 1) y),
          'agent_wait_s', (select round(percentile_cont(0.5) within group (order by s)::numeric, 0) from waits where author = 'agent'), 'staff_wait_s', (select round(percentile_cont(0.5) within group (order by s)::numeric, 0) from waits where author = 'staff'),
          'good', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.verdict = 'good' and x.created_at >= t.f and x.created_at < t.u), 'wrong', (select count(*) from travel.agent_turns x, t where x.agency_id = p_agency and x.verdict = 'wrong' and x.created_at >= t.f and x.created_at < t.u)))
    from a
$$;

-- The next three months of sales: the average of the last complete months, and the spread between them.
-- Fewer than three months with real sales: it says so instead of drawing a line through noise.
create or replace function travel.forecast(p_agency uuid) returns jsonb
language sql stable as $$
  with d as (select date_trunc('month', travel.today(p_agency))::date as m0),
  m as (select g::date as month, coalesce(sum(travel.to_base(p_agency, b.total, b.currency)), 0) as sales, count(b.id) as n from d, generate_series(d.m0 - interval '12 months', d.m0 - interval '1 month', interval '1 month') g
          left join travel.bookings b on b.agency_id = p_agency and b.status <> 'cancelled' and date_trunc('month', b.created_at at time zone (select timezone from travel.agencies where id = p_agency)) = g group by 1),
  live as (select * from m where month >= (select min(month) from m where n > 0)),
  last as (select * from live order by month desc limit 6)
  select jsonb_build_object('months_on_file', (select count(*) from live), 'bookings_on_file', (select coalesce(sum(n), 0) from live), 'enough', (select count(*) >= 3 and sum(n) >= 15 from live), 'history', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(month, 'YYYY-MM'), 'sales', sales, 'bookings', n) order by month), '[]') from live),
    'monthly', case when (select count(*) >= 3 and sum(n) >= 15 from live) then (select jsonb_build_object('expected', round(avg(sales)), 'low', round(greatest(0, avg(sales) - stddev_samp(sales))), 'high', round(avg(sales) + stddev_samp(sales)), 'from_months', count(*)) from last) end,
    -- already sold, by the month people travel: not an estimate
    'on_the_books', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(mm, 'YYYY-MM'), 'bookings', n, 'sales', s, 'people', p) order by mm), '[]') from (select date_trunc('month', start_date) as mm, count(*) as n, sum(travel.to_base(p_agency, total, currency)) as s, sum(adults + cardinality(child_ages)) as p from travel.bookings, d where agency_id = p_agency and status not in ('cancelled', 'completed') and start_date >= d.m0 and start_date < d.m0 + interval '6 months' group by 1) x),
    'demand', (select coalesce(jsonb_agg(jsonb_build_object('destination', dest, 'now', n1, 'before', n0) order by n1 desc), '[]') from (select coalesce((select name from travel.destinations where id = destination_id), destination) as dest, count(*) filter (where created_at > now() - interval '30 days') as n1, count(*) filter (where created_at <= now() - interval '30 days') as n0
                 from travel.leads where agency_id = p_agency and destination <> '' and created_at > now() - interval '60 days' group by 1) x where n1 + n0 >= 3))
$$;

-- ---- the staff copilot -------------------------------------------------------------------------------------------
create or replace function travel.copilot_read(p_agency uuid, p_name text, a jsonb) returns jsonb
language plpgsql stable as $$
declare q text := travel.norm(a ->> 'text'); n int := least(greatest(coalesce(travel.as_num(a ->> 'limit')::int, 15), 1), 40); d0 date := travel.today(p_agency);
begin
  a := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(a, '{}')) e where e.value not in ('null', '""')), '{}');
  case p_name
  when 'find_customers' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('customer_id', c.id, 'name', c.name, 'phone', c.phone, 'kind', c.kind, 'nationality', c.nationality, 'last_seen', c.last_seen_at::date, 'bookings', (select count(*) from travel.bookings b where b.customer_id = c.id), 'conversation_id', travel.latest_conversation(c.id), 'lead', (select l.title || ' (' || l.stage || ', score ' || l.score || ')' from travel.leads l where l.customer_id = c.id order by l.updated_at desc limit 1)) as x
     from travel.customers c where c.agency_id = p_agency and c.merged_into is null and (coalesce(q, '') = '' or travel.norm(c.name) like '%' || q || '%' or c.phone like '%' || regexp_replace(q, '\D', '', 'g') || '%' and regexp_replace(q, '\D', '', 'g') <> '' or c.email like '%' || q || '%') and (a ->> 'kind' is null or c.kind = a ->> 'kind') order by c.last_seen_at desc limit n) s);
  when 'find_leads' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('lead_id', l.id, 'customer', c.name, 'customer_id', c.id, 'conversation_id', l.conversation_id, 'title', l.title, 'stage', l.stage, 'score', l.score, 'why', l.score_reasons, 'destination', l.destination, 'start_date', l.start_date, 'people', coalesce(l.adults, 0) + cardinality(l.child_ages), 'budget', l.budget, 'budget_currency', l.budget_currency, 'last_message', (select last_inbound_at::date from travel.conversations v where v.id = l.conversation_id)) as x
     from travel.leads l join travel.customers c on c.id = l.customer_id where l.agency_id = p_agency and (a ->> 'stage' is null and l.stage not in ('won', 'lost') or l.stage = a ->> 'stage') and (coalesce(q, '') = '' or travel.norm(l.destination || ' ' || l.title || ' ' || c.name) like '%' || q || '%') and (a ->> 'trip_type' is null or l.trip_type = a ->> 'trip_type') and l.score >= coalesce(travel.as_num(a ->> 'min_score'), 0) order by l.score desc, l.updated_at desc limit n) s);
  when 'find_bookings' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('booking_id', b.id, 'number', b.number, 'customer', c.name, 'customer_id', c.id, 'title', b.title, 'status', b.status, 'start_date', b.start_date, 'end_date', b.end_date, 'people', b.adults + cardinality(b.child_ages), 'total', b.total, 'currency', b.currency, 'balance', travel.booking_money(b.id) -> 'balance', 'documents_missing', travel.doc_checklist(b.id) -> 'missing', 'services_not_confirmed', (select count(*) from travel.booking_items i where i.booking_id = b.id and i.status not in ('confirmed', 'cancelled'))) as x
     from travel.bookings b join travel.customers c on c.id = b.customer_id where b.agency_id = p_agency and (a ->> 'status' is null or b.status = a ->> 'status') and (travel.as_date(a ->> 'travel_from') is null or b.start_date >= travel.as_date(a ->> 'travel_from')) and (travel.as_date(a ->> 'travel_to') is null or b.start_date <= travel.as_date(a ->> 'travel_to'))
       and (coalesce(q, '') = '' or travel.norm(b.number || ' ' || b.title || ' ' || c.name) like '%' || q || '%') and (coalesce((a ->> 'missing_documents')::boolean, false) is false or (b.status not in ('cancelled', 'completed') and (travel.doc_checklist(b.id) ->> 'missing')::int > 0)) and (coalesce((a ->> 'unpaid')::boolean, false) is false or (b.status not in ('cancelled') and (travel.booking_money(b.id) ->> 'balance')::numeric > 0)) order by b.start_date limit n) s);
  when 'booking_details' then return (select jsonb_build_object('booking_id', b.id, 'number', b.number, 'customer', c.name, 'customer_id', c.id, 'conversation_id', b.conversation_id, 'title', b.title, 'status', b.status, 'start_date', b.start_date, 'end_date', b.end_date, 'money', travel.booking_money(b.id), 'documents', travel.doc_checklist(b.id),
       'services', (select jsonb_agg(jsonb_build_object('title', i.title, 'date', i.start_date, 'status', i.status, 'supplier', (select name from travel.suppliers where id = i.supplier_id), 'ref', i.confirmation_ref) order by i.position) from travel.booking_items i where i.booking_id = b.id),
       'special_requests', (select jsonb_agg(jsonb_build_object('request', s.request, 'status', s.status)) from travel.special_requests s where s.booking_id = b.id)) from travel.bookings b join travel.customers c on c.id = b.customer_id where b.agency_id = p_agency and (b.number = upper(a ->> 'booking') or b.id::text = a ->> 'booking'));
  when 'chat' then return (select jsonb_build_object('conversation_id', v.id, 'customer', c.name, 'mode', v.mode, 'summary', v.summary, 'signals', v.signals, 'messages', (select jsonb_agg(m.author || ': ' || left(m.text, 500) order by m.id) from (select * from travel.messages where conversation_id = v.id order by id desc limit 25) m)) from travel.conversations v join travel.customers c on c.id = v.customer_id where v.agency_id = p_agency and v.id::text = a ->> 'conversation_id');
  when 'report' then return travel.analytics(p_agency, coalesce(travel.as_date(a ->> 'from'), date_trunc('month', d0)::date), coalesce(travel.as_date(a ->> 'to'), d0));
  when 'today' then return travel.overview(p_agency) - array['sales_days'];
  when 'tasks' then return (select coalesce(jsonb_agg(x), '[]') from (select jsonb_build_object('task_id', t.id, 'title', t.title, 'kind', t.kind, 'priority', t.priority, 'due', t.due_at, 'late', t.due_at < now(), 'assignee', (select coalesce(nullif(name, ''), username) from travel.users where id = t.assignee_id), 'booking_id', t.booking_id) as x from travel.tasks t where t.agency_id = p_agency and t.status = 'open' order by t.due_at nulls last limit n) s);
  when 'team' then return (select jsonb_agg(jsonb_build_object('user_id', u.id, 'name', coalesce(nullif(u.name, ''), u.username), 'role', m.role)) from travel.agency_members m join travel.users u on u.id = m.user_id where m.agency_id = p_agency and m.active);
  when 'search_hotels' then return travel.search_hotels(p_agency, a, true);
  when 'search_flights' then return travel.search_flights(p_agency, a);
  when 'search_packages' then return travel.search_packages(p_agency, a);
  when 'search_services' then return travel.search_services(p_agency, a);
  when 'search_knowledge' then return travel.search_knowledge(p_agency, a ->> 'text');
  else return jsonb_build_object('error', 'no such lookup'); end case;
exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then return jsonb_build_object('error', sqlerrm);
end $$;

-- one confirmed action. Everything it names has to belong to this agency.
create or replace function travel.copilot_run(p_action uuid, p_user uuid) returns jsonb
language plpgsql as $$
declare k travel.copilot_actions%rowtype; r jsonb := '{"ok": true}'; g uuid; a jsonb; tid bigint; x text; n int := 0; conv uuid;
begin
  select * into k from travel.copilot_actions where id = p_action and user_id = p_user and status = 'proposed' for update; if not found then return '{"ok": false, "reason": "already_decided"}'; end if;
  g := k.agency_id; a := k.args;
  case k.action
  when 'create_task' then
    tid := travel.add_task(g, 'other', a ->> 'title', coalesce(a ->> 'details', ''), jsonb_strip_nulls(jsonb_build_object('booking_id', (select id from travel.bookings where agency_id = g and id::text = a ->> 'booking_id'), 'customer_id', (select id from travel.customers where agency_id = g and id::text = a ->> 'customer_id'))),
      coalesce(travel.as_date(a ->> 'due_date')::timestamptz + interval '12 hours', now() + interval '1 day'), coalesce(nullif(a ->> 'priority', ''), 'normal'), (select user_id from travel.agency_members where agency_id = g and user_id::text = a ->> 'assignee_id'), 'staff');
    r := jsonb_build_object('ok', true, 'task_id', tid);
  when 'send_messages' then
    for x in select jsonb_array_elements_text(a -> 'customer_ids') loop
      exit when n >= 50;
      conv := null;
      -- somebody who never wrote to the agency is only written to about a booking they have
      select case when exists (select 1 from travel.bookings b where b.customer_id = c.id) then travel.open_chat(c.id) else travel.latest_conversation(c.id) end into conv from travel.customers c where c.agency_id = g and c.id::text = x and not c.opted_out;
      if conv is not null then perform travel.queue_message(conv, replace(a ->> 'message', '{name}', (select split_part(name, ' ', 1) from travel.customers where id::text = x)), 'staff', '{}', p_user, now() + n * interval '6 seconds'); n := n + 1; end if;
    end loop; r := jsonb_build_object('ok', n > 0, 'sent', n);
  when 'move_lead' then
    update travel.leads set stage = a ->> 'stage', lost_reason = case when a ->> 'stage' = 'lost' then a ->> 'reason' else lost_reason end, closed_at = case when a ->> 'stage' in ('won', 'lost') then now() end, updated_at = now() where agency_id = g and id::text = a ->> 'lead_id'; r := jsonb_build_object('ok', found);
  when 'assign_lead' then
    update travel.leads set assigned_to = (select user_id from travel.agency_members where agency_id = g and user_id::text = a ->> 'user_id'), updated_at = now() where agency_id = g and id::text = a ->> 'lead_id'; r := jsonb_build_object('ok', found);
  when 'add_note' then
    insert into travel.customer_notes (agency_id, customer_id, body, author_id) select g, c.id, a ->> 'note', p_user from travel.customers c where c.agency_id = g and c.id::text = a ->> 'customer_id'; r := jsonb_build_object('ok', found);
  when 'ask_suppliers' then
    r := travel.ask_suppliers((select id from travel.bookings where agency_id = g and (id::text = a ->> 'booking' or number = upper(a ->> 'booking'))), p_user);
  when 'request_documents' then
    select id into conv from travel.bookings where agency_id = g and (id::text = a ->> 'booking' or number = upper(a ->> 'booking'));
    if conv is null or (travel.doc_checklist(conv) ->> 'missing')::int = 0 then r := '{"ok": false, "reason": "nothing_missing"}';
    else perform travel.tell_booking(conv, 'documents_needed', jsonb_build_object('missing', travel.missing_docs_text(conv, (select c.lang from travel.customers c join travel.bookings b on b.customer_id = c.id where b.id = conv))), 'reminder'); end if;
  when 'create_offer' then
    r := travel.create_quote(g, a, 'staff', p_user);
  else r := '{"ok": false, "reason": "no_such_action"}'; end case;
  update travel.copilot_actions set status = case when (r ->> 'ok')::boolean then 'done' else 'failed' end, result = r, decided_at = now() where id = p_action;
  insert into travel.audit_log (agency_id, user_id, action, entity, entity_id, after) values (g, p_user, 'copilot_' || k.action, 'copilot', p_action::text, a);
  return r;
exception when check_violation or not_null_violation or invalid_text_representation then
  update travel.copilot_actions set status = 'failed', result = jsonb_build_object('error', sqlerrm), decided_at = now() where id = p_action;
  return jsonb_build_object('ok', false, 'reason', 'not_valid', 'detail', sqlerrm);
end $$;
