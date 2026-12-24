#!/usr/bin/env bash
# Backs up the database and the pictures to the restic repository of .env (plan A6, R9).
#
#   backup.sh                   now
#   backup.sh --if-due          only when the last 24 hours have none
#   backup.sh --status          when the last one was; exits 1 when that is too long ago
#   backup.sh --check           whether the settings and the repository work
#   backup.sh --this-is-right   now, although this server and the repository do not know each other
#   backup.sh --before-reset    now, for scripts/reset-to-empty.sh: it stays for 30 days, whatever
#                               other backups there are, and the first backup after that removes it
#
# Exits 0 only when everything is done: the snapshot is stored, old ones are removed, and on Sundays
# the repository was checked. Only then BACKUP_HEARTBEAT_URL is called. 75: another one is running.
#
# What a snapshot holds belongs together: the dump and the numbers of rows come from the same moment,
# and the pictures are read after that. So a picture uploaded meanwhile is at most there without its
# row, which harms nothing. One deleted meanwhile would be missing: then all is done again.
set -euo pipefail
# shellcheck source=deploy/backup/lib.sh
. "$(dirname "$0")/lib.sh"

DUE_AFTER=$((24 * 3600))
LATE_AFTER=$((26 * 3600))
DISK_WARNING=80
TRIES=3
RESET_TAG=before-reset
RESET_DAYS=30

last_success() { cat "$STATE/last-success" 2>/dev/null || echo 0; }

status() {
  local missing at snapshot age
  missing=$(missing_settings)
  [[ -z $missing ]] || { say "NO BACKUP: not set in .env: $missing" && return 1; }
  read -r at snapshot <<<"$(last_success)"
  [[ $at != 0 ]] || { say 'there is no backup yet' && return 1; }
  age=$(($(date +%s) - at))
  say "the last backup is $snapshot of $(date -d "@$at" '+%Y-%m-%d %H:%M'), $((age / 3600)) hours ago"
  [[ $age -lt $LATE_AFTER ]] || { say 'THAT IS TOO LONG AGO. See the log of this container' && return 1; }
}

# A server that was just made again would put the backup of its empty database on top of the ones
# that are needed now; and with a wrong address nobody would find the old ones.
check_repository() {
  local known
  known=$(cat "$STATE/repository" 2>/dev/null || true)
  [[ $REPOSITORY != "$known" ]] || return 0
  [[ -z $known ]] ||
    fail 'this is not the repository of the backups before. Check RESTIC_REPOSITORY; if it is right: backup.sh --this-is-right'
  [[ $(restic snapshots --json | jq length) == 0 ]] ||
    fail 'the repository has backups that this server did not make. Restore the last one first (docs/deploy/README.md); if you do not need it: backup.sh --this-is-right'
}

IS_RIGHT='' TAG=()
case ${1:-} in
  '') ;;
  --if-due)
    read -r at _ <<<"$(last_success)"
    [[ $(($(date +%s) - at)) -ge $DUE_AFTER ]] || exit 0
    ;;
  --status)
    status || exit 1
    exit 0
    ;;
  --check)
    open_repository
    check_repository
    say "the repository works${REPOSITORY:+ and has the right password}"
    exit 0
    ;;
  --this-is-right) IS_RIGHT=1 ;;
  --before-reset) TAG=(--tag "$RESET_TAG") ;;
  *) fail "no option \"$1\". There are --if-due, --status, --check, --this-is-right and --before-reset" ;;
esac

if ! only_one; then
  if [[ ${1:-} == --if-due ]]; then exit 0; fi
  say 'another backup or a restore is running'
  exit 75
fi

finish() {
  local code=$?
  rm -rf "${STAGING:?}" "${WORK:?}"
  [[ $code -eq 0 ]] || say "FAILED ($code). There is no new complete backup, and no heartbeat was sent" >&2
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

STARTED=$(date +%s)
# Left by a backup that was killed.
rm -rf "${STAGING:?}" "${WORK:?}"
mkdir "$WORK"
say 'starting'
open_repository
[[ -n $IS_RIGHT ]] || check_repository
if [[ -z $REPOSITORY ]]; then
  restic init --quiet
  open_repository
  say 'made a new repository'
fi
echo "$REPOSITORY" >"$STATE/repository"
# Only locks of which restic is sure that nobody uses them: older than half an hour, or from here and
# without a process. Any other is gone by the next try of --if-due.
restic unlock --quiet

# --- The database ---------------------------------------------------------------------------------

# A full disk would stop the database itself. The dump is not compressed, but has no indexes.
check_space() {
  local size free
  size=$(sql "$CURRENT" <<<'SELECT pg_database_size(current_database()) / 1024') || fail 'the database could not be read'
  free=$(free_kb "$STATE")
  [[ $free -gt $((size + 102400)) ]] ||
    fail "the dump needs $((size / 1024 + 100)) MB, but only $((free / 1024)) MB of the disk are free (docs/deploy/README.md)"
}

# One transaction sees one moment, and pg_dump joins it.
dump_database() {
  rm -rf "${STAGING:?}"
  check_space
  mkdir -m 700 "$STAGING"
  {
    cat <<SQL
SET lock_timeout = '60s';
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \\gset
\\setenv SNAPSHOT :snapshot
\\o $WORK/counts
$COUNT_TABLES \\gexec
\\o $WORK/pictures
$PICTURE_PATHS;
\\o
SQL
    # Without compression: restic compresses, and then it stores only what changed since yesterday.
    # shellcheck disable=SC2016 # The shell that psql starts expands it.
    echo '\! pg_dump -Fc --compress=0 --lock-wait-timeout=60s --snapshot="$SNAPSHOT" -f "$DUMP.part" && mv "$DUMP.part" "$DUMP"'
  } | DUMP=$STAGING/database.dump psql -X -q -At -F $'\t' -v ON_ERROR_STOP=1 ||
    fail 'the database could not be read'
  [[ -s $STAGING/database.dump ]] || fail 'pg_dump did not work'
  LC_ALL=C sort -o "$WORK/counts" "$WORK/counts"
  [[ -s $WORK/counts ]] || fail 'the database has no tables'
  dump_counts "$STAGING/database.dump" >"$WORK/dumped" || fail 'the dump cannot be read back'
  diff "$WORK/counts" "$WORK/dumped" >&2 || fail 'the dump does not have every row'
}

write_manifest() {
  jq -n --rawfile counts "$WORK/counts" --rawfile missing "$WORK/missing" \
    --arg madeAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg release "${RELEASE:-}" \
    --argjson pictures "$(wc -l <"$WORK/pictures")" '
    def lines: split("\n") | map(select(. != ""));
    { $madeAt, $release,
      tables: ($counts | lines | map(split("\t") | { (.[0]): (.[1] | tonumber) }) | add),
      $pictures, missingPictures: ($missing | lines) }' >"$STAGING/row-counts.json"
}

# --- The snapshot ---------------------------------------------------------------------------------

forget() { restic forget --quiet "$1" || say "WARNING: the incomplete snapshot $1 is still there" >&2; }

# What was missing at the try before. The same again: nobody is deleting, it is really not there.
known=none
for ((try = 1; ; try++)); do
  dump_database
  missing_pictures "$WORK/pictures" "$UPLOADS" >"$WORK/missing"
  pictures=$(wc -l <"$WORK/pictures")
  [[ $pictures -eq 0 || $(wc -l <"$WORK/missing") -lt $pictures ]] ||
    fail "none of the $pictures picture files of the database is in the uploads folder"
  write_manifest

  code=0
  restic backup --json --host "$RESTIC_HOST" ${TAG[@]+"${TAG[@]}"} --exclude "$UPLOADS/.*" --exclude "$UPLOADS/**/.tmp-*" \
    --exclude "$UPLOADS/cache" --exclude "$UPLOADS/databases" "$STAGING" "$UPLOADS" \
    >"$WORK/backup" || code=$?
  # 3: some files could not be read; they may have been deleted just now.
  [[ $code -eq 0 || $code -eq 3 ]] || fail "restic backup ended with $code"
  snapshot=$(jq -r 'select(.message_type == "summary").snapshot_id // empty' "$WORK/backup")
  [[ -n $snapshot ]] || fail 'restic made no snapshot'
  snapshot=${snapshot:0:8}

  # A file that is here now was here all the time: files of uploads never change.
  missing_pictures "$WORK/pictures" "$UPLOADS" >"$WORK/missing"
  if [[ $code -eq 0 ]]; then
    [[ -s $WORK/missing ]] || break
    if [[ $(<"$WORK/missing") == "$known" ]]; then
      say "WARNING: $(wc -l <"$WORK/missing") picture files are in the database but not on the server, such as $(head -n 1 "$WORK/missing"). The rest is backed up" >&2
      break
    fi
  fi
  forget "$snapshot"
  [[ $try -lt $TRIES ]] || fail 'the pictures changed or could not be read at every try'
  known=$(<"$WORK/missing")
  say 'pictures were missing or changed during the backup, doing it again'
done
say "stored snapshot $snapshot: $(jq -r '"\(.tables | length) tables, \(.tables | add) rows, \(.pictures) picture files"' "$STAGING/row-counts.json")"

# --- The repository -------------------------------------------------------------------------------

# --keep-tag has no end, and such a snapshot holds personal data.
expired=$(restic snapshots --json --host "$RESTIC_HOST" --tag "$RESET_TAG" |
  jq -r --arg day "$(date -d "@$((STARTED - RESET_DAYS * 24 * 3600))" +%F)" '.[] | select(.time[0:10] < $day).id') ||
  fail 'old snapshots could not be listed'
# shellcheck disable=SC2086 # One word for each.
[[ -z $expired ]] || restic forget --quiet $expired || fail 'old snapshots could not be removed'
restic forget --quiet --host "$RESTIC_HOST" --group-by host --keep-tag "$RESET_TAG" \
  --keep-daily 14 --keep-weekly 8 --keep-monthly 6 --prune || fail 'old snapshots could not be removed'
if [[ $(date +%u) == 7 ]]; then
  # The structure, and a part of the data itself, another one every week.
  restic check --quiet --read-data-subset=5% || fail 'THE REPOSITORY IS DAMAGED (restic check)'
  say 'the repository was checked'
fi

echo "$STARTED $snapshot" >"$STATE/last-success.new"
mv "$STATE/last-success.new" "$STATE/last-success"
say "done in $(($(date +%s) - STARTED))s"

used=$(used_percent "$STATE")
[[ $used -lt $DISK_WARNING ]] || say "WARNING: the disk of the server is $used% full (docs/deploy/README.md)" >&2

# The address is as good as a password: not among the arguments, and not in the log.
if [[ -n ${BACKUP_HEARTBEAT_URL:-} ]]; then
  curl -fs --max-time 10 --retry 3 -o /dev/null -K - 2>/dev/null <<<"url = \"$BACKUP_HEARTBEAT_URL\"" ||
    say 'WARNING: the backup is fine, but BACKUP_HEARTBEAT_URL did not answer' >&2
fi
