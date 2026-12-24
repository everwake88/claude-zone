# The nightly backup (backup.mjs). Build it from EVERWAKE-CLINIC: docker build -f backup/Dockerfile .
FROM node:22-alpine
RUN apk add --no-cache postgresql17-client && mkdir /backups && chown node /backups
WORKDIR /app
COPY backup/backup.mjs backup/
COPY supabase/migrations supabase/migrations
USER node
VOLUME /backups
# Unhealthy when the newest backup is more than 26 hours old, so the server says so by itself.
HEALTHCHECK --interval=10m --timeout=10s --start-period=30m --start-interval=20s CMD ["node", "backup/backup.mjs", "check"]
CMD ["node", "backup/backup.mjs", "daily"]
