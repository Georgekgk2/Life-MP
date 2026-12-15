#!/usr/bin/env bash
# This repo copy (infra/scripts/housekeeping.sh) is the source of truth,
# deployed to ~/life-mp-backup/housekeeping.sh on the prod VM.
# Weekly Life-MP housekeeping. Touches only Life-MP artifacts:
#  - ghcr.io/georgekgk2/life-* images: keep images used by any container + newest 2 unused per repo
#  - /var/backups/life-mp release-state dirs: keep newest 5 release base dirs
#    (see definition in section 2; demo-<sha>.preflight.* evidence dirs are not
#    counted toward the 5 and are removed only together with their base
#    demo-<sha>), drop beyond-5 dirs older than 30 days
#  - /opt/life-mp/releases: keep the `current` target + newest 2, drop others older than 30 days
#  - email the team if the root disk is above 85%
# Never runs docker prune and never touches Jorvis images, volumes or build cache.
# Never remove any *.lock file: demo-3d12005.lock is the promotion runner's
# global lock (promote-public-demo.sh) and must never be deleted.
# Never touch credential-anchors/: it holds the credential checksum anchors for
# promote-public-demo.sh and must never be deleted by housekeeping.
# Never delete the protected legacy dirs demo-cloudflare, demo-9e484fc or
# demo-3d12005 regardless of age/rank (small stub/restore dirs referenced by
# older docs/runbooks); they also do not consume newest-5 retention slots.
# DRY_RUN=1 logs "would remove ..." and performs no deletions.
set -Euo pipefail
umask 077
ENV_FILE=${ENV_FILE:-/opt/life-mp/current/deploy/.env.production}
BK=${BK:-/var/backups/life-mp}
REL=${REL:-/opt/life-mp/releases}
CURRENT_LINK=${CURRENT_LINK:-/opt/life-mp/current}
DOCKER=${DOCKER:-docker}
DRY_RUN=${DRY_RUN:-0}
HOUSEKEEPING_LOCK_FILE=${HOUSEKEEPING_LOCK_FILE:-$HOME/life-mp-backup/housekeeping.lock}
get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 | sed -E "s/^[\"'](.*)[\"']\$/\1/"; }
log() { echo "$(date -u +%FT%TZ) $*"; }
remove_path() {
  local p=$1
  # Never remove *.lock files, in particular demo-3d12005.lock (the promotion
  # runner's global lock in promote-public-demo.sh). Never remove protected
  # legacy dirs (demo-cloudflare, demo-9e484fc, demo-3d12005) or
  # credential-anchors, regardless of age/rank.
  case "$p" in
    *.lock|*/demo-cloudflare|*/demo-9e484fc|*/demo-3d12005|*/credential-anchors)
      log "SKIP protected $p"; return 0 ;;
  esac
  if [[ "$DRY_RUN" == "1" ]]; then
    log "would remove $p"
  else
    rm -rf -- "$p"
    log "removed $p"
  fi
}

exec 9>"$HOUSEKEEPING_LOCK_FILE"; flock -n 9 || { log "SKIP locked"; exit 0; }

# 1. Images: exempt all USED images unconditionally; among UNUSED images
# (newest first) keep the 2 newest per repo, remove the rest. This guarantees
# the active pair plus 2 newest rollback pairs per repo.
USED=$("$DOCKER" ps -aq | xargs -r "$DOCKER" inspect -f '{{.Image}}' | sort -u)
for repo in ghcr.io/georgekgk2/life-commerce ghcr.io/georgekgk2/life-storefront; do
  unused_count=0
  while read -r id; do
    if grep -qx "$id" <<<"$USED"; then continue; fi
    unused_count=$((unused_count + 1))
    if (( unused_count <= 2 )); then continue; fi
    if [[ "$DRY_RUN" == "1" ]]; then
      log "would remove $repo $id"
      continue
    fi
    # shellcheck disable=SC2015
    "$DOCKER" rmi "$id" >/dev/null && log "rmi $repo $id" || log "WARN rmi failed $id"
  done < <("$DOCKER" images --no-trunc --format '{{.CreatedAt}}|{{.ID}}' "$repo" | sort -r | cut -d'|' -f2 | uniq)
done

# 2. Release-state backups (plaintext pre-release dumps; encrypted dailies live in R2)
# Retention-count definition (decision): a "release base dir" is a directory
# matching demo-* EXCLUDING *.preflight.* evidence dirs, EXCLUDING the
# protected legacy dirs demo-cloudflare / demo-9e484fc / demo-3d12005, and
# EXCLUDING credential-anchors. The BACKUP_COMPLETE marker is NOT used as the
# validity test here: the name-based definition is simple and deterministic,
# and the protected stub dirs (which carry no marker) are excluded by name
# regardless. Keep the 5 newest release base dirs (mtime desc, regardless of
# age); only bases beyond those 5 AND older than 30 days are removed. When a
# demo-<sha> base is removed, its sibling demo-<sha>.preflight.* evidence dirs
# are removed in the same run; a preflight dir whose base was kept (or is
# protected) is never removed. *.lock files and protected dirs are never
# removed (see remove_path guard above) and never consume retention slots.
# credential-anchors does not match demo-* and must never be deleted here:
# it holds the credential checksum anchors for promote-public-demo.sh.
rank=0
# shellcheck disable=SC2012
while read -r d; do
  d=${d%/}
  if [[ "$d" == "$BK/credential-anchors" ]]; then continue; fi
  if [[ "$d" == "$BK/demo-cloudflare" || "$d" == "$BK/demo-9e484fc" || "$d" == "$BK/demo-3d12005" ]]; then continue; fi
  case "$d" in
    *.preflight.*) continue ;;
    *.lock) continue ;;
  esac
  rank=$((rank + 1))
  if (( rank <= 5 )); then continue; fi
  if [[ -n $(find "$d" -maxdepth 0 -mtime +30) ]]; then
    remove_path "$d"
    for pf in "$d".preflight.*; do
      if [[ -e "$pf" ]]; then remove_path "$pf"; fi
    done
  fi
done < <(ls -1dt "$BK"/demo-*/ 2>/dev/null)
# The pre-*/rel-* patterns below cannot match credential-anchors by name.
if [[ "$DRY_RUN" == "1" ]]; then
  find "$BK" -mindepth 1 -maxdepth 1 -type d \( -name 'pre-*' -o -name 'rel-*' \) -mtime +30 -print | sed "s|^|$(date -u +%FT%TZ) would remove |"
else
  find "$BK" -mindepth 1 -maxdepth 1 -type d \( -name 'pre-*' -o -name 'rel-*' \) -mtime +30 -print -exec rm -rf -- {} + | sed "s/^/$(date -u +%FT%TZ) removed /"
fi

# 3. Old release trees
CUR=$(readlink -f "$CURRENT_LINK")
# shellcheck disable=SC2012
while read -r d; do
  d=${d%/}
  if [[ "$(readlink -f "$d")" == "$CUR" ]]; then continue; fi
  if [[ -n $(find "$d" -maxdepth 0 -mtime +30) ]]; then remove_path "$d"; fi
done < <(ls -1dt "$REL"/rel-*/ 2>/dev/null | tail -n +3)

# 4. Disk alert
USE=$(df --output=pcent / | tail -1 | tr -dc 0-9)
log "OK disk=${USE}%"
if (( USE > 85 )); then
  body=$(jq -n --arg f "$(get ARTISAN_EMAIL_FROM)" --arg t "$(get STAFF_NOTIFY_EMAIL)" --arg u "$USE" \
    '{from:$f,to:[$t],subject:"Life-MP: на сервері мало місця",text:("Диск заповнено на " + $u + "%. Деталі: ~/life-mp-backup/housekeeping.log на сервері.")}')
  printf 'header = "Authorization: Bearer %s"\n' "$(get RESEND_API_KEY)" |
    curl -sS -m 30 -K - -H 'Content-Type: application/json' -d "$body" -o /dev/null https://api.resend.com/emails || true
fi
