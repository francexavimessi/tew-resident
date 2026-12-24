#!/usr/bin/env bash
# Proof that the backup can be restored (plan T14, R9): deploys the production stack with
# scripts/deploy.sh into a temporary folder and a project of its own, lets the schedule make a
# backup, loses the server (`down -v`), restores, and compares everything. Then it breaks things: no
# failure may touch the site or pass for a backup. At the end scripts/reset-to-empty.sh empties the
# demo. Removes all that it made, also after a failure.
#
#   docker compose -p tew-smoke build && scripts/backup-restore-test.sh
#
#   SMOKE_PROJECT     compose project: `tew-smoke-backup` (the default), or another `tew-smoke-<name>`
#   SMOKE_IMAGES      the images, without `-api:local` and `-web:local` (tew-smoke)
#   SMOKE_HTTP_PORT, SMOKE_HTTPS_PORT   where the site is published on 127.0.0.1 (18280, 18543)
#   SMOKE_NET, SMOKE_NET6               start of its networks (10.213.83, fd5e:7d0a:83)
#
# Needs docker compose, curl and jq. The repository of the backups is a volume of its own: no bucket.
# shellcheck disable=SC2016 # The shells of the containers expand what is in single quotes.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=${SMOKE_PROJECT:-tew-smoke-backup}
# `down -v` below deletes the database of this project, so only names that are never a real stack.
if [[ ! $PROJECT =~ ^tew-smoke(-[a-z0-9]+)+$ ]]; then
  echo "backup-restore-test: refusing project \"$PROJECT\": the name must be tew-smoke-<name>" >&2
  exit 2
fi
IMAGES=${SMOKE_IMAGES:-tew-smoke}
for app in api web; do
  docker image inspect "$IMAGES-$app:local" >/dev/null 2>&1 || {
    echo "backup-restore-test: there is no image $IMAGES-$app:local: docker compose -p $IMAGES build" >&2
    exit 2
  }
done

DOMAIN=dorm.example.com
HTTPS=127.0.0.1:${SMOKE_HTTPS_PORT:-18543}
SHA=$(printf 'e%039d' 1)
REPO=${PROJECT}_repo
BASE=$(mktemp -d "$PWD/.prod-smoke-XXXXXX")
BASE=$(cd "$BASE" && pwd -P)
OUT=$BASE/smoke
mkdir -p "$OUT/deploy" "$OUT/bin"
export TEW_BASE=$BASE TEW_PROJECT=$PROJECT TEW_SOURCE=$OUT

say() { printf 'backup-restore-test: %s (%ss)\n' "$*" "$SECONDS"; }
fail() {
  printf 'backup-restore-test: FAILED: %s\n' "$*" >&2
  exit 1
}
compose() { docker compose -p "$PROJECT" -f "$OUT/deploy/compose.prod.yaml" --env-file "$BASE/.env" "$@"; }

finish() {
  local code=$?
  trap - EXIT INT TERM
  if [[ -f $BASE/.env ]]; then
    if [[ $code -ne 0 ]]; then
      compose ps -a >&2 || true
      compose logs --no-color --tail 40 >&2 || true
    fi
    compose --profile '*' down -v --remove-orphans >"$OUT/down" 2>&1 || { cat "$OUT/down" >&2; [[ $code -ne 0 ]] || code=1; }
  fi
  docker volume rm "$REPO" >/dev/null 2>&1 || true
  docker image rm "$PROJECT-api:$SHA" "$PROJECT-web:$SHA" "$PROJECT-backup:$SHA" >/dev/null 2>&1 || true
  rm -rf "${BASE:?}"
  [[ $code -ne 0 ]] || say 'passed'
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
umask 077

set_env() {
  { grep -v "^$1=" "$BASE/.env" || true; echo "$1=$2"; } >"$OUT/env"
  cat "$OUT/env" >"$BASE/.env"
}
# ends_with <code> <what> <command...>: what it printed is in $OUT/output.
ends_with() {
  local expected=$1 what=$2 code=0
  shift 2
  "$@" >"$OUT/output" 2>&1 || code=$?
  [[ $code == "$expected" ]] || { cat "$OUT/output" >&2; fail "$what: exit $code, not $expected"; }
}
says() { grep -qE -e "$1" "$OUT/output" || { cat "$OUT/output" >&2; fail "it does not say \"$1\""; }; }
until_ok() {
  local deadline=$((SECONDS + $1)) what=$2
  shift 2
  until "$@"; do
    [[ $SECONDS -lt $deadline ]] || fail "$what"
    sleep 0.5
  done
}

backup() { compose exec -T backup backup.sh "$@"; }
restore() { deploy/backup/restore.sh "$@"; }
confirmed() { echo "$DOMAIN" | deploy/backup/restore.sh "$@"; }
sql() { compose exec -T db psql -X -qAt -v ON_ERROR_STOP=1 -U tew "$@"; }
databases() { sql -d postgres -c 'SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1' | tr '\n' ' '; }
# rows <database>: written on its own, not with the code that is tested.
rows() {
  sql -d "$1" -c "SELECT table_schema || '.' || table_name || ' ' || (xpath('/row/n/text()', query_to_xml(
    format('SELECT count(*) AS n FROM %I.%I', table_schema, table_name), false, true, '')))[1]
    FROM information_schema.tables WHERE table_type = 'BASE TABLE'
    AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1"
}
pictures() {
  compose run --rm -T --no-deps --entrypoint sh migrate -c \
    'cd /data/uploads && find . -type f ! -path "./cache/*" ! -path "./databases/*" -exec sha256sum {} + | sort -k 2' 2>/dev/null
}
site() { curl -sf --insecure --max-time 20 --connect-to "$DOMAIN:443:$HTTPS" "https://$DOMAIN$1"; }
rooms() { site /rooms | grep -oE 'href="/rooms/[^"/?]+"' | sort -u | wc -l | tr -d ' '; }
site_works() {
  site /api/health | jq -e '.status == "ok" and .db == "ok"' >/dev/null || fail "$1: /api/health is not ok"
  [[ $(rooms) == "$ROOMS" ]] || fail "$1: /rooms has $(rooms) rooms, not $ROOMS"
}
heartbeats() { compose logs --no-color --no-log-prefix heartbeat 2>/dev/null | grep -c '^beat' || true; }

# --- The wrong machine and wrong arguments ------------------------------------------------------

printf '#!/bin/sh\necho "$@" >>"%s"\n' "$OUT/docker-calls" >"$OUT/bin/docker"
chmod +x "$OUT/bin/docker"
: >"$OUT/docker-calls"
for project in tew-resident tew-smoke-wrong; do
  ends_with 2 "restore.sh as $project" env PATH="$OUT/bin:$PATH" TEW_PROJECT=$project \
    TEW_BASE="$OUT/missing" deploy/backup/restore.sh latest
  says 'refused, nothing was changed'
done
for wrong in '' 'latest --from-file README.md' '--from-file missing.dump' 'latest --target-db tew_resident' 'no;good'; do
  # shellcheck disable=SC2086 # Several arguments.
  ends_with 2 "restore.sh $wrong" env PATH="$OUT/bin:$PATH" deploy/backup/restore.sh $wrong
done
for project in tew-resident tew-smoke-wrong; do
  ends_with 2 "reset-to-empty.sh as $project" env PATH="$OUT/bin:$PATH" TEW_PROJECT=$project \
    TEW_BASE="$OUT/missing" scripts/reset-to-empty.sh
  says 'refused, nothing was changed'
done
ends_with 2 'reset-to-empty.sh with an argument' env PATH="$OUT/bin:$PATH" scripts/reset-to-empty.sh --yes
[[ ! -s $OUT/docker-calls ]] || fail "a refused script called docker: $(cat "$OUT/docker-calls")"

# --- A stack with a schedule that comes soon ----------------------------------------------------

docker build -q -t "$IMAGES-backup:local" deploy/backup >/dev/null
for app in api web backup; do docker tag "$IMAGES-$app:local" "$PROJECT-$app:$SHA"; done

password=$(openssl rand -hex 24)
restic_password=$(openssl rand -hex 24)
heartbeat_path=secret-$(openssl rand -hex 8)
cp deploy/.env.production.example "$BASE/.env"
set_env IMAGE_PREFIX "$PROJECT"
set_env IMAGE_TAG none
set_env POSTGRES_PASSWORD "$password"
set_env AUTH_HMAC_KEY "$(openssl rand -hex 32)"
set_env SMTP_URL smtp://127.0.0.1:1025
set_env TURNSTILE_SITE_KEY 1x00000000000000000000AA
set_env TURNSTILE_SECRET_KEY 1x0000000000000000000000000000000AA
set_env ALLOW_TEST_CAPTCHA true
set_env TLS_DIRECTIVE "'tls internal'"
set_env HTTP_PORT "127.0.0.1:${SMOKE_HTTP_PORT:-18280}"
set_env HTTPS_PORT "$HTTPS"
set_env STACK_NET "${SMOKE_NET:-10.213.83}"
set_env STACK_NET6 "${SMOKE_NET6:-fd5e:7d0a:83}"
for name in RESTIC_REPOSITORY RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do set_env "$name" ''; done

# The real files, plus a volume for the repository, a schedule of this test, and a service that
# counts heartbeats.
cp deploy/Caddyfile "$OUT/deploy/"
chmod 755 "$BASE" "$OUT"
cp deploy/backup/crontab "$OUT/crontab"
chmod 644 "$OUT/crontab"
awk -v repo="$REPO" -v crontab="$OUT/crontab" -v image="$PROJECT-api:$SHA" '
  { print }
  $0 == "      - backup:/var/lib/backup" { print "      - repo:/repo\n      - " crontab ":/opt/backup/crontab:ro" }
  $0 == "services:" {
    print "  heartbeat:\n    image: " image "\n    healthcheck: { disable: true }"
    print "    command: [node, -e, \"require(\\\"http\\\").createServer((q, r) => { console.log(\\\"beat\\\", q.url); r.end() }).listen(8099)\"]"
  }
  $0 == "volumes:" { print "  repo: { external: true, name: " repo " }" }
' deploy/compose.prod.yaml >"$OUT/deploy/compose.prod.yaml"
compose --profile '*' down -v --remove-orphans >/dev/null 2>&1 || true
docker volume rm "$REPO" >/dev/null 2>&1 || true
docker volume create "$REPO" >/dev/null
docker run --rm -u 0 -v "$REPO:/repo" "$IMAGES-backup:local" chown backup:backup /repo

# --- Without a backup ---------------------------------------------------------------------------

set_env SITE_INDEXABLE true
ends_with 2 'a site to be indexed, without a backup' scripts/deploy.sh "$SHA"
says 'SITE_INDEXABLE is true, but there is no backup: RESTIC_REPOSITORY RESTIC_PASSWORD'
set_env SITE_INDEXABLE false
set_env RESTIC_REPOSITORY s3:https://s3.example.com/bucket
ends_with 2 'half of the backup settings' scripts/deploy.sh "$SHA"
says 'not complete, not set: RESTIC_PASSWORD AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY'
set_env RESTIC_REPOSITORY ''
ends_with 0 'a demo without a backup' scripts/deploy.sh "$SHA"
says 'WARNING: THERE IS NO BACKUP OF THIS SITE.*RESTIC_REPOSITORY RESTIC_PASSWORD'
ends_with 1 'backup.sh without settings' backup
says 'NO BACKUP: not set in .env: RESTIC_REPOSITORY RESTIC_PASSWORD'
ends_with 1 'the status without settings' backup --status
compose run --rm -T migrate node dist/cli.js seed --config seed/dorm.example.json --demo-activity \
  >"$OUT/seed" 2>&1 || fail "seed: $(tail -n 3 "$OUT/seed")"
say 'a demo runs without a backup, and says so'

# --- The schedule -------------------------------------------------------------------------------

set_env RESTIC_REPOSITORY /repo/dorm
set_env RESTIC_PASSWORD "$restic_password"
set_env BACKUP_HEARTBEAT_URL "http://heartbeat:8099/$heartbeat_path"
# This also leaves a dump in backups/, now with data.
ends_with 0 'the deployment with backup settings' scripts/deploy.sh "$SHA"
says 'the backup repository answers'
# shellcheck disable=SC2012 # The names are ours.
predeploy=$(ls -t "$BASE"/backups/predeploy-*.dump | head -n 1)
ROOMS=$(jq '[.floors[].ranges[]? | .to - .from + 1] | add' apps/api/seed/dorm.example.json)
site_works 'after the seed'

# The real schedule: the server is on UTC, the next run is at 02:00 in Thailand.
[[ $(compose exec -T db date +%Z) == UTC ]] || fail 'the containers are not on UTC'
docker run --rm "$IMAGES-backup:local" timeout 2 supercronic -debug /opt/backup/crontab >"$OUT/output" 2>&1 || true
says 'run next at [0-9-]+ 02:00:00 \+0700.*job.command=backup.sh job'
# And one that comes in the next minute of Thailand. The other line would be in half an hour.
soon=$(docker run --rm "$IMAGES-backup:local" sh -c 'date -d "@$(($(date +%s) + 65))" "+%-M %-H"')
sed -e "s/^0 2 /$soon /" -e "s/^20 /$(((${soon%% *} + 30) % 60)) /" deploy/backup/crontab >"$OUT/crontab"
grep -q "^$soon \* \* \* backup.sh$" "$OUT/crontab" || fail 'the crontab does not have a line of 02:00'
compose restart backup >/dev/null 2>&1

# Meanwhile, what must not work.
until_ok 10 'the backup container does not start' backup --check >/dev/null 2>&1
ends_with 1 'no backup yet' backup --status
says 'there is no backup yet'
ends_with 1 'an unreachable repository' compose exec -T -e BACKUP_ACCESS_SECONDS=4 \
  -e RESTIC_REPOSITORY=s3:http://127.0.0.1:9/bucket -e AWS_ACCESS_KEY_ID=x -e AWS_SECRET_ACCESS_KEY=hidden-key \
  backup backup.sh --check
says 'the backup repository cannot be reached'
[[ $(heartbeats) == 0 ]] || fail 'a heartbeat without a backup'

scheduled() { compose logs --no-color --no-log-prefix backup 2>&1 | grep '^backup: done in' >/dev/null; }
until_ok 100 'the schedule did not start a backup' scheduled
one_heartbeat() { [[ $(heartbeats) == 1 ]]; }
until_ok 10 'not one heartbeat after a backup' one_heartbeat
ends_with 0 'the status after a backup' backup --status
# Five seconds later: a timer may be a little early.
fired=$(compose exec -T backup sh -c 'date -d "@$(($(cut -d " " -f 1 last-success) + 5))" "+%-M %-H"')
[[ $fired == "$soon" ]] || fail "the backup began at \"$fired\", not at \"$soon\""
say "the schedule made a backup at ${soon##* }:${soon%% *} in Thailand, with one heartbeat"

# --- Backups that fail --------------------------------------------------------------------------

ends_with 1 'a wrong password' compose exec -T -e RESTIC_PASSWORD=wrong backup backup.sh
says 'RESTIC_PASSWORD is not the password of this repository'
ends_with 1 'no database' compose exec -T -e DATABASE_URL=postgres://tew:wrong-db-password@db:5432/tew_resident backup backup.sh
says 'the database could not be read'
ends_with 1 'another repository' compose exec -T -e RESTIC_REPOSITORY=/repo/other backup backup.sh
says 'not the repository of the backups before'
compose exec -T -d backup flock /var/lib/backup/lock sleep 60
ends_with 75 'two backups at once' backup
compose exec -T backup pkill sleep
[[ $(heartbeats) == 1 ]] || fail 'a failed backup sent a heartbeat'

# A lock of a restic that was killed, in the repository.
compose exec -T -d backup sh -c 'sleep 60 | restic backup --host other --stdin'
has_lock() { [[ -n $(compose exec -T backup ls /repo/dorm/locks) ]]; }
until_ok 20 'restic made no lock' has_lock
compose exec -T backup sh -c 'pkill -9 restic; pkill sleep'
has_lock || fail 'the lock went away by itself'

# A picture deleted while the backup reads the pictures: `restic` waits for it once.
slip=payment_qr/aa/aaaaaaaa-0000-4000-8000-000000000000
compose exec -T api sh -c "mkdir -p /data/uploads/$slip && echo picture >/data/uploads/$slip/qr.png"
sql -d tew_resident -c "INSERT INTO files (kind, storage_key, mime, size_bytes, sha256, variants)
  VALUES ('PAYMENT_QR', '$slip', 'image/png', 8, repeat('a', 64), '{qr.png}')"
# And every process of the server can read the arguments of the programs, so they have no password.
compose exec -T backup sh -c 'mkdir -p /tmp/bin && cat >/tmp/bin/psql && chmod +x /tmp/bin/psql &&
  cp /tmp/bin/psql /tmp/bin/pg_dump' <<'SH'
#!/bin/sh
echo "$0 $*" >>/tmp/arguments
exec "/usr/bin/$(basename "$0")" "$@"
SH
compose exec -T backup sh -c 'cat >/tmp/bin/restic && chmod +x /tmp/bin/restic' <<'SH'
#!/bin/sh
if [ "$1" = backup ] && [ ! -e /tmp/waiting ]; then
  touch /tmp/waiting
  until [ -e /tmp/go ]; do sleep 0.1; done
fi
exec /usr/local/bin/restic "$@"
SH
compose exec -T backup sh -c 'PATH=/tmp/bin:$PATH backup.sh' >"$OUT/output" 2>&1 &
pid=$!
until_ok 30 'the backup does not get to the pictures' compose exec -T backup test -e /tmp/waiting
sql -d tew_resident -c "DELETE FROM files WHERE storage_key = '$slip'"
compose exec -T api rm -r "/data/uploads/$slip"
compose exec -T backup touch /tmp/go
wait "$pid" || { cat "$OUT/output" >&2; fail 'a backup with a stale lock and a deleted picture'; }
says 'doing it again'
[[ $(grep -c WARNING "$OUT/output") == 0 ]] || fail 'the second try was not complete'
compose exec -T backup cat /tmp/arguments >"$OUT/arguments"
grep -q /pg_dump "$OUT/arguments" || fail 'the arguments of pg_dump were not seen'
! grep -F -e "$password" -e postgres:// "$OUT/arguments" || fail 'the password of the database is an argument'

# A password with every kind of character, written as in an address.
sql -d postgres -c "CREATE ROLE \"o'dd\" LOGIN PASSWORD 'p@s/s:w%41\\r&d?'"
ends_with 0 'an unusual password' compose exec -T \
  -e 'DATABASE_URL=postgresql://o%27dd:p%40s%2Fs%3Aw%2541%5Cr%26d%3F@db:5432/postgres?sslmode=disable&connect_timeout=5' \
  backup bash -c '. /opt/backup/lib.sh; sql postgres <<<"SELECT session_user"; echo "$PGSSLMODE $PGCONNECT_TIMEOUT"'
[[ $(tr '\n' ' ' <"$OUT/output") == "o'dd disable 5 " ]] || fail "an unusual password: $(<"$OUT/output")"
sql -d postgres -c "DROP ROLE \"o'dd\""

compose exec -T backup sh -c 'mkdir /tmp/full && cat >/tmp/full/df && chmod +x /tmp/full/df' <<'SH'
#!/bin/sh
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 100 100 1000 99%% /\n'
SH
ends_with 1 'a full disk' compose exec -T backup sh -c 'PATH=/tmp/full:$PATH backup.sh'
says 'the dump needs [0-9]+ MB, but only 0 MB of the disk are free'

# A picture that is really lost does not stop the backups, but is told.
lost=$(sql -d tew_resident -c "SELECT storage_key || '/' || variants[1] FROM files ORDER BY id LIMIT 1")
compose exec -T api mv "/data/uploads/$lost" /data/uploads/kept
ends_with 0 'a lost picture' backup
says "WARNING: 1 picture files are in the database but not on the server, such as $lost"
compose exec -T api mv /data/uploads/kept "/data/uploads/$lost"
say 'wrong settings, a stale lock, two at once and vanishing pictures are handled'

# --- The backup that counts, and the end of the server ------------------------------------------

compose stop api worker web >/dev/null 2>&1
# What the worker would do at once after a restore: a hold that is over, and events that wait.
sql -d tew_resident -c "UPDATE bookings SET hold_expires_at = now() - interval '1 hour'
  WHERE id = (SELECT id FROM bookings WHERE status = 'PENDING' LIMIT 1)"
sql -d tew_resident -c "INSERT INTO outbox_events (type, entity) VALUES ('MAIL_CAP_REACHED', 'test'), ('MAIL_CAP_REACHED', 'test')"
waiting=$(sql -d tew_resident -c "SELECT count(*) FROM (SELECT id::text FROM outbox_events WHERE processed_at IS NULL
  UNION ALL SELECT id::text FROM notification_deliveries WHERE status = 'PENDING') AS w")
[[ $waiting -ge 2 ]] || fail 'no events wait'
ends_with 0 'the last backup' backup
rows tew_resident >"$OUT/rows"
[[ $(wc -l <"$OUT/rows") -gt 10 ]] || fail 'the test did not count the tables'
pictures >"$OUT/pictures"
[[ $(wc -l <"$OUT/pictures") -gt 10 ]] || fail 'the test did not find the pictures'
peak=$(compose exec -T backup cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)
compose logs --no-color >"$OUT/all.log" 2>&1
! grep -F -e "$password" -e "$restic_password" -e hidden-key -e wrong-db-password "$OUT/all.log" "$BASE"/logs/*.log ||
  fail 'a log has a password'
! grep -v '^heartbeat' "$OUT/all.log" | grep -F "$heartbeat_path" || fail 'a log has the address of the heartbeat'
compose down -v >/dev/null 2>&1
rm "$BASE/.deployed-tag" "$BASE/.env.deployed"
[[ -z $(docker volume ls -q --filter "name=${PROJECT}_prod_pgdata") ]] || fail 'the database is still there'
say "lost the server; the backup used at most $((peak / 1048576)) MB"

# --- A new server -------------------------------------------------------------------------------

ends_with 0 'the deployment of the new server' scripts/deploy.sh "$SHA"
says 'WARNING: THERE IS NO BACKUP OF THIS SITE.*Restore the last one first'
ends_with 1 'a backup of the empty server' backup
says 'the repository has backups that this server did not make'

ends_with 0 'the list of backups' restore --list
says '^[0-9a-f]{8} .*/data/uploads|^1 snapshots'
# A log that cannot be written is no failure of the restore.
mkdir "$OUT/tee"
printf '#!/bin/sh\n/usr/bin/tee "$@"\nexit 1\n' >"$OUT/tee/tee"
chmod +x "$OUT/tee/tee"
PATH="$OUT/tee:$PATH" ends_with 0 'a rehearsal' restore latest --with-uploads --target-db rehearsal
says 'tables with [0-9]+ rows, as in the backup'
says 'all [0-9]+ picture files are there'
# For later: the next backup replaces this one.
steps() { compose run --rm -T restore "$@"; }
steps sh -c 'restic dump latest /var/lib/backup/staging/row-counts.json >/var/lib/backup/row-counts.json' 2>/dev/null
rows rehearsal | diff "$OUT/rows" - || fail 'the rows are not those of the lost server'
[[ -z $(pictures) ]] || fail 'the rehearsal left pictures'
ends_with 1 'a restore that is not confirmed' restore latest --with-uploads </dev/null
says 'NOT RESTORED. The site has the database and the pictures from before'
says "EMAILS GO OUT AS SOON AS THE SITE RUNS: 1 bookings"
says "^$waiting messages from the time of the backup were not sent yet"
[[ $(databases) == 'postgres rehearsal tew_resident ' ]] || fail "databases left behind: $(databases)"

ends_with 0 'the restore' confirmed latest --with-uploads
says 'restored. https://dorm.example.com has the data of the backup$'
site_works 'after the restore'
pictures | diff "$OUT/pictures" - || fail 'the pictures are not those of the lost server'
picture=$(site /api/public/rooms | jq -r '[.data.floors[].rooms[].cover.src | select(. != "/media/placeholder")][0]')
site "$picture/w480" >/dev/null || fail 'a picture of a room does not open'
ends_with 0 'a backup after the restore' backup
say 'restored on a new server: the same rows, pictures and rooms'

# --- Restores that fail -------------------------------------------------------------------------

sql -d postgres -c "COMMENT ON DATABASE tew_resident IS 'before the failures'"
before=$(databases)
unchanged() {
  [[ $(databases) == "$before" ]] || fail "$1: the databases are now $(databases)"
  [[ $(sql -d postgres -c "SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = 'tew_resident'") == 'before the failures' ]] ||
    fail "$1: the site has another database"
  pictures | diff "$OUT/pictures" - || fail "$1: the pictures have changed"
  site_works "$1"
}
head -c $(($(wc -c <"$predeploy") * 2 / 3)) "$predeploy" >"$OUT/half.dump"
ends_with 1 'half of a dump' confirmed --from-file "$OUT/half.dump"
says 'the dump could not be loaded'
unchanged 'half of a dump'

# A backup that starts while restore.sh waits for the answer: the site need not stop for that.
started() { docker inspect -f '{{.Id}} {{.State.StartedAt}}' "$(compose ps -q api)"; }
api=$(started)
: >"$OUT/output"
late_answer() {
  until grep -q 'to go on' "$OUT/output"; do sleep 0.5; done
  # Longer than `merge` waits for it, and not as long as that and `clean` together.
  compose exec -T -d backup flock /var/lib/backup/lock sleep 45 </dev/null >/dev/null 2>&1
  sleep 1
  echo "$DOMAIN"
}
restore_late() { late_answer | deploy/backup/restore.sh --from-file "$predeploy"; }
ends_with 1 'a backup during the question' restore_late
says 'a backup is running'
says 'NOT RESTORED'
compose exec -T backup pkill sleep || true # Gone if the site stopped.
[[ $(started) == "$api" ]] || fail 'the site stopped, although nothing had changed'
unchanged 'a backup during the question'

# Ctrl-C while the new database is migrated.
cat >"$OUT/bin/docker" <<SH
#!/usr/bin/env bash
args=()
for arg; do
  args+=("\$arg")
  if [[ \$arg == migrate && " \${args[*]} " == *' run '* ]]; then args+=(sleep 100) && break; fi
done
exec "$(command -v docker)" "\${args[@]}"
SH
migrates() { [[ -n $(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.service=migrate) ]]; }
set -m # A process group of its own, as in a terminal.
PATH="$OUT/bin:$PATH" deploy/backup/restore.sh --from-file "$predeploy" >"$OUT/output" 2>&1 </dev/null &
pid=$!
set +m
until_ok 120 'the migration does not start' migrates
kill -INT -- "-$pid"
code=0
wait "$pid" || code=$?
[[ $code == 1 ]] || { cat "$OUT/output" >&2; fail "Ctrl-C while migrating: exit $code, not 1"; }
says 'NOT RESTORED'
if migrates; then fail 'the migration works on after Ctrl-C'; fi
unchanged 'Ctrl-C while migrating'

# "The database does not answer" is not "there is no such database".
ends_with 1 'undo without the database' compose run --rm -T \
  -e DATABASE_URL=postgres://tew:wrong-db-password@db:5432/tew_resident restore restore-steps.sh undo new old
says 'the database does not answer'

# verify.sh notices a row that is missing, and a table.
ends_with 0 'verify.sh of a complete database' steps verify.sh rehearsal /var/lib/backup/row-counts.json
sql -d rehearsal -c 'DELETE FROM room_amenities WHERE ctid = (SELECT ctid FROM room_amenities LIMIT 1)' 2>/dev/null ||
  sql -d rehearsal -c 'DELETE FROM job_heartbeats WHERE ctid = (SELECT ctid FROM job_heartbeats LIMIT 1)'
ends_with 1 'verify.sh with a row missing' steps verify.sh rehearsal /var/lib/backup/row-counts.json
says 'does not have the rows of the backup'
sql -d postgres -c 'DROP DATABASE rehearsal'
before=$(databases)

# The new database is in place, a picture was repaired, and then the site does not start.
compose exec -T api sh -c "echo damaged >/data/uploads/$lost"
pictures >"$OUT/pictures.damaged"
mv "$OUT/pictures" "$OUT/pictures.good" && cp "$OUT/pictures.damaged" "$OUT/pictures"
cat >"$OUT/bin/docker" <<SH
#!/bin/sh
case " \$* " in *" up -d "*) if [ ! -e "$OUT/failed" ]; then touch "$OUT/failed"; exit 1; fi ;; esac
exec "$(command -v docker)" "\$@"
SH
PATH="$OUT/bin:$PATH" ends_with 1 'a site that does not start' confirmed latest --with-uploads
[[ -e $OUT/failed ]] || fail 'the start did not fail'
says '0 picture files added, 1 replaced'
says 'NOT RESTORED. The site has the database and the pictures from before'
unchanged 'a site that does not start'
say 'failures leave the site as it was'

# --- Dumps of scripts/deploy.sh, and of an older release ----------------------------------------

journal=$OUT/drizzle/meta/_journal.json
cp -R apps/api/drizzle "$OUT/drizzle"
jq '.entries |= .[:-1]' "$journal" >"$OUT/journal" && cat "$OUT/journal" >"$journal"
chmod -R a+rX "$OUT/drizzle"
sql -d postgres -c 'CREATE DATABASE older TEMPLATE template0'
compose run --rm -T -v "$OUT/drizzle:/app/apps/api/drizzle:ro" migrate \
  sh -c 'DATABASE_URL=${DATABASE_URL%/*}/older node dist/cli.js migrate' >/dev/null 2>&1
compose exec -T db pg_dump -Fc -U tew older >"$OUT/older.dump"
sql -d postgres -c 'DROP DATABASE older'
ends_with 0 'the dump of an older release' restore --from-file "$OUT/older.dump" --target-db older
migrations() { sql -d "$1" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations'; }
[[ $(migrations older) == "$(jq '.entries | length' apps/api/drizzle/meta/_journal.json)" ]] ||
  fail 'the database of the older release was not migrated'
sql -d postgres -c 'DROP DATABASE older'

# Without the pictures, it says which one is missing.
compose exec -T api mv "/data/uploads/$lost" /data/uploads/kept
ends_with 0 'the dump of a deployment' confirmed --from-file "$predeploy"
says 'WARNING: 1 of [0-9]+ picture files are missing'
says 'SOME PICTURES ARE MISSING'
compose exec -T api mv /data/uploads/kept "/data/uploads/$lost"
site_works 'after the restore of a dump'
kept=$(databases | tr ' ' '\n' | grep '^before_restore_' | tail -n 1)
ends_with 0 'back to the database from before' confirmed --switch-to "$kept"
before=$(databases)
unchanged 'back to the database from before'
# As a restore leaves it that was killed.
sql -d postgres -c 'CREATE DATABASE restored_20200101_000000'
ends_with 0 'the end of the restores' confirmed --finish
[[ $(databases) == 'postgres tew_resident ' ]] || fail "--finish left $(databases)"
say 'dumps of deployments and of an older release work, and there is a way back'

# --- Emptying the demo --------------------------------------------------------------------------

reset() { echo "$DOMAIN" | scripts/reset-to-empty.sh; }
# The snapshot that the last output names for the way back.
named_snapshot() { sed -nE 's/.*restore.sh ([0-9a-f]{8}) --with-uploads.*/\1/p' "$OUT/output" | tail -n 1; }
rows tew_resident >"$OUT/rows"
settings=$(sql -d tew_resident -c 'SELECT md5(settings::text) FROM settings')
files=$(sql -d tew_resident -c 'SELECT count(*) FROM files')
before=$(databases)
still_there() {
  says "$2"
  rows tew_resident | diff "$OUT/rows" - || fail "$1: the rows have changed"
  site_works "$1"
}

cp "$BASE/.env" "$OUT/env.good"
set_env SITE_INDEXABLE true
ends_with 2 'emptying with a changed .env' reset
says '.env has changed since the last deployment'
cp "$BASE/.env" "$BASE/.env.deployed"
ends_with 2 'emptying a site that is open' reset
says 'SITE_INDEXABLE is true'
cat "$OUT/env.good" >"$BASE/.env"
cp "$BASE/.env" "$BASE/.env.deployed"
echo "www.$DOMAIN" >"$OUT/answer"
ends_with 1 'emptying with the wrong domain' scripts/reset-to-empty.sh <"$OUT/answer"
still_there 'emptying with the wrong domain' 'not confirmed, nothing was changed'

compose exec -T -d backup flock /var/lib/backup/lock sleep 120
ends_with 1 'emptying during a backup' reset
still_there 'emptying during a backup' 'another backup is running'
compose exec -T backup pkill sleep
# The check of the repository works, and then the backup does not.
cat >"$OUT/bin/docker" <<SH
#!/bin/sh
case " \$* " in *" backup.sh --before-reset ") exit 1 ;; esac
exec "$(command -v docker)" "\$@"
SH
PATH="$OUT/bin:$PATH" ends_with 1 'emptying without a backup' reset
still_there 'emptying without a backup' 'NOTHING WAS DELETED'
sql -d tew_resident -c 'CREATE TABLE of_a_later_release (id int)'
ends_with 1 'emptying with an unknown table' reset
says 'does not know the tables: of_a_later_release'
sql -d tew_resident -c 'DROP TABLE of_a_later_release'
still_there 'emptying with an unknown table' 'NOTHING WAS DELETED'
say 'the demo is not emptied by mistake, nor without a backup, nor by half'

is_empty() {
  [[ $(sql -d tew_resident -c 'SELECT (SELECT count(*) FROM rooms) + (SELECT count(*) FROM bookings)
    + (SELECT count(*) FROM visits) + (SELECT count(*) FROM email_verifications)
    + (SELECT count(*) FROM blocklist_entries) + (SELECT count(*) FROM users)') == 0 ]] || fail "$1: something is left"
  [[ $(sql -d tew_resident -c 'SELECT md5(settings::text) FROM settings') == "$settings" ]] || fail "$1: the settings have changed"
  [[ $(sql -d tew_resident -c 'SELECT count(*) FROM files') == "$files" ]] || fail "$1: rows of files are gone"
  site /api/health >/dev/null || fail "$1: the site does not run"
  [[ $(rooms) == 0 ]] || fail "$1: /rooms still has rooms"
}
# Everything is deleted, and then the site does not start at the first try.
rm -f "$OUT/failed"
cat >"$OUT/bin/docker" <<SH
#!/bin/sh
case " \$* " in *" up -d "*) if [ ! -e "$OUT/failed" ]; then touch "$OUT/failed"; exit 1; fi ;; esac
exec "$(command -v docker)" "\$@"
SH
PATH="$OUT/bin:$PATH" ends_with 3 'emptying, and the site does not start' reset
says 'the data IS DELETED. To get it back: deploy/backup/restore.sh [0-9a-f]{8} --with-uploads'
is_empty 'emptying, and the site does not start'
snapshot=$(named_snapshot)
ends_with 0 'the way back after emptying' confirmed "$snapshot" --with-uploads
still_there 'the way back after emptying' 'restored'

ends_with 0 'emptying' reset
says 'NOW MAKE AN ADMIN'
is_empty 'emptying'
[[ $(named_snapshot) != "$snapshot" ]] || fail 'emptying made no backup of its own'
# Another backup of the same day replaces the one before it, but not this one; the first backup after
# 30 days removes it.
snapshot=$(named_snapshot)
has_snapshot() { compose exec -T backup restic snapshots --json | jq -e --arg id "$1" 'any(.short_id == $id)' >/dev/null; }
ends_with 0 'a backup after emptying' backup
has_snapshot "$snapshot" || fail 'a backup of the same day removed the one from before'
compose exec -T backup sh -c 'mkdir -p /tmp/later && cat >/tmp/later/date && chmod +x /tmp/later/date' <<'SH'
#!/bin/sh
if [ "$*" = +%s ]; then echo $(($(/bin/date +%s) + 31 * 86400)); else exec /bin/date "$@"; fi
SH
ends_with 0 'a backup a month later' compose exec -T backup sh -c 'PATH=/tmp/later:$PATH backup.sh'
if has_snapshot "$snapshot"; then fail 'the backup from before is still there after a month'; fi
openssl rand -hex 12 | compose exec -T api node dist/cli.js admin-create --email admin@dorm.example.com \
  >"$OUT/admin" 2>&1 || fail "admin-create: $(cat "$OUT/admin")"
[[ $(sql -d tew_resident -c "SELECT count(*) || ' ' || min(role::text) FROM users") == '1 ADMIN' ]] ||
  fail 'there is not exactly one account, an admin'
[[ -z $(ls "$BASE/.deploy-lock" 2>/dev/null) ]] || fail 'the lock was left behind'
ends_with 0 'the end of the restores' confirmed --finish
ROOMS=0
pictures >"$OUT/pictures"
sql -d postgres -c "COMMENT ON DATABASE tew_resident IS 'before the failures'"
say 'the demo is emptied after a backup, its settings stay, and there is a way back'

# --- A damaged repository -----------------------------------------------------------------------

compose exec -T backup sh -c '
  rm -rf /var/lib/backup/cache
  find /repo/dorm/data -type f -exec chmod u+w {} + -exec sh -c "for f; do printf x | dd of=\$f bs=1 seek=40 conv=notrunc 2>/dev/null; done" sh {} +'
before=$(databases)
ends_with 1 'a damaged repository' confirmed latest --with-uploads
says 'FAILED: the snapshot cannot be read. The repository is damaged'
unchanged 'a damaged repository'
