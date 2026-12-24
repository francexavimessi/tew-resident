#!/usr/bin/env bash
# Brings a release to the server (plan A6). Run it on the server as the deploy user, from the clone
# of this repository (docs/deploy/README.md):
#
#   scripts/deploy.sh <sha>     the full sha of a commit on main whose release workflow is green
#   scripts/deploy.sh --prune   only removes old dumps, settings and logs, for cron
#
# It takes the compose file and the Caddyfile of that commit, checks the settings, gets the images,
# dumps the database, migrates it, starts the release and waits until it works. If a step fails, the
# release and the .env that ran before come back by themselves. Also for a change of .env alone:
# deploy the sha that runs once more.
#
# Exits 0 when the release runs, 1 when it failed and all is as before, 2 when it refused to start,
# 3 when going back failed too. The settings are at the top of scripts/release-lib.sh.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=scripts/release-lib.sh
. "$HERE/release-lib.sh"

SHA=${1:-}
{ is_sha "$SHA" || [[ $SHA == --prune ]]; } && [[ $# -eq 1 ]] || refuse 'usage: scripts/deploy.sh <full sha of 40 characters>'

# What to undo: nothing, or the switch to the new release.
IS_SWITCHING='' DUMP=''
finish() {
  local code=$?
  exec >&3 2>&4
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  if [[ $code -ne 0 && -n $IS_SWITCHING ]]; then
    stop_tools
    keep_logs "$SHA"
    code=1
    if [[ -n $BEFORE ]]; then
      go_back "$BEFORE" || code=3
    else
      # The first deployment. The volumes stay.
      quietly 'removing the containers of the first deployment' compose "$SHA" down --remove-orphans || code=3
      replace_env "$BASE/.env.bak-$STAMP"
    fi
    if [[ $code -eq 1 ]]; then
      say "FAILED. ${BEFORE:+$BEFORE runs again with its settings. }Your .env of this try is .env.bak-$STAMP, the log is $LOG"
    else
      say "FAILED, and going back failed too. THE SITE MAY BE DOWN. The log is $LOG"
    fi
  fi
  # Not after `refuse`, which says that nothing was changed.
  [[ -z $HAS_LOCK || $code -eq 2 ]] || prune
  unlock
  exit "$code"
}
trap finish EXIT
catch_signals

preflight
[[ $SHA != --prune ]] || exit 0
BEFORE=$(running_release)

# --- Nothing that runs changes in this part -----------------------------------------------------

release=$BASE/releases/$SHA
mkdir -p "$release"
for file in compose.prod.yaml Caddyfile; do
  if is_test && [[ -n ${TEW_SOURCE:-} ]]; then
    cp "$TEW_SOURCE/deploy/$file" "$release/$file.new"
  else
    git -C "$HERE" show "$SHA:deploy/$file" >"$release/$file.new" 2>/dev/null ||
      refuse "this clone does not have deploy/$file of $SHA. Run \"git fetch\" first, and check the sha"
  fi
  chmod 644 "$release/$file.new"
  mv -f "$release/$file.new" "$release/$file"
done
chmod 755 "$release"

check_settings "$SHA"
check_backup_settings "$SHA"
# A release that ran before is still here; postgres and caddy get their security updates.
policy=always
if is_test; then policy=missing; fi
# New images need about 2 GB. This is where Docker keeps them; on macOS that is in a virtual machine.
images=$(docker info -f '{{.DockerRootDir}}')
[[ -d $images ]] || images=$BASE
needs_space "$images" $((2 * 1024 * 1024)) 'a deployment'
quietly 'getting the images' compose "$SHA" pull --policy "$policy" ||
  refuse 'the images could not be downloaded. Is the release workflow of this commit green, and did you run "docker login ghcr.io"?'

dump_database() {
  local db size dump=$BASE/backups/predeploy-$STAMP.dump
  find_db() {
    docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.service=db
  }
  db=$(find_db)
  if [[ -z $db ]]; then
    if ! docker volume inspect "${PROJECT}_prod_pgdata" >/dev/null 2>&1; then
      say 'no database yet, so there is nothing to dump'
      return 0
    fi
    quietly 'starting the database' compose "${BEFORE:-$SHA}" up -d --wait db || return 1
    db=$(find_db)
  fi
  # shellcheck disable=SC2016 # The variables of the container.
  size=$(docker exec "$db" sh -c 'exec psql -X -qAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -c "SELECT pg_database_size(current_database()) / 1024"' 2>>"$LOG") || return 1
  # The dump is compressed, so this is more than enough.
  needs_space "$BASE/backups" $((size + 102400)) 'the dump of the database'
  say "dumping the database to $dump"
  # `pg_restore` writes all of it to nowhere: --list would not notice that the end is missing.
  # shellcheck disable=SC2016 # The variables of the container.
  docker exec "$db" sh -c 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$dump.part" 2>>"$LOG" &&
    docker exec -i "$db" pg_restore -f /dev/null <"$dump.part" 2>>"$LOG" &&
    mv "$dump.part" "$dump" && DUMP=$dump && return 0
  rm -f "$dump.part"
  return 1
}
dump_database || refuse "the database could not be dumped, and without a dump there is no deployment. The log is $LOG"

# --- From here on a failure goes back -----------------------------------------------------------

backup_env
IS_SWITCHING=1

# Exit 75: a lock took too long, which is safe to try again. The waiting is in the command itself.
for try in 1 2 3 4 5; do
  code=0
  quietly "migrating the database (try $try)" run_tool "$SHA" migrate || code=$?
  [[ $code -eq 75 ]] || break
done
[[ $code -eq 0 ]] || exit 1

switch_to "$SHA"
record "$SHA" "$BEFORE" "$DUMP"

# Images of all but the three newest releases: they would fill the disk, and a rollback downloads
# them again.
images=$(compose "$SHA" config --images | sort -u | grep -F ":$SHA" || true)
# shellcheck disable=SC2012 # The names are shas.
ls -t "$BASE/releases" | tail -n +4 | while IFS= read -r old; do
  if [[ $old != "$SHA" && $old != "$BEFORE" ]]; then
    for image in $images; do docker image rm "${image%:*}:$old" >/dev/null 2>&1 || true; done
  fi
done
say_backup "$SHA"
say "$SHA runs at https://$DOMAIN"
