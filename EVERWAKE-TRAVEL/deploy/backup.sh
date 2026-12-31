#!/usr/bin/env bash
# Everwake Travel · a copy of the whole database, papers included (they stay encrypted: FILE_KEY opens them).
# Nightly from cron:  15 3 * * *  /opt/everwake/EVERWAKE-TRAVEL/deploy/backup.sh
set -euo pipefail
cd "$(dirname "$0")"; set -a; . ./.env; set +a
mkdir -p backups && chmod 700 backups; file="backups/travel-$(date +%F_%H%M).dump"
docker compose exec -T db pg_dump -U everwake_travel -d everwake -Fc > "$file.part"
# an empty or broken copy must never push out good ones
if ! docker compose exec -T db pg_restore -l < "$file.part" | grep -q 'TABLE DATA travel bookings'; then echo "$(date -Is) BACKUP FAILED" | tee -a backups/backup.log; rm -f "$file.part"; exit 1; fi
mv "$file.part" "$file"; chmod 600 "$file"; find backups -name 'travel-*.dump' -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
# a copy on the same disk does not survive losing the server
if [ -n "${BACKUP_REMOTE:-}" ]; then rclone copy "$file" "$BACKUP_REMOTE"; fi
echo "$(date -Is) ok $file $(du -h "$file" | cut -f1)" | tee -a backups/backup.log
