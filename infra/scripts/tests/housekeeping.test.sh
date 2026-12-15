#!/usr/bin/env bash
# Test harness for ../housekeeping.sh rotation logic.
# Builds synthetic temp trees (mktemp -d, trap cleanup) with fake BK/REL dirs
# and a stubbed docker, and asserts the corrected retention rules:
#  - keep 5 newest demo-<sha> base dirs (preflights/protected/credential-anchors
#    do not count); only beyond-5 bases older than 30 days are removed, together
#    with their demo-<sha>.preflight.* siblings
#  - *.lock files (incl. demo-3d12005.lock) and protected legacy dirs
#    (demo-cloudflare, demo-9e484fc, demo-3d12005) and credential-anchors survive
#  - docker: USED images (newest and oldest) exempt and consuming no unused
#    slots; 2 newest UNUSED kept per repo, rest removed
#  - pre-*/rel-* cleanup also goes through the guard: old pre-*.lock survives,
#    normal old pre-* is removed; young (<30d) bases beyond newest 5 are kept;
#    REL rotation keeps current + newest 2; empty BK runs cleanly
#  - DRY_RUN=1 removes nothing
# Fixtures synthesize >30d ages via `touch -d` (GNU) with a python3 utime
# fallback (BSD/macOS), rather than relying on real creation dates.
set -uo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")/.." && pwd)
SCRIPT="$SCRIPT_DIR/housekeeping.sh"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/housekeeping-test.XXXXXX")
trap 'rm -rf -- "$TMP"' EXIT

PASS=0
FAIL=0
assert_exists() { # path desc
  if [[ -e "$1" ]]; then PASS=$((PASS + 1)); echo "ok - $2"; else FAIL=$((FAIL + 1)); echo "FAIL - $2 (missing: $1)"; fi
}
assert_not_exists() { # path desc
  if [[ ! -e "$1" ]]; then PASS=$((PASS + 1)); echo "ok - $2"; else FAIL=$((FAIL + 1)); echo "FAIL - $2 (still exists: $1)"; fi
}
assert_contains() { # file string desc
  if grep -qF -- "$2" "$1" 2>/dev/null; then PASS=$((PASS + 1)); echo "ok - $3"; else FAIL=$((FAIL + 1)); echo "FAIL - $3 ('$2' not in $1)"; fi
}
assert_not_contains() { # file string desc
  if ! grep -qF -- "$2" "$1" 2>/dev/null; then PASS=$((PASS + 1)); echo "ok - $3"; else FAIL=$((FAIL + 1)); echo "FAIL - $3 ('$2' unexpectedly in $1)"; fi
}

age_days() { # path days_ago
  if touch -d "$2 days ago" "$1" 2>/dev/null; then return 0; fi
  python3 -c 'import os,sys,time; t=time.time()-float(sys.argv[2])*86400; os.utime(sys.argv[1],(t,t))' "$1" "$2"
}
mk_old_dir() { # path days_ago
  mkdir -p "$1"
  printf 'synthetic\n' > "$1/marker"
  age_days "$1" "$2"
}

# --- stub docker -------------------------------------------------------------
STUB_BIN="$TMP/bin"
mkdir -p "$STUB_BIN"
cat > "$STUB_BIN/docker" <<'EOF'
#!/usr/bin/env bash
cmd=${1:-}
case "$cmd" in
  ps) printf 'c1\nc2\nc3\n' ;;
  inspect)
    for a in "$@"; do
      case "$a" in
        c1) echo 'sha256:aaaa-used-commerce' ;;
        c2) echo 'sha256:1111-used-storefront' ;;
        c3) echo 'sha256:ffff-used-oldest' ;;
      esac
    done ;;
  images)
    repo=""
    for a in "$@"; do repo=$a; done
    case "$repo" in
      *life-commerce)
        echo '2026-12-01 00:00:00 +0000 UTC|sha256:ffff-used-oldest'
        echo '2026-12-06 00:00:00 +0000 UTC|sha256:eeee-unused4-oldest'
        echo '2026-12-10 00:00:00 +0000 UTC|sha256:aaaa-used-commerce'
        echo '2026-12-08 00:00:00 +0000 UTC|sha256:cccc-unused2'
        echo '2026-12-07 00:00:00 +0000 UTC|sha256:dddd-unused3'
        echo '2026-12-09 00:00:00 +0000 UTC|sha256:bbbb-unused1'
        ;;
      *life-storefront)
        echo '2026-12-08 00:00:00 +0000 UTC|sha256:3333-unused2'
        echo '2026-12-10 00:00:00 +0000 UTC|sha256:1111-used-storefront'
        echo '2026-12-09 00:00:00 +0000 UTC|sha256:2222-unused1'
        ;;
    esac ;;
  rmi) printf '%s\n' "$2" >> "${STUB_DIR:-.}/rmi.log" ;;
esac
EOF
# No-op curl/jq so the disk-alert branch (if any) can never hit the network.
printf '#!/bin/sh\nexit 0\n' > "$STUB_BIN/curl"
printf '#!/bin/sh\nexit 0\n' > "$STUB_BIN/jq"
chmod +x "$STUB_BIN/docker" "$STUB_BIN/curl" "$STUB_BIN/jq"
# macOS has no flock(1); the script's `flock -n 9 || exit 0` lock check would
# otherwise skip the whole run. Stub it (tests are sequential, no real locking
# needed) only when a real flock is unavailable. Linux/prod use real flock.
if ! command -v flock >/dev/null 2>&1; then
  printf '#!/bin/sh\nexit 0\n' > "$STUB_BIN/flock"
  chmod +x "$STUB_BIN/flock"
fi

make_tree() { # root
  mkdir -p "$1/bk" "$1/rel/rel-current000" "$1/stub" "$1/home"
  ln -s "$1/rel/rel-current000" "$1/current"
  : > "$1/.env.production"
  : > "$1/stub/rmi.log"
}
run_housekeeping() { # root dry_run
  local root=$1 dry=${2:-0}
  mkdir -p "$root/stub" "$root/home"
  : > "$root/stub/rmi.log"
  if ! env BK="$root/bk" REL="$root/rel" CURRENT_LINK="$root/current" \
      ENV_FILE="$root/.env.production" DOCKER="$STUB_BIN/docker" \
      STUB_DIR="$root/stub" HOUSEKEEPING_LOCK_FILE="$root/housekeeping.lock" \
      HOME="$root/home" PATH="$STUB_BIN:$PATH" DRY_RUN="$dry" \
      bash "$SCRIPT" > "$root/output.log" 2>&1; then
    FAIL=$((FAIL + 1)); echo "FAIL - housekeeping exit non-zero (root=$root dry=$dry)"
    sed 's/^/  | /' "$root/output.log"
  fi
}

# --- Scenario 1: 7 old bases + interleaved preflights + docker images --------
S1="$TMP/s1"; make_tree "$S1"
for i in 1 2 3 4 5 6 7; do
  days=$((70 - i * 5))          # 65,60,55,50,45,40,35 days ago (all >30d)
  printf -v base 'demo-a00000%d' "$i"
  printf -v pfday '%04d' "$((35 + i))"
  mk_old_dir "$S1/bk/$base" "$days"
  mk_old_dir "$S1/bk/$base.preflight.2026$pfday" "$((days - 1))"  # 1d newer than base
done
mk_old_dir "$S1/bk/credential-anchors" 90
mk_old_dir "$S1/bk/pre-oldnormal" 60
mk_old_dir "$S1/bk/pre-weird.lock" 60
run_housekeeping "$S1" 0

assert_not_exists "$S1/bk/demo-a000001" "s1: oldest base removed"
assert_not_exists "$S1/bk/demo-a000002" "s1: 2nd oldest base removed"
for i in 3 4 5 6 7; do
  printf -v base 'demo-a00000%d' "$i"
  printf -v pfday '%04d' "$((35 + i))"
  assert_exists "$S1/bk/$base" "s1: $base kept (newest 5, even though >30d old)"
  assert_exists "$S1/bk/$base.preflight.2026$pfday" "s1: $base preflight kept with base"
done
for i in 1 2; do
  printf -v base 'demo-a00000%d' "$i"
  printf -v pfday '%04d' "$((35 + i))"
  assert_not_exists "$S1/bk/$base.preflight.2026$pfday" "s1: $base preflight removed with base"
done
assert_exists "$S1/bk/credential-anchors" "s1: credential-anchors untouched"
assert_not_exists "$S1/bk/pre-oldnormal" "s1/pre-*: normal old pre-* dir removed"
assert_exists "$S1/bk/pre-weird.lock" "s1/pre-*: old pre-weird.lock dir survives (lock guard)"
# Docker: USED newest+oldest exempt and consuming no unused-keep slots; 2 newest
# unused (bbbb, cccc) kept; older unused removed.
assert_contains "$S1/stub/rmi.log" 'sha256:dddd-unused3' "s1/docker: older unused (dddd) removed"
assert_contains "$S1/stub/rmi.log" 'sha256:eeee-unused4-oldest' "s1/docker: oldest unused (eeee) removed"
assert_not_contains "$S1/stub/rmi.log" 'sha256:aaaa-used-commerce' "s1/docker: USED newest image kept"
assert_not_contains "$S1/stub/rmi.log" 'sha256:ffff-used-oldest' "s1/docker: USED oldest image neither removed nor consuming an unused-keep slot"
assert_not_contains "$S1/stub/rmi.log" 'sha256:bbbb-unused1' "s1/docker: newest unused #1 kept"
assert_not_contains "$S1/stub/rmi.log" 'sha256:cccc-unused2' "s1/docker: newest unused #2 kept"
assert_not_contains "$S1/stub/rmi.log" 'sha256:1111-used-storefront' "s1/docker: storefront USED kept"
assert_not_contains "$S1/stub/rmi.log" 'sha256:2222-unused1' "s1/docker: storefront unused #1 kept"
assert_not_contains "$S1/stub/rmi.log" 'sha256:3333-unused2' "s1/docker: storefront unused #2 kept"

# --- Scenario 2: protected legacy dirs + lock files --------------------------
S2="$TMP/s2"; make_tree "$S2"
# 6 normal bases, all >30d: c000001 oldest ... c000006 newest
for i in 1 2 3 4 5 6; do
  days=$((40 + (6 - i) * 5))    # 65,60,55,50,45,40
  printf -v base 'demo-c00000%d' "$i"
  mk_old_dir "$S2/bk/$base" "$days"
done
# Protected dirs are the NEWEST overall (1-3d): if they consumed retention
# slots they would push real bases out of the newest 5 and cause extra deletes.
mk_old_dir "$S2/bk/demo-cloudflare" 3
mk_old_dir "$S2/bk/demo-9e484fc" 2
mk_old_dir "$S2/bk/demo-3d12005" 1
mk_old_dir "$S2/bk/demo-3d12005.preflight.20261201" 1
printf 'lock\n' > "$S2/bk/demo-3d12005.lock"
printf 'lock\n' > "$S2/bk/demo-c000001.lock"
mk_old_dir "$S2/bk/credential-anchors" 95
run_housekeeping "$S2" 0

assert_exists "$S2/bk/demo-cloudflare" "s2: protected demo-cloudflare survives"
assert_exists "$S2/bk/demo-9e484fc" "s2: protected demo-9e484fc survives"
assert_exists "$S2/bk/demo-3d12005" "s2: protected demo-3d12005 survives"
assert_exists "$S2/bk/demo-3d12005.preflight.20261201" "s2: protected base's preflight survives"
assert_exists "$S2/bk/demo-3d12005.lock" "s2: demo-3d12005.lock survives"
assert_exists "$S2/bk/credential-anchors" "s2: credential-anchors untouched"
assert_not_exists "$S2/bk/demo-c000001" "s2: oldest normal base beyond newest 5 removed"
assert_exists "$S2/bk/demo-c000001.lock" "s2: removed base's .lock file still exists"
for i in 2 3 4 5 6; do
  printf -v base 'demo-c00000%d' "$i"
  assert_exists "$S2/bk/$base" "s2: $base kept (protected dirs did not consume slots)"
done

# --- Scenario 3: DRY_RUN=1 removes nothing -----------------------------------
S3="$TMP/s3"; make_tree "$S3"
for i in 1 2 3 4 5 6 7; do
  days=$((70 - i * 5))
  printf -v base 'demo-d00000%d' "$i"
  mk_old_dir "$S3/bk/$base" "$days"
  mk_old_dir "$S3/bk/$base.preflight.20260101" "$((days - 1))"
done
mk_old_dir "$S3/bk/demo-3d12005" 90
printf 'lock\n' > "$S3/bk/demo-3d12005.lock"
mk_old_dir "$S3/bk/credential-anchors" 90
mk_old_dir "$S3/bk/pre-dryold" 60
mk_old_dir "$S3/bk/pre-weird.lock" 60
run_housekeeping "$S3" 1

for i in 1 2 3 4 5 6 7; do
  printf -v base 'demo-d00000%d' "$i"
  assert_exists "$S3/bk/$base" "dry: $base kept"
  assert_exists "$S3/bk/$base.preflight.20260101" "dry: $base preflight kept"
done
assert_exists "$S3/bk/demo-3d12005" "dry: protected demo-3d12005 kept"
assert_exists "$S3/bk/demo-3d12005.lock" "dry: demo-3d12005.lock kept"
assert_exists "$S3/bk/credential-anchors" "dry: credential-anchors kept"
assert_exists "$S3/bk/pre-dryold" "dry: old pre-* dir survives under DRY_RUN"
assert_exists "$S3/bk/pre-weird.lock" "dry: old pre-weird.lock dir survives under DRY_RUN"
assert_contains "$S3/output.log" 'would remove' "dry: logs 'would remove'"
assert_contains "$S3/output.log" 'would remove '"$S3/bk/pre-dryold" "dry: pre-* would-remove is logged"
if [[ -s "$S3/stub/rmi.log" ]]; then FAIL=$((FAIL + 1)); echo "FAIL - dry: docker rmi log not empty"; else PASS=$((PASS + 1)); echo "ok - dry: no docker rmi calls"; fi

# --- Scenario 4: young beyond-5 kept, old protected survive, REL rotation --
S4="$TMP/s4"; make_tree "$S4"
mk_old_dir "$S4/bk/demo-e000001" 40   # rank 7, >30d -> removed
mk_old_dir "$S4/bk/demo-e000002" 10   # rank 6, <30d -> kept despite beyond newest 5
mk_old_dir "$S4/bk/demo-e000003" 5
mk_old_dir "$S4/bk/demo-e000004" 4
mk_old_dir "$S4/bk/demo-e000005" 3
mk_old_dir "$S4/bk/demo-e000006" 2
mk_old_dir "$S4/bk/demo-e000007" 1
mk_old_dir "$S4/bk/demo-cloudflare" 90   # old + protected -> survives (non-dry)
mk_old_dir "$S4/bk/demo-9e484fc" 91
mk_old_dir "$S4/bk/demo-3d12005" 92
printf 'lock\n' > "$S4/bk/demo-3d12005.lock"
mk_old_dir "$S4/bk/credential-anchors" 90
mk_old_dir "$S4/rel/rel-new000001" 1
mk_old_dir "$S4/rel/rel-new000002" 2
mk_old_dir "$S4/rel/rel-old000003" 60
run_housekeeping "$S4" 0

assert_exists "$S4/bk/demo-e000002" "s4: young (<30d) base beyond newest 5 is kept"
assert_not_exists "$S4/bk/demo-e000001" "s4: old (>30d) base beyond newest 5 is removed"
for i in 3 4 5 6 7; do
  printf -v base 'demo-e00000%d' "$i"
  assert_exists "$S4/bk/$base" "s4: $base kept (newest 5)"
done
assert_exists "$S4/bk/demo-cloudflare" "s4: old protected demo-cloudflare survives (non-dry)"
assert_exists "$S4/bk/demo-9e484fc" "s4: old protected demo-9e484fc survives (non-dry)"
assert_exists "$S4/bk/demo-3d12005" "s4: old protected demo-3d12005 survives (non-dry)"
assert_exists "$S4/bk/demo-3d12005.lock" "s4: demo-3d12005.lock survives"
assert_exists "$S4/bk/credential-anchors" "s4: credential-anchors untouched"
assert_not_exists "$S4/rel/rel-old000003" "s4/rel: old rel beyond newest 2 + current removed"
assert_exists "$S4/rel/rel-new000001" "s4/rel: newest rel kept"
assert_exists "$S4/rel/rel-new000002" "s4/rel: 2nd newest rel kept"
assert_exists "$S4/rel/rel-current000" "s4/rel: current target kept"

# --- Scenario 5: empty BK runs cleanly ---------------------------------------
S5="$TMP/s5"; make_tree "$S5"
run_housekeeping "$S5" 0   # helper records FAIL if exit is non-zero
assert_exists "$S5/bk" "s5: empty BK still exists after run"
assert_contains "$S5/output.log" 'OK disk=' "s5: empty BK runs cleanly to completion"

echo "---"
echo "passed=$PASS failed=$FAIL"
if (( FAIL > 0 )); then exit 1; fi
echo "ALL PASS"
