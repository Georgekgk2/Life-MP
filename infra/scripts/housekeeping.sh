#!/usr/bin/env bash
# This repo copy (infra/scripts/housekeeping.sh) is the source of truth,
# deployed to ~/life-mp-backup/housekeeping.sh on the prod VM.
# Weekly Life-MP housekeeping. Touches only Life-MP artifacts:
#  - ghcr.io/georgekgk2/life-* images: keep images used by any container + newest 2 per repo
#  - /var/backups/life-mp release-state dirs: keep newest 5 demo-*, drop anything else older than 30 days
#  - /opt/life-mp/releases: keep the `current` target + newest 2, drop others older than 30 days
#  - email the team if the root disk is above 85%
# Never runs docker prune and never touches Jorvis images, volumes or build cache.
# Never touch credential-anchors/: it holds the credential checksum anchors for
# promote-public-demo.sh and must never be deleted by housekeeping.
set -Euo pipefail
umask 077
ENV_FILE=/opt/life-mp/current/deploy/.env.production
BK=/var/backups/life-mp
REL=/opt/life-mp/releases
get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 | sed -E "s/^[\"'](.*)[\"']\$/\1/"; }
log() { echo "$(date -u +%FT%TZ) $*"; }

exec 9>"$HOME/life-mp-backup/housekeeping.lock"; flock -n 9 || { log "SKIP locked"; exit 0; }

# 1. Images
USED=$(docker ps -aq | xargs -r docker inspect -f '{{.Image}}' | sort -u)
for repo in ghcr.io/georgekgk2/life-commerce ghcr.io/georgekgk2/life-storefront; do
  docker images --no-trunc --format '{{.CreatedAt}}|{{.ID}}' "$repo" | sort -r | cut -d'|' -f2 | uniq | tail -n +3 |
    while read -r id; do
      grep -qx "$id" <<<"$USED" && continue
      # shellcheck disable=SC2015
      docker rmi "$id" >/dev/null && log "rmi $repo $id" || log "WARN rmi failed $id"
    done
done

# 2. Release-state backups (plaintext pre-release dumps; encrypted dailies live in R2)
# credential-anchors does not match demo-* and must never be deleted here:
# it holds the credential checksum anchors for promote-public-demo.sh.
# shellcheck disable=SC2012
ls -1dt "$BK"/demo-*/ 2>/dev/null | tail -n +6 | while read -r d; do
  d=${d%/}
  [[ "$d" == "$BK/credential-anchors" ]] && continue
  if [[ -n $(find "$d" -maxdepth 0 -mtime +30) ]]; then rm -rf -- "$d" "$d.lock"; log "removed $d"; fi
done
# The pre-*/rel-* patterns below cannot match credential-anchors by name.
find "$BK" -mindepth 1 -maxdepth 1 -type d \( -name 'pre-*' -o -name 'rel-*' \) -mtime +30 -print -exec rm -rf -- {} + | sed "s/^/$(date -u +%FT%TZ) removed /"

# 3. Old release trees
CUR=$(readlink -f /opt/life-mp/current)
# shellcheck disable=SC2012
ls -1dt "$REL"/rel-*/ 2>/dev/null | tail -n +3 | while read -r d; do
  d=${d%/}
  [[ "$(readlink -f "$d")" == "$CUR" ]] && continue
  if [[ -n $(find "$d" -maxdepth 0 -mtime +30) ]]; then rm -rf -- "$d"; log "removed $d"; fi
done

# 4. Disk alert
USE=$(df --output=pcent / | tail -1 | tr -dc 0-9)
log "OK disk=${USE}%"
if (( USE > 85 )); then
  body=$(jq -n --arg f "$(get ARTISAN_EMAIL_FROM)" --arg t "$(get STAFF_NOTIFY_EMAIL)" --arg u "$USE" \
    '{from:$f,to:[$t],subject:"Life-MP: на сервері мало місця",text:("Диск заповнено на " + $u + "%. Деталі: ~/life-mp-backup/housekeeping.log на сервері.")}')
  printf 'header = "Authorization: Bearer %s"\n' "$(get RESEND_API_KEY)" |
    curl -sS -m 30 -K - -H 'Content-Type: application/json' -d "$body" -o /dev/null https://api.resend.com/emails || true
fi
