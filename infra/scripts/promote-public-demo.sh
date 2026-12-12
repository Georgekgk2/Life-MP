#!/usr/bin/env bash
# Only the hash-bound merged-main runner may invoke this payload.
set -Eeuo pipefail
set +x
umask 077

OPERATION=${1:?operation required}
CANDIDATE_BASE64=${2:?approved Compose required}
DIR=/opt/life-mp/current/deploy
STATE=/var/backups/life-mp/demo-3d12005
PREVIOUS_STATE=/var/backups/life-mp/demo-9e484fc
COMMERCE='ghcr.io/georgekgk2/life-commerce@sha256:222540dbbed90bb93b71130b2dbe58b941f538b2dcd830c8e500b676468e3d36'
STOREFRONT='ghcr.io/georgekgk2/life-storefront@sha256:720be0ed28254f75b9fcc241405c6516e6677b0cbbfc3d48d27216a03727edab'
case "$OPERATION" in discovery|promote|verify|rollback) ;; *) exit 2 ;; esac
if [[ "$OPERATION" == promote ]]; then exec 8<&0; fi
exec </dev/null
unset OPENAI_API_KEY OPENROUTER_API_KEY GEMINI_API_KEY GEMINI_FALLBACK_API_KEY OPENAI_ASSISTANT_ENABLED OPENAI_MODERATION_SHADOW_ENABLED OPENAI_DAILY_TOKEN_LIMIT AI_DRAFT_PROVIDER OPENAI_DRAFT_REASONING

test "$(uname -m)" = x86_64
cd "$DIR"
test -r .env.production
if [[ -e .env.openai || -L .env.openai ]]; then test -f .env.openai && test ! -L .env.openai; fi
if [[ -e .env.routing || -L .env.routing ]]; then test -f .env.routing && test ! -L .env.routing; fi
test -f docker-compose.prod.yml
test ! -L docker-compose.prod.yml
test -S /var/run/docker.sock
# The SSH host, not an inherited Docker context or TCP endpoint, owns this stack.
unset DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
export DOCKER_HOST=unix:///var/run/docker.sock
for tool in docker jq curl sha256sum base64 flock; do command -v "$tool" >/dev/null; done

# Read-only operations do not create files or acquire a host mutation lock.
compose() {
  local env_files=(--env-file "$DIR/.env.production")
  if [[ -e "$DIR/.env.openai" || -L "$DIR/.env.openai" ]]; then
    test -f "$DIR/.env.openai" && test ! -L "$DIR/.env.openai" || return 1
    test "$(stat -c '%a' "$DIR/.env.openai")" = 600 || return 1
    test -f "$PREVIOUS_STATE/openai-env.sha256" || return 1
    sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null || return 1
    env_files+=(--env-file "$DIR/.env.openai")
  fi
  if [[ -e "$DIR/.env.routing" || -L "$DIR/.env.routing" ]]; then
    test -f "$DIR/.env.routing" && test ! -L "$DIR/.env.routing" || return 1
    test "$(stat -c '%a' "$DIR/.env.routing")" = 600 || return 1
    test -f "$STATE/routing-env.sha256" || return 1
    sha256sum -c "$STATE/routing-env.sha256" >/dev/null || return 1
    env_files+=(--env-file "$DIR/.env.routing")
  fi
  docker compose -p life-mp --project-directory "$DIR" \
    "${env_files[@]}" -f "$1" "${@:2}"
}
assert_resolved_provider_keys() {
  local primary_hash fallback_hash
  primary_hash=$(compose "$CANDIDATE" config --format json | jq -jer '.services.commerce.environment.OPENROUTER_API_KEY' | sha256sum | awk '{print $1}')
  fallback_hash=$(compose "$CANDIDATE" config --format json | jq -jer '.services.commerce.environment.GEMINI_FALLBACK_API_KEY' | sha256sum | awk '{print $1}')
  test "$primary_hash" = "$EXPECTED_OPENROUTER_API_HASH"
  test "$fallback_hash" = "$EXPECTED_GEMINI_FALLBACK_HASH"
}
validate_host() {
  compose "$DIR/docker-compose.prod.yml" config --quiet
  compose "$DIR/docker-compose.prod.yml" config --format json |
    jq -e '.services.storefront.environment.LIFE_RUNTIME_ENV=="public-demo" and
      .services.storefront.environment.CATALOG_SOURCE=="fixtures" and
      .services.storefront.environment.ALLOW_PUBLIC_DEMO_CATALOG=="true" and
      .services.storefront.environment.ALLOW_SYNTHETIC_CATALOG=="false"' >/dev/null
  local name memory cpus pids limit present
  for name in commerce storefront postgres redis; do
    if [[ "$OPERATION" == rollback && ( "$name" == commerce || "$name" == storefront ) ]]; then
      present=$(docker ps -a --filter "name=^/life-mp-$name$" --format '{{.Names}}')
      # Compose recreation can remove an app before failing to create its replacement.
      if [[ -z "$present" ]]; then continue; fi
      test "$present" = "life-mp-$name"
    fi
    test "$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "life-mp-$name")" = life-mp
    test "$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "life-mp-$name")" = "$DIR"
    test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "life-mp-$name")" = life-mp-net
    test "$(docker inspect --format '{{.HostConfig.Privileged}}' "life-mp-$name")" = false
    memory=$(docker inspect --format '{{.HostConfig.Memory}}' "life-mp-$name")
    cpus=$(docker inspect --format '{{.HostConfig.NanoCpus}}' "life-mp-$name")
    pids=$(docker inspect --format '{{.HostConfig.PidsLimit}}' "life-mp-$name")
    case "$name" in commerce) limit=805306368 ;; storefront|postgres) limit=536870912 ;; redis) limit=201326592 ;; esac
    [[ "$memory" =~ ^[0-9]+$ && "$cpus" =~ ^[0-9]+$ && "$pids" =~ ^[0-9]+$ ]]
    (( memory > 0 && memory <= limit && cpus > 0 && cpus <= 1000000000 && pids > 0 && pids <= 150 ))
  done
  test -z "$(docker port life-mp-postgres)"
  test -z "$(docker port life-mp-redis)"
}
health() {
  local c s path
  c=$(docker port life-mp-commerce 9000/tcp)
  s=$(docker port life-mp-storefront 3000/tcp)
  [[ "$c" =~ ^127\.0\.0\.1:[0-9]+$ && "$s" =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1
  curl -fsS --max-time 15 "http://$c/health" >/dev/null || return 1
  for path in / /catalog /checkout; do
    curl -fsS --max-time 15 "http://$s$path" >/dev/null || return 1
  done
  for path in / /catalog /checkout /api/health; do
    curl -fsS --max-time 20 "https://life-mp.pp.ua$path" >/dev/null || return 1
  done
}
refs() {
  docker inspect --format '{{.Config.Image}}' life-mp-commerce
  docker inspect --format '{{.Config.Image}}' life-mp-storefront
}
assert_service_runtime() {
  local service=$1 image=$2
  test "$(docker inspect --format '{{.Config.Image}}' "life-mp-$service")" = "$image" || return 1
  test "$(docker inspect --format '{{.Image}}' "life-mp-$service")" = \
    "$(docker image inspect --format '{{.Id}}' "$image")" || return 1
}
assert_runtime() {
  assert_service_runtime commerce "$1" || return 1
  assert_service_runtime storefront "$2" || return 1
}
verify_ai_runtime() {
  docker exec life-mp-commerce node -e 'const c=require("node:crypto");const e=process.env;const h=v=>c.createHash("sha256").update(v||"").digest("hex");const ok=Boolean(e.OPENAI_API_KEY)&&Boolean(e.OPENROUTER_API_KEY)&&Boolean(e.GEMINI_FALLBACK_API_KEY)&&!e.GEMINI_API_KEY&&e.OPENAI_ASSISTANT_ENABLED==="true"&&e.OPENAI_MODERATION_SHADOW_ENABLED==="false"&&e.OPENAI_DAILY_TOKEN_LIMIT==="800000"&&e.AI_DRAFT_PROVIDER==="openai"&&e.OPENAI_DRAFT_REASONING==="medium"&&(!process.argv[1]||(h(e.OPENROUTER_API_KEY)===process.argv[1]&&h(e.GEMINI_FALLBACK_API_KEY)===process.argv[2]));process.exit(ok?0:1)' "${1:-}" "${2:-}"
  local columns
  columns=$(docker exec -i life-mp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='openai_daily_usage' AND column_name IN ('day_utc','used_tokens','reserved_tokens')")
  test "$columns" = 3
}
runtime_ref() {
  local service=$1 present
  present=$(docker ps -a --filter "name=^/life-mp-$service$" --format '{{.Names}}') || return 1
  if [[ -n "$present" ]]; then
    test "$present" = "life-mp-$service" || return 1
    docker inspect --format '{{.Config.Image}}' "life-mp-$service"
  fi
}
start_apps() {
  compose "$DIR/docker-compose.prod.yml" up -d --no-deps --no-build --pull never \
    --wait --wait-timeout 180 commerce || return 1
  compose "$DIR/docker-compose.prod.yml" up -d --no-deps --no-build --pull never \
    --wait --wait-timeout 180 storefront || return 1
}

validate_host
case "$OPERATION" in
  discovery)
    docker compose version
    docker ps --filter label=com.docker.compose.project=life-mp --format '{{.Names}}\t{{.Image}}\t{{.Status}}'
    free -h
    df -h "$DIR" /var/backups/life-mp
    refs
    health
    echo 'Discovery passed; host identity still relies on the independently trusted SSH host key.'
    exit 0
    ;;
  verify)
    assert_runtime "$COMMERCE" "$STOREFRONT"
    verify_ai_runtime
    health
    refs
    echo 'HTTP, image, GPT-5.4 primary routing, Gemini fallback, and quota table verified.'
    exit 0
    ;;
esac

# Serialize mutations across terminals without touching other projects.
test -w /var/backups/life-mp
exec 9>/var/backups/life-mp/demo-3d12005.lock
flock -n 9
# Preserve only candidate YAML and sanitized comparison evidence.
# mktemp creates a unique mode-0700 sibling directory for every invocation.
PREFLIGHT=$(mktemp -d "/var/backups/life-mp/demo-3d12005.preflight.XXXXXX")
CANDIDATE="$PREFLIGHT/candidate.yml"
AUTH_CONFIG=
MUTATED=0
ROUTING_STAGED_ACTIVE=0
OLD_C=
OLD_S=

atomic_compose() {
  local staged
  staged=$(mktemp "$DIR/.compose.next.XXXXXX") || return 1
  if ! cp "$1" "$staged" || ! chmod 600 "$staged"; then
    mv "$staged" "$STATE/compose-stage-failed.$(date +%s%N)" || return 1
    return 1
  fi
  if ! mv -f "$staged" "$DIR/docker-compose.prod.yml"; then
    mv "$staged" "$STATE/compose-stage-failed.$(date +%s%N)" || return 1
    return 1
  fi
}
rollback_apps() {
  test -f "$DIR/.env.openai" && test ! -L "$DIR/.env.openai" || return 1
  test "$(stat -c '%a' "$DIR/.env.openai")" = 600 || return 1
  sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null || return 1
  if [[ -e "$DIR/.env.routing" || -L "$DIR/.env.routing" ]]; then
    test -f "$DIR/.env.routing" && test ! -L "$DIR/.env.routing" || return 1
    sha256sum -c "$STATE/routing-env.sha256" >/dev/null || return 1
    mv -n "$DIR/.env.routing" "$STATE/routing.env.rolled-back" || return 1
    test ! -e "$DIR/.env.routing" || return 1
  fi
  atomic_compose "$STATE/compose.before.yml" || return 1
  start_apps || return 1
  assert_runtime "$OLD_C" "$OLD_S" || return 1
  health || return 1
  sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null || return 1
  touch "$STATE/ROLLBACK_COMPLETE" || return 1
}
archive_pre_cutover_routing_env() {
  local expected_hash expected_path actual_hash archive
  test "$ROUTING_STAGED_ACTIVE" = 1 || return 0
  test -d "$STATE" && test ! -L "$STATE" || return 1
  test ! -e "$STATE/CUTOVER_STARTED" && test ! -e "$STATE/PROMOTION_COMPLETE" || return 1
  test -f "$STATE/routing-env.sha256" && test ! -L "$STATE/routing-env.sha256" || return 1
  read -r expected_hash expected_path < "$STATE/routing-env.sha256" || return 1
  [[ "$expected_hash" =~ ^[a-f0-9]{64}$ ]] || return 1
  test "$expected_path" = "$DIR/.env.routing" || return 1
  test -f "$DIR/.env.routing" && test ! -L "$DIR/.env.routing" || return 1
  test "$(stat -c '%a' "$DIR/.env.routing")" = 600 || return 1
  sha256sum -c "$STATE/routing-env.sha256" >/dev/null || return 1
  archive="$STATE/routing.env.pre-cutover-failed"
  test ! -e "$archive" && test ! -L "$archive" || return 1
  mv -n "$DIR/.env.routing" "$archive" || return 1
  test ! -e "$DIR/.env.routing" && test -f "$archive" && test ! -L "$archive" || return 1
  test "$(stat -c '%a' "$archive")" = 600 || return 1
  actual_hash=$(sha256sum "$archive" | awk '{print $1}')
  test "$actual_hash" = "$expected_hash" || return 1
  ROUTING_STAGED_ACTIVE=0
}
finish() {
  local rc=$?
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  # Rollback uses already-local images. Delete temporary registry credentials first.
  if [[ -n "$AUTH_CONFIG" ]]; then
    DOCKER_CONFIG="$AUTH_CONFIG" docker logout ghcr.io >/dev/null 2>&1
    rm -rf -- "$AUTH_CONFIG"
    unset DOCKER_CONFIG
  fi
  if (( rc != 0 && MUTATED == 0 && ROUTING_STAGED_ACTIVE == 1 )); then
    if archive_pre_cutover_routing_env; then
      echo 'Pre-cutover promotion stopped; staged routing keys archived for same-key resume.' >&2
    else
      echo 'STOP: staged routing keys could not be safely archived. Do not run Compose.' >&2
    fi
  fi
  if (( rc != 0 && MUTATED == 1 )); then
    if rollback_apps; then
      echo 'Promotion failed; captured prior images restored.' >&2
    else
      echo 'STOP: rollback verification failed. No DB restore/prune is permitted.' >&2
    fi
  fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

printf '%s' "$CANDIDATE_BASE64" | base64 --decode > "$CANDIDATE"
chmod 600 "$CANDIDATE"
compose "$CANDIDATE" config --quiet
# Persist only image references and hashes of normalized configuration.
# Rendered config containing secrets flows through jq and sha256sum only.
ACTIVE_IMAGES=$(compose "$DIR/docker-compose.prod.yml" config --format json |
  jq -ce '{services:{commerce:{image:.services.commerce.image},storefront:{image:.services.storefront.image}}}')
CANDIDATE_IMAGES=$(compose "$CANDIDATE" config --format json |
  jq -ce '{services:{commerce:{image:.services.commerce.image},storefront:{image:.services.storefront.image}}}')
jq -e --arg c "$COMMERCE" --arg s "$STOREFRONT" \
  '.services.commerce.image==$c and .services.storefront.image==$s' <<< "$CANDIDATE_IMAGES" >/dev/null
ACTIVE_HASH=$(compose "$DIR/docker-compose.prod.yml" config --format json |
  jq -S 'del(.services.commerce.image,.services.storefront.image,.services.commerce.environment.STOREFRONT_PUBLIC_URL,.services.commerce.environment.R2_ACCOUNT_ID,.services.commerce.environment.R2_ACCESS_KEY_ID,.services.commerce.environment.R2_SECRET_ACCESS_KEY,.services.commerce.environment.R2_BUCKET_NAME,.services.commerce.environment.R2_ENDPOINT,.services.commerce.environment.RESEND_API_KEY,.services.commerce.environment.ARTISAN_EMAIL_FROM,.services.commerce.environment.STAFF_NOTIFY_EMAIL,.services.commerce.environment.GEMINI_API_KEY,.services.commerce.environment.GEMINI_MODEL,.services.commerce.environment.GEMINI_MODERATION_MODEL,.services.commerce.environment.GEMINI_FALLBACK_API_KEY,.services.commerce.environment.GEMINI_FALLBACK_MODEL,.services.commerce.environment.OPENROUTER_API_KEY,.services.commerce.environment.OPENAI_API_KEY,.services.commerce.environment.OPENAI_ASSISTANT_ENABLED,.services.commerce.environment.OPENAI_DAILY_TOKEN_LIMIT,.services.commerce.environment.AI_DRAFT_PROVIDER,.services.commerce.environment.OPENAI_DRAFT_REASONING,.services.commerce.environment.OPENAI_MODERATION_SHADOW_ENABLED,.services.commerce.environment.AUTO_APPROVE_LISTINGS,.services.storefront.environment.TEAM_PORTAL_ENABLED,.services.commerce.environment.SHOWCASE_ENABLED,.services.storefront.environment.SHOWCASE_ENABLED)' | sha256sum | awk '{print $1}')
CANDIDATE_HASH=$(compose "$CANDIDATE" config --format json |
  jq -S 'del(.services.commerce.image,.services.storefront.image,.services.commerce.environment.STOREFRONT_PUBLIC_URL,.services.commerce.environment.R2_ACCOUNT_ID,.services.commerce.environment.R2_ACCESS_KEY_ID,.services.commerce.environment.R2_SECRET_ACCESS_KEY,.services.commerce.environment.R2_BUCKET_NAME,.services.commerce.environment.R2_ENDPOINT,.services.commerce.environment.RESEND_API_KEY,.services.commerce.environment.ARTISAN_EMAIL_FROM,.services.commerce.environment.STAFF_NOTIFY_EMAIL,.services.commerce.environment.GEMINI_API_KEY,.services.commerce.environment.GEMINI_MODEL,.services.commerce.environment.GEMINI_MODERATION_MODEL,.services.commerce.environment.GEMINI_FALLBACK_API_KEY,.services.commerce.environment.GEMINI_FALLBACK_MODEL,.services.commerce.environment.OPENROUTER_API_KEY,.services.commerce.environment.OPENAI_API_KEY,.services.commerce.environment.OPENAI_ASSISTANT_ENABLED,.services.commerce.environment.OPENAI_DAILY_TOKEN_LIMIT,.services.commerce.environment.AI_DRAFT_PROVIDER,.services.commerce.environment.OPENAI_DRAFT_REASONING,.services.commerce.environment.OPENAI_MODERATION_SHADOW_ENABLED,.services.commerce.environment.AUTO_APPROVE_LISTINGS,.services.storefront.environment.TEAM_PORTAL_ENABLED,.services.commerce.environment.SHOWCASE_ENABLED,.services.storefront.environment.SHOWCASE_ENABLED)' | sha256sum | awk '{print $1}')
printf '%s\n' "$ACTIVE_IMAGES" > "$PREFLIGHT/active.images.json"
printf '%s\n' "$CANDIDATE_IMAGES" > "$PREFLIGHT/candidate.images.json"
printf '%s\n' "$ACTIVE_HASH" > "$PREFLIGHT/active.normalized.sha256"
printf '%s\n' "$CANDIDATE_HASH" > "$PREFLIGHT/candidate.normalized.sha256"
[[ "$ACTIVE_HASH" == "$CANDIDATE_HASH" ]]
(cd "$PREFLIGHT" && sha256sum candidate.yml active.images.json candidate.images.json active.normalized.sha256 candidate.normalized.sha256 > SHA256SUMS)
if [[ "$OPERATION" == rollback ]]; then
  test -d "$STATE"
  test ! -L "$STATE"
  test -f "$STATE/BACKUP_COMPLETE"
  test ! -e "$STATE/ROLLBACK_COMPLETE"
  (cd "$STATE" && sha256sum -c CHECKSUMS.sha256 >/dev/null)
  sha256sum -c "$STATE/environment.sha256" >/dev/null
  mapfile -t OLD < "$STATE/runtime.before.txt"
  test "${#OLD[@]}" = 2
  OLD_C=${OLD[0]}
  OLD_S=${OLD[1]}
  [[ "$OLD_C" =~ ^ghcr\.io/georgekgk2/life-commerce@sha256:[a-f0-9]{64}$ ]]
  [[ "$OLD_S" =~ ^ghcr\.io/georgekgk2/life-storefront@sha256:[a-f0-9]{64}$ ]]
  # Permit recovery from a partial failed cutover, but never undo a later release.
  CURRENT_C=$(runtime_ref commerce)
  CURRENT_S=$(runtime_ref storefront)
  [[ -z "$CURRENT_C" || "$CURRENT_C" == "$COMMERCE" || "$CURRENT_C" == "$OLD_C" ]]
  [[ -z "$CURRENT_S" || "$CURRENT_S" == "$STOREFRONT" || "$CURRENT_S" == "$OLD_S" ]]
  if [[ -n "$CURRENT_C" ]]; then assert_service_runtime commerce "$CURRENT_C"; fi
  if [[ -n "$CURRENT_S" ]]; then assert_service_runtime storefront "$CURRENT_S"; fi
  docker image inspect "$OLD_C" "$OLD_S" >/dev/null
  rollback_apps
  echo 'Rollback passed; no database restore performed.'
  exit 0
fi

check_pre_cutover_resume() {
  RESUMING=0
  if [[ -e "$STATE" || -L "$STATE" ]]; then
    test -d "$STATE"
    test ! -L "$STATE"
    test -f "$STATE/BACKUP_COMPLETE"
    test ! -e "$STATE/CUTOVER_STARTED"
    test ! -e "$STATE/PROMOTION_COMPLETE"
    test ! -e "$STATE/ROLLBACK_COMPLETE"
    (cd "$STATE" && sha256sum -c CHECKSUMS.sha256 >/dev/null)
    sha256sum -c "$STATE/environment.sha256" >/dev/null
    cmp -s "$DIR/docker-compose.prod.yml" "$STATE/compose.before.yml"
    mapfile -t CAPTURED < "$STATE/runtime.before.txt"
    test "${#CAPTURED[@]}" = 2
    test "${CAPTURED[0]}" = "$OLD_C"
    test "${CAPTURED[1]}" = "$OLD_S"
    RESUMING=1
  fi
}

# One actual cutover. An authentication abort may resume only its untouched capture.
health
OLD_C=$(docker inspect --format '{{.Config.Image}}' life-mp-commerce)
OLD_S=$(docker inspect --format '{{.Config.Image}}' life-mp-storefront)
[[ "$OLD_C" =~ ^ghcr\.io/georgekgk2/life-commerce@sha256:[a-f0-9]{64}$ ]]
[[ "$OLD_S" =~ ^ghcr\.io/georgekgk2/life-storefront@sha256:[a-f0-9]{64}$ ]]
assert_runtime "$OLD_C" "$OLD_S"
jq -e --arg c "$OLD_C" --arg s "$OLD_S" \
  '.services.commerce.image==$c and .services.storefront.image==$s' "$PREFLIGHT/active.images.json" >/dev/null
check_pre_cutover_resume

# Interactive operator credentials live only in a temporary Docker config.
# Headless use keeps the existing credential helper; never searches for tokens.
if [[ -t 0 && -t 1 ]]; then
  AUTH_CONFIG=$(mktemp -d)
  export DOCKER_CONFIG="$AUTH_CONFIG"
  read -r -s -p 'GHCR classic PAT (read:packages): ' TOKEN </dev/tty
  printf '\n' >&2
  printf '%s' "$TOKEN" | docker login ghcr.io -u Georgekgk2 --password-stdin
  unset TOKEN
fi

if (( RESUMING == 0 )); then
  test -f "$DIR/.env.openai" && test ! -L "$DIR/.env.openai"
  test "$(stat -c '%a' "$DIR/.env.openai")" = 600
  test ! -e "$DIR/.env.routing" && test ! -L "$DIR/.env.routing"
  test -f "$PREVIOUS_STATE/openai-env.sha256"
  sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null
  mkdir -m 700 "$STATE"
  cp docker-compose.prod.yml "$STATE/compose.before.yml"
  printf '%s\n%s\n' "$OLD_C" "$OLD_S" > "$STATE/runtime.before.txt"
  sha256sum "$DIR/.env.production" > "$STATE/environment.sha256"
  DB_USER=$(docker exec life-mp-postgres printenv POSTGRES_USER)
  DB_NAME=$(docker exec life-mp-postgres printenv POSTGRES_DB)
  test -n "$DB_USER"
  test -n "$DB_NAME"
  docker exec life-mp-postgres pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$STATE/database.dump"
  test -s "$STATE/database.dump"
  docker exec -i life-mp-postgres pg_restore -l < "$STATE/database.dump" >/dev/null
  (cd "$STATE" && sha256sum compose.before.yml runtime.before.txt environment.sha256 database.dump > CHECKSUMS.sha256 && sha256sum -c CHECKSUMS.sha256 >/dev/null)
  touch "$STATE/BACKUP_COMPLETE"
else
  echo 'Continuing the captured pre-cutover attempt; existing backup evidence retained.'
fi

# Read exactly two raw routing key lines from fd 8. Keys are never logged.
# The prior .env.openai remains byte-for-byte unchanged and hash-verified.
ROUTING_KEYS=$(python3 -I -B -c 'import re,sys; b=sys.stdin.buffer.read(1026); m=re.fullmatch(rb"([A-Za-z0-9._-]{20,512})\n([A-Za-z0-9._-]{20,512})(?:\n)?",b); ok=bool(m and m.group(1)!=m.group(2)); sys.stdout.write(m.group(1).decode()+"\n"+m.group(2).decode() if ok else ""); sys.exit(0 if ok else 2)' <&8) || { exec 8<&-; echo 'Invalid or duplicate routing credentials.' >&2; exit 2; }
exec 8<&-
{ IFS= read -r OPENROUTER_KEY; IFS= read -r GEMINI_FALLBACK_KEY; } <<< "$ROUTING_KEYS"
unset ROUTING_KEYS
test -n "$OPENROUTER_KEY" && test -n "$GEMINI_FALLBACK_KEY"
test "$OPENROUTER_KEY" != "$GEMINI_FALLBACK_KEY"
EXPECTED_OPENROUTER_API_HASH=$(printf '%s' "$OPENROUTER_KEY" | sha256sum | awk '{print $1}')
EXPECTED_GEMINI_FALLBACK_HASH=$(printf '%s' "$GEMINI_FALLBACK_KEY" | sha256sum | awk '{print $1}')
test -f "$DIR/.env.openai" && test ! -L "$DIR/.env.openai"
test "$(stat -c '%a' "$DIR/.env.openai")" = 600
sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null
ROUTING_ENV_TEXT=$(printf 'OPENROUTER_API_KEY=%s\nGEMINI_API_KEY=\nGEMINI_FALLBACK_API_KEY=%s\nOPENAI_ASSISTANT_ENABLED=true\nOPENAI_MODERATION_SHADOW_ENABLED=false\nOPENAI_DAILY_TOKEN_LIMIT=800000\nAI_DRAFT_PROVIDER=openai\nOPENAI_DRAFT_REASONING=medium\n' "$OPENROUTER_KEY" "$GEMINI_FALLBACK_KEY")
EXPECTED_ROUTING_HASH=$(printf '%s' "$ROUTING_ENV_TEXT" | sha256sum | awk '{print $1}')
EXPECTED_ROUTING_RECORD="$EXPECTED_ROUTING_HASH  $DIR/.env.routing"
restore_pre_cutover_routing_env() {
  local archive="$STATE/routing.env.pre-cutover-failed" archived_hash
  if [[ -e "$archive" || -L "$archive" ]]; then
    test "$RESUMING" = 1
    test -f "$archive" && test ! -L "$archive"
    test "$(stat -c '%a' "$archive")" = 600
    test -f "$STATE/routing-env.sha256" && test ! -L "$STATE/routing-env.sha256"
    test "$(cat "$STATE/routing-env.sha256")" = "$EXPECTED_ROUTING_RECORD"
    archived_hash=$(sha256sum "$archive" | awk '{print $1}')
    test "$archived_hash" = "$EXPECTED_ROUTING_HASH"
    test ! -e "$DIR/.env.routing" && test ! -L "$DIR/.env.routing"
    mv -n "$archive" "$DIR/.env.routing"
    test ! -e "$archive" && test -f "$DIR/.env.routing" && test ! -L "$DIR/.env.routing"
    ROUTING_STAGED_ACTIVE=1
    test "$(stat -c '%a' "$DIR/.env.routing")" = 600
    sha256sum -c "$STATE/routing-env.sha256" >/dev/null
  fi
}
restore_pre_cutover_routing_env
if [[ -e "$DIR/.env.routing" || -L "$DIR/.env.routing" ]]; then
  test "$RESUMING" = 1
  test -f "$STATE/routing-env.sha256" && test ! -L "$STATE/routing-env.sha256"
  test "$(cat "$STATE/routing-env.sha256")" = "$EXPECTED_ROUTING_RECORD"
  sha256sum -c "$STATE/routing-env.sha256" >/dev/null
else
  ROUTING_STAGED=$(mktemp "$DIR/.env.routing.next.XXXXXX")
  chmod 600 "$ROUTING_STAGED"
  printf '%s' "$ROUTING_ENV_TEXT" > "$ROUTING_STAGED"
  chmod 600 "$ROUTING_STAGED"
  test "$(sha256sum "$ROUTING_STAGED" | awk '{print $1}')" = "$EXPECTED_ROUTING_HASH"
  printf '%s\n' "$EXPECTED_ROUTING_RECORD" > "$STATE/routing-env.sha256"
  chmod 600 "$STATE/routing-env.sha256"
  CHECKSUM_ENTRY=$(cd "$STATE" && sha256sum routing-env.sha256)
  CHECKSUM_MATCHES=$(grep -Fxc "$CHECKSUM_ENTRY" "$STATE/CHECKSUMS.sha256" || true)
  test "$CHECKSUM_MATCHES" -le 1
  if [[ "$CHECKSUM_MATCHES" == 0 ]]; then
    test "$(grep -Ec '  routing-env.sha256$' "$STATE/CHECKSUMS.sha256" || true)" = 0
    (cd "$STATE" && sha256sum routing-env.sha256 >> CHECKSUMS.sha256)
  fi
  (cd "$STATE" && sha256sum -c CHECKSUMS.sha256 >/dev/null)
  if ! mv -n "$ROUTING_STAGED" "$DIR/.env.routing" || test -e "$ROUTING_STAGED"; then
    mv -n "$ROUTING_STAGED" "$STATE/routing.env.conflict.$(date +%s%N)"
    echo 'Supplemental routing env file appeared concurrently; promotion stopped.' >&2
    exit 2
  fi
  ROUTING_STAGED_ACTIVE=1
  test -f "$DIR/.env.routing" && test ! -L "$DIR/.env.routing"
  test "$(stat -c '%a' "$DIR/.env.routing")" = 600
  sha256sum -c "$STATE/routing-env.sha256" >/dev/null
fi
unset OPENROUTER_KEY GEMINI_FALLBACK_KEY ROUTING_ENV_TEXT EXPECTED_ROUTING_HASH
sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null
sha256sum -c "$STATE/routing-env.sha256" >/dev/null
compose "$CANDIDATE" config --format json | jq -e \
  '.services.commerce.environment.OPENAI_ASSISTANT_ENABLED=="true" and
   .services.commerce.environment.OPENAI_MODERATION_SHADOW_ENABLED=="false" and
   .services.commerce.environment.OPENAI_DAILY_TOKEN_LIMIT=="800000" and
   .services.commerce.environment.AI_DRAFT_PROVIDER=="openai" and
   .services.commerce.environment.OPENAI_DRAFT_REASONING=="medium" and
   (.services.commerce.environment.OPENAI_API_KEY|length>0) and
   (.services.commerce.environment.OPENROUTER_API_KEY|length>0) and
   (.services.commerce.environment.GEMINI_API_KEY|length==0) and
   (.services.commerce.environment.GEMINI_FALLBACK_API_KEY|length>0)' >/dev/null
assert_resolved_provider_keys

docker pull "$COMMERCE"
docker pull "$STOREFRONT"
test "$(docker image inspect --format '{{.Architecture}}' "$COMMERCE")" = amd64
test "$(docker image inspect --format '{{.Architecture}}' "$STOREFRONT")" = amd64

# Stop if operator configuration changed during backup/pull.
cmp -s docker-compose.prod.yml "$STATE/compose.before.yml"
sha256sum -c "$STATE/environment.sha256" >/dev/null
sha256sum -c "$PREVIOUS_STATE/openai-env.sha256" >/dev/null
sha256sum -c "$STATE/routing-env.sha256" >/dev/null
test "$(stat -c '%a' "$DIR/.env.openai")" = 600
test "$(stat -c '%a' "$DIR/.env.routing")" = 600
compose "$CANDIDATE" config --format json | jq -e \
  '.services.commerce.environment.OPENAI_ASSISTANT_ENABLED=="true" and
   .services.commerce.environment.OPENAI_MODERATION_SHADOW_ENABLED=="false" and
   .services.commerce.environment.OPENAI_DAILY_TOKEN_LIMIT=="800000" and
   .services.commerce.environment.AI_DRAFT_PROVIDER=="openai" and
   .services.commerce.environment.OPENAI_DRAFT_REASONING=="medium" and
   (.services.commerce.environment.OPENAI_API_KEY|length>0) and
   (.services.commerce.environment.OPENROUTER_API_KEY|length>0) and
   (.services.commerce.environment.GEMINI_API_KEY|length==0) and
   (.services.commerce.environment.GEMINI_FALLBACK_API_KEY|length>0)' >/dev/null
assert_resolved_provider_keys
assert_runtime "$OLD_C" "$OLD_S"
# Irreversible attempt marker: no automatic/manual re-promotion after cutover begins.
touch "$STATE/CUTOVER_STARTED"
MUTATED=1
atomic_compose "$CANDIDATE"
start_apps
assert_runtime "$COMMERCE" "$STOREFRONT"
verify_ai_runtime "$EXPECTED_OPENROUTER_API_HASH" "$EXPECTED_GEMINI_FALLBACK_HASH"
health
touch "$STATE/PROMOTION_COMPLETE"
MUTATED=0
refs
echo 'Promotion passed; inspect /, /catalog and /checkout in the browser before customer communication.'
