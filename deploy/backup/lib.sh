# shellcheck shell=bash disable=SC2034 # Most variables are for the scripts that source this.
# What the scripts in the backup image share. Not a command: they source it.
#
#   /var/lib/backup           a volume: the cache of restic, and
#     staging/                what goes into a snapshot together with the pictures
#     restore/                what restore-steps.sh is working on
#     repository              the id of the repository that has the backups of this server
#     last-success            when the last complete backup began (epoch), and its snapshot
#     lock                    held by whatever works here: one backup or one restore at a time
#   /data/uploads             the pictures; read-only for the backup

STATE=/var/lib/backup
UPLOADS=/data/uploads
STAGING=$STATE/staging
# TMPDIR of the image: temporary files of restic, and ours.
WORK=$STATE/tmp
# In every snapshot and lock, whatever the name of the container was.
RESTIC_HOST=backup
# Neither is part of a file name of the API, which never starts with a dot (storage/driver.ts).
NEW_PICTURES=$UPLOADS/.restore
OLD_PICTURES=$UPLOADS/.before-restore

NAME=$(basename "$0" .sh)
say() { printf '%s: %s\n' "$NAME" "$*"; }
fail() {
  printf '%s: FAILED: %s\n' "$NAME" "$*" >&2
  exit 1
}

# The names of the settings without which there is no backup. Never their values.
missing_settings() {
  local name names=(RESTIC_REPOSITORY RESTIC_PASSWORD)
  [[ ${RESTIC_REPOSITORY:-} != s3:* ]] || names+=(AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY)
  for name in "${names[@]}"; do [[ -n ${!name:-} ]] || printf '%s ' "$name"; done
}

# only_one [seconds to wait]: until this process and its children end.
only_one() {
  mkdir -p "$WORK"
  exec 9>"$STATE/lock"
  flock -w "${1:-0}" 9
}

# Sets REPOSITORY to its id, or to nothing when there is none yet. Or ends with a reason that
# somebody can act on; restic itself would try for a quarter of an hour.
open_repository() {
  local code=0 missing config
  missing=$(missing_settings)
  [[ -z $missing ]] || fail "NO BACKUP: not set in .env: $missing(docs/deploy/README.md)"
  mkdir -p "$WORK"
  # Without the lock: `timeout` of Alpine lives on for a second.
  config=$(timeout "${BACKUP_ACCESS_SECONDS:-60}" restic cat config 2>"$WORK/problem" 9>&-) || code=$?
  case $code in
    0) REPOSITORY=$(jq -r .id <<<"$config") && return 0 ;;
    10) REPOSITORY='' && return 0 ;;
    12) fail 'RESTIC_PASSWORD is not the password of this repository' ;;
  esac
  tail -n 3 "$WORK/problem" >&2
  fail 'the backup repository cannot be reached. Check RESTIC_REPOSITORY, the AWS_ keys and the network'
}

# DATABASE_URL as the variables that psql, pg_dump and pg_restore read. Every process of the server
# can see the arguments of another one, and the address has the password.
split_database_url() {
  local rest=${DATABASE_URL#*://} options='' login='' host option name
  # decode <name of a variable> <text>: %40 is @.
  decode() {
    local text=${2//\\/\\\\}
    printf -v "$1" '%b' "${text//%/\\x}"
    export "${1?}"
  }
  if [[ $rest == *\?* ]]; then options=${rest#*\?} rest=${rest%%\?*}; fi
  decode PGDATABASE "${rest#*/}"
  host=${rest%%/*}
  if [[ $host == *@* ]]; then login=${host%@*} host=${host##*@}; fi
  decode PGUSER "${login%%:*}"
  if [[ $login == *:* ]]; then decode PGPASSWORD "${login#*:}"; fi
  if [[ $host =~ ^(.*):([0-9]+)$ ]]; then decode PGPORT "${BASH_REMATCH[2]}" && host=${BASH_REMATCH[1]}; fi
  host=${host#[} host=${host%]}
  decode PGHOST "$host"
  while [[ -n $options ]]; do
    option=${options%%&*}
    options=${options#"$option"} options=${options#&}
    name=${option%%=*}
    case $name in
      ssl* | connect_timeout) decode "PG$(tr '[:lower:]' '[:upper:]' <<<"$name")" "${option#*=}" ;;
      # Not its name: after a password with a ? that is not encoded, it is a part of the password.
      *) fail 'DATABASE_URL has an option that the backup does not know, or its password is not percent-encoded' ;;
    esac
  done
}
split_database_url
CURRENT=$PGDATABASE
# sql <database> [options]: runs stdin. Fields are separated by a tab.
sql() { PGDATABASE=$1 psql -X -q -At -F $'\t' -v ON_ERROR_STOP=1 "${@:2}"; }

# "schema.table<tab>rows" for every table of a database: SQL that makes the SQL.
COUNT_TABLES="SELECT format('SELECT %L, count(*) FROM %I.%I', format('%I.%I', nspname, relname), nspname, relname)
  FROM pg_class c JOIN pg_namespace n ON n.oid = relnamespace
  WHERE relkind = 'r' AND nspname !~ '^pg_' AND nspname <> 'information_schema'"
# Every stored file that a row of `files` promises, below /data/uploads.
PICTURE_PATHS="SELECT storage_key || '/' || variant FROM files, unnest(variants) AS variant"

# The same for a dump: reads all of it, so it also finds one that is cut off or damaged.
dump_counts() {
  pg_restore --data-only -f - "$1" | awk '
    !data && /^COPY .* FROM stdin;$/ { data = 1; table = $2; rows = 0; next }
    data && $0 == "\\." { data = 0; print table "\t" rows; next }
    data { rows++ }
  ' | LC_ALL=C sort
}

# missing_pictures <file with paths> <folder...>: those that are in none of the folders.
missing_pictures() {
  local list=$1 path folder
  shift
  while IFS= read -r path; do
    for folder in "$@"; do [[ ! -s $folder/$path ]] || continue 2; done
    printf '%s\n' "$path"
  done <"$list"
}

# free_kb <folder>, used_percent <folder>
free_kb() { df -Pk "$1" | awk 'NR == 2 { print $4 }'; }
used_percent() { df -Pk "$1" | awk 'NR == 2 { print $5 + 0 }'; }
