#!/usr/bin/env bash
# Everwake Orders · the one-file database setup
# Writes ../../everwake_supabase_setup.sql: every migration, in order, in one
# file to paste into Supabase. Never edit that file by hand: change the
# migration, then run this.
#
#   ./build_setup.sh           write the file
#   ./build_setup.sh --check   only say whether it is up to date (tests/run.sh does)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=../everwake_supabase_setup.sql

build() {
  local all=(migrations/[0-9]*.sql) last='' f
  for f in "${all[@]}"; do [[ "$f" == */090_* ]] || last="$(basename "$f")"; done
  echo "-- Everwake Orders · full database setup for Supabase (migrations 001–${last%%_*} + 090, in order)"
  echo "-- Paste into Supabase → SQL Editor → New query, then Run. Run it once."
  echo
  for f in "${all[@]}"; do
    echo "-- ================= $(basename "$f") ================="
    cat "$f"
    echo
  done
}

case "${1:-}" in
  '') build > "$OUT"; echo "wrote $(basename "$OUT")" ;;
  --check)
    if ! build | cmp -s - "$OUT"; then
      echo "everwake_supabase_setup.sql does not match the migrations. Run database/tools/build_setup.sh and commit the result." >&2
      exit 1
    fi ;;
  *) echo "usage: $0 [--check]" >&2; exit 2 ;;
esac
