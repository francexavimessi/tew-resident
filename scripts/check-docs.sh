#!/usr/bin/env bash
# Checks that the deployment guide is complete (AC-28, AC-29, AC-31, AC-38, AC-50), and that it and
# deploy/.env.production.example still fit the repository. Runs in CI; needs nothing but bash.
set -euo pipefail
cd "$(dirname "$0")/.."

GUIDE=docs/deploy/README.md
BOOTSTRAP=docs/deploy/server-bootstrap.md
EMAIL=docs/deploy/email-deliverability.md
GO_LIVE=docs/deploy/go-live-checklist.md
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
Rollback ไปเวอร์ชันที่ไม่มี worker
Backup และ restore
ตั้งค่า backup
กันไม่ให้ใครลบ backup
รู้ได้อย่างไรว่า backup ยังทำงาน
ซ้อม restore
Restore จาก backup
อีเมลหลัง restore
Server เสียทั้งเครื่อง
Restore จากสำเนา
เฝ้าดูพื้นที่ disk
Secrets
เปลี่ยน Debian ของ PostgreSQL
ติดตั้งให้หอใหม่
ล้างข้อมูลตัวอย่างก่อนเปิดจริง
Worker และงานเบื้องหลัง
Google Search Console
Google Business Profile
ไม่รู้ว่าเวอร์ชันไหนรันอยู่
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
while IFS= read -r heading; do has_section "$EMAIL" "$heading"; done <<'EOS'
SPF
DKIM
DMARC
ตั้งค่าใน `.env`
ทดสอบก่อนเปิดจริง
Turnstile
EOS

# mentions <file> <text...>
mentions() {
  local file=$1 text
  shift
  for text in "$@"; do grep -qF -e "$text" "$file" || problem "$file does not mention $text"; done
}
mentions "$GUIDE" 'jobs run dispatch' 'jobs run verification-sweep' admin-create scripts/reset-to-empty.sh
mentions "$EMAIL" include: p=none p=quarantine rua= MAIL_FROM 9/10 Gmail Outlook Hostname
# Everything that has to be true before the site opens (T34).
mentions "$GO_LIVE" reset-to-empty.sh /admin/users /admin/settings /admin/rooms ตารางรับนัด กันจองเล่น QR \
  /privacy ร่าง '2 ชั่วโมง' 'ผู้ให้บริการอีเมล, Cloudflare Turnstile' SPF DKIM DMARC 9/10 'Turnstile key จริง' \
  'ซ้อม restore' BACKUP_HEARTBEAT_URL 'uptime monitor' SITE_INDEXABLE=true sitemap 'Google Business Profile' PDF
[[ $(grep -c '^- \[ \] ' "$GO_LIVE") -ge 20 ]] || problem "$GO_LIVE has fewer than 20 steps"
[[ $(grep -c '^- \[x\] ' "$GO_LIVE") -eq 0 ]] || problem "$GO_LIVE has a step that is ticked already"

# What the steps of AC-38, and a restore on a new server, cannot do without.
mentions "$GUIDE" RESTIC_PASSWORD BACKUP_HEARTBEAT_URL '80%' TXT sitemap.xml SITE_INDEXABLE JSON-LD

for file in "$GUIDE" "$BOOTSTRAP" "$EMAIL" "$GO_LIVE"; do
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

# The same PostgreSQL and the same Debian everywhere: "เปลี่ยน Debian ของ PostgreSQL" in the guide.
postgres=''
for file in compose.yaml deploy/compose.prod.yaml .github/workflows/ci.yml; do
  tag=$(sed -nE 's/^ *image: (postgres:[^ ]+).*/\1/p' "$file" | sort -u)
  [[ -n $tag && $tag == "${postgres:-$tag}" ]] ||
    problem "$file has the image \"$tag\", not one image ${postgres:-of postgres} like the other files"
  postgres=${postgres:-$tag}
done

[[ $problems -eq 0 ]] || exit 1
echo 'check-docs: ok'
