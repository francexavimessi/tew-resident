#!/usr/bin/env bash
# Goes back to a release that was on this server before (plan A6). Run it on the server as the
# deploy user (docs/deploy/README.md):
#
#   scripts/rollback.sh         the release before the one that runs (.previous-tag)
#   scripts/rollback.sh <sha>   any other one in <base>/releases
#
# It starts that release with its own compose file, so a service that it does not have goes away.
# The database stays as it is: migrations only add, and older releases work with that. The settings
# stay too. If that release does not work, the one that runs now comes back.
#
# Exits like scripts/deploy.sh. The settings are at the top of scripts/release-lib.sh.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=scripts/release-lib.sh
. "$HERE/release-lib.sh"

[[ $# -le 1 ]] || refuse 'usage: scripts/rollback.sh [<full sha of 40 characters>]'

IS_SWITCHING=''
finish() {
  local code=$?
  exec >&3 2>&4
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  if [[ $code -ne 0 && -n $IS_SWITCHING ]]; then
    keep_logs "$SHA"
    code=3
    if [[ -n $BEFORE ]] && go_back "$BEFORE"; then code=1; fi
    if [[ $code -eq 1 ]]; then
      say "FAILED. $BEFORE runs again with its settings. The .env of this try is .env.bak-$STAMP, the log is $LOG"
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
BEFORE=$(running_release)
SHA=${1:-$(cat "$BASE/.previous-tag" 2>/dev/null || true)}
[[ -n $SHA ]] || refuse 'there is no release before this one'
is_sha "$SHA" || refuse "\"$SHA\" is not a full sha of 40 characters"
[[ -f $BASE/releases/$SHA/compose.prod.yaml ]] || refuse "$SHA was never on this server (see $BASE/releases)"

check_settings "$SHA"
quietly 'getting the images' compose "$SHA" pull --policy missing || refuse 'the images could not be downloaded'

backup_env
IS_SWITCHING=1
switch_to "$SHA"
record "$SHA" "$BEFORE"
say_backup "$SHA"
say "$SHA runs at https://$DOMAIN"
