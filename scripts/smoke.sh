#!/usr/bin/env bash
# Smoke test of the whole compose stack (plan T11): builds the images, starts everything from
# nothing under a project of its own, checks it from the outside and removes it again, also after a
# failure. A development stack on this machine is never touched.
#
#   scripts/smoke.sh
#
#   SMOKE_PROJECT    compose project: `tew-smoke` (the default) or `tew-smoke-<anything>`
#   SMOKE_HTTP_PORT  where the site is published on 127.0.0.1 (18080)
#   SMOKE_NET        first three numbers of the /24 network (10.213.81)
#   SEED_CONFIG      the dorm, relative to apps/api (seed/dorm.example.json)
#   SMOKE_KEEP=1     leave the stack running at the end, to look at it
#
# Needs docker compose, curl and jq. The images `<project>-api:local` and `<project>-web:local`
# stay: they are the build cache of the next run.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=${SMOKE_PROJECT:-tew-smoke}
# `down -v` below deletes the database of this project, so only names that are never a real stack.
if [[ ! $PROJECT =~ ^tew-smoke(-[a-z0-9]+)*$ ]]; then
  echo "smoke: refusing project \"$PROJECT\": the name must be tew-smoke or tew-smoke-<name>" >&2
  exit 2
fi

# The defaults of compose.yaml, except what would collide with a development stack. Port 0 lets
# Docker pick a free one. Nothing of the developer's shell or .env gets in (see `compose`).
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES AUTH_HMAC_KEY MAIL_HOURLY_CAP \
  SEED_ADMIN_EMAIL SEED_ADMIN_PASSWORD SITE_INDEXABLE TURNSTILE_SECRET_KEY TURNSTILE_SITE_KEY
export COMPOSE_PROJECT_NAME=$PROJECT
export LOCAL_HTTP_PORT=${SMOKE_HTTP_PORT:-18080}
export LOCAL_DB_PORT=0 LOCAL_SMTP_PORT=0 LOCAL_MAILPIT_PORT=0
export LOCAL_NET=${SMOKE_NET:-10.213.81}
export SEED_CONFIG=${SEED_CONFIG:-seed/dorm.example.json} SEED_DEMO=true
export APP_VERSION=${APP_VERSION:-smoke} LOG_LEVEL=info

BASE=http://localhost:$LOCAL_HTTP_PORT
CONFIG=apps/api/$SEED_CONFIG

jq -e . "$CONFIG" >/dev/null || exit 2
WORK=$(mktemp -d)

compose() { docker compose -p "$PROJECT" -f compose.yaml --env-file /dev/null "$@"; }

say() { printf 'smoke: %s\n' "$*"; }
fail() {
  printf 'smoke: FAILED: %s\n' "$*" >&2
  exit 1
}

finish() {
  local code=$?
  trap - EXIT INT TERM
  if [[ $code -ne 0 ]]; then
    compose ps -a >&2 || true
    compose logs --no-color --tail 80 >&2 || true
  fi
  if [[ ${SMOKE_KEEP:-} == 1 ]]; then
    say "left running at $BASE; remove it with: docker compose -p $PROJECT down -v"
  elif ! compose down -v --remove-orphans >"$WORK/down" 2>&1; then
    cat "$WORK/down" >&2
    [[ $code -ne 0 ]] || code=1
  fi
  rm -rf "$WORK"
  [[ $code -ne 0 ]] || say "passed in ${SECONDS}s"
  exit "$code"
}

# fetch <path> [curl options]: the body goes to $BODY, and anything but a 200 is a failure.
BODY=$WORK/body
fetch() {
  local path=$1 status
  shift
  status=$(curl -sS --max-time 20 -o "$BODY" -D "$WORK/headers" -w '%{http_code}' "$@" "$BASE$path") ||
    fail "GET $path: no answer"
  [[ $status == 200 ]] || fail "GET $path: $status"
}

# until_ok <seconds> <what> <command...>: tries twice a second.
until_ok() {
  local deadline=$((SECONDS + $1)) what=$2
  shift 2
  until "$@"; do
    [[ $SECONDS -lt $deadline ]] || fail "$what"
    sleep 0.5
  done
}

# --- Start from nothing -------------------------------------------------------------------------

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Left by a run that was killed.
compose down -v --remove-orphans >/dev/null 2>&1 || true
say "building and starting $PROJECT"
compose up -d --build --wait --wait-timeout 300 || fail 'the stack did not start'
say "started after ${SECONDS}s"

# --- Health -------------------------------------------------------------------------------------

jobs_ok() {
  curl -sS --max-time 5 "$BASE/api/health" >"$BODY" 2>/dev/null &&
    jq -e '.status == "ok" and .db == "ok" and .jobs == "ok"' "$BODY" >/dev/null 2>&1
}
until_ok 120 '/api/health does not say that the jobs run' jobs_ok
fetch /api/health
[[ $(jq -r .version "$BODY") == "$APP_VERSION" ]] || fail "/api/health does not show APP_VERSION"
compose exec -T worker node dist/cli.js jobs run invariants >"$WORK/jobs" 2>&1 ||
  fail "jobs run invariants: $(tail -n 3 "$WORK/jobs")"
say 'health and jobs are ok'

# --- The seeded dorm ----------------------------------------------------------------------------

expected=$(jq '[.floors[].ranges[]? | .to - .from + 1] | add' "$CONFIG")
fetch /api/public/rooms
cp "$BODY" "$WORK/rooms"
actual=$(jq '[.data.floors[].rooms[]] | length' "$WORK/rooms")
[[ $actual == "$expected" ]] || fail "$actual rooms, but $CONFIG has $expected"
room=$(jq -r '.data.floors[0].rooms[0].number' "$WORK/rooms")

fetch /rooms
grep -q "href=\"/rooms/$room\"" "$BODY" || fail "the HTML of /rooms does not have room $room"
fetch /sitemap.xml
grep -qF "<loc>$BASE/rooms/$room</loc>" "$BODY" || fail "the sitemap does not have room $room"
fetch /robots.txt
say "$actual rooms; pages, sitemap and robots are ok"

is_picture() {
  grep -qi "^content-type: image/webp" "$WORK/headers" && [[ $(wc -c <"$BODY") -gt 1000 ]]
}
# A seeded one: written by `migrate`, read by `api` from the same volume.
picture=$(jq -r '[.data.floors[].rooms[].cover.src | select(. != "/media/placeholder")][0]' "$WORK/rooms")
fetch "$picture/w480"
is_picture || fail "$picture/w480 is not a picture"
# Drawn now: `api` writes to the volume.
fetch /media/placeholder/w480
is_picture || fail '/media/placeholder/w480 is not a picture'
say 'pictures are ok'

# --- Who the API thinks is asking ---------------------------------------------------------------

FORGED=203.0.113.7
CADDY=$LOCAL_NET.10
container_ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(compose ps -q "$1")"; }

# seen <name>: the client address in the API's log line for /api/smoke-<name>.
seen() {
  compose logs --no-color --no-log-prefix api | grep -F "\"url\":\"/api/smoke-$1\"" |
    jq -r '.req.remoteAddress // empty' | head -n 1
}
is_logged() { [[ -n $(seen "$1") ]]; }
# From the web container: from Caddy's and the API's side, any other machine of the network.
from_web() {
  # shellcheck disable=SC2016 # JavaScript.
  compose exec -T web node -e '
    const [url, forged] = process.argv.slice(1);
    const headers = { "x-forwarded-for": forged, "x-real-ip": forged, forwarded: `for=${forged}` };
    fetch(url, { headers }).then((answer) => process.exit(answer.status === 404 ? 0 : 1));
  ' "$1" "$FORGED" || fail "no 404 from $1"
}

[[ $(container_ip caddy) == "$CADDY" ]] || fail "caddy does not have the address $CADDY"
web=$(container_ip web)
curl -sS --max-time 10 -o /dev/null -H "X-Forwarded-For: $FORGED" "$BASE/api/smoke-host"
from_web http://caddy:8080/api/smoke-caddy
from_web http://api:4000/api/smoke-direct
for name in host caddy direct; do
  until_ok 10 "the API did not log /api/smoke-$name" is_logged "$name"
done
host=$(seen host)
[[ $host != "$FORGED" ]] || fail 'the API believes a forged X-Forwarded-For that came through Caddy'
[[ $host != "$CADDY" ]] || fail 'every visitor has the address of Caddy (TRUSTED_PROXIES)'
[[ $(seen caddy) == "$web" ]] || fail "through Caddy the API sees $(seen caddy), not the client $web"
[[ $(seen direct) == "$web" ]] || fail "the API believes X-Forwarded-For from $web, which is not Caddy"
say 'a forged X-Forwarded-For is not believed'

# --- The containers -----------------------------------------------------------------------------

for service in api worker web; do
  [[ $(compose exec -T "$service" id -u) != 0 ]] || fail "$service runs as root"
  ports=$(docker inspect -f '{{range $port, $to := .NetworkSettings.Ports}}{{range $to}}{{$port}} {{end}}{{end}}' \
    "$(compose ps -q "$service")")
  [[ -z $ports ]] || fail "$service is published on this machine: $ports"
done
# Exec form: SIGTERM reaches node, which finishes its work and ends with 0 (143 or 137 otherwise).
worker=$(compose ps -q worker)
compose stop worker >/dev/null 2>&1
code=$(docker inspect -f '{{.State.ExitCode}}' "$worker")
[[ $code == 0 ]] || fail "the worker ended with $code after SIGTERM"
say 'containers are not root, not published, and stop cleanly'
