#!/usr/bin/env bash
# Proves a restore: backs up the LOCAL Supabase, empties it, restores it, and compares every row,
# account, permission, function and file. It can only reach the one on this machine.
set -euo pipefail
cd "$(dirname "$0")/.."
eval "$(npx supabase status -o env 2>/dev/null | grep -E '^(API_URL|SERVICE_ROLE_KEY)=')"
api=http://127.0.0.1:54321 db=postgresql://postgres:postgres@127.0.0.1:54322/postgres
[ "$API_URL" = "$api" ] || { echo "Start the local Supabase first: npx supabase start"; exit 1; }
tmp=$(mktemp -d); mkdir -m 777 "$tmp/backups"; trap 'docker run --rm -u 0 -v "$tmp:/t" everwake-backup rm -rf /t/backups; rm -rf "$tmp"' EXIT

[ "${1:-}" = --built ] || docker build -q -f backup/Dockerfile -t everwake-backup . >/dev/null
export DATABASE_URL=$db SUPABASE_URL=$api SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY BACKUP_PASSWORD=only-for-the-local-drill
export TO_DATABASE_URL=$db TO_SUPABASE_URL=$api TO_SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
tool() { docker run --rm --network host -v "$tmp/backups:/backups" -e DATABASE_URL -e SUPABASE_URL -e SUPABASE_SERVICE_ROLE_KEY -e BACKUP_PASSWORD \
  -e TO_DATABASE_URL -e TO_SUPABASE_URL -e TO_SUPABASE_SERVICE_ROLE_KEY everwake-backup node backup/backup.mjs "$@"; }
storage() { curl -sf -o /dev/null -X "$1" "$api/storage/v1/$2" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY" "${@:3}"; }

fingerprint() { psql "$db" -XAtq -v ON_ERROR_STOP=1 <<'Q'
select format('select %L, count(*), md5(coalesce(string_agg(t::text, E''\n'' order by t::text), '''')) from %I.%I t;', schemaname || '.' || tablename, schemaname, tablename)
from pg_tables where schemaname in ('public', 'private') or (schemaname = 'auth' and tablename in ('users', 'identities')) order by 1 \gexec
with mine as (select oid from pg_namespace where nspname in ('public', 'private')), things (kind, what) as (
  select 'policies', concat_ws(' ', schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check) from pg_policies
  union all select 'functions', p.oid::regprocedure || pg_get_functiondef(p.oid) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '')
    from pg_proc p where p.pronamespace in (select oid from mine) and p.prokind = 'f'
  union all select 'table rights', c.oid::regclass || c.relrowsecurity::text || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(c.relacl) a), '')
    from pg_class c where c.relnamespace in (select oid from mine) and c.relkind in ('r', 'v', 'S')
  union all select 'column rights', a.attrelid::regclass || a.attname || a.attacl::text
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in (select oid from mine) and a.attacl is not null
  union all select 'triggers', pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace in (select oid from mine) and not t.tgisinternal
  union all select 'indexes', indexdef from pg_indexes where schemaname in ('public', 'private')
  union all select 'rules', conrelid::regclass || pg_get_constraintdef(oid) from pg_constraint where connamespace in (select oid from mine)
  union all select 'live tables', tablename from pg_publication_tables where pubname = 'supabase_realtime'
  union all select 'buckets', id || public || file_size_limit || allowed_mime_types::text from storage.buckets
  union all select 'files', bucket_id || name || (metadata ->> 'size') || (metadata ->> 'mimetype') || (metadata ->> 'eTag') from storage.objects)
select kind, count(*), md5(string_agg(what, E'\n' order by what)) from things group by kind order by kind;
Q
}
empty() { # what a new Supabase project looks like
  for b in lab-results clinic-media; do storage POST "bucket/$b/empty"; storage DELETE "bucket/$b"; done
  psql "$db" -Xq -v ON_ERROR_STOP=1 2> >(grep -v NOTICE >&2) <<'Q'
set client_min_messages = error;
drop schema private cascade; drop schema supabase_migrations cascade; drop schema public cascade; create schema public;
drop extension if exists btree_gist cascade;
drop policy if exists "a doctor's own screens speak" on realtime.messages; drop policy if exists "a doctor's own screens listen" on realtime.messages;
delete from auth.users;
grant usage on schema public to postgres, anon, authenticated, service_role; grant all on schema public to postgres;
alter default privileges in schema public grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to postgres, anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to postgres, anon, authenticated, service_role;
Q
}

{ printf '%%PDF-1.4\n'; head -c 200000 /dev/urandom; } > "$tmp/result.pdf"
storage POST object/lab-results/drill/result.pdf -H 'content-type: application/pdf' -H 'x-upsert: true' --data-binary "@$tmp/result.pdf"
fingerprint > "$tmp/before"
tool
name=$(basename "$(ls "$tmp"/backups/*.db)" .db)
if tool restore "$name" 2>/dev/null; then echo "It wrote over a project that has data."; exit 1; fi
empty
tool restore "$name"
fingerprint > "$tmp/after"
diff "$tmp/before" "$tmp/after"
storage DELETE object/lab-results/drill/result.pdf
echo "Identical: $(wc -l < "$tmp/after") fingerprints."
