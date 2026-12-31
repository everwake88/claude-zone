begin; \i tests/_setup.sql
do $$
declare r jsonb; d date := current_date + 60;
begin
  -- a plain stay: 7 nights × 470, 14% markup, rounded up to the dollar
  r := travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', d, 7, 2, '{}', null, 'USD');
  assert (r ->> 'cost')::numeric = 3290 and (r ->> 'price')::numeric = ceil(3290 * 1.14), 'stay ' || r::text;
  -- across the season change: 3 high nights, 4 low
  r := travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', current_date + 118, 7, 2, '{}', null, 'USD');
  assert (r ->> 'cost')::numeric = 3 * 470 + 4 * round(470 * 0.82), 'two seasons ' || r::text;
  -- one adult alone pays the single rate; children by age band; the dearer meal plan
  r := travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', d, 4, 1, '{}', null, 'USD'); assert (r ->> 'cost')::numeric = 4 * 420, 'single ' || r::text;
  r := travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:beach'), 'AI', d, 4, 2, '{4,9}', null, 'USD'); assert (r ->> 'cost')::numeric = 4 * (455 + 0 + 75), 'children ' || r::text;
  -- a third adult in the room
  r := travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:beach'), 'HB', d, 3, 3, '{}', 1, 'USD'); assert (r ->> 'cost')::numeric = 3 * (340 + 95), 'extra adult ' || r::text;
  -- five adults need two standard rooms, in euros paid in dollars
  r := travel.price_stay(pg_temp.id('h:citrus'), pg_temp.id('r:citrus:std'), 'UAI', d, 5, 5, '{}', null, 'USD'); assert (r ->> 'qty')::int = 2 and (r ->> 'cost')::numeric = round(5 * (2 * 128 + 48) * 1.09, 2), 'two rooms ' || r::text;
  -- a fixed selling price is used as it is
  update travel.rate_plans set sell = 700 where product_id = pg_temp.id('h:lagoon') and name = 'High season';
  r := travel.price_stay(pg_temp.id('h:lagoon'), pg_temp.id('r:lagoon:sunset'), 'AI', d, 4, 2, '{}', null, 'USD'); assert (r ->> 'price')::numeric = 2800, 'fixed price ' || r::text;
  -- it says why it cannot price, and never guesses
  assert travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', d, 2, 2, '{}', null, 'USD') ->> 'reason' = 'min_nights', 'minimum nights';
  assert travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'FB', d, 7, 2, '{}', null, 'USD') ->> 'ok' = 'false', 'no full board on file';
  assert travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', current_date + 420, 9, 2, '{}', null, 'USD') ->> 'ok' = 'false', 'the contract ends during the stay';
  assert travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', current_date - 1, 7, 2, '{}', null, 'USD') ->> 'ok' = 'false', 'the past';
  assert travel.price_stay(pg_temp.id('h:coral'), pg_temp.id('r:coral:water'), 'HB', d, 7, 2, '{}', null, 'JPY') ->> 'reason' = 'no_exchange_rate', 'no exchange rate';
end $$;
do $$
declare r jsonb; f travel.flight_fares%rowtype; d date := current_date + 60;
begin
  -- 7 people need two vans; per person with children by age
  r := travel.price_service(pg_temp.id('x:ayt-van'), d, 7, '{}', null, 1, 'USD'); assert (r ->> 'qty')::int = 2 and (r ->> 'cost')::numeric = round(2 * 52 * 1.09, 2), 'vans ' || r::text;
  r := travel.price_service(pg_temp.id('x:bosph'), d, 2, '{4,8}', null, 1, 'USD'); assert (r ->> 'cost')::numeric = 2 * 16 + 0 + 8, 'activity ' || r::text;
  -- a flight: a 12-year-old is an adult, an infant pays the infant fare and takes no seat
  select * into f from travel.flight_fares where origin = 'CAI' and depart_at > now() + interval '20 days' and seats_total - seats_sold >= 5 order by depart_at limit 1;
  r := travel.price_flight(f.id, 2, '{1,8,12}', 'USD'); assert (r ->> 'cost')::numeric = 3 * f.adult_cost + f.child_cost + f.infant_cost, 'flight ' || r::text;
  assert r ->> 'availability' = 'available', 'seats';
  assert travel.price_flight(f.id, 1, '{0,1}', 'USD') ->> 'reason' = 'one_infant_per_adult', 'two infants, one adult';
  -- Umrah: a price per person by room sharing
  r := travel.price_package(pg_temp.id('p:umrah-economy'), null, 3, '{7}', null, 'triple', pg_temp.id('dep:umrah-economy2'), null, 'USD'); assert (r ->> 'total')::numeric = 3 * 1160 + 890, 'umrah ' || r::text;
  assert travel.price_package(pg_temp.id('p:umrah-premium'), null, 4, '{}', null, 'quad', pg_temp.id('dep:umrah-premium1'), null, 'USD') ->> 'reason' = 'no_price_for_sharing', 'no quad price on file';
  -- the most specific markup wins
  insert into travel.markup_rules (agency_id, product_id, pct) values (pg_temp.ag(), pg_temp.id('h:nabq'), 30);
  assert (select pct from travel.markup_of(pg_temp.ag(), 'hotel', pg_temp.id('h:nabq'), null, null)) = 30 and (select pct from travel.markup_of(pg_temp.ag(), 'hotel', pg_temp.id('h:palm'), null, null)) = 14, 'markup';
end $$; rollback;
