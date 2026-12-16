#!/bin/sh
# Dump the production database to ./backups (compressed, timestamped).
#   sh scripts/backup.sh            # keeps the newest 14
# Run from cron on the host, e.g.:  0 2 * * * cd /srv/roombook && sh scripts/backup.sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
f="backups/roombook-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose --env-file .env.docker -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U roombook -d roombook --no-owner | gzip > "$f"
echo "wrote $f"
ls -1t backups/roombook-*.sql.gz | tail -n +15 | xargs -r rm --
