#!/usr/bin/env bash
# Checks that the deployment guide is complete (AC-28, AC-29, AC-31, AC-38), and that it and
# deploy/.env.production.example still fit the repository. Runs in CI; needs nothing but bash.
set -euo pipefail
cd "$(dirname "$0")/.."

GUIDE=docs/deploy/README.md
BOOTSTRAP=docs/deploy/server-bootstrap.md
EXAMPLE=deploy/.env.production.example
problems=0
problem() {
  printf 'check-docs: %s\n' "$*" >&2
  problems=$((problems + 1))
}

# has_section <file> <heading>: a heading that contains this text, with something under it.
has_section() {
  awk -v text="$2" '
    /^```/ { code = !code }
    !code && /^#+ / { if (found) exit; if (index($0, text)) { found = 1; next } }
    found && NF { filled = 1; exit }
    END { exit !filled }
  ' "$1" || problem "$1 has no section \"$2\", or it is empty"
}

while IFS= read -r heading; do has_section "$GUIDE" "$heading"; done <<'EOS'
ภาพรวมระบบ
Hosting ที่แนะนำ
Deploy ครั้งแรก
อัปเดตเป็นเวอร์ชันใหม่
Rollback
Backup และ restore
ตั้งค่า backup
รู้ได้อย่างไรว่า backup ยังทำงาน
ซ้อม restore
Restore จาก backup
Server เสียทั้งเครื่อง
Restore จากสำเนา
เฝ้าดูพื้นที่ disk
Secrets
ติดตั้งให้หอใหม่
Google Search Console
Google Business Profile
EOS
while IFS= read -r heading; do has_section "$BOOTSTRAP" "$heading"; done <<'EOS'
deploy user
SSH key
ufw
unattended-upgrades
Swap
Docker
GHCR
EOS

# What the steps of AC-38, and a restore on a new server, cannot do without.
for text in RESTIC_PASSWORD BACKUP_HEARTBEAT_URL '80%' TXT sitemap.xml SITE_INDEXABLE JSON-LD; do
  grep -qF "$text" "$GUIDE" || problem "$GUIDE does not mention $text"
done

for file in "$GUIDE" "$BOOTSTRAP"; do
  while IFS= read -r link; do
    [[ -e docs/deploy/$link ]] || problem "$file links to $link, which does not exist"
  done < <(grep -oE '\]\([^)#:]+' "$file" | cut -c 3- | sort -u)
  while IFS= read -r script; do
    [[ -x $script ]] || problem "$file names $script, which does not exist"
  done < <(grep -oE '(scripts|deploy/backup)/[a-z-]+\.sh' "$file" | sort -u)
done

# Every setting of the production stack is explained. These are for tests, or made by compose.
while IFS= read -r name; do
  case $name in
    ALLOW_TEST_CAPTCHA | TLS_DIRECTIVE | HTTP_PORT | HTTPS_PORT | COMPOSE_PROJECT_NAME) continue ;;
  esac
  grep -qE "^(# )?$name=" "$EXAMPLE" || problem "$EXAMPLE does not have $name of deploy/compose.prod.yaml"
done < <(grep -v '^ *#' deploy/compose.prod.yaml | grep -oE '(^|[^$])\$\{[A-Z0-9_]+' | sed 's/.*{//' | sort -u)

[[ $problems -eq 0 ]] || exit 1
echo 'check-docs: ok'
