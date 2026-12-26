#!/usr/bin/env bash
# Everwake Travel · database tests
# Builds a fresh database from the migrations, loads the demo agency and
# runs every tests/*.sql file. Any failed assert stops the run.
#
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=… ./tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."

DB="${TEST_DB:-everwake_travel_test}"
export PGHOST="${PGHOST:-localhost}" PGUSER="${PGUSER:-postgres}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")

./make-setup.sh --print | cmp -s - ../everwake_travel_setup.sql || { echo "everwake_travel_setup.sql is behind the migrations: run database/make-setup.sh"; exit 1; }
./make-demo.sh --print | cmp -s - ../everwake_travel_demo.sql || { echo "everwake_travel_demo.sql is behind database/seed: run database/make-demo.sh"; exit 1; }
psql -X -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
for f in migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
"${PSQL[@]}" -f seed/demo.sql

pass=0
for t in tests/[0-9]*.sql; do
  printf '%-34s ' "$(basename "$t")"
  if out=$("${PSQL[@]}" -f "$t" 2>&1); then echo "ok"; pass=$((pass + 1))
  else echo "FAILED"; echo "$out" | sed 's/^/    /'; exit 1; fi
done
echo "$pass test files passed"
