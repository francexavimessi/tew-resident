#!/usr/bin/env bash
# Smoke test of the production stack (plan T13): deploys it with scripts/deploy.sh into a temporary
# folder and a project of its own, with a certificate that Caddy signs itself, checks it from the
# outside, lets deployments fail, rolls back, and removes everything again, also after a failure.
#
#   scripts/smoke.sh && scripts/prod-smoke.sh
#
#   SMOKE_PROJECT     compose project: `tew-smoke-prod` (the default), or another `tew-smoke-<name>`
#   SMOKE_IMAGES      the images to test, without `-api:local` and `-web:local` (tew-smoke). The
#                     one of the backup is built here
#   SMOKE_HTTP_PORT, SMOKE_HTTPS_PORT   where the site is published on 127.0.0.1 (18180, 18443)
#   SMOKE_NET, SMOKE_NET6               start of its networks (10.213.82, fd5e:7d0a:82)
#   SMOKE_BROWSER=1   also e2e/smoke-prod-like.spec.ts: a booking from the first page to the login of
#                     the resident, with a Mailpit beside the stack. Needs `pnpm install` and the
#                     Chromium of Playwright
#   SMOKE_OLD_SHA, SMOKE_OLD_SOURCE     also a rollback to this older release: its sha, and a folder
#                     with its deploy/. Its images are $SMOKE_IMAGES-{api,web,backup}:<sha>
#   SMOKE_KEEP=1      leave the stack and its folder at the end, to look at them
#
# Needs docker compose, curl and jq, and the two images, which scripts/smoke.sh leaves behind. The
# folder is made in the repository, because Colima shares only the home folder with containers.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=${SMOKE_PROJECT:-tew-smoke-prod}
# `down -v` below deletes the database of this project, so only names that are never a real stack.
if [[ ! $PROJECT =~ ^tew-smoke(-[a-z0-9]+)+$ ]]; then
  echo "prod-smoke: refusing project \"$PROJECT\": the name must be tew-smoke-<name>" >&2
  exit 2
fi
IMAGES=${SMOKE_IMAGES:-tew-smoke}
for app in api web; do
  docker image inspect "$IMAGES-$app:local" >/dev/null 2>&1 || {
    echo "prod-smoke: there is no image $IMAGES-$app:local. Run scripts/smoke.sh first" >&2
    exit 2
  }
done

DOMAIN=dorm.example.com
HTTP=127.0.0.1:${SMOKE_HTTP_PORT:-18180}
HTTPS=127.0.0.1:${SMOKE_HTTPS_PORT:-18443}
NET=${SMOKE_NET:-10.213.82}
NET6=${SMOKE_NET6:-fd5e:7d0a:82}
# Releases: the same images under other shas.
FIRST=$(printf 'a%039d' 1)
SECOND=$(printf 'b%039d' 2)
BROKEN=$(printf 'c%039d' 3)
EXTRA=$(printf 'd%039d' 4)
OLD=${SMOKE_OLD_SHA:-}
if [[ -n $OLD && ! ($OLD =~ ^[0-9a-f]{40}$ && -f ${SMOKE_OLD_SOURCE:-}/deploy/compose.prod.yaml) ]]; then
  echo 'prod-smoke: SMOKE_OLD_SHA needs a full sha, and SMOKE_OLD_SOURCE a folder with its deploy/' >&2
  exit 2
fi
MAILPIT=$PROJECT-mail

BASE=$(mktemp -d "$PWD/.prod-smoke-XXXXXX")
BASE=$(cd "$BASE" && pwd -P)
WORK=$BASE/smoke
BODY=$WORK/body
mkdir "$WORK"
export TEW_BASE=$BASE TEW_PROJECT=$PROJECT TEW_SOURCE=$PWD

say() { printf 'prod-smoke: %s\n' "$*"; }
fail() {
  printf 'prod-smoke: FAILED: %s\n' "$*" >&2
  exit 1
}
compose() { docker compose -p "$PROJECT" -f deploy/compose.prod.yaml --env-file "$BASE/.env" "$@"; }

finish() {
  local code=$?
  trap - EXIT INT TERM
  if [[ ! -f $BASE/.env ]]; then
    rm -rf "$BASE"
    exit "$code"
  fi
  if [[ $code -ne 0 ]]; then
    compose ps -a >&2 || true
    compose logs --no-color --tail 40 >&2 || true
    tail -n 40 "$BASE"/logs/*.log >&2 || true
  fi
  if [[ ${SMOKE_KEEP:-} == 1 ]]; then
    say "left running from $BASE; remove it with: docker rm -f $MAILPIT; docker compose -p $PROJECT -f deploy/compose.prod.yaml --env-file $BASE/.env down -v"
  else
    docker rm -f -v "$MAILPIT" >/dev/null 2>&1 || true
    if ! compose down -v --remove-orphans >"$WORK/down" 2>&1; then
      cat "$WORK/down" >&2
      [[ $code -ne 0 ]] || code=1
    fi
    for sha in "$FIRST" "$SECOND" "$BROKEN" "$EXTRA" $OLD; do
      docker image rm "$PROJECT-api:$sha" "$PROJECT-web:$sha" "$PROJECT-backup:$sha" >/dev/null 2>&1 || true
    done
    rm -rf "$BASE"
  fi
  [[ $code -ne 0 ]] || say "passed in ${SECONDS}s"
  exit "$code"
}

until_ok() {
  local deadline=$((SECONDS + $1)) what=$2
  shift 2
  until "$@"; do
    [[ $SECONDS -lt $deadline ]] || fail "$what"
    sleep 0.5
  done
}

# site <url> [curl options]: sets STATUS, the body goes to $BODY and the headers to $WORK/headers.
site() {
  local url=$1
  shift
  STATUS=$(curl -sS --insecure --max-time 60 -o "$BODY" -D "$WORK/headers" -w '%{http_code}' \
    --connect-to "$DOMAIN:80:$HTTP" --connect-to "$DOMAIN:443:$HTTPS" \
    --connect-to "www.$DOMAIN:443:$HTTPS" "$@" "$url") || fail "$url: no answer"
}
header() { tr -d '\r' <"$WORK/headers" | sed -nE "s/^$1: //Ip" | tail -n 1; }
has_header() { [[ $(header "$1") == "$2" ]] || fail "$3: $1 is \"$(header "$1")\", not \"$2\""; }
is_up() {
  site "https://$DOMAIN/api/health"
  [[ $STATUS == 200 ]] || fail "$1: /api/health is $STATUS"
  site "https://$DOMAIN/rooms"
  [[ $STATUS == 200 ]] || fail "$1: /rooms is $STATUS"
}
runs() {
  local images
  images=$(compose ps -q api worker web | xargs docker inspect -f '{{.Config.Image}}' | sort -u | tr '\n' ' ')
  [[ $images == "$PROJECT-api:$1 $PROJECT-web:$1 " ]] || fail "$images runs, not $1"
  [[ $(<"$BASE/.deployed-tag") == "$1" ]] || fail ".deployed-tag is not $1"
  [[ $(readlink "$BASE/current") == "releases/$1" ]] || fail "current is not $1"
  grep -qx "IMAGE_TAG=$1" "$BASE/.env" || fail "IMAGE_TAG of .env is not $1"
}
set_env() {
  local name=$1 value=$2
  { grep -v "^$name=" "$BASE/.env" || true; echo "$name=$value"; } >"$WORK/env"
  cat "$WORK/env" >"$BASE/.env"
}
# ends_with <code> <what> <command...>: what it printed is in $WORK/output.
ends_with() {
  local expected=$1 what=$2 code=0
  shift 2
  "$@" >"$WORK/output" 2>&1 || code=$?
  [[ $code == "$expected" ]] || { cat "$WORK/output" >&2; fail "$what: exit $code, not $expected"; }
}
says() { grep -q "$1" "$WORK/output" || { cat "$WORK/output" >&2; fail "$2"; }; }

# --- A wrong machine ----------------------------------------------------------------------------
# With a `docker` that only writes down that it was called.

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
umask 077

mkdir "$WORK/bin" "$WORK/empty"
printf '#!/bin/sh\necho "$@" >>"%s"\n' "$WORK/docker-calls" >"$WORK/bin/docker"
chmod +x "$WORK/bin/docker"
: >"$WORK/docker-calls"
for script in deploy.sh rollback.sh; do
  # The real project name, without the folder of a server. On macOS the system is reason enough.
  for project in tew-resident tew-smoke-wrong; do
    for base in "$WORK/missing" "$WORK/empty"; do
      ends_with 2 "$script as $project in $base" env PATH="$WORK/bin:$PATH" TEW_PROJECT=$project \
        TEW_BASE="$base" "scripts/$script" "$FIRST"
      says 'refused, nothing was changed' "$script does not say that it refused"
    done
  done
done
ends_with 2 'deploy.sh without a full sha' env PATH="$WORK/bin:$PATH" scripts/deploy.sh main
[[ ! -s $WORK/docker-calls ]] || fail "a refused script called docker: $(cat "$WORK/docker-calls")"
[[ -z $(ls -A "$WORK/empty") ]] || fail 'a refused script wrote something'
say 'refuses a wrong machine'

# --- Files of the scripts -----------------------------------------------------------------------
# Still with the `docker` that does nothing, in folders of their own.

# Three scripts find the lock of one that was killed, at the same moment.
mkdir -p "$WORK/lock/.deploy-lock" "$WORK/slow"
: >"$WORK/lock/.env"
(exit) &
echo $! >"$WORK/lock/.deploy-lock/pid"
wait
cat >"$WORK/slow/cat" <<'SH'
#!/bin/sh
/bin/cat "$@"
case "$*" in */.deploy-lock/pid) sleep 1 ;; esac
SH
chmod +x "$WORK/slow/cat"
for number in 1 2 3; do
  PATH="$WORK/slow:$WORK/bin:$PATH" TEW_BASE=$WORK/lock \
    bash -c '. scripts/release-lib.sh && preflight && echo "has the lock" && sleep 4' >"$WORK/lock-$number" 2>&1 &
done
wait
[[ $(cat "$WORK"/lock-[123] | grep -c 'has the lock') == 1 ]] ||
  fail "not exactly one script took over the lock: $(cat "$WORK"/lock-[123])"

# aged <days> <file>
aged() { perl -e '$at = time - 86400 * shift; open(F, ">>", $ARGV[0]); utime $at, $at, $ARGV[0]' "$1" "$2"; }
dumps() { (cd "$WORK/prune/backups" && ls) | sed -E 's/(predeploy-)?(.*)\.dump/\2/' | tr '\n' ' '; }
prune() { env PATH="$WORK/bin:$PATH" TEW_BASE="$WORK/prune" scripts/deploy.sh --prune; }
mkdir -p "$WORK/prune/backups"
: >"$WORK/prune/.env"
echo predeploy-01.dump >"$WORK/prune/.previous-dump"
for number in 01 02 03 04 05 06 07 08 09 10 11 12; do
  aged $((2 * (12 - 10#$number))) "$WORK/prune/backups/predeploy-$number.dump"
done
aged 40 "$WORK/prune/backups/manual-old.dump"
aged 1 "$WORK/prune/backups/manual-new.dump"
aged 1 "$WORK/prune/backups/predeploy-13.dump.part"
ends_with 0 'removing old dumps' prune
[[ $(dumps) == 'manual-new 01 03 04 05 06 07 08 09 10 11 12 ' ]] || fail "removing old dumps left: $(dumps)"
for number in 01 03 04 05 06 07 08 09 10 11 12; do
  aged $((52 - 10#$number)) "$WORK/prune/backups/predeploy-$number.dump"
done
ends_with 0 'removing dumps of last month' prune
[[ $(dumps) == 'manual-new 01 12 ' ]] || fail "removing dumps of last month left: $(dumps)"
say 'one script at a time, and old dumps go'

# --- The settings, as docs/deploy/README.md says ------------------------------------------------

cp deploy/.env.production.example "$BASE/.env"
chmod 644 "$BASE/.env"
password=$(openssl rand -hex 24)
set_env IMAGE_PREFIX "$PROJECT"
# deploy.sh writes the real one; `compose` here needs one before that.
set_env IMAGE_TAG none
set_env POSTGRES_PASSWORD "$password"
set_env AUTH_HMAC_KEY "$(openssl rand -hex 32)"
# Cloudflare's public test keys. The mail server is there only with SMOKE_BROWSER=1.
set_env TURNSTILE_SITE_KEY 1x00000000000000000000AA
set_env TURNSTILE_SECRET_KEY 1x0000000000000000000000000000000AA
set_env ALLOW_TEST_CAPTCHA true
set_env TLS_DIRECTIVE "'tls internal'"
set_env HTTP_PORT "$HTTP"
set_env HTTPS_PORT "$HTTPS"
set_env STACK_NET "$NET"
set_env STACK_NET6 "$NET6"

compose down -v --remove-orphans >/dev/null 2>&1 || true
ends_with 2 'deploy.sh with a CHANGE_ME' scripts/deploy.sh "$FIRST"
says 'CHANGE_ME.*: SMTP_URL' 'deploy.sh does not name the setting that is missing'
set_env SMTP_URL smtp://mailpit:1025
ends_with 2 'deploy.sh with a CHANGE_ME of the backup' scripts/deploy.sh "$FIRST"
says 'CHANGE_ME.*: RESTIC_REPOSITORY RESTIC_PASSWORD AWS' 'deploy.sh does not ask for the backup'
# A demo without a backup. scripts/backup-restore-test.sh has one.
for name in RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do set_env "$name" ''; done
docker build -q -t "$IMAGES-backup:local" deploy/backup >/dev/null
compose --profile '*' config -q
for sha in "$FIRST" "$SECOND" "$BROKEN" "$EXTRA"; do
  docker tag "$IMAGES-api:local" "$PROJECT-api:$sha"
  docker tag "$IMAGES-web:local" "$PROJECT-web:$sha"
  docker tag "$IMAGES-backup:local" "$PROJECT-backup:$sha"
done

# Somebody else's container with our name, such as the development stack.
docker create --name "$PROJECT-db-1" caddy:2.11 >/dev/null
ends_with 2 'deploy.sh beside another stack' scripts/deploy.sh "$FIRST"
says 'Another stack uses the project' 'deploy.sh does not say why it refused'
docker rm "$PROJECT-db-1" >/dev/null
say 'refuses missing settings and the containers of another stack'

# --- The first deployment -----------------------------------------------------------------------

scripts/deploy.sh "$FIRST"
runs "$FIRST"
[[ -n $(find "$BASE/.env" -perm 600) && -n $(find "$BASE/.env.deployed" -perm 600) ]] ||
  fail '.env does not have mode 600'
compose run --rm -T migrate node dist/cli.js seed --config seed/dorm.example.json --demo-activity >"$WORK/seed" 2>&1 ||
  fail "seed: $(tail -n 3 "$WORK/seed")"
is_up 'after the first deployment'
say "deployed after ${SECONDS}s"

# --- HTTPS and headers --------------------------------------------------------------------------

site "http://$DOMAIN/rooms?a=1"
[[ $STATUS == 308 ]] || fail "http: $STATUS"
has_header location "https://$DOMAIN/rooms?a=1" http
site "https://www.$DOMAIN/rooms?a=1"
[[ $STATUS == 301 ]] || fail "www: $STATUS"
has_header location "https://$DOMAIN/rooms?a=1" www

for path in / /api/health; do
  site "https://$DOMAIN$path"
  has_header strict-transport-security 'max-age=31536000; includeSubDomains' "$path"
  has_header x-content-type-options nosniff "$path"
  has_header referrer-policy strict-origin-when-cross-origin "$path"
  [[ $(header permissions-policy) == *camera=* ]] || fail "$path: no Permissions-Policy"
done
jq -e '.status == "ok" and .db == "ok" and .jobs == "ok"' "$BODY" >/dev/null || fail '/api/health is not ok'

# The app's own: Caddy lets them through. The nonce is another one every time.
nonces=''
for path in / /rooms /rooms/101/book /my/bookings /login /no-such-page; do
  site "https://$DOMAIN$path"
  has_header x-frame-options DENY "$path"
  policy=$(header content-security-policy)
  nonce=$(sed -nE "s/.*'nonce-([A-Za-z0-9+\/=]{20,})'.*/\1/p" <<<"$policy")
  [[ -n $nonce && $nonces != *"$nonce"* ]] || fail "$path: no new nonce in \"$policy\""
  nonces+=" $nonce"
  [[ ${policy/$nonce/X} == "default-src 'self'; script-src 'self' 'nonce-X' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" ]] ||
    fail "$path: the Content-Security-Policy is \"$policy\""
  grep -qF "nonce=\"$nonce\"" "$BODY" || fail "$path: its scripts do not have the nonce"
done
site "https://$DOMAIN/api/health"
has_header content-security-policy "default-src 'none'; frame-ancestors 'none'" /api/health
has_header x-frame-options DENY /api/health

# The same list as robots.txt.
private=$(sed -n '/DISALLOWED_PATHS = \[/,/\]/s/^ *'"'"'\(.*\)'"'"',$/\1/p' apps/web/src/lib/seo/noindex.ts)
[[ $(wc -l <<<"$private") -ge 10 ]] || fail 'DISALLOWED_PATHS was not found in noindex.ts'
while IFS= read -r path; do
  site "https://$DOMAIN${path/\*/101}"
  has_header x-robots-tag 'noindex, nofollow' "$path"
done <<<"$private"
site "https://$DOMAIN/admin/rooms"
has_header x-robots-tag 'noindex, nofollow' /admin/rooms
for path in / /rooms /rooms/101 /privacy /media/placeholder/w480; do
  site "https://$DOMAIN$path"
  [[ $STATUS == 200 ]] || fail "$path: $STATUS"
  has_header x-robots-tag '' "$path"
done
has_header content-security-policy sandbox /media/placeholder/w480

# The API's own, stricter headers get through.
site "https://$DOMAIN/api/files/00000000-0000-4000-8000-000000000000"
has_header content-security-policy sandbox /api/files
has_header x-frame-options DENY /api/files
[[ $(grep -ci '^content-security-policy:' "$WORK/headers") == 1 ]] || fail '/api/files: two policies'
has_header cache-control 'private, no-store' /api/files
has_header x-robots-tag noindex /api/files
[[ $(grep -ci '^x-robots-tag:' "$WORK/headers") == 1 ]] || fail '/api/files: two X-Robots-Tag'
say 'https, redirects and headers are ok'

# --- The test keys of Turnstile -----------------------------------------------------------------
# They let every bot in. Without ALLOW_TEST_CAPTCHA neither server starts with one.

for service in api worker web; do
  ends_with 1 "$service with a test key" compose run --rm -T --no-deps -e ALLOW_TEST_CAPTCHA=false "$service"
  says 'TURNSTILE_\(SECRET\|SITE\)_KEY' "$service does not say that the key is wrong"
done
say 'no server starts with a test key of Turnstile'

# --- Uploads ------------------------------------------------------------------------------------

admin_password=$(openssl rand -hex 12)
echo "$admin_password" | compose exec -T api node dist/cli.js admin-create --email admin@dorm.example.com \
  >"$WORK/admin" 2>&1 || fail "admin-create: $(cat "$WORK/admin")"
# The cookie is for https only: the API has to know that Caddy got the request over https.
jq -n --arg password "$admin_password" '{email: "admin@dorm.example.com", $password}' >"$WORK/login"
site "https://$DOMAIN/api/auth/login" -c "$WORK/cookies" -H "Origin: https://$DOMAIN" \
  -H 'Content-Type: application/json' --data @"$WORK/login"
[[ $STATUS == 200 ]] || fail "login: $STATUS"
grep -qi '^set-cookie: __Host-.*secure' "$WORK/headers" || fail 'the session cookie is not for https only'

# A picture of exactly 5 MB, the most that the API takes: a small one with comments in it.
compose exec -T api node -e '
  const sharp = require("sharp");
  sharp({ create: { width: 1600, height: 1200, channels: 3, background: "#369" } }).jpeg().toBuffer()
    .then((picture) => {
      const parts = [picture.subarray(0, 2)];
      for (let left = 5_242_880 - picture.length; left > 0; ) {
        let size = Math.min(left, 65_000);
        if (left - size > 0 && left - size < 4) size -= 4;
        const part = Buffer.alloc(size, 32);
        part.writeUInt16BE(0xfffe, 0);
        part.writeUInt16BE(size - 2, 2);
        parts.push(part);
        left -= size;
      }
      process.stdout.write(Buffer.concat([...parts, picture.subarray(2)]));
    });
' >"$WORK/picture.jpg"
[[ $(wc -c <"$WORK/picture.jpg") -eq 5242880 ]] || fail 'the test picture does not have 5 MB'
upload() {
  site "https://$DOMAIN/api/admin/settings/hero-images" -b "$WORK/cookies" -H "Origin: https://$DOMAIN" \
    -F altText=Test -F "file=@$1;type=image/jpeg"
}
upload "$WORK/picture.jpg"
[[ $STATUS == 200 ]] || fail "a picture of 5 MB: $STATUS $(head -c 300 "$BODY")"
head -c 6100000 /dev/zero >"$WORK/large.jpg"
upload "$WORK/large.jpg"
[[ $STATUS == 413 ]] || fail "a file of 6.1 MB: $STATUS"
[[ ! -s $BODY ]] || fail 'a file of 6.1 MB reached the API; Caddy has to refuse it'
say 'login works, 5 MB pass, more than 6 MB do not'

# --- The whole story, in a browser --------------------------------------------------------------

if [[ ${SMOKE_BROWSER:-} == 1 ]]; then
  image=$(sed -nE 's/^ *image: (axllent\/mailpit:.*)/\1/p' compose.yaml)
  docker rm -f -v "$MAILPIT" >/dev/null 2>&1 || true
  docker run -d --name "$MAILPIT" --network "${PROJECT}_default" --network-alias mailpit \
    -p 127.0.0.1::8025 "$image" >/dev/null
  mailpit=http://$(docker port "$MAILPIT" 8025/tcp)
  until_ok 20 'Mailpit does not start' curl -sf --max-time 5 -o /dev/null "$mailpit/readyz"
  (cd e2e && E2E_BASE_URL=https://$DOMAIN E2E_HTTPS=$HTTPS E2E_MAILPIT_URL=$mailpit \
    E2E_ADMIN_EMAIL=admin@dorm.example.com E2E_ADMIN_PASSWORD=$admin_password \
    ./node_modules/.bin/playwright test --config playwright.prod-like.config.ts) || fail 'the story in the browser'
  say 'a guest booked, was approved, moved in and logged in, over https'
fi

# --- Who the API thinks is asking ---------------------------------------------------------------

FORGED=203.0.113.7
container() { docker inspect -f "{{range .NetworkSettings.Networks}}{{.$2}}{{end}}" "$(compose ps -q "$1")"; }
# seen <name>: the API's log line for /api/smoke-<name>.
seen() {
  compose logs --no-color --no-log-prefix api | grep -F "\"url\":\"/api/smoke-$1\"" | grep -F remoteAddress |
    head -n 1
}
is_logged() { [[ -n $(seen "$1") ]]; }
seen_ip() { seen "$1" | jq -r .req.remoteAddress; }
# From the web container, another machine for Caddy and the API: <url> <host header>.
from_web() {
  # shellcheck disable=SC2016 # JavaScript.
  compose exec -T web node -e '
    const [url, host, forged] = process.argv.slice(1);
    const headers = { host, "x-forwarded-for": forged, "x-real-ip": forged, forwarded: `for=${forged}`,
      "x-request-id": "forged" };
    const { get } = require(url.startsWith("https") ? "node:https" : "node:http");
    get(url, { headers, servername: host, rejectUnauthorized: false }, (answer) =>
      process.exit(answer.statusCode === 404 ? 0 : 1));
  ' "$1" "$DOMAIN" "$FORGED" || fail "no 404 from $1"
}
web4=$(container web IPAddress)
web6=$(container web GlobalIPv6Address)
[[ $(container caddy IPAddress) == "$NET.10" ]] || fail "caddy does not have the address $NET.10"
[[ $web6 == "$NET6"* ]] || fail "no IPv6 between the containers: \"$web6\""
site "https://$DOMAIN/api/smoke-host" -H "X-Forwarded-For: $FORGED" -H 'X-Request-Id: forged'
request_id=$(header x-request-id)
from_web "https://$NET.10/api/smoke-v4"
from_web "https://[$(container caddy GlobalIPv6Address)]/api/smoke-v6"
from_web http://api:4000/api/smoke-direct
for name in host v4 v6 direct; do until_ok 10 "the API did not log /api/smoke-$name" is_logged "$name"; done
[[ $(seen_ip host) != "$FORGED" ]] || fail 'the API believes a forged X-Forwarded-For that came through Caddy'
[[ $(seen_ip host) != "$NET.10" ]] || fail 'every visitor has the address of Caddy (TRUSTED_PROXIES)'
[[ $(seen_ip v4) == "$web4" ]] || fail "through Caddy the API sees $(seen_ip v4), not $web4"
[[ $(seen_ip v6) == "$web6" ]] || fail "through Caddy the API sees $(seen_ip v6), not the IPv6 client $web6"
[[ $(seen_ip direct) == "$web4" ]] || fail 'the API believes X-Forwarded-For from a container that is not Caddy'
[[ $request_id =~ ^[0-9a-f-]{36}$ ]] || fail "Caddy did not replace X-Request-Id: \"$request_id\""
say 'forged headers are not believed, over IPv4 and IPv6'

# --- Logs ---------------------------------------------------------------------------------------

site "https://$DOMAIN/admin/users?q=secret-query" -H 'Referer: https://dorm.example.com/admin/users?q=secret-referer'
site "https://$DOMAIN/api/smoke-query?q=secret-query" -H 'Referer: https://dorm.example.com/?q=secret-referer'
# An error of Caddy itself is logged in another way.
compose stop api >/dev/null 2>&1
site "https://$DOMAIN/api/smoke-down?q=secret-query" -H 'Referer: https://dorm.example.com/?q=secret-referer'
[[ $STATUS == 502 ]] || fail "without the API: $STATUS"
compose start api >/dev/null 2>&1
caddy_logs() { compose logs --no-color --no-log-prefix caddy >"$WORK/caddy.log" 2>&1; }
down_is_logged() { caddy_logs && [[ $(grep -c '"/api/smoke-down"' "$WORK/caddy.log") -ge 2 ]]; }
until_ok 10 'Caddy did not log the request and its error' down_is_logged
grep -q '"level":"error".*"/api/smoke-down"' "$WORK/caddy.log" || fail 'Caddy did not log its error'
grep -q "$request_id" "$WORK/caddy.log" || fail 'the log of Caddy does not have the request id of the API'
! grep -E 'secret-(query|referer)|a=1' "$WORK/caddy.log" || fail 'the log of Caddy has a query string'
compose logs --no-color api worker web >"$WORK/app.log" 2>&1
! grep -qF -e "$password" -e "$admin_password" "$WORK/app.log" "$WORK/caddy.log" "$BASE"/logs/*.log ||
  fail 'a log has a password'
# PostgreSQL tells the values of a row that is there twice, unless it is told not to.
ends_with 1 'the same email twice' compose exec -T db psql -X -v ON_ERROR_STOP=1 -U tew tew_resident -c \
  "INSERT INTO users SELECT (jsonb_populate_record(u, jsonb_build_object('id', gen_random_uuid()))).* FROM users u"
compose logs --no-color --no-log-prefix db >"$WORK/db.log" 2>&1
grep -q 'ERROR:  duplicate key value' "$WORK/db.log" || fail 'the log of the database does not have the error'
! grep -F @ "$WORK/db.log" || fail 'the log of the database has an email address'
say 'logs have no query strings'

# --- The containers -----------------------------------------------------------------------------

for service in db api worker web caddy backup; do
  id=$(compose ps -q "$service")
  [[ $(docker inspect -f '{{.HostConfig.Memory}}' "$id") -gt 0 ]] || fail "$service has no memory limit"
  ports=$(docker inspect -f '{{range $port, $to := .NetworkSettings.Ports}}{{range $to}}{{$port}} {{end}}{{end}}' "$id")
  [[ $service == caddy || -z $ports ]] || fail "$service is published on this machine: $ports"
done
id=$(compose ps -q backup)
[[ $(compose exec -T backup id -u) != 0 ]] || fail 'the backup runs as root'
mounts=$(docker inspect -f '{{range .Mounts}}{{.Destination}}:{{.RW}} {{end}}' "$id")
[[ $mounts == *'/data/uploads:false '* && $mounts != *docker.sock* ]] || fail "the backup has too many rights: $mounts"
for service in db api worker web caddy backup; do
  [[ $(compose exec -T "$service" grep NoNewPrivs /proc/1/status) == *1 ]] || fail "$service can get new privileges"
done
# Bit 10, NET_BIND_SERVICE, and no other.
[[ $(compose exec -T caddy grep CapBnd /proc/1/status) == *0000000000000400 ]] || fail 'caddy has too many rights'
[[ $(docker network inspect -f '{{.Internal}}' "${PROJECT}_data") == true ]] || fail 'the network of the database is open'
[[ $(docker inspect -f '{{len .NetworkSettings.Networks}}' "$(compose ps -q db)") == 1 ]] ||
  fail 'the database is in another network too'
# reaches_db <service>, by its name and by its address.
reaches_db() {
  compose exec -T "$1" node -e '
    let left = process.argv.length - 1;
    for (const host of process.argv.slice(1)) {
      const socket = require("node:net").connect({ host, port: 5432, timeout: 3000 });
      const no = () => { socket.destroy(); if (--left === 0) process.exit(1); };
      socket.on("connect", () => process.exit(0)).once("error", no).once("timeout", no);
    }
  ' db "$(container db IPAddress)" 2>/dev/null
}
reaches_db api || fail 'the API does not reach the database'
if reaches_db web; then fail 'the web server reaches the database'; fi
# On a machine where nothing else has it.
if [[ -z $(docker ps -q --filter publish=5432) ]] && (: </dev/tcp/127.0.0.1/5432) 2>/dev/null; then
  fail 'port 5432 is open'
fi
say 'the database is not reachable from outside, every container has a memory limit'

# --- Deployments that fail ----------------------------------------------------------------------

until_ok 60 'the API did not come back' curl -sf --insecure --max-time 5 -o /dev/null \
  --connect-to "$DOMAIN:443:$HTTPS" "https://$DOMAIN/api/health"
cp "$BASE/.env" "$WORK/env.good"
goes_back() {
  says "$FIRST runs again" "$1: deploy.sh does not say that it went back"
  cmp -s "$WORK/env.good" "$BASE/.env" || fail "$1: .env was not restored"
  [[ -n $(find "$BASE/.env" -perm 600) ]] || fail "$1: .env does not have mode 600"
  runs "$FIRST"
  is_up "$1"
}

set_env DATABASE_URL postgres://tew:wrong@db:5432/tew_resident
ends_with 1 'a wrong DATABASE_URL' scripts/deploy.sh "$SECOND"
says 'FAILED .*migrating' 'a wrong DATABASE_URL did not stop at the migration'
goes_back 'a wrong DATABASE_URL'
dump=$(ls "$BASE"/backups/predeploy-*.dump)
compose exec -T db pg_restore --list <"$dump" | grep 'TABLE DATA public rooms' >/dev/null ||
  fail 'the dump from before the deployment does not have the rooms'

# The migration works, and then the API does not start.
set_env SMTP_URL not-a-url
ends_with 1 'a wrong SMTP_URL' scripts/deploy.sh "$SECOND"
says 'FAILED .*starting' 'a wrong SMTP_URL did not stop at the start'
goes_back 'a wrong SMTP_URL'

# The API is well, and /api/health still shows the work of the worker before.
mkdir -p "$WORK/broken/deploy" "$WORK/extra/deploy"
cp deploy/Caddyfile "$WORK/broken/deploy/"
cp deploy/Caddyfile "$WORK/extra/deploy/"
sed 's|dist/worker.js|dist/missing.js|' deploy/compose.prod.yaml >"$WORK/broken/deploy/compose.prod.yaml"
ends_with 1 'a worker that does not start' env TEW_SOURCE="$WORK/broken" scripts/deploy.sh "$BROKEN"
says 'the worker does not stay up' 'the broken worker was not noticed'
goes_back 'a worker that does not start'
say 'three deployments that failed went back by themselves'

# Ctrl-C while the database is migrated. The new migration would go on beside the old release.
real_docker=$(command -v docker)
mkdir "$WORK/hang" "$WORK/cut" "$WORK/full"
cat >"$WORK/hang/docker" <<SH
#!/usr/bin/env bash
args=()
for arg; do
  args+=("\$arg")
  if [[ \$arg == migrate && " \${args[*]} " == *' run '* ]]; then args+=(sleep 100) && break; fi
done
exec "$real_docker" "\${args[@]}"
SH
chmod +x "$WORK/hang/docker"
migrates() { [[ -n $(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.service=migrate) ]]; }
for number in 01 02 03 04 05 06 07 08 09 10 11 12; do aged 5 "$BASE/.env.bak-test$number"; done
set -m # A process group of its own, as in a terminal.
PATH="$WORK/hang:$PATH" scripts/deploy.sh "$SECOND" >"$WORK/output" 2>&1 &
pid=$!
set +m
until_ok 60 'the migration does not start' migrates
kill -INT -- "-$pid"
code=0
wait "$pid" || code=$?
[[ $code == 1 ]] || { cat "$WORK/output" >&2; fail "Ctrl-C while migrating: exit $code, not 1"; }
goes_back 'Ctrl-C while migrating'
if migrates; then fail 'the migration works on after Ctrl-C'; fi
[[ $(find "$BASE" -maxdepth 1 -name '.env.bak-*' | wc -l) -eq 10 ]] ||
  fail 'a deployment that failed does not remove old files'

# Deployments that must not begin.
refuses() {
  local what=$1 text=$2
  shift 2
  ends_with 2 "$what" "$@"
  says "$text" "$what: the reason is missing"
  runs "$FIRST"
  is_up "$what"
}
# Without its end a dump still has its list of tables.
cat >"$WORK/cut/docker" <<SH
#!/bin/sh
case "\$*" in *pg_dump*) ;; *) exec "$real_docker" "\$@" ;; esac
"$real_docker" "\$@" >"$WORK/whole"
head -c \$((\$(wc -c <"$WORK/whole") * 19 / 20)) "$WORK/whole"
SH
cat >"$WORK/full/df" <<'SH'
#!/bin/sh
case "$FULL:$2" in backups:*/backups | all:*) free=1000 ;; *) free=99999999 ;; esac
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 100 100 %s 99%% /\n' "$free"
SH
chmod +x "$WORK/cut/docker" "$WORK/full/df"
before=$(ls "$BASE/backups")
refuses 'a dump that is cut off' 'could not be dumped' env PATH="$WORK/cut:$PATH" scripts/deploy.sh "$SECOND"
refuses 'no space for the images' 'a deployment needs .* MB of the disk are free' \
  env PATH="$WORK/full:$PATH" FULL=all scripts/deploy.sh "$SECOND"
refuses 'no space for the dump' 'the dump of the database needs .* MB of the disk are free' \
  env PATH="$WORK/full:$PATH" FULL=backups scripts/deploy.sh "$SECOND"
[[ $(ls "$BASE/backups") == "$before" ]] || fail 'a refused deployment left a dump'
# What a power failure could leave.
for script in deploy.sh rollback.sh; do
  : >"$BASE/.deployed-tag"
  set_env SMTP_URL not-a-url
  ends_with 2 "$script without knowing what runs" "scripts/$script" "$FIRST"
  says 'do not say which release' "$script does not say why it refused"
  echo "$FIRST" >"$BASE/.deployed-tag"
  cat "$WORK/env.good" >"$BASE/.env"
  runs "$FIRST"
  is_up "$script without knowing what runs"
done
say 'Ctrl-C ends the migration; half a dump, a full disk and a lost .deployed-tag change nothing'

# --- Rolling back -------------------------------------------------------------------------------

awk '{ print } /^services:/ { print "  extra:\n    image: caddy:2.11" }' deploy/compose.prod.yaml \
  >"$WORK/extra/deploy/compose.prod.yaml"
# One from before the worker and the backup, as phase 1 was.
mkdir -p "$WORK/before/deploy"
cp deploy/Caddyfile "$WORK/before/deploy/"
awk '/^  [a-z_]+:/ { skip = /^  (worker|backup|restore):/ } /^[a-z]/ { skip = 0 } !skip' deploy/compose.prod.yaml \
  >"$WORK/before/deploy/compose.prod.yaml"
service() { docker ps -a --format '{{.Names}}' | grep -x "$PROJECT-$1-1" >/dev/null; }

# What visitors see of every room. The seed has rooms that are free, booked, lived in and closed.
statuses() {
  site "https://$DOMAIN/api/public/rooms"
  jq -r '.data.floors[].rooms[] | "\(.number) \(.status)"' "$BODY" | sort
}
statuses >"$WORK/statuses"
[[ $(cut -d ' ' -f 2 "$WORK/statuses" | sort -u | wc -l) -ge 3 ]] || fail 'the rooms do not have several statuses'
same_rooms() {
  statuses | diff "$WORK/statuses" - || fail "$1: the rooms have another status"
  site "https://$DOMAIN/rooms"
  [[ $(grep -oE 'href="/rooms/[^"/?]+"' "$BODY" | sort -u | wc -l) -eq $(wc -l <"$WORK/statuses") ]] ||
    fail "$1: /rooms does not have every room"
}

ends_with 0 'a release from before the worker and the backup' env TEW_SOURCE="$WORK/before" scripts/deploy.sh "$SECOND"
says 'WARNING: NO BACKUP' 'deploy.sh does not say that this release has no backup'
if service backup || service worker; then fail 'the worker or the backup of another release still runs'; fi
TEW_SOURCE=$WORK/extra scripts/deploy.sh "$EXTRA"
runs "$EXTRA"
service extra || fail 'the added service does not run'
service backup || fail 'the backup does not run'
scripts/rollback.sh
runs "$SECOND"
if service extra || service backup || service worker; then
  fail 'an added service is still there after the rollback'
fi
same_rooms 'after the rollback to a release without a worker'

# Without a worker nobody deletes the requests that were never confirmed. The release that has one
# does it on demand, as docs/deploy/README.md says.
unconfirmed() { compose exec -T db psql -X -qAt -v ON_ERROR_STOP=1 -U tew tew_resident; }
unconfirmed <<<"INSERT INTO email_verifications (purpose, email, ip_hmac, created_at)
  VALUES ('LOOKUP', 'smoke@example.test', repeat('a', 64), now() - interval '3 days')"
IMAGE_TAG=$EXTRA docker compose -p "$PROJECT" --env-file "$BASE/.env" -f "$BASE/releases/$EXTRA/compose.prod.yaml" \
  run --rm --no-deps -T migrate node dist/cli.js jobs run verification-sweep >"$WORK/output" 2>&1 ||
  { cat "$WORK/output" >&2; fail 'verification-sweep of the newer release'; }
says 'verification-sweep: ok' 'the sweep does not say that it worked'
[[ $(unconfirmed <<<"SELECT count(*) FROM email_verifications WHERE email = 'smoke@example.test'") == 0 ]] ||
  fail 'the request that was never confirmed is still there'
if service worker; then fail 'the sweep started a worker'; fi
# deploy.sh has removed the images of the oldest release; a server downloads them again.
for app in api web backup; do docker tag "$IMAGES-$app:local" "$PROJECT-$app:$FIRST"; done
scripts/rollback.sh "$FIRST"
runs "$FIRST"
service backup || fail 'the backup did not come back with its release'
is_up 'after the rollbacks'
same_rooms 'after the rollbacks'
if [[ -n $OLD ]]; then
  for app in api web backup; do
    docker tag "$IMAGES-$app:$OLD" "$PROJECT-$app:$OLD" 2>/dev/null || [[ $app == backup ]] ||
      fail "there is no image $IMAGES-$app:$OLD"
  done
  TEW_SOURCE=$SMOKE_OLD_SOURCE scripts/deploy.sh "$OLD"
  docker tag "$IMAGES-api:local" "$PROJECT-api:$FIRST"
  docker tag "$IMAGES-web:local" "$PROJECT-web:$FIRST"
  docker tag "$IMAGES-backup:local" "$PROJECT-backup:$FIRST"
  scripts/deploy.sh "$FIRST"
  scripts/rollback.sh "$OLD"
  runs "$OLD"
  same_rooms "after the rollback to $OLD"
  for name in worker backup; do
    if grep -q "^  $name:" "$SMOKE_OLD_SOURCE/deploy/compose.prod.yaml"; then continue; fi
    if service "$name"; then fail "$name still runs after the rollback to $OLD"; fi
  done
  say "rolled back to $OLD"
fi
# The dump from before the newest release, for whoever goes back to the one before.
[[ -s $BASE/backups/$(<"$BASE/.previous-dump") ]] || fail '.previous-dump names no dump'
[[ ! -e $BASE/.deploy-lock ]] || fail 'the lock was left behind'
say 'rollback.sh went back and removed the added services'
