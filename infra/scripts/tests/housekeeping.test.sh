#!/usr/bin/env bash
# Offline behavior tests. Fixtures remain under the task prep directory.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")/.." && pwd)
SCRIPT="$SCRIPT_DIR/housekeeping.sh"
TMPBASE=${TMPDIR:-/tmp}
TMPBASE=${TMPBASE%/}
TMP=${HOUSEKEEPING_TEST_ROOT:-$(mktemp -d "/private/tmp/life-2422-prep/housekeeping-test.XXXXXX")}
TMP=$(cd "$TMP" && pwd -P)
mkdir -p "$TMP"
PASS=0
FAIL=0
assert() {
  label=$1; shift
  if "$@"; then PASS=$((PASS + 1)); printf 'ok - %s\n' "$label";
  else FAIL=$((FAIL + 1)); printf 'FAIL - %s\n' "$label"; fi
}
exists() { [[ -e "$1" ]]; }
missing() { [[ ! -e "$1" ]]; }
contains() { grep -Fq -- "$2" "$1"; }
not_contains() { ! grep -Fq -- "$2" "$1"; }

BIN="$TMP/bin"
mkdir -p "$BIN"
cat > "$BIN/docker" <<'EOF'
#!/bin/sh
case "$1" in
  ps) exit 0 ;;
  images) printf '%s\n' '2026-12-20|sha256:used' '2026-12-19|sha256:keep1' '2026-12-18|sha256:keep2' '2026-12-17|sha256:candidate' ;;
  inspect) exit 0 ;;
  rmi) echo called >> "$TEST_ROOT/rmi" ;;
esac
EOF
cat > "$BIN/gio" <<'EOF'
#!/bin/sh
set -eu
test "$1" = trash && test "$2" = --
source=$3
name=${source##*/}
test ! -e "$TEST_ROOT/home/.local/share/Trash/files/$name"
mv "$source" "$TEST_ROOT/home/.local/share/Trash/files/$name"
origin=$source
if [[ ${GIO_BAD_METADATA:-0} == 1 ]]; then origin=/incorrect/origin; fi
printf '[Trash Info]\nPath=%s\nDeletionDate=2026-12-24T00:00:00\n' "$origin" > "$TEST_ROOT/home/.local/share/Trash/info/$name.trashinfo"
EOF
cat > "$BIN/flock" <<'EOF'
#!/bin/sh
exit 0
EOF
cat > "$BIN/stat" <<'EOF'
#!/usr/bin/env python3
import os, sys
fmt, path = sys.argv[2], sys.argv[3]
s = os.stat(path)
print(f"{s.st_dev}:{s.st_ino}" if fmt == "%d:%i" else s.st_dev)
EOF
cat > "$BIN/readlink" <<'EOF'
#!/usr/bin/env python3
import os, sys
if sys.argv[1] != "-f": raise SystemExit(2)
print(os.path.realpath(sys.argv[2]))
EOF
chmod +x "$BIN/docker" "$BIN/gio" "$BIN/flock" "$BIN/stat" "$BIN/readlink"

ROOT="$TMP/valid"
mkdir -p "$ROOT/bk" "$ROOT/rel" "$ROOT/home/.local/share/Trash/files" "$ROOT/home/.local/share/Trash/info" "$ROOT/home/life-mp-backup"
current=rel-20261224T010000Z-abcdef0
previous=rel-20261223T010000Z-abcdef1
ln -s "$ROOT/rel/$current" "$ROOT/current"
mkdir -p "$ROOT/rel/$current" "$ROOT/rel/$previous" "$ROOT/rel/rel-20261222T010000Z-abcdef2" "$ROOT/rel/rel-20261221T010000Z-abcdef4" "$ROOT/rel/rel-20200101T010000Z-abcdef3"
touch -t 202001010000 "$ROOT/rel/rel-20200101T010000Z-abcdef3"
touch -t 202001010000 "$ROOT/rel/$previous"
mkdir "$ROOT/bk/demo-1234567" "$ROOT/bk/demo-1234567.preflight.20261201"
export TEST_ROOT="$ROOT"
env BK="$ROOT/bk" REL="$ROOT/rel" CURRENT_LINK="$ROOT/current" PREVIOUS_RELEASE="$ROOT/rel/$previous" DOCKER="$BIN/docker" HOUSEKEEPING_LOCK_FILE="$ROOT/lock" HOME="$ROOT/home" PATH="$BIN:$PATH" bash "$SCRIPT" > "$ROOT/output" 2>&1
assert 'keeps the active release' exists "$ROOT/rel/$current"
assert 'keeps the approved previous release' exists "$ROOT/rel/$previous"
assert 'moves an old inactive release from source' missing "$ROOT/rel/rel-20200101T010000Z-abcdef3"
assert 'keeps moved release in Trash' exists "$ROOT/home/.local/share/Trash/files/rel-20200101T010000Z-abcdef3"
assert 'records original path in Trash metadata' contains "$ROOT/home/.local/share/Trash/info/rel-20200101T010000Z-abcdef3.trashinfo" "Path=$ROOT/rel/rel-20200101T010000Z-abcdef3"
assert 'reports verified recovery metadata' contains "$ROOT/output" 'verified recovery metadata'
assert 'reports old image candidate' contains "$ROOT/output" 'unused image candidate'
assert 'omits the newest rollback image' not_contains "$ROOT/output" 'sha256:keep1'
assert 'does not remove Docker images' missing "$ROOT/rmi"
assert 'preserves release backups' exists "$ROOT/bk/demo-1234567"
assert 'preserves preflight evidence' exists "$ROOT/bk/demo-1234567.preflight.20261201"
assert 'does not send email' not_contains "$SCRIPT" 'curl '

BAD="$TMP/no-current"
mkdir -p "$BAD/bk" "$BAD/rel" "$BAD/home/life-mp-backup"
mkdir -p "$BAD/rel/rel-20200101T010000Z-abcdef3"
touch -t 202001010000 "$BAD/rel/rel-20200101T010000Z-abcdef3"
env BK="$BAD/bk" REL="$BAD/rel" CURRENT_LINK="$BAD/missing" PREVIOUS_RELEASE="$BAD/rel/rel-20200101T010000Z-abcdef3" DOCKER="$BIN/docker" HOUSEKEEPING_LOCK_FILE="$BAD/lock" HOME="$BAD/home" PATH="$BIN:$PATH" TEST_ROOT="$BAD" bash "$SCRIPT" > "$BAD/output" 2>&1 || true
assert 'preserves releases when current target is unresolved' exists "$BAD/rel/rel-20200101T010000Z-abcdef3"
assert 'reports missing current target' contains "$BAD/output" 'current release link missing'

for previous_mode in missing invalid; do
  BAD_PREV="$TMP/no-previous-$previous_mode"
  mkdir -p "$BAD_PREV/bk" "$BAD_PREV/rel" "$BAD_PREV/home/life-mp-backup"
  mkdir -p "$BAD_PREV/rel/rel-20200101T010000Z-abcdef3"
  ln -s "$BAD_PREV/rel/rel-20200101T010000Z-abcdef3" "$BAD_PREV/current"
  previous_path="$BAD_PREV/rel/rel-20200101T010000Z-abcdef3"
  [[ "$previous_mode" == missing ]] && previous_path=
  [[ "$previous_mode" == invalid ]] && previous_path="$BAD_PREV/rel/demo-invalid"
  if env BK="$BAD_PREV/bk" REL="$BAD_PREV/rel" CURRENT_LINK="$BAD_PREV/current" PREVIOUS_RELEASE="$previous_path" DOCKER="$BIN/docker" HOUSEKEEPING_LOCK_FILE="$BAD_PREV/lock" HOME="$BAD_PREV/home" PATH="$BIN:$PATH" TEST_ROOT="$BAD_PREV" bash "$SCRIPT" > "$BAD_PREV/output" 2>&1; then
    FAIL=$((FAIL + 1)); echo "FAIL - exits on $previous_mode previous release"
  else
    PASS=$((PASS + 1)); echo "ok - exits on $previous_mode previous release"
  fi
  assert "logs disk usage before $previous_mode previous release failure" contains "$BAD_PREV/output" 'OK disk='
  assert "preserves release for $previous_mode previous release" exists "$BAD_PREV/rel/rel-20200101T010000Z-abcdef3"
done

CORRUPT="$TMP/corrupt-trash-info"
mkdir -p "$CORRUPT/bk" "$CORRUPT/rel" "$CORRUPT/home/.local/share/Trash/files" "$CORRUPT/home/.local/share/Trash/info" "$CORRUPT/home/life-mp-backup"
cur=rel-20261224T010000Z-abcdef0
prev=rel-20261223T010000Z-abcdef1
old=rel-20200101T010000Z-abcdef3
mkdir -p "$CORRUPT/rel/$cur" "$CORRUPT/rel/$prev" "$CORRUPT/rel/rel-20261222T010000Z-abcdef2" "$CORRUPT/rel/rel-20261221T010000Z-abcdef4" "$CORRUPT/rel/$old"
touch -t 202001010000 "$CORRUPT/rel/$old"
ln -s "$CORRUPT/rel/$cur" "$CORRUPT/current"
if env BK="$CORRUPT/bk" REL="$CORRUPT/rel" CURRENT_LINK="$CORRUPT/current" PREVIOUS_RELEASE="$CORRUPT/rel/$prev" DOCKER="$BIN/docker" HOUSEKEEPING_LOCK_FILE="$CORRUPT/lock" HOME="$CORRUPT/home" PATH="$BIN:$PATH" TEST_ROOT="$CORRUPT" GIO_BAD_METADATA=1 bash "$SCRIPT" > "$CORRUPT/output" 2>&1; then
  FAIL=$((FAIL + 1)); echo 'FAIL - exits after corrupt Trash metadata'
else
  PASS=$((PASS + 1)); echo 'ok - exits after corrupt Trash metadata'
fi
assert 'source is moved before corrupt metadata is detected' missing "$CORRUPT/rel/$old"
assert 'moved directory remains recoverable after metadata error' exists "$CORRUPT/home/.local/share/Trash/files/$old"
assert 'reports corrupt Trash origin' contains "$CORRUPT/output" 'Trash origin mismatch'
assert 'logs disk usage before Trash metadata failure' contains "$CORRUPT/output" 'OK disk='

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
test "$FAIL" -eq 0
