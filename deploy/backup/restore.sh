#!/usr/bin/env bash
# Brings back the database, and if asked the pictures, from a backup (plan A6, R9). Run it on the
# server as the deploy user, from the clone of this repository (docs/deploy/README.md):
#
#   deploy/backup/restore.sh latest --with-uploads       the last backup, also the pictures
#   deploy/backup/restore.sh <snapshot>                  another one, only the database
#   deploy/backup/restore.sh --from-file <file>          a dump of scripts/deploy.sh (<base>/backups)
#   ... --target-db <name>                               only a rehearsal: into a database of that
#                                                        name, which stays for you to look at
#   deploy/backup/restore.sh --list                      which backups there are
#   deploy/backup/restore.sh --switch-to <database>      back to one that a restore has kept
#   deploy/backup/restore.sh --finish                    deletes what restores have kept
#
# While the site runs, it restores into a new database, compares the rows with the backup, looks for
# every picture and migrates the new database to the release that runs. Then it asks for the domain.
# Only after that the site stops, the databases change names, and the site starts again. The old
# database stays, as before_restore_<time>. Pictures are only added; one that differs is kept too.
#
# If a step fails, or Ctrl-C ends it, all is as before. Exits like scripts/deploy.sh: 0 done, 1 failed
# and as before, 2 refused, 3 going back failed too.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=scripts/release-lib.sh
. "$HERE/../../scripts/release-lib.sh"

usage() { refuse "$1. The first lines of deploy/backup/restore.sh show how to use it"; }
FROM='' FILE='' TARGET='' WITH_UPLOADS='' ACTION=restore
while [[ $# -gt 0 ]]; do
  case $1 in
    --from-file | --target-db | --switch-to) [[ -n ${2:-} ]] || usage "$1 needs a value" ;;
  esac
  case $1 in
    --with-uploads) WITH_UPLOADS=--with-uploads ;;
    --from-file) FILE=$2 && shift ;;
    --target-db) TARGET=$2 && shift ;;
    --switch-to) ACTION=switch TARGET=$2 && shift ;;
    --list | --finish) ACTION=${1#--} ;;
    -*) usage "there is no option $1" ;;
    *) [[ -z $FROM ]] || usage 'only one snapshot' && FROM=$1 ;;
  esac
  shift
done
if [[ $ACTION == restore ]]; then
  [[ -n $FROM || -n $FILE ]] || usage 'which backup: "latest", a snapshot of --list, or --from-file'
  [[ -z $FROM || -z $FILE ]] || usage 'either a snapshot or --from-file'
  [[ -z $FROM || $FROM == latest || $FROM =~ ^[0-9a-f]{8,64}$ ]] || usage "\"$FROM\" is not a snapshot"
  [[ -z $FILE || -z $WITH_UPLOADS ]] || usage 'a dump has no pictures'
  [[ -z $FILE || -s $FILE ]] || usage "there is no file $FILE"
fi
[[ -z $TARGET || $TARGET =~ ^[a-z][a-z0-9_]{0,50}$ ]] || usage 'a database name has only a-z, 0-9 and _'
case $TARGET in tew_resident | postgres | template0 | template1) usage "$TARGET is not a new database" ;; esac

TIME=$(tr T _ <<<"${STAMP%Z}")
OLD=before_restore_$TIME
NEW=${TARGET:-restored_$TIME}
# What to undo: the new database that this run made, and the switch.
MADE='' IS_SWITCHING=''

steps() { run_tool "$SHA" restore restore-steps.sh "$@"; }
# On the screen and in the log. Only the command itself can fail: a log that cannot be written is no
# reason to go back.
show() { "$@" 2>&1 | { tee -a "$LOG" || true; }; }
stop_site() { quietly 'stopping the site' compose "$SHA" stop api worker web backup; }
finish() {
  local code=$?
  exec >&3 2>&4
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  if [[ $code -ne 0 && -n $MADE$IS_SWITCHING ]]; then
    stop_tools
    code=1
    if [[ -n $IS_SWITCHING ]]; then
      keep_logs "$SHA"
      say 'going back to the database from before'
      { stop_site && show steps undo "$NEW" "$OLD" && switch_to "$SHA"; } </dev/null || code=3
    fi
    # Never while the site may be using it.
    [[ $code -eq 3 ]] || show steps clean "$MADE" </dev/null || say "WARNING: $MADE is still there. Remove it with: dorm exec db dropdb -U tew $MADE"
    if [[ $code -eq 1 ]]; then
      say "NOT RESTORED. The site has the database and the pictures from before. The log is $LOG"
    else
      say "FAILED, and going back failed too. THE SITE MAY BE DOWN. The log is $LOG"
      say "the data from before may be in the database $OLD. Back to it: deploy/backup/restore.sh --switch-to $OLD"
      say "if that says \"there is no database $OLD\", the site still has the database from before"
    fi
  fi
  unlock
  exit "$code"
}
trap finish EXIT
catch_signals

preflight
SHA=$(running_release)
[[ -n $SHA ]] || refuse 'no release runs here. Deploy one first (docs/deploy/README.md), then restore into it'
has_backup "$SHA" || refuse "$SHA is from before the backup. Deploy a newer release first"
cmp -s "$BASE/.env" "$BASE/.env.deployed" ||
  refuse ".env has changed since the last deployment. Deploy first: scripts/deploy.sh $SHA"
check_settings "$SHA"

# confirm <what happens>
confirm() {
  local answer=''
  printf '\n%s\nType %s to go on, anything else to stop: ' "$1" "$DOMAIN" >&2
  read -r answer || true
  [[ $answer == "$DOMAIN" ]] || { say 'not confirmed' && return 1; }
}

case $ACTION in
  list)
    run_tool "$SHA" restore \
      restic snapshots --host backup --group-by host </dev/null
    exit
    ;;
  finish)
    left=$(steps list </dev/null)
    [[ -n $left ]] || { say 'restores have left nothing behind' && exit 0; }
    printf '%s\n' "$left"
    confirm 'This is DELETED, and there is no way back to the data from before the restore.' || exit 1
    show steps finish </dev/null
    exit
    ;;
esac

# --- Beside the site, which runs ----------------------------------------------------------------

code=0
if [[ $ACTION == switch ]]; then
  show steps check "$NEW" </dev/null || code=$?
else
  say "restoring into the new database $NEW. The site keeps running"
  MADE=$NEW
  if [[ -n $FILE ]]; then
    show steps load "$NEW" - <"$FILE" || code=$?
  else
    show steps load "$NEW" "$FROM" $WITH_UPLOADS </dev/null || code=$?
  fi
fi
# 3: complete, except for pictures. The question below says it again.
[[ $code -eq 0 || $code -eq 3 ]] || exit 1
missing=''
if [[ $code -eq 3 ]]; then
  missing='
SOME PICTURES ARE MISSING, see above: their places will be empty.'
  [[ -n $WITH_UPLOADS ]] || missing+=' A restore of a snapshot with --with-uploads brings pictures back.'
fi
note=$missing

# A backup of an older release gets what this one needs. More than that harms nothing: see
# scripts/rollback.sh.
# shellcheck disable=SC2016 # The shell of the container expands it.
quietly "migrating $NEW" run_tool "$SHA" migrate sh -c '
  base=${DATABASE_URL%%\?*}
  DATABASE_URL="${base%/*}/$1${DATABASE_URL#"$base"}" exec node dist/cli.js migrate
' sh "$NEW" </dev/null

if [[ $ACTION == restore && -n $TARGET ]]; then
  show steps clean </dev/null
  MADE=''
  say "the backup works: it is in the database $TARGET, and the site did not change.$missing"
  say "remove it with: dorm exec db dropdb -U tew $TARGET"
  exit 0
fi

# What the worker does at once with a database of yesterday.
pending=$(steps pending "$NEW" </dev/null) || exit 1
read -r holds messages <<<"$pending"
if [[ $holds -gt 0 || $messages -gt 0 ]]; then
  note+="
EMAILS GO OUT AS SOON AS THE SITE RUNS: $holds bookings whose time to pay is over expire now, and
$messages messages from the time of the backup were not sent yet. The guests may have had them already."
fi

# --- The switch -----------------------------------------------------------------------------------

confirm "The site will use $NEW. WHAT WAS ENTERED AFTER THAT BACKUP DISAPPEARS FROM THE SITE.
The database of now is kept as $OLD. The site stops for about half a minute.$note" || exit 1

IS_SWITCHING=1
code=0
show steps merge "$OLD" </dev/null || code=$?
# 75: a backup has the lock since the question. Nothing was changed, so the site need not stop.
[[ $code -ne 75 ]] || IS_SWITCHING=''
[[ $code -eq 0 ]] || exit 1
stop_site
show steps swap "$NEW" "$OLD" </dev/null
switch_to "$SHA"
IS_SWITCHING='' MADE=''
if [[ -n $FROM ]]; then show steps adopt </dev/null || true; fi
show steps clean </dev/null || say 'WARNING: temporary files of the restore are still there'
say "restored. https://$DOMAIN has the data of the backup$missing"
say "the data from before is in $OLD. Back to it: deploy/backup/restore.sh --switch-to $OLD"
say 'when you are sure that you do not need it any more: deploy/backup/restore.sh --finish'
