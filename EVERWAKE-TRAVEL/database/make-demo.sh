#!/usr/bin/env bash
# Everwake Travel · the demo agency as one file for a LIVE system (Supabase → SQL Editor): ../everwake_travel_demo.sql
# Unlike seed/demo.sql on its own, nothing it queues is ever sent, its phone numbers cannot exist, and its link codes are random.
set -euo pipefail
cd "$(dirname "$0")"
make() {
  cat <<'T'
-- Everwake Travel · "Sahab Travel", an invented agency with a year of business, to show and to try. Made by database/make-demo.sh.
-- It is an agency of its own beside the real ones. everwake_travel_demo_remove.sql takes all of it out again.
do $$ begin if exists (select 1 from travel.agencies where slug = 'sahab') then raise exception 'Sahab Travel is already here. To load it fresh, run everwake_travel_demo_remove.sql first.'; end if; end $$;
T
  # numbers no network gives out, instead of ones that only look unused
  cat seed/demo.sql seed/demo_history.sql | sed -E -e "/^update travel\.platform set dashboard_url/d" -e "/^update travel\.outbox set status = 'sent'/d" \
    -e 's/20100555/20190555/g; s/20100556/20190556/g; s/01005550/01905550/g; s/\+20 100 555/+20 190 555/g; s/\+90 555 000/+90 100 000/g; s/\+966 55 500/+966 10 500/g; s/\+971 55 500/+971 10 500/g'
  cat seed/demo_live_end.sql
}
if [ "${1:-}" = --print ]; then make; else make > ../everwake_travel_demo.sql; echo "wrote everwake_travel_demo.sql"; fi
