#!/usr/bin/env bash
# Everwake Travel · all migrations in one file, for a SQL editor in the browser (Supabase → SQL Editor).
# Run it after changing a migration; database/tests/run.sh stops when the file is behind.
#   ./database/make-setup.sh          writes ../everwake_travel_setup.sql
#   ./database/make-setup.sh --print  prints it instead
set -euo pipefail
cd "$(dirname "$0")"
make() {
  echo "-- Everwake Travel · the whole database in one file. Made by database/make-setup.sh from database/migrations: do not edit it here."
  echo "-- Paste all of it into the SQL editor and run it once. Safe to run again after an update."
  echo "-- It only makes the schema \"travel\" and the role \"travel_app\"; nothing else in the database is touched."
  echo "set client_min_messages = warning;"
  for f in migrations/*.sql; do printf '\n-- ==== %s ====\n' "$(basename "$f")"; cat "$f"; echo; done
  echo "reset client_min_messages;"
  echo "select 'Everwake Travel is ready' as result, (select count(*) from pg_tables where schemaname = 'travel') as tables, (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'travel') as functions;"
}
if [ "${1:-}" = --print ]; then make; else make > ../everwake_travel_setup.sql; echo "wrote everwake_travel_setup.sql"; fi
