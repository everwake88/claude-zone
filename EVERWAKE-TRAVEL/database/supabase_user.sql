-- Everwake Travel · its own database user, for a project shared with another product (Supabase → SQL Editor → Run).
-- The user owns the schema "travel" and can read nothing else. The first run makes its password and shows it once: save it.
-- Run it again after each everwake_travel_setup.sql: it hands over what is new and leaves the password alone.
do $$
declare pw text; r record;
begin
  perform set_config('everwake.pw', '', false);
  if not exists (select 1 from pg_roles where rolname = 'everwake_travel') then
    pw := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    execute format('create role everwake_travel login password %L', pw);
    perform set_config('everwake.pw', pw, false);
  end if;
  execute format('grant everwake_travel to %I', current_user);   -- so that a later update may change what this user owns
  grant travel_app to everwake_travel;
  execute format('grant create on database %I to everwake_travel', current_database());   -- needed to own a schema
  alter schema travel owner to everwake_travel;
  for r in select c.relname, c.relkind from pg_class c where c.relnamespace = 'travel'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') and c.relowner <> 'everwake_travel'::regrole loop
    execute format('alter %s travel.%I owner to everwake_travel', case r.relkind when 'v' then 'view' when 'm' then 'materialized view' else 'table' end, r.relname);
  end loop;
  for r in select c.relname from pg_class c where c.relnamespace = 'travel'::regnamespace and c.relkind = 'S' and c.relowner <> 'everwake_travel'::regrole loop
    execute format('alter sequence travel.%I owner to everwake_travel', r.relname);
  end loop;
  for r in select p.oid::regprocedure as f from pg_proc p where p.pronamespace = 'travel'::regnamespace and p.proowner <> 'everwake_travel'::regrole loop
    execute format('alter routine %s owner to everwake_travel', r.f);
  end loop;
  execute format('revoke create on database %I from everwake_travel', current_database());
end $$;
select 'everwake_travel' as username, coalesce(nullif(current_setting('everwake.pw'), ''), '(already made: use the one you saved)') as password;
