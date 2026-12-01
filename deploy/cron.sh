#!/bin/sh
# Long-running cron container (cron image). All times UTC.
#   BACKUP_AT   "HH:MM" for deploy/backup.sh (default 02:00)
# A failing job is logged and retried at the next slot; it never kills the loop.
set -u

BACKUP_AT="${BACKUP_AT:-02:00}"
last=""

log() { printf '%s cron: %s\n' "$(date -u +%FT%TZ)" "$*"; }
log "started; backup at: ${BACKUP_AT}"

while true; do
  now="$(date -u +%H:%M)"
  slot="$(date -u +%F)T${now}"
  if [ "$slot" != "$last" ]; then
    last="$slot"
    if [ "$BACKUP_AT" = "$now" ]; then
      log "backup"
      sh /app/deploy/backup.sh || log "backup failed"
    fi
  fi
  sleep 20
done
