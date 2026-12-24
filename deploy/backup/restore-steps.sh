#!/usr/bin/env bash
# The parts of deploy/backup/restore.sh that need the database, the pictures or the repository. That
# script runs them one by one in the container `restore`. Do not run them by hand.
#
#   load <database> <snapshot | -> [--with-uploads]   into a new database (- is a dump from stdin);
#                                                     pictures wait in a folder. Ends like verify.sh
#   check <database>                                  whether it exists, and its pictures
#   pending <database>                                how many holds are over, and messages not sent
#   merge <old database>                              the waiting pictures go to the others
#   swap <new database> <old database>                the new one becomes the one of the site
#   undo <new database> <old database>                takes back swap and merge, as far as they came
#   adopt                                             from now on this server backs up to there
#   clean [<database>]                                removes the waiting pictures and the database
#   list, finish                                      what restores have left behind; removes it
#
# Exits 75 when a backup is running and nothing was done.
set -euo pipefail
# shellcheck source=deploy/backup/lib.sh
. "$(dirname "$0")/lib.sh"
NAME=restore
FILES=$STATE/restore

if ! only_one 30; then
  say 'FAILED: a backup is running. Wait until it is done: dorm logs backup' >&2
  exit 75
fi

# Ends the step when the database does not say: "no" would let `undo` leave the wrong one in place.
exists() {
  local answer
  answer=$(sql postgres -v name="$1" <<<"SELECT count(*) FROM pg_database WHERE datname = :'name'") ||
    fail 'the database does not answer'
  [[ $answer == 1 ]]
}
# needs_space <KB> <what>
needs_space() {
  local free
  free=$(free_kb "$STATE")
  [[ $free -gt $1 ]] || fail "$2 needs $(($1 / 1024)) MB, but only $((free / 1024)) MB of the disk are free"
}

# shellcheck disable=SC2120 # `clean <database>` is called as a step.
clean() {
  rm -rf "${FILES:?}" "${NEW_PICTURES:?}"
  [[ -z ${1:-} ]] || sql postgres -v name="$1" <<<'SET client_min_messages = warning; DROP DATABASE IF EXISTS :"name"'
}

load() {
  local database=$1 from=$2 with_uploads=${3:-} filter=() found snapshot size expected growth folders=("$UPLOADS")
  ! exists "$database" || fail "there is already a database $database"
  clean ''
  mkdir -m 700 "$FILES"
  if [[ $from == - ]]; then
    cat >"$FILES/database.dump"
    expected=$FILES/database.dump
    # deploy.sh compresses its dumps, backup.sh does not.
    growth=12
  else
    open_repository
    [[ -n $REPOSITORY ]] || fail 'there is no backup repository at RESTIC_REPOSITORY'
    # restic refuses an id together with a filter.
    [[ $from != latest ]] || filter=(--host "$RESTIC_HOST")
    found=$(restic snapshots --json "${filter[@]}" "$from") || fail "there is no snapshot $from"
    snapshot=$(jq -r 'last.short_id // empty' <<<"$found")
    [[ -n $snapshot ]] || fail "there is no snapshot $from"
    say "snapshot $snapshot of $(jq -r 'last.time[0:16] | sub("T"; " ")' <<<"$found")"
    if [[ -n $with_uploads ]]; then
      size=$(restic stats --json --mode restore-size "$snapshot" | jq .total_size) ||
        fail 'the snapshot cannot be read. The repository is damaged: try an older one of --list'
      needs_space $((size / 1024 + 102400)) 'a restore with pictures'
    fi
    restic restore --quiet "$snapshot:$STAGING" --target "$FILES" ||
      fail 'the dump could not be fetched. If the repository is damaged, try an older snapshot of --list'
    [[ -s $FILES/database.dump && -s $FILES/row-counts.json ]] || fail 'the snapshot is not complete'
    expected=$FILES/row-counts.json
    growth=3
    if [[ -n $with_uploads ]]; then
      restic restore --quiet --verify "$snapshot:$UPLOADS" --target "$NEW_PICTURES" ||
        fail 'the pictures could not be fetched'
      folders+=("$NEW_PICTURES")
    fi
  fi
  size=$(du -k "$FILES/database.dump" | cut -f 1)
  needs_space $((size * growth + 102400)) 'a second database'
  sql postgres -v name="$database" <<<'CREATE DATABASE :"name" TEMPLATE template0'
  pg_restore --exit-on-error --no-owner --no-privileges -d "$database" "$FILES/database.dump" ||
    fail 'the dump could not be loaded. It is damaged, or not from this site'
  sql "$database" <<<'ANALYZE'
  "$(dirname "$0")/verify.sh" "$database" "$expected" "${folders[@]}"
}

check() {
  exists "$1" || fail "there is no database $1"
  "$(dirname "$0")/verify.sh" "$1"
}

# Of a database that is migrated already.
pending() {
  sql "$1" <<<"SELECT (SELECT count(*) FROM bookings WHERE status = 'PENDING' AND hold_expires_at <= now()),
    (SELECT count(*) FROM outbox_events WHERE processed_at IS NULL)
      + (SELECT count(*) FROM notification_deliveries WHERE status = 'PENDING')"
}

# The files of an upload never change, so what is there already is the same or damaged. Nothing is
# lost: a different file is kept. `merged` says what to undo, and is written first.
merge() {
  local old=$1 path folder
  mkdir -p "$FILES"
  ls "$UPLOADS/databases" >"$FILES/marks" 2>/dev/null || true
  : >"$FILES/merged"
  [[ -d $NEW_PICTURES ]] || return 0
  while IFS= read -r -d '' path; do
    path=${path#"$NEW_PICTURES/"}
    if [[ -e $UPLOADS/$path ]]; then
      ! cmp -s "$NEW_PICTURES/$path" "$UPLOADS/$path" || continue
      folder=$OLD_PICTURES/$old/$(dirname "$path")
      mkdir -p "$folder"
      ln -f "$UPLOADS/$path" "$folder/"
      echo "replaced $path" >>"$FILES/merged"
    else
      echo "added $path" >>"$FILES/merged"
    fi
    # Twice: the API removes a folder that just became empty.
    folder=$(dirname "$UPLOADS/$path")
    { mkdir -p "$folder" && mv -f "$NEW_PICTURES/$path" "$folder/"; } 2>/dev/null ||
      { mkdir -p "$folder" && mv -f "$NEW_PICTURES/$path" "$folder/"; }
  done < <(find "$NEW_PICTURES" -type f -print0)
  say "$(grep -c '^added' "$FILES/merged" || true) picture files added, $(grep -c '^replaced' "$FILES/merged" || true) replaced"
}

# exchange <out> <in>: both names in one transaction, so there is always a database of the site.
exchange() {
  sql postgres -v out="$1" -v in="$2" -v current="$CURRENT" <<'SQL'
BEGIN;
ALTER DATABASE :"current" RENAME TO :"out";
ALTER DATABASE :"in" RENAME TO :"current";
COMMIT;
SQL
}
swap() { exchange "$2" "$1" || fail 'the databases could not change places. Is somebody connected with psql?'; }

undo() {
  local new=$1 old=$2 what path mark
  if exists "$old"; then exchange "$new" "$old"; fi
  [[ -f $FILES/merged ]] || return 0
  while read -r what path; do
    case $what in
      added) rm -f "${UPLOADS:?}/$path" ;;
      replaced) mv -f "$OLD_PICTURES/$old/$path" "$UPLOADS/$path" ;;
    esac
  done <"$FILES/merged"
  rm -rf "${OLD_PICTURES:?}/${old:?}"
  # The new database may have left its mark in the short time that it ran.
  for mark in "$UPLOADS"/databases/*; do
    [[ ! -e $mark ]] || grep -qxF "$(basename "$mark")" "$FILES/marks" || rm -f "$mark"
  done
}

# What was restored came from this repository, so the next backup of this server belongs there.
adopt() {
  open_repository
  [[ -z $REPOSITORY ]] || echo "$REPOSITORY" >"$STATE/repository"
}

# Old databases of the site, and new ones of a restore that was killed.
LEFT_BEHIND="FROM pg_database WHERE datname ~ '^(before_restore|restored)_[0-9]' ORDER BY datname"
list() {
  sql postgres <<<"SELECT datname, pg_size_pretty(pg_database_size(datname)) $LEFT_BEHIND"
  [[ ! -d $OLD_PICTURES ]] || du -sh "$OLD_PICTURES"
}
# Without the marks of the old databases, housekeeping of the worker may again remove pictures that
# no row knows (jobs/orphan-uploads.ts). Before this it keeps them all: the old one may need them.
finish() {
  sql postgres <<<"SELECT format('DROP DATABASE %I', datname) $LEFT_BEHIND \\gexec"
  rm -rf "${OLD_PICTURES:?}" "${UPLOADS:?}/databases"
  say 'removed'
}

step=${1:-}
shift || true
case $step in
  load | check | pending | merge | swap | undo | adopt | clean | list | finish) "$step" "$@" ;;
  *) fail "no step \"$step\"" ;;
esac
