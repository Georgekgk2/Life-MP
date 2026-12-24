#!/usr/bin/env bash
# This repo copy (infra/scripts/housekeeping.sh) is the source of truth,
# deployed to ~/life-mp-backup/housekeeping.sh on the prod VM.
# Weekly Life-MP housekeeping. Touches only Life-MP artifacts:
#  - ghcr.io/georgekgk2/life-* images: keep images used by any container + newest 2 unused per repo
#  - report unused Life-MP images, without deleting them
#  - preserve all release backups and preflight evidence
#  - move old inactive release trees to OS Trash
# Never runs docker prune and never touches Jorvis images, volumes or build cache.
# Never remove any *.lock file: demo-3d12005.lock is the promotion runner's
# global lock (promote-public-demo.sh) and must never be deleted.
# Never touch credential-anchors/: it holds the credential checksum anchors for
# promote-public-demo.sh and must never be deleted by housekeeping.
# DRY_RUN=1 logs candidates without changing files.
set -Euo pipefail
umask 077
BK=${BK:-/var/backups/life-mp}
REL=${REL:-/opt/life-mp/releases}
CURRENT_LINK=${CURRENT_LINK:-/opt/life-mp/current}
PREVIOUS_RELEASE=${PREVIOUS_RELEASE:-}
# The deployment marker stores a basename. Never evaluate it as shell input.
if [[ "$REL" == /opt/life-mp/releases && -z "$PREVIOUS_RELEASE" ]]; then
  marker=/opt/life-mp/PREVIOUS_RELEASE
  if [[ -f "$marker" && ! -L "$marker" && -O "$marker" ]]; then
    previous_name=$(<"$marker")
    if [[ "$previous_name" =~ ^rel-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}$ ]]; then
      PREVIOUS_RELEASE="$REL/$previous_name"
    fi
  fi
fi
DOCKER=${DOCKER:-docker}
DRY_RUN=${DRY_RUN:-0}
HOUSEKEEPING_LOCK_FILE=${HOUSEKEEPING_LOCK_FILE:-$HOME/life-mp-backup/housekeeping.lock}
log() { echo "$(date -u +%FT%TZ) $*"; }

exec 9>"$HOUSEKEEPING_LOCK_FILE"; flock -n 9 || { log "SKIP locked"; exit 0; }

# Report unused images. A human can review candidates before an authorized
# cleanup, and no image is removed by this scheduled job.
USED=$("$DOCKER" ps -aq | xargs -r "$DOCKER" inspect -f '{{.Image}}' | sort -u)
for repo in ghcr.io/georgekgk2/life-commerce ghcr.io/georgekgk2/life-storefront; do
  unused_count=0
  while read -r id; do
    if grep -qx "$id" <<<"$USED"; then continue; fi
    unused_count=$((unused_count + 1))
    if (( unused_count <= 2 )); then continue; fi
    log "unused image candidate $repo $id"
  done < <("$DOCKER" images --no-trunc --format '{{.CreatedAt}}|{{.ID}}' "$repo" | sort -r | cut -d'|' -f2 | uniq)
done

# Backups, encrypted dailies, release snapshots, and preflight evidence stay
# intact until a separately reviewed retention workflow is provided.
log "backup retention disabled; backups and preflight evidence preserved"
USE=$(df -P / | awk 'NR == 2 {gsub(/%/, "", $5); print $5}')
log "OK disk=${USE}%"

# 3. Old release trees
[[ -L "$CURRENT_LINK" ]] || { log "WARN current release link missing; preserving release trees"; exit 1; }
CUR=$(readlink -f "$CURRENT_LINK") || { log "WARN current release target unresolved; preserving release trees"; exit 1; }
[[ -n "$CUR" && "$(dirname "$CUR")" == "$REL" && -d "$CUR" ]] || { log "WARN current release target invalid; preserving release trees"; exit 1; }
[[ -n "$PREVIOUS_RELEASE" && -d "$PREVIOUS_RELEASE" && ! -L "$PREVIOUS_RELEASE" && "$(dirname "$PREVIOUS_RELEASE")" == "$REL" && "$(basename "$PREVIOUS_RELEASE")" =~ ^rel-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}$ ]] || { log "WARN previous release path missing or invalid; preserving release trees"; exit 1; }
# shellcheck disable=SC2012
VALID_RELEASES=()
while read -r d; do
  d=${d%/}
  [[ -d "$d" && ! -L "$d" && "$(basename "$d")" =~ ^rel-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}$ ]] || continue
  VALID_RELEASES+=("$d")
done < <(ls -1dt "$REL"/rel-*/ 2>/dev/null)
valid_index=0
for d in "${VALID_RELEASES[@]}"; do
  valid_index=$((valid_index + 1))
  if (( valid_index <= 2 )); then continue; fi
  if [[ "$d" == "$CUR" || "$d" == "$PREVIOUS_RELEASE" ]]; then continue; fi
  if [[ -n $(find "$d" -maxdepth 0 -mtime +30) ]]; then
    if [[ "$DRY_RUN" == "1" ]]; then log "would move to Trash $d"; continue; fi
    command -v gio >/dev/null || { log "WARN gio unavailable; preserving $d"; continue; }
    name=$(basename "$d")
    [[ "$name" =~ ^rel-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{7}$ ]] || continue
    trash_files=${XDG_DATA_HOME:-$HOME/.local/share}/Trash/files
    trash_info=${XDG_DATA_HOME:-$HOME/.local/share}/Trash/info
    [[ -d "$trash_files" && -d "$trash_info" ]] || { log "WARN Trash unavailable; preserved"; continue; }
    [[ ! -e "$trash_files/$name" && ! -e "$trash_info/$name.trashinfo" ]] || { log "WARN Trash name collision; preserved"; continue; }
    before=$(stat -c '%d:%i' "$d") || { log "WARN cannot inspect release candidate; preserved"; continue; }
    trash_dev=$(stat -c '%d' "$trash_files") || { log "WARN cannot inspect Trash device; preserved"; continue; }
    [[ "${before%%:*}" == "$trash_dev" ]] || { log "WARN Trash is on another filesystem; preserved"; continue; }
    gio trash -- "$d" || { log "WARN Trash move failed; preserved"; continue; }
    [[ ! -e "$d" ]] || { log "WARN source remains after Trash request; preserved"; exit 1; }
    [[ -d "$trash_files/$name" && -f "$trash_info/$name.trashinfo" ]] || { log "WARN Trash entry unavailable; recovery unverified"; exit 1; }
    [[ "$(stat -c '%d:%i' "$trash_files/$name")" == "$before" ]] || { log "WARN Trash inode mismatch; recovery unverified"; exit 1; }
    grep -Fxq "Path=$d" "$trash_info/$name.trashinfo" || { log "WARN Trash origin mismatch; recovery unverified"; exit 1; }
    log "moved to Trash and verified recovery metadata for $d"
  fi
done
log "housekeeping inventory complete"
