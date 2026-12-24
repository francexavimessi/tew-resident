#!/usr/bin/env bash
# Deletes the demo before the real data goes in (plan T34): rooms, bookings, viewings, requests,
# blocked contacts, pictures and every account, also the admins. The settings of the dorm stay. Run it
# once, before the site opens, on the server as the deploy user (docs/deploy/README.md):
#
#   scripts/reset-to-empty.sh
#
# It shows what would go and asks for the domain. Then the site stops, so that nothing can come in
# between; a backup is made, and only if that worked everything is deleted, in one transaction
# (scripts/reset-to-empty.sql). Then the site starts again, without a room and without an account.
#
# Exits 0 when it is done, 1 when it failed and nothing was deleted, 2 when it refused to start, and
# 3 when the site is not as it should be: the last lines say how.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=scripts/release-lib.sh
. "$HERE/release-lib.sh"

[[ $# -eq 0 ]] || refuse 'usage: scripts/reset-to-empty.sh, without anything after it'
SQL=$HERE/reset-to-empty.sql
[[ -s $SQL ]] || refuse "there is no file $SQL"

# In the container of the backup: it empties the very database that it has just saved. The name of
# the connection is for `is_deleted`.
# shellcheck disable=SC2016 # The variables of the container.
sql() {
  compose "$SHA" exec -T -e PGAPPNAME=reset-to-empty backup \
    sh -c 'exec psql -X -q -At -F " " -v ON_ERROR_STOP=1 "$DATABASE_URL"' 2>>"$LOG"
}
# 0: everything is deleted, 1: nothing, 2: unknown. After Ctrl-C the database may still be at work on
# it, so this first waits for the end.
is_deleted() {
  local answer deadline=$((SECONDS + 60))
  while [[ $SECONDS -lt $deadline ]]; do
    answer=$(sql <<<"SELECT (SELECT count(*) FROM pg_stat_activity
      WHERE application_name = 'reset-to-empty' AND pid <> pg_backend_pid()),
      (SELECT count(*) FROM users) + (SELECT count(*) FROM rooms) + (SELECT count(*) FROM floors)") || return 2
    case $answer in
      '0 0') return 0 ;;
      '0 '*) return 1 ;;
    esac
    sleep 0.5
  done
  return 2
}

IS_STOPPED='' IS_DELETING='' SNAPSHOT=''
finish() {
  local code=$? deleted=1
  exec >&3 2>&4
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  if [[ $code -ne 0 && -n $IS_STOPPED ]]; then
    code=1
    if [[ -n $IS_DELETING ]]; then
      is_deleted </dev/null
      deleted=$?
      [[ $deleted -eq 1 ]] || code=3
    fi
    say 'starting the site again'
    switch_to "$SHA" </dev/null || { code=3 && say 'FAILED: the site does not start'; }
    case $deleted in
      0) say "the data IS DELETED. To get it back: deploy/backup/restore.sh $SNAPSHOT --with-uploads" ;;
      1) say 'NOTHING WAS DELETED' ;;
      *) say "it is not known whether the data is deleted. Look at the site; the backup from before is $SNAPSHOT" ;;
    esac
    say "FAILED. The log is $LOG"
  fi
  unlock
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

preflight
SHA=$(running_release)
[[ -n $SHA ]] || refuse 'no release runs here'
has_backup "$SHA" || refuse "$SHA is from before the backup. Deploy a newer release first"
cmp -s "$BASE/.env" "$BASE/.env.deployed" ||
  refuse ".env has changed since the last deployment. Deploy first: scripts/deploy.sh $SHA"
check_settings "$SHA"
[[ $(compose "$SHA" config api | setting SITE_INDEXABLE) != true ]] ||
  refuse 'SITE_INDEXABLE is true: this site is open, and its data is real'
quietly 'looking for the backup repository' compose "$SHA" exec -T backup backup.sh --check </dev/null ||
  refuse 'without a backup nothing is deleted (docs/deploy/README.md)'

counts=$(sql <<<"SELECT (SELECT count(*) FROM rooms), (SELECT count(*) FROM bookings),
  (SELECT count(*) FROM visits), (SELECT count(*) FROM tenancies), (SELECT count(*) FROM users)") ||
  refuse "the database does not answer. The log is $LOG"
read -r rooms bookings visits tenancies accounts <<<"$counts"
cat >&2 <<TEXT

https://$DOMAIN has
  $rooms rooms, $bookings bookings, $visits viewings, $tenancies tenancies and $accounts accounts, also those of admins.
ALL OF THIS IS DELETED, with the pictures, the lists of the settings pages and the blocked contacts.
What stays: the profile and rules of the dorm, the payment details, and when it takes viewings.
The site stops until the backup is made and the data is deleted.

TEXT
answer=''
printf 'Type %s to go on, anything else to stop: ' "$DOMAIN" >&2
read -r answer || true
[[ $answer == "$DOMAIN" ]] || { say 'not confirmed, nothing was changed' && exit 1; }

IS_STOPPED=1
quietly 'stopping the site' compose "$SHA" stop api worker web </dev/null

say 'making a backup'
output=$BASE/logs/.backup-output
code=0
compose "$SHA" exec -T backup backup.sh </dev/null >"$output" 2>&1 || code=$?
tee -a "$LOG" <"$output"
SNAPSHOT=$(sed -n 's/^backup: stored snapshot \([0-9a-f]*\):.*/\1/p' "$output" | tail -n 1)
rm -f "$output"
case $code in
  0) [[ -n $SNAPSHOT ]] || { say 'the backup does not name its snapshot' && exit 1; } ;;
  75) say 'another backup is running. Try again when it is done: dorm logs --tail 20 backup' && exit 1 ;;
  *) say 'the backup failed, and without one nothing is deleted' && exit 1 ;;
esac

IS_DELETING=1
say 'deleting the data'
sql <"$SQL" || { tail -n 5 "$LOG" >&2 && exit 1; }
is_deleted </dev/null || exit 1

switch_to "$SHA" || exit 1
IS_STOPPED=''
say "done: https://$DOMAIN has no rooms and no accounts. The backup from before is $SNAPSHOT"
say "to get everything back: deploy/backup/restore.sh $SNAPSHOT --with-uploads"
say 'another backup on the same day replaces that one, so look at the site before you make one'
say 'NOW MAKE AN ADMIN, nobody can log in before that: dorm exec api node dist/cli.js admin-create'
