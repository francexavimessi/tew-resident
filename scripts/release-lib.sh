# shellcheck shell=bash
# What scripts/deploy.sh and scripts/rollback.sh share. Not a command: they source it.
# Works with bash 3.2 (macOS, where it is tested) and 5 (the server).
#
#   TEW_BASE     where everything of the site is on the server (/opt/tew-resident)
#   TEW_PROJECT  its compose project (tew-resident)
#
#   <base>/.env            the settings, mode 600, written by hand; only IMAGE_TAG is ours
#   <base>/.env.deployed   the settings of the release that runs: what a failure goes back to
#   <base>/.env.bak-<time> .env as it was before each deployment or rollback
#   <base>/releases/<sha>  compose.prod.yaml and Caddyfile of each release
#   <base>/current         link to the release that runs
#   <base>/.deployed-tag   its sha; .previous-tag has the one before
#   <base>/backups         a dump of the database from before each deployment
#   <base>/.previous-dump  the one that shows the data as .previous-tag left it
#   <base>/logs            what Docker said
#
# No volume is ever removed here, and nothing is stopped or started before `preflight` is sure that
# this is the right machine.

umask 077
# Losing the terminal must not end a half-done deployment.
trap '' PIPE

BASE=${TEW_BASE:-/opt/tew-resident}
PROJECT=${TEW_PROJECT:-tew-resident}
NAME=$(basename "$0" .sh)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
LOG=/dev/null
# How many dumps, settings and logs are kept, and dumps for how many days: they hold personal data.
KEEP_FILES=10
KEEP_DAYS=30
# On the containers of `run_tool`.
RUN_LABEL=tew.run=$STAMP-$$

# A signal can end a command whose output goes to a file; the end is told on the screen anyway.
exec 3>&1 4>&2

say() {
  printf '%s: %s\n' "$NAME" "$*" 2>/dev/null || true
  printf '%s\n' "$*" >>"$LOG" || true
}
# Nothing has changed yet.
refuse() {
  printf '%s: refused, nothing was changed: %s\n' "$NAME" "$*" >&2
  exit 2
}

# A project of scripts/prod-smoke.sh, which may do what a server may not.
is_test() { [[ $PROJECT =~ ^tew-smoke(-[a-z0-9]+)*$ ]]; }
is_sha() { [[ $1 =~ ^[0-9a-f]{40}$ ]]; }

# quietly <what> <command...>: what it prints goes to the log, and its end to the screen on failure.
quietly() {
  local what=$1 output code=0
  shift
  output=$BASE/logs/.output
  say "$what"
  "$@" >"$output" 2>&1 || code=$?
  cat "$output" >>"$LOG"
  if [[ $code -ne 0 ]]; then
    say "FAILED ($code): $what"
    tail -n 20 "$output" >&2 || true
  fi
  rm -f "$output"
  return "$code"
}

# compose <sha> <arguments...>: the files of that release with the settings of .env, and nothing of
# the caller's shell: compose would prefer a DOMAIN from there.
compose() {
  local sha=$1
  shift
  env -i PATH="$PATH" HOME="$HOME" IMAGE_TAG="$sha" \
    ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} \
    ${DOCKER_CONTEXT:+DOCKER_CONTEXT="$DOCKER_CONTEXT"} \
    ${DOCKER_CONFIG:+DOCKER_CONFIG="$DOCKER_CONFIG"} \
    docker compose -p "$PROJECT" --env-file "$BASE/.env" \
    -f "$BASE/releases/$sha/compose.prod.yaml" "$@"
}

# run_tool <sha> <arguments...>: `compose run` with a container that `stop_tools` finds. After Ctrl-C
# it would work on: only the command that shows its output ends.
run_tool() {
  local sha=$1
  shift
  compose "$sha" --progress quiet run --rm -T --label "$RUN_LABEL" "$@"
}
stop_tools() {
  local ids
  ids=$(docker ps -q --filter "label=$RUN_LABEL")
  # shellcheck disable=SC2086 # One word for each.
  [[ -z $ids ]] || docker stop $ids >/dev/null
}

# needs_space <folder> <KB> <what>: a full disk stops the database, and with it the site.
needs_space() {
  local free
  free=$(df -Pk "$1" | awk 'NR == 2 { print $4 }')
  [[ $free -ge $2 ]] ||
    refuse "$3 needs $(($2 / 1024)) MB, but only $((free / 1024)) MB of the disk are free. How to make room: docs/deploy/README.md, \"เฝ้าดูพื้นที่ disk\""
}

# --- Is this the right machine? -----------------------------------------------------------------

preflight() {
  [[ $PROJECT =~ ^[a-z0-9][a-z0-9_-]*$ ]] || refuse "\"$PROJECT\" is not a project name"
  if [[ $(uname -s) != Linux ]] && ! is_test; then
    refuse 'this is not the server (not Linux). Run it there, see docs/deploy/README.md'
  fi
  [[ $BASE == /* && -d $BASE ]] ||
    refuse "there is no directory $BASE. This is not the server, or it is not prepared yet: docs/deploy/server-bootstrap.md"
  BASE=$(cd "$BASE" && pwd -P)
  [[ -f $BASE/.env && ! -L $BASE/.env ]] ||
    refuse "there is no $BASE/.env. Make it from deploy/.env.production.example"
  [[ -O $BASE/.env && -w $BASE ]] ||
    refuse "$BASE and its .env must belong to you ($(id -un)). Log in as the deploy user, without sudo"
  docker info >/dev/null 2>&1 || refuse 'Docker does not answer. Is it running, and are you in the group docker?'
  foreign_containers

  mkdir "$BASE/.deploy-lock" 2>/dev/null || take_over_lock
  echo $$ >"$BASE/.deploy-lock/pid.$$"
  mv -f "$BASE/.deploy-lock/pid.$$" "$BASE/.deploy-lock/pid"
  HAS_LOCK=1
  chmod 600 "$BASE/.env"
  mkdir -p "$BASE/releases" "$BASE/backups" "$BASE/logs"
  LOG=$BASE/logs/$NAME-$STAMP.log
}

# Containers with our names that were not started from $BASE are somebody else's, such as the
# development stack of the same name. `up` would replace them.
foreign_containers() {
  local list name project file
  list=$(docker ps -a --format \
    '{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.project.config_files"}}') ||
    refuse 'Docker did not list its containers'
  while IFS='|' read -r name project file; do
    [[ $project == "$PROJECT" || $name =~ ^"$PROJECT"-[a-z]+-[0-9]+$ ]] || continue
    [[ $file == "$BASE"/* ]] ||
      refuse "the container $name is not from $BASE. Another stack uses the project \"$PROJECT\" on this machine"
  done <<<"$list"
}

HAS_LOCK=''
# Of a script that was killed. Several may find it at once: only one can make the folder `after-<pid>`,
# and only while the lock is still that of <pid>.
take_over_lock() {
  local pid
  pid=$(lock_owner)
  if [[ -n $pid ]] && ! kill -0 "$pid" 2>/dev/null &&
    mkdir "$BASE/.deploy-lock/after-$pid" 2>/dev/null; then
    [[ $(lock_owner) != "$pid" ]] || return 0
    rmdir "$BASE/.deploy-lock/after-$pid" 2>/dev/null || true
    pid=''
  fi
  refuse "another deployment is running${pid:+ (process $pid)}. If you are sure that none is: rm -r $BASE/.deploy-lock"
}
lock_owner() { cat "$BASE/.deploy-lock/pid" 2>/dev/null || true; }
unlock() { [[ -z $HAS_LOCK ]] || rm -rf "$BASE/.deploy-lock"; }

# --- Settings -----------------------------------------------------------------------------------

# setting <name>: reads the YAML of `compose config` from stdin. Its values may be secret.
setting() { sed -nE "s/^ +$1: \"?([^\"]*)\"?\$/\\1/p" | head -n 1; }

# What would start and be wrong, or not start at all. Names are printed, values are not.
check_settings() {
  local sha=$1 problem names api caddy domain
  names=$(sed -nE 's/^([A-Z0-9_]+)=.*CHANGE_ME.*/\1/p' "$BASE/.env" | tr '\n' ' ')
  [[ -z $names ]] || refuse "fill in the CHANGE_ME of $BASE/.env: $names"
  if ! problem=$(compose "$sha" config -q 2>&1); then
    # The message may quote a line of .env, so only what is known to be safe is shown.
    names=$(grep -oE 'required variable [A-Z0-9_]+ is missing|\.env: line [0-9]+' <<<"$problem" | head -n 1 || true)
    refuse "the settings do not work: ${names:-see what \"docker compose config -q\" says about them}"
  fi

  api=$(compose "$sha" config api)
  caddy=$(compose "$sha" config caddy)
  domain=$(setting PUBLIC_SITE_URL <<<"$api")
  DOMAIN=${domain#https://}
  [[ $DOMAIN =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z0-9-]+$ && $DOMAIN != www.* ]] ||
    refuse 'DOMAIN must be only the name, in lowercase, such as dorm.example.com'
  [[ $(setting NODE_ENV <<<"$api") == production ]] || refuse 'NODE_ENV of the api is not production'
  [[ $(setting TRUSTED_PROXIES <<<"$api") == "$(setting ipv4_address <<<"$caddy")" ]] ||
    refuse 'TRUSTED_PROXIES of the api is not the address of caddy'
  [[ $(setting LOG_LEVEL <<<"$api") =~ ^(fatal|error|warn|info)$ ]] ||
    refuse 'LOG_LEVEL must be fatal, error, warn or info'
  if ! is_test; then
    [[ $DOMAIN != *.example.com && $DOMAIN != example.com ]] || refuse 'DOMAIN is still the example'
    [[ $(setting ALLOW_TEST_CAPTCHA <<<"$api") == false ]] || refuse 'ALLOW_TEST_CAPTCHA is for CI only'
    [[ -z $(setting TLS_DIRECTIVE <<<"$caddy") ]] || refuse 'TLS_DIRECTIVE is for tests only'
  fi
}

# --- The backup ---------------------------------------------------------------------------------
# A release from before it has no such service.

has_backup() { compose "$1" config --services | grep -x backup >/dev/null; }

# check_backup_settings <sha>: all of them or none. Without a backup only a demo may run, and a site
# that search engines may index is not one. A rollback is never refused for that.
check_backup_settings() {
  local config name value set='' missing=''
  has_backup "$1" || return 0
  config=$(compose "$1" config backup)
  for name in RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
    value=$(setting "$name" <<<"$config")
    # The keys are for a bucket; other repositories of restic have none.
    if [[ $name == AWS_* && $(setting RESTIC_REPOSITORY <<<"$config") != s3:* ]]; then continue; fi
    if [[ -n $value ]]; then set+=" $name"; else missing+=" $name"; fi
  done
  [[ -z $set || -z $missing ]] || refuse "the settings of the backup are not complete, not set:$missing"
  [[ -n $set || $(compose "$1" config api | setting SITE_INDEXABLE) != true ]] ||
    refuse "SITE_INDEXABLE is true, but there is no backup:$missing not set. Real data needs one (docs/deploy/README.md)"
}

# The last words of a deployment. The site runs, so a backup that does not is no failure of it.
say_backup() {
  local answer
  if ! has_backup "$1"; then
    say "WARNING: NO BACKUP: $1 is from before the daily backup"
  elif answer=$(compose "$1" exec -T backup backup.sh --check 2>&1); then
    say 'the backup repository answers; the next backup is at 02:00 in Thailand, or within the hour if one is due'
  else
    say "WARNING: THERE IS NO BACKUP OF THIS SITE. $(tail -n 1 <<<"$answer")"
  fi
}

# Puts a file in the place of .env in one step, still with mode 600.
replace_env() {
  cp "$1" "$BASE/.env.new" && chmod 600 "$BASE/.env.new" && mv -f "$BASE/.env.new" "$BASE/.env"
}
# For the commands people type: the scripts give the tag themselves.
write_image_tag() {
  awk -v tag="$1" '
    /^IMAGE_TAG=/ { if (!done) print "IMAGE_TAG=" tag; done = 1; next }
    { print }
    END { if (!done) print "IMAGE_TAG=" tag }
  ' "$BASE/.env" >"$BASE/.env.tagged" && replace_env "$BASE/.env.tagged" && rm -f "$BASE/.env.tagged"
}

# --- Switching ----------------------------------------------------------------------------------

# switch_to <sha>: runs that release and waits until it works. Every step is chained, because
# `set -e` does not count in a function that is part of a condition.
switch_to() {
  write_image_tag "$1" &&
    quietly "starting $1" compose "$1" up -d --remove-orphans &&
    quietly 'waiting until it is healthy' compose "$1" exec -T api node dist/cli.js health-wait &&
    worker_stays_up "$1" &&
    caddy_answers "$1"
}

# /api/health may still show the work of the worker before this one.
worker_stays_up() {
  local id state='' since=$SECONDS before='' deadline=$((SECONDS + 60))
  compose "$1" config --services | grep -x worker >/dev/null || return 0
  id=$(compose "$1" ps -aq worker)
  while [[ $SECONDS -lt $deadline ]]; do
    state=$(docker inspect -f '{{.State.Status}} {{.State.StartedAt}}' "$id")
    if [[ $state != running* || $state != "$before" ]]; then
      before=$state
      since=$SECONDS
    elif [[ $((SECONDS - since)) -ge 5 ]]; then
      return 0
    fi
    sleep 0.5
  done
  say 'FAILED: the worker does not stay up'
  compose "$1" logs --no-color --tail 20 worker >&2 || true
  return 1
}

# Port 80 has to lead to https. A missing certificate is only a warning: it is a matter of DNS or of
# the firewall, and the release before would not have one either.
caddy_answers() {
  local http https deadline=$((SECONDS + 30)) insecure=()
  http=$(compose "$1" port caddy 80) && https=$(compose "$1" port caddy 443) || return 1
  until [[ $(curl -s --max-time 5 -o /dev/null -w '%{http_code}' -H "Host: $DOMAIN" "http://$http/") == 308 ]]; do
    if [[ $SECONDS -ge $deadline ]]; then
      say 'FAILED: caddy does not answer on port 80'
      compose "$1" logs --no-color --tail 20 caddy >&2 || true
      return 1
    fi
    sleep 0.5
  done
  is_test && insecure=(--insecure)
  deadline=$((SECONDS + 60))
  until curl -sf ${insecure[@]+"${insecure[@]}"} --max-time 5 -o /dev/null \
    --connect-to "$DOMAIN:443:$https" "https://$DOMAIN/api/health"; do
    if [[ $SECONDS -ge $deadline ]]; then
      say "WARNING: https://$DOMAIN has no valid certificate yet. Check that its DNS record points here and that ports 80 and 443 are open; Caddy keeps trying (docs/deploy/README.md)"
      return 0
    fi
    sleep 1
  done
}

# The release that ran when the script started, if any. Without knowing it, a failure would take a
# working site for a first deployment, and remove its containers.
running_release() {
  local sha services
  sha=$(cat "$BASE/.deployed-tag" 2>/dev/null || true)
  if is_sha "$sha" && [[ -f $BASE/releases/$sha/compose.prod.yaml && -f $BASE/.env.deployed ]]; then
    echo "$sha"
    return
  fi
  # `db` alone is what a deployment starts that then could not make its dump.
  services=$(docker ps -a --filter "label=com.docker.compose.project=$PROJECT" \
    --format '{{.Label "com.docker.compose.service"}}') || refuse 'Docker did not list its containers'
  ! grep -qxE 'api|worker|web|caddy' <<<"$services" ||
    refuse "there are containers of the site, but $BASE/.deployed-tag, .env.deployed and releases/ do not say which release they are. What to do: docs/deploy/README.md, \"ปัญหาที่พบบ่อย\""
}

# go_back <sha>: after a failure, the release that ran before with the settings it ran with.
go_back() {
  say "going back to $1"
  replace_env "$BASE/.env.deployed" && switch_to "$1"
}

# Why a release did not work, before its containers go: the end on the screen, more in the log.
keep_logs() {
  compose "$1" ps -a >>"$LOG" 2>&1
  compose "$1" logs --no-color --tail 100 >>"$LOG" 2>&1
  compose "$1" logs --no-color --tail 3 api worker web >&2
}

backup_env() {
  cp "$BASE/.env" "$BASE/.env.bak-$STAMP"
  chmod 600 "$BASE/.env.bak-$STAMP"
}

# record <sha> <the one before> [<dump>]: called only when the release works. Everything is written
# beside the old files first, so a full disk or a power failure leaves the old ones or the new ones,
# and never an empty one. From the first `mv` on it is done: Ctrl-C comes too late to go back.
record() {
  local file files=(.env.deployed .deployed-tag)
  cp "$BASE/.env" "$BASE/.env.deployed.new"
  echo "$1" >"$BASE/.deployed-tag.new"
  if [[ -n $2 && $2 != "$1" ]]; then
    echo "$2" >"$BASE/.previous-tag.new"
    files+=(.previous-tag)
    if [[ -n ${3:-} ]]; then
      basename "$3" >"$BASE/.previous-dump.new"
      files+=(.previous-dump)
    fi
  fi
  sync
  trap '' INT TERM HUP
  for file in "${files[@]}"; do mv -f "$BASE/$file.new" "$BASE/$file"; done
  # shellcheck disable=SC2034 # Of the script that sources this.
  IS_SWITCHING=''
  # Only for people, and for which images are removed first.
  ln -sfn "releases/$1" "$BASE/current" || say "WARNING: the link $BASE/current was not changed"
  touch "$BASE/releases/$1" || say "WARNING: the time of $BASE/releases/$1 was not changed"
  catch_signals
}
catch_signals() {
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
}

# At the end of every deployment and rollback, also of one that failed. The newest dump and the one of
# the release before stay whatever their age.
prune() {
  local file newest previous
  drop_old "$BASE"/.env.bak-*
  drop_old "$BASE"/logs/*.log
  # Cut off by something that nobody could catch. The lock is ours, so no one is writing it.
  rm -f "$BASE"/backups/predeploy-*.dump.part
  previous=$(cat "$BASE/.previous-dump" 2>/dev/null || true)
  # shellcheck disable=SC2012 # The names are ours.
  newest=$(ls -t "$BASE"/backups/predeploy-*.dump 2>/dev/null | head -n 1 || true)
  {
    too_many "$BASE"/backups/predeploy-*.dump
    find "$BASE/backups" -maxdepth 1 -type f \( -name 'predeploy-*.dump' -o -name 'manual-*.dump' \) -mtime +"$KEEP_DAYS"
  } | while IFS= read -r file; do
    [[ $file == "$newest" || $(basename "$file") == "$previous" ]] || rm -f "$file"
  done || true
}

# Our own files, whose names end with the time: all but the newest.
# shellcheck disable=SC2012 # The names are ours.
too_many() { ls -t "$@" 2>/dev/null | tail -n "+$((KEEP_FILES + 1))" || true; }
drop_old() {
  local file
  too_many "$@" | while IFS= read -r file; do rm -f "$file"; done || true
}
