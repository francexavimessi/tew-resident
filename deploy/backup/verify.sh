#!/usr/bin/env bash
# Whether a restored database is complete:
#
#   verify.sh <database> [<row-counts.json> | <dump>] [<folder with pictures>...]
#
#   1. It has exactly the tables, and in each the number of rows, of the backup.
#   2. Every picture file that it promises is in one of the folders (/data/uploads).
#
# Exits 0 when both hold, 1 when the rows are wrong, 3 when only pictures are missing.
set -euo pipefail
# shellcheck source=deploy/backup/lib.sh
. "$(dirname "$0")/lib.sh"

[[ $# -ge 1 ]] || fail 'usage: verify.sh <database> [<row-counts.json> | <dump>] [<folder>...]'
database=$1
expected=${2:-}
shift $(($# < 2 ? $# : 2))
[[ $# -gt 0 ]] || set -- "$UPLOADS"
mkdir -p "$TMPDIR"
RESULT=$(mktemp -d)
trap 'rm -rf "${RESULT:?}"' EXIT
: >"$RESULT/known"

if [[ -n $expected ]]; then
  if [[ $expected == *.json ]]; then
    jq -er '.tables | to_entries[] | "\(.key)\t\(.value)"' "$expected" | LC_ALL=C sort >"$RESULT/expected" ||
      fail 'row-counts.json cannot be read'
    jq -r '.missingPictures[]' "$expected" | LC_ALL=C sort >"$RESULT/known"
  else
    dump_counts "$expected" >"$RESULT/expected" || fail 'the dump cannot be read'
  fi
  [[ -s $RESULT/expected ]] || fail 'the backup says nothing about its tables'
  sql "$database" <<<"$COUNT_TABLES \\gexec" >"$RESULT/actual" || fail "$database cannot be read"
  LC_ALL=C sort -o "$RESULT/actual" "$RESULT/actual"
  if ! diff "$RESULT/expected" "$RESULT/actual" >"$RESULT/diff"; then
    say 'table and rows, - in the backup, + in the restored database:' >&2
    grep '^[-+][^-+]' "$RESULT/diff" >&2 || true
    fail 'the restored database does not have the rows of the backup'
  fi
  say "$(wc -l <"$RESULT/actual") tables with $(awk '{ rows += $2 } END { print rows }' "$RESULT/actual") rows, as in the backup"
fi

sql "$database" <<<"$PICTURE_PATHS" >"$RESULT/pictures" || fail "$database is not a database of this site"
missing_pictures "$RESULT/pictures" "$@" | LC_ALL=C sort >"$RESULT/missing"
if [[ -s $RESULT/missing ]]; then
  say "WARNING: $(wc -l <"$RESULT/missing") of $(wc -l <"$RESULT/pictures") picture files are missing ($(LC_ALL=C comm -12 "$RESULT/missing" "$RESULT/known" | wc -l) of them already when the backup was made), such as:" >&2
  head -n 10 "$RESULT/missing" >&2
  exit 3
fi
say "all $(wc -l <"$RESULT/pictures") picture files are there"
