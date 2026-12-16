#!/bin/sh
# Dump the production database to ./backups (compressed, timestamped).
#   sh scripts/backup.sh            # keeps the newest 14
# Run from cron on the host, e.g.:  0 2 * * * cd /srv/book-meeting-room && sh scripts/backup.sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
f="backups/book-meeting-room-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose --env-file .env.docker -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U book_meeting_room -d book_meeting_room --no-owner | gzip > "$f"
echo "wrote $f"
ls -1t backups/book-meeting-room-*.sql.gz | tail -n +15 | xargs -r rm --
