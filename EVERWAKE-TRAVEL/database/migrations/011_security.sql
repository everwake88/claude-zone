-- =====================================================================
-- Everwake Travel · 011 · one agency never sees another
--
-- The dashboard works inside a transaction that first says who it is for:
--     set local role travel_app;  select set_config('travel.agency_id', '<uuid>', true);
-- From then on Postgres itself hides every other agency's rows, whatever the query says. A page opened by a
-- link (offer, trip, supplier) sets no agency at all: it can read nothing except through the functions made
-- for it, which take the link's secret.
-- n8n and the clock use the database's own user: they serve every agency.
-- =====================================================================
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'travel_app') then create role travel_app nologin; end if;
  execute format('grant travel_app to %I', current_user);
exception when insufficient_privilege then null;   -- somebody else made the role on this server; the next step says whether we may use it
end $$;
-- without it no page of the dashboard opens, so stop here and say what to do rather than fail later
do $$ begin
  set local role travel_app; reset role;
exception when insufficient_privilege or invalid_parameter_value or undefined_object then
  raise exception 'this database user may not use the role travel_app' using hint = format('As the server''s administrator, run:  create role travel_app nologin;  (when it does not exist yet)  grant travel_app to %I;  then run the migrations again.', current_user);
end $$;

create or replace function travel.me_agency() returns uuid language sql stable as $$ select nullif(current_setting('travel.agency_id', true), '')::uuid $$;

grant usage on schema travel to travel_app;
grant select, insert, update, delete on all tables in schema travel to travel_app;
grant usage, select on all sequences in schema travel to travel_app;
grant execute on all functions in schema travel to travel_app;
revoke all on travel.platform, travel.clock_log from travel_app;
revoke insert, update, delete on travel.default_templates, travel.airports, travel.model_prices from travel_app;

do $$
declare t text;
begin
  set local client_min_messages = warning;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped
            where n.nspname = 'travel' and c.relkind = 'r' loop
    execute format('alter table travel.%I enable row level security', t);
    execute format('drop policy if exists own_agency on travel.%I', t);
    execute format('create policy own_agency on travel.%I to travel_app using (agency_id = (select travel.me_agency())) with check (agency_id = (select travel.me_agency()))', t);
  end loop;
end $$;
alter table travel.agencies enable row level security;
drop policy if exists own_agency on travel.agencies;
create policy own_agency on travel.agencies to travel_app using (id = (select travel.me_agency())) with check (id = (select travel.me_agency()));
-- colleagues' names, never their password hashes: those are read by the sign-in code, as the database user
alter table travel.users enable row level security;
drop policy if exists colleagues on travel.users;
create policy colleagues on travel.users for select to travel_app using (exists (select 1 from travel.agency_members m where m.user_id = users.id and m.agency_id = (select travel.me_agency())));
revoke all on travel.users from travel_app;
grant select (id, username, name, email, phone, active, lang, created_at, last_login_at) on travel.users to travel_app;

-- a public page can call these, and only these, with the secret in its link
comment on function travel.quote_view(text, boolean) is 'public: /q/<token>';
comment on function travel.accept_quote(text, uuid[], jsonb, text) is 'public: /q/<token>';
comment on function travel.trip_view(text) is 'public: /t/<token>';
comment on function travel.supplier_request_view(text) is 'public: /c/<token>';
comment on function travel.supplier_portal(text) is 'public: /sp/<token>';
