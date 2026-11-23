#!/usr/bin/env bash
# Daily backup of every database in the shared Postgres container (LMS, TinkerGyan, website).
#
#   Install (on the VPS):  see README.md → "Backups"
#   Run by hand:           sudo bash /usr/local/sbin/pg-backup.sh
#   Restore one database:  create an EMPTY database first, then
#                            gunzip -c /var/backups/postgres/<db>_<date>.sql.gz | \
#                              docker exec -i stemmantra_db sh -c 'psql -U "$POSTGRES_USER" -d <db>'
#
# Settings (environment variables, all optional):
#   DB_CONTAINER      Postgres container name                 (default: stemmantra_db)
#   BACKUP_DIR        where the dumps are stored              (default: /var/backups/postgres)
#   KEEP_DAYS         how long dumps are kept on this server  (default: 14)
#   MIN_FREE_MB       refuse to run when less disk is free    (default: 500)
#   RCLONE_REMOTE     off-server copy, e.g. "b2backup:my-bucket/postgres"   (default: none)
#   REMOTE_KEEP_DAYS  how long dumps are kept off the server  (default: 60)
#
# Exit code 0 = everything worked. Anything else = look at the log (/var/log/pg-backup.log).
set -euo pipefail

# cron starts jobs with a minimal PATH (no /usr/local/bin, where rclone usually lives)
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

DB_CONTAINER="${DB_CONTAINER:-stemmantra_db}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/postgres}"
KEEP_DAYS="${KEEP_DAYS:-14}"
MIN_FREE_MB="${MIN_FREE_MB:-500}"
REMOTE_KEEP_DAYS="${REMOTE_KEEP_DAYS:-60}"
STAMP="$(date +%F_%H%M)"

log()  { printf '%s %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '%s %s\n' "$(date '+%F %T')" "$*" >&2; }

for n in KEEP_DAYS MIN_FREE_MB REMOTE_KEEP_DAYS; do
  [[ "${!n}" =~ ^[0-9]+$ ]] || { warn "$n must be a whole number (got '${!n}')"; exit 2; }
done

umask 077
mkdir -p "$BACKUP_DIR"

# Only one backup at a time (a slow run must not overlap the next one)
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || { warn "Another backup is still running — skipping"; exit 0; }

# Never leave half-written files behind (Ctrl+C, kill, crash)
trap 'rm -f "$BACKUP_DIR"/*.tmp' EXIT

free_mb="$(df -Pm "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
if [ "$free_mb" -lt "$MIN_FREE_MB" ]; then
  warn "Only ${free_mb} MB free in $BACKUP_DIR (need ${MIN_FREE_MB}) — backup NOT made"
  exit 1
fi

# Run at low priority so the websites on this 1-CPU server are not slowed down.
LOW=()
command -v nice   >/dev/null && LOW+=(nice -n 19)
command -v ionice >/dev/null && LOW+=(ionice -c3)

databases="$(docker exec "$DB_CONTAINER" sh -c \
  "psql -U \"\$POSTGRES_USER\" -d postgres -Atc \"SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'\"")"
[ -n "$databases" ] || { warn "No databases found in $DB_CONTAINER"; exit 1; }

failed=0

# Dumps one thing to $1 (through a .tmp file); the rest of the arguments are the command to run.
dump_to() {
  local out="$1"; shift
  if "${LOW[@]}" "$@" | "${LOW[@]}" gzip -9 > "$out.tmp" && gzip -t "$out.tmp" \
     && [ "$(stat -c %s "$out.tmp")" -gt 100 ]; then
    mv "$out.tmp" "$out"
    log "OK   $(basename "$out") ($(du -h "$out" | cut -f1))"
  else
    rm -f "$out.tmp"
    warn "FAIL $(basename "$out")"
    failed=1
  fi
}

for db in $databases; do
  if [[ ! "$db" =~ ^[A-Za-z0-9_]+$ ]]; then
    warn "FAIL database with an unexpected name was not backed up: $db"
    failed=1
    continue
  fi
  dump_to "$BACKUP_DIR/${db}_${STAMP}.sql.gz" \
    docker exec "$DB_CONTAINER" sh -c "pg_dump -U \"\$POSTGRES_USER\" -d $db --no-owner"
done

# Roles and permissions (small, needed for a full rebuild)
dump_to "$BACKUP_DIR/globals_${STAMP}.sql.gz" \
  docker exec "$DB_CONTAINER" sh -c 'pg_dumpall -U "$POSTGRES_USER" --globals-only'

# Off-server copy, and its own (longer) retention so the remote does not grow forever
if [ -n "${RCLONE_REMOTE:-}" ]; then
  if rclone copy "$BACKUP_DIR" "$RCLONE_REMOTE" --max-age "${KEEP_DAYS}d" --include '*.sql.gz' \
     && rclone delete "$RCLONE_REMOTE" --min-age "${REMOTE_KEEP_DAYS}d" --include '*.sql.gz' --b2-hard-delete; then
    log "Copied to $RCLONE_REMOTE (kept ${REMOTE_KEEP_DAYS} days there)"
  else
    warn "Off-server copy FAILED"
    failed=1
  fi
fi

# Old dumps are deleted only after a fully successful run. If backups start failing, the last good
# ones are kept instead of being slowly rotated away.
if [ "$failed" -eq 0 ]; then
  find "$BACKUP_DIR" -maxdepth 1 -name '*.sql.gz' -mtime +"$KEEP_DAYS" -delete
else
  warn "Run had failures — old backups were NOT deleted"
fi

exit "$failed"
