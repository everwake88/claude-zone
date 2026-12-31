begin; \i tests/_setup.sql
do $$
declare r jsonb; d date := current_date + 60; o jsonb;
begin
  -- names as people write them
  assert travel.find_destination(pg_temp.ag(), 'انتاليا') = pg_temp.id('d:ayt') and travel.find_destination(pg_temp.ag(), 'Antalia') = pg_temp.id('d:ayt') and travel.find_destination(pg_temp.ag(), 'مكه') = pg_temp.id('d:mak') and travel.find_destination(pg_temp.ag(), 'المالديف') = pg_temp.id('d:mv'), 'spellings';
  assert travel.find_destination(pg_temp.ag(), 'Tokyo') is null, 'not sold';
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'Tokyo', 'check_in', d, 'nights', 3, 'adults', 2)); assert not (r ->> 'ok')::boolean and r ->> 'reason' = 'destination_not_sold' and jsonb_array_length(r -> 'we_sell') > 0, 'says what is sold instead ' || r::text;
  -- a country covers its cities
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'تركيا', 'check_in', d, 'nights', 4, 'adults', 2, 'limit', 10)); assert (select count(distinct h ->> 'hotel') from jsonb_array_elements(r -> 'hotels') h) >= 4, 'turkey ' || r::text;
  -- the customer's agent never sees a cost, a markup or a supplier
  assert r::text !~* '"(cost|markup|markup_pct|source_cost|supplier)', 'no internal prices';
  assert travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'تركيا', 'check_in', d, 'nights', 4, 'adults', 2), true)::text ~ '"cost"', 'staff do see them';
  -- what they asked for: a private beach
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'Antalya', 'check_in', d, 'nights', 4, 'adults', 2, 'features', '["private beach"]'::jsonb));
  assert r -> 'hotels' -> 0 ->> 'hotel' = 'Citrus Bay Resort Lara', 'private beach first ' || (r -> 'hotels');
  -- stop-sale and full nights
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'المالديف', 'check_in', current_date + 41, 'nights', 4, 'adults', 2)); assert not exists (select 1 from jsonb_array_elements(r -> 'hotels') h where h ->> 'hotel' = 'Lagoon Thirteen'), 'stop sale ' || r::text;
  -- a hotel with no rooms on file is on request, and says so
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'مكة', 'check_in', d, 'nights', 3, 'adults', 2)); assert exists (select 1 from jsonb_array_elements(r -> 'hotels') h, jsonb_array_elements(h -> 'options') o2 where h ->> 'hotel' = 'Al Rawasi Towers' and (o2 ->> 'to_confirm')::boolean), 'on request ' || r::text;
  -- adults-only is not offered to a family
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'المالديف', 'check_in', d, 'nights', 4, 'adults', 2, 'child_ages', '[6]'::jsonb)); assert not exists (select 1 from jsonb_array_elements(r -> 'hotels') h where h ->> 'hotel' = 'Lagoon Thirteen'), 'adults only ' || r::text;
  -- and the hotels that take children are still there: a hotel that says nothing about age is open to everyone
  assert exists (select 1 from jsonb_array_elements(r -> 'hotels') h where h ->> 'hotel' = 'Coral Veil Island Resort'), 'families still find hotels ' || r::text;
  r := travel.search_hotels(pg_temp.ag(), jsonb_build_object('destination', 'Antalya', 'check_in', d, 'nights', 4, 'adults', 2, 'child_ages', '[6, 9]'::jsonb)); assert jsonb_array_length(r -> 'hotels') >= 1, 'a family of four in Antalya ' || r::text;
  r := travel.search_packages(pg_temp.ag(), '{"type": "umrah", "adults": 2}'); assert jsonb_array_length(r -> 'packages') = 2 and r::text !~ '"cost"', 'umrah ' || r::text;
  assert travel.search_knowledge(pg_temp.ag(), 'عندكم تقسيط؟') -> 0 ->> 'title' = 'تقسيط الرحلات', 'knowledge';
  assert travel.search_knowledge(pg_temp.ag(), 'zzzz qqqq') = '[]', 'nothing is nothing';
end $$; rollback;
