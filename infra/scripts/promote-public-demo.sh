#!/usr/bin/env bash
# Only the hash-bound merged-main runner may invoke this payload.
set -Eeuo pipefail
set +x
umask 077

OPERATION=${1:?operation required}
CANDIDATE_BASE64=${2:?approved Compose required}
DIR=/opt/life-mp/current/deploy
STATE=/var/backups/life-mp/demo-0d7d229
# Credential checksum anchors live outside backup rotation and must never be
# deleted by housekeeping; rotating them away would break discovery/promote/verify/rollback.
CREDENTIAL_ANCHORS=/var/backups/life-mp/credential-anchors
COMMERCE=ghcr.io/georgekgk2/life-commerce@sha256:66636c71c6c1bfe82fcab92eef023359d504daa4d57d3015a089c20d5364c340
STOREFRONT=ghcr.io/georgekgk2/life-storefront@sha256:0a52074605e3d2720a9c4d3153695c30118eb3d392d8581687cc79aa9578545c
case "$OPERATION" in discovery|promote|verify|rollback) ;; *) exit 2 ;; esac
exec </dev/null
unset TOKENHARBOR_API_KEY OPENAI_API_KEY OPENROUTER_API_KEY GEMINI_API_KEY GEMINI_FALLBACK_API_KEY OPENAI_ASSISTANT_ENABLED OPENAI_MODERATION_SHADOW_ENABLED OPENAI_DAILY_TOKEN_LIMIT AI_DRAFT_PROVIDER OPENAI_DRAFT_REASONING IMAGE_MODERATION_ENABLED IMAGE_GENERATION_ENABLED IMAGE_GEN_DAILY_LIMIT IMAGE_GEN_VENDOR_DAILY_LIMIT CLOUDFLARE_AI_ACCOUNTS CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_AI_TOKEN CLOUDFLARE_AI_ACCOUNT_1_ID CLOUDFLARE_AI_ACCOUNT_1_TOKEN CLOUDFLARE_AI_ACCOUNT_2_ID CLOUDFLARE_AI_ACCOUNT_2_TOKEN CLOUDFLARE_AI_ACCOUNT_3_ID CLOUDFLARE_AI_ACCOUNT_3_TOKEN CLOUDFLARE_AI_ACCOUNT_4_ID CLOUDFLARE_AI_ACCOUNT_4_TOKEN INQUIRY_CHAT_ENABLED SERVICE_REVIEWS_ENABLED PUBLIC_AI_ASSISTANT_ENABLED

test "$(uname -m)" = x86_64
cd "$DIR"
test -r .env.production
if [[ -e .env.openai || -L .env.openai ]]; then test -f .env.openai && test ! -L .env.openai; fi
if [[ -e .env.routing || -L .env.routing ]]; then test -f .env.routing && test ! -L .env.routing; fi
if [[ -e .env.cloudflare || -L .env.cloudflare ]]; then test -f .env.cloudflare && test ! -L .env.cloudflare; fi
test -f docker-compose.prod.yml
test ! -L docker-compose.prod.yml
test -S /var/run/docker.sock
# The SSH host, not an inherited Docker context or TCP endpoint, owns this stack.
unset DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
export DOCKER_HOST=unix:///var/run/docker.sock
for tool in docker jq curl sha256sum base64 flock; do command -v "$tool" >/dev/null; done

# Read-only operations do not create files or acquire a host mutation lock.
verify_routing_env() {
  test -f "$DIR/.env.routing" && test ! -L "$DIR/.env.routing" || return 1
  test "$(stat -c '%a' "$DIR/.env.routing")" = 600 || return 1
  test -f "$CREDENTIAL_ANCHORS/routing-env.sha256" && test ! -L "$CREDENTIAL_ANCHORS/routing-env.sha256" || return 1
  sha256sum -c "$CREDENTIAL_ANCHORS/routing-env.sha256" >/dev/null || return 1
}
verify_openai_env() {
  test -f "$DIR/.env.openai" && test ! -L "$DIR/.env.openai" || return 1
  test "$(stat -c '%a' "$DIR/.env.openai")" = 600 || return 1
  test -f "$CREDENTIAL_ANCHORS/openai-env.sha256" && test ! -L "$CREDENTIAL_ANCHORS/openai-env.sha256" || return 1
  sha256sum -c "$CREDENTIAL_ANCHORS/openai-env.sha256" >/dev/null || return 1
}
verify_cloudflare_env() {
  test -f "$DIR/.env.cloudflare" && test ! -L "$DIR/.env.cloudflare" || return 1
  test "$(stat -c '%a' "$DIR/.env.cloudflare")" = 600 || return 1
  test -f "$CREDENTIAL_ANCHORS/cloudflare-env.sha256" && test ! -L "$CREDENTIAL_ANCHORS/cloudflare-env.sha256" || return 1
  sha256sum -c "$CREDENTIAL_ANCHORS/cloudflare-env.sha256" >/dev/null || return 1
}
verify_credentials() {
  verify_openai_env || return 1
  verify_routing_env || return 1
  verify_cloudflare_env || return 1
}
compose() {
  verify_credentials || return 1
  docker compose -p life-mp --project-directory "$DIR" \
    --env-file "$DIR/.env.production" \
    --env-file "$DIR/.env.openai" \
    --env-file "$DIR/.env.routing" \
    --env-file "$DIR/.env.cloudflare" \
    -f "$1" "${@:2}"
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
  docker exec life-mp-commerce node -e 'const c=require("node:crypto");const e=process.env;const h=v=>c.createHash("sha256").update(v||"").digest("hex");const ok=Boolean(e.TOKENHARBOR_API_KEY)&&Boolean(e.OPENAI_API_KEY)&&Boolean(e.OPENROUTER_API_KEY)&&Boolean(e.GEMINI_FALLBACK_API_KEY)&&!e.GEMINI_API_KEY&&e.OPENAI_ASSISTANT_ENABLED==="true"&&e.OPENAI_MODERATION_SHADOW_ENABLED==="false"&&e.OPENAI_DAILY_TOKEN_LIMIT==="800000"&&e.AI_DRAFT_PROVIDER==="openai"&&e.OPENAI_DRAFT_REASONING==="medium"&&e.IMAGE_MODERATION_ENABLED==="true"&&e.IMAGE_GENERATION_ENABLED==="true"&&e.IMAGE_GEN_DAILY_LIMIT==="200"&&e.IMAGE_GEN_VENDOR_DAILY_LIMIT==="30"&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_1_ID)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_1_TOKEN)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_2_ID)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_2_TOKEN)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_3_ID)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_3_TOKEN)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_4_ID)&&Boolean(e.CLOUDFLARE_AI_ACCOUNT_4_TOKEN)&&e.INQUIRY_CHAT_ENABLED==="true"&&e.SERVICE_REVIEWS_ENABLED==="true"&&e.PUBLIC_AI_ASSISTANT_ENABLED==="true"&&(!process.argv[1]||(h(e.OPENROUTER_API_KEY)===process.argv[1]&&h(e.GEMINI_FALLBACK_API_KEY)===process.argv[2]));process.exit(ok?0:1)' "${1:-}" "${2:-}"
  docker exec life-mp-storefront node -e 'const e=process.env;const ok=e.INQUIRY_CHAT_ENABLED==="true"&&e.SERVICE_REVIEWS_ENABLED==="true"&&e.PUBLIC_AI_ASSISTANT_ENABLED==="true";process.exit(ok?0:1)'
  local columns flux_tables
  columns=$(docker exec -i life-mp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='openai_daily_usage' AND column_name IN ('day_utc','used_tokens','reserved_tokens')")
  test "$columns" = 3 || return 1
  flux_tables=$(docker exec -i life-mp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<< "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('image_generation_daily_usage','image_generation_rr_cursor')")
  test "$flux_tables" = 2
}
runtime_ref() {
  local service=$1 present
  present=$(docker ps -a --filter "name=^/life-mp-$service$" --format '{{.Names}}') || return 1
  if [[ -n "$present" ]]; then
    test "$present" = "life-mp-$service" || return 1
    docker inspect --format '{{.Config.Image}}' "life-mp-$service"
  fi
}
psql_scalar() {
  docker exec -i life-mp-postgres sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At'
}
schema_column() {
  psql_scalar <<< "SELECT data_type||':'||is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='catalog_listing' AND column_name='approved_snapshot'"
}
inquiry_privacy_columns() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='listing_inquiry' AND column_name IN ('archived_at','retention_anonymized_at')"
}
application_privacy_columns() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='artisan_application' AND column_name IN ('privacy_deletion_requested_at','privacy_anonymized_at')"
}
privacy_schema_types_valid() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND data_type='timestamp with time zone' AND is_nullable='YES' AND ((table_name='listing_inquiry' AND column_name IN ('archived_at','retention_anonymized_at')) OR (table_name='artisan_application' AND column_name IN ('privacy_deletion_requested_at','privacy_anonymized_at')))"
}
privacy_retention_index() {
  psql_scalar <<< "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='listing_inquiry' AND indexname='IDX_listing_inquiry_archived_retention'"
}
# BEGIN PURE privacy_retention_index_valid
privacy_retention_index_valid() {
  psql_scalar <<< "SELECT count(*) FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid JOIN pg_class tbl ON tbl.oid=i.indrelid JOIN pg_namespace ns ON ns.oid=tbl.relnamespace WHERE ns.nspname='public' AND tbl.relname='listing_inquiry' AND idx.relname='IDX_listing_inquiry_archived_retention' AND i.indisvalid AND i.indisready AND i.indnkeyatts=1 AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='archived_at' AND pg_get_expr(i.indpred,i.indrelid)='((status = ''archived''::text) AND (deleted_at IS NULL))'"
}
# END PURE privacy_retention_index_valid
archived_inquiries_missing_archive_time() {
  psql_scalar <<< "SELECT count(*) FROM listing_inquiry WHERE status='archived' AND archived_at IS NULL"
}
# Bounded additive schema step; never a schema rollback.
# Declare the migrations this grant introduces as "Name|sha256" entries. The list MAY be empty
# (release without schema change). Preflight requires the pending set (candidate image minus
# mikro_orm_migrations) to equal this list exactly, in any order.
EXPECTED_MIGRATIONS=("Migration20261220100000|956220c4143fc81b2a1686416818d07d5c03722d8ffbe8be426cc91c6081253b")
MIGRATION_SOURCE=/app/apps/commerce/src/modules/marketplace/migrations
MIGRATION_RUNNER="life-mp-migrate-${STATE##*demo-}"
expected_names() {
  local entry
  for entry in ${EXPECTED_MIGRATIONS[@]+"${EXPECTED_MIGRATIONS[@]}"}; do printf '%s\n' "${entry%%|*}"; done
}
# BEGIN PURE migration_sets_match (extracted by packages/config/test; keep free of docker/psql/globals)
# $1 = expected names, $2 = pending names (newline separated, may be empty). Order-independent.
migration_sets_match() {
  local list line sorted unique
  for list in "$1" "$2"; do
    while IFS= read -r line || [[ -n "$line" ]]; do
      if [[ -z "$line" ]]; then continue; fi
      [[ "$line" =~ ^Migration[0-9]{14}$ ]] || return 1
    done <<< "$list"
    # Duplicates inside either list are rejected explicitly.
    sorted=$(printf '%s\n' "$list" | sed '/^$/d' | LC_ALL=C sort)
    unique=$(printf '%s\n' "$list" | sed '/^$/d' | LC_ALL=C sort -u)
    [[ "$sorted" == "$unique" ]] || return 1
  done
  [[ "$(printf '%s\n' "$1" | sed '/^$/d' | LC_ALL=C sort)" == "$(printf '%s\n' "$2" | sed '/^$/d' | LC_ALL=C sort)" ]] || return 1
}
# END PURE migration_sets_match
migration_recorded() {
  psql_scalar <<< "SELECT count(*) FROM mikro_orm_migrations WHERE name='$1'"
}
migration_journal_count() {
  psql_scalar <<< "SELECT count(*) FROM mikro_orm_migrations"
}
photo_schema_columns() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='vendor_profile' AND column_name IN ('photo_id','photo_storage_key','photo_mime_type','photo_width','photo_height','photo_size_bytes','photo_moderation_status','photo_moderation_advisory','photo_updated_at')"
}
inquiry_customer_column() {
  psql_scalar <<< "SELECT data_type||':'||is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='listing_inquiry' AND column_name='customer_id'"
}
synthetic_publishable_key_rows() {
  psql_scalar <<< "SELECT count(*) FROM api_key WHERE id='apk_synthetic_catalog' AND token='pk_synthetic_catalog' AND type='publishable' AND revoked_at IS NULL AND salt='' AND redacted='pk_syn***log'"
}
synthetic_publishable_key_sales_channel_links() {
  psql_scalar <<< "SELECT count(*) FROM publishable_api_key_sales_channel WHERE publishable_key_id='apk_synthetic_catalog'"
}
migration_counts() {
  psql_scalar <<< "SELECT (SELECT count(*) FROM mikro_orm_migrations)||' '||(SELECT count(*) FROM link_module_migrations)||' '||(SELECT count(*) FROM script_migrations)||' '||(SELECT count(*) FROM catalog_listing)"
}
candidate_image_file() {
  docker run --rm --pull never --network none --cap-drop ALL --security-opt no-new-privileges \
    --entrypoint "$1" "$COMMERCE" "${@:2}"
}
migration_preflight() {
  local listed applied name pending=()
  test -f "$STATE/BACKUP_COMPLETE" && test ! -L "$STATE/BACKUP_COMPLETE" || return 1
  test ! -e "$STATE/MIGRATION_STARTED" || return 1
  (cd "$STATE" && sha256sum -c CHECKSUMS.sha256 >/dev/null) || return 1
  docker exec -i life-mp-postgres pg_restore -l < "$STATE/database.dump" >/dev/null || return 1
  docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$COMMERCE" | grep -Fxq "$COMMERCE" || return 1
  local entry expected_sha
  for entry in ${EXPECTED_MIGRATIONS[@]+"${EXPECTED_MIGRATIONS[@]}"}; do
    name=${entry%%|*}; expected_sha=${entry#*|}
    [[ "$name" =~ ^Migration[0-9]{14}$ && "$expected_sha" =~ ^[a-f0-9]{64}$ ]] || return 1
    test "$(candidate_image_file sha256sum "$MIGRATION_SOURCE/$name.ts" | awk '{print $1}')" = "$expected_sha" || return 1
  done
  test "$(schema_column)" = 'jsonb:YES' || return 1
  test "$(migration_journal_count)" = 197 || return 1
  test "$(inquiry_privacy_columns)" = 0 || return 1
  test "$(application_privacy_columns)" = 0 || return 1
  test "$(privacy_retention_index)" = 0 || return 1
  test "$(migration_recorded Migration20261214180000)" = 1 || return 1
  listed=$(candidate_image_file ls -1 "$MIGRATION_SOURCE") || return 1
  applied=$(psql_scalar <<< "SELECT name FROM mikro_orm_migrations") || return 1
  while IFS= read -r name; do
    [[ "$name" =~ ^Migration[0-9]{14}\.ts$ ]] || return 1
    grep -Fxq "${name%.ts}" <<< "$applied" || pending+=("${name%.ts}")
  done <<< "$listed"
  migration_sets_match "$(expected_names)" "$(printf '%s\n' ${pending[@]+"${pending[@]}"})" || return 1
  test -z "$(docker ps -a --filter "name=^/$MIGRATION_RUNNER$" --format '{{.Names}}')" || return 1
}
run_bounded_migration() {
  # One-shot candidate container: no published ports, no dependent services, no links or scripts.
  # Never let Medusa revert on failure: its rollback option reverts the latest migration of every
  # module, even modules with nothing pending. Each migration is already transactional.
  compose "$CANDIDATE" run --rm --no-deps -T --name "$MIGRATION_RUNNER" commerce \
    node --import tsx node_modules/@medusajs/cli/cli.js db:migrate --skip-scripts --skip-links
}
apps_stopped() {
  local service
  for service in commerce storefront; do
    test "$(docker inspect --format '{{.State.Running}}' "life-mp-$service")" = false || return 1
  done
}
verify_migration_result() {
  local before after
  verify_schema || return 1
  read -r -a before < "$STATE/migration.before.txt" || return 1
  read -r -a after <<< "$(migration_counts)" || return 1
  test "${#before[@]}" = 4 && test "${#after[@]}" = 4 || return 1
  test "${before[0]}" = 197 || return 1
  test "${after[0]}" = 198 || return 1
  test "${after[1]}" = "${before[1]}" && test "${after[2]}" = "${before[2]}" || return 1
  # after[3] (catalog_listing rows) is evidence only.
  printf '%s\n' "${after[*]}" > "$STATE/migration.after.txt" || return 1
  test -z "$(docker ps -a --filter "name=^/$MIGRATION_RUNNER$" --format '{{.Names}}')" || return 1
  # The old pair must remain offline throughout the migration.
  assert_runtime "$OLD_C" "$OLD_S" || return 1
  apps_stopped || return 1
}
audit_index() {
  psql_scalar <<< "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='audit_event' AND indexname='IDX_audit_event_listing_id_action'"
}
flux_schema_columns() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='listing_media' AND column_name IN ('source','generation_model','moderation_status','moderation_categories','moderation_advisory','moderated_at')"
}
flux_tables_count() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('image_generation_daily_usage','image_generation_rr_cursor')"
}
release_88a8026_tables_count() {
  psql_scalar <<< "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('listing_inquiry','inquiry_message','listing_review','vendor_ai_insight_runs')"
}
verify_schema() {
  test "$(schema_column)" = 'jsonb:YES' || return 1
  test "$(migration_recorded Migration20261213090000)" = 1 || return 1
  test "$(migration_recorded Migration20261213200000)" = 1 || return 1
  audit_index | grep -Fq '(listing_id, action) WHERE (deleted_at IS NULL)' || return 1
  test "$(migration_recorded Migration20261214100000)" = 1 || return 1
  test "$(flux_schema_columns)" = 6 || return 1
  test "$(flux_tables_count)" = 2 || return 1
  test "$(migration_recorded Migration20261214140000)" = 1 || return 1
  test "$(migration_recorded Migration20261214160000)" = 1 || return 1
  test "$(migration_recorded Migration20261214180000)" = 1 || return 1
  test "$(release_88a8026_tables_count)" = 4 || return 1
  test "$(migration_recorded Migration20261214200000)" = 1 || return 1
  test "$(photo_schema_columns)" = 9 || return 1
  test "$(migration_recorded Migration20261215120000)" = 1 || return 1
  test "$(inquiry_customer_column)" = 'text:YES' || return 1
  test "$(migration_recorded Migration20261215130000)" = 1 || return 1
  test "$(migration_recorded Migration20261220100000)" = 1 || return 1
  test "$(migration_journal_count)" = 198 || return 1
  test "$(inquiry_privacy_columns)" = 2 || return 1
  test "$(application_privacy_columns)" = 2 || return 1
  test "$(privacy_schema_types_valid)" = 4 || return 1
  test "$(archived_inquiries_missing_archive_time)" = 0 || return 1
  test "$(privacy_retention_index_valid)" = 1 || return 1
  test "$(synthetic_publishable_key_rows)" = 1 || return 1
  test "$(synthetic_publishable_key_sales_channel_links)" = 0 || return 1
  local expected
  while IFS= read -r expected; do
    test -z "$expected" || test "$(migration_recorded "$expected")" = 1 || return 1
  done <<< "$(expected_names)"
}
# BEGIN PURE start_apps
start_apps() {
  compose "$DIR/docker-compose.prod.yml" stop --timeout 30 storefront || return 1
  compose "$DIR/docker-compose.prod.yml" up -d --no-deps --no-build --pull never \
    --wait --wait-timeout 180 commerce || return 1
  compose "$DIR/docker-compose.prod.yml" up -d --no-deps --no-build --pull never \
    --wait --wait-timeout 180 storefront || return 1
}
# END PURE start_apps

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
    verify_schema
    health
    refs
    echo 'HTTP, image, Nemotron 3.5 Super VL primary routing, Token Harbor/OpenAI/Gemini fallback, and quota table verified.'
    exit 0
    ;;
esac

# Serialize mutations across terminals without touching other projects.
test -w /var/backups/life-mp
# Keep the established lock pathname so old and new runners serialize together.
exec 9>/var/backups/life-mp/demo-3d12005.lock
flock -n 9
# Preserve only candidate YAML and sanitized comparison evidence.
# mktemp creates a unique mode-0700 sibling directory for every invocation.
PREFLIGHT=$(mktemp -d "$STATE.preflight.XXXXXX")
CANDIDATE="$PREFLIGHT/candidate.yml"
MUTATED=0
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
  verify_credentials || return 1
  atomic_compose "$STATE/compose.before.yml" || return 1
  start_apps || return 1
  assert_runtime "$OLD_C" "$OLD_S" || return 1
  health || return 1
  verify_credentials || return 1
  touch "$STATE/ROLLBACK_COMPLETE" || return 1
}
# BEGIN PURE stop_irreversible_cutover_apps
stop_irreversible_cutover_apps() {
  local stop_rc=0 verify_rc=0
  compose "$DIR/docker-compose.prod.yml" stop --timeout 30 storefront commerce || stop_rc=$?
  apps_stopped || verify_rc=$?
  if (( stop_rc != 0 )); then
    echo "STOP: bounded application stop command failed (exit $stop_rc)." >&2
  fi
  if (( verify_rc != 0 )); then
    echo "STOP: application stop verification failed (exit $verify_rc); commerce and storefront may not both be stopped." >&2
  fi
  (( stop_rc == 0 && verify_rc == 0 ))
}
# END PURE stop_irreversible_cutover_apps
# BEGIN PURE finish
finish() {
  local rc=$?
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  if (( rc != 0 && MUTATED == 1 )); then
    if [[ -e "$STATE/MIGRATION_STARTED" && -e "$STATE/CUTOVER_STARTED" ]]; then
      if stop_irreversible_cutover_apps; then
        echo 'Promotion failed after irreversible cutover; both application services were stopped. No old image restart or DB restore was attempted.' >&2
      else
        echo 'STOP: promotion failed after irreversible cutover; stop/verification failed. No old image restart or DB restore was attempted.' >&2
      fi
    elif [[ -e "$STATE/MIGRATION_STARTED" ]]; then
      echo 'STOP: migration started; applications remain stopped. Automatic app/Compose rollback withheld; this handler did not restore the database.' >&2
    elif rollback_apps; then
      echo 'Promotion failed; captured prior images restored.' >&2
    else
      echo 'STOP: rollback verification failed. No DB restore/prune is permitted.' >&2
    fi
  fi
  exit "$rc"
}
# END PURE finish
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
# This grant introduces exactly one commerce variable. Require a value before any mutation;
# it is the only environment entry excluded from the normalized comparison below.
compose "$CANDIDATE" config --format json |
  jq -e '(.services.commerce.environment.TOKENHARBOR_API_KEY // "") | length > 0' >/dev/null
ACTIVE_HASH=$(compose "$DIR/docker-compose.prod.yml" config --format json |
  jq -S 'del(.services.commerce.image,.services.storefront.image,.services.commerce.environment.TOKENHARBOR_API_KEY)' | sha256sum | awk '{print $1}')
CANDIDATE_HASH=$(compose "$CANDIDATE" config --format json |
  jq -S 'del(.services.commerce.image,.services.storefront.image,.services.commerce.environment.TOKENHARBOR_API_KEY)' | sha256sum | awk '{print $1}')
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
  if [[ -e "$STATE/MIGRATION_STARTED" ]]; then
    echo 'STOP: migration started; use separately reviewed database recovery and image rollback procedure.' >&2
    exit 1
  fi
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

if (( RESUMING == 0 )); then
  verify_credentials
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

# Preserve existing provider files exactly across the release.
verify_credentials
compose "$CANDIDATE" config --format json | jq -e \
  '.services.commerce.environment.OPENAI_ASSISTANT_ENABLED=="true" and
   .services.commerce.environment.OPENAI_MODERATION_SHADOW_ENABLED=="false" and
   .services.commerce.environment.OPENAI_DAILY_TOKEN_LIMIT=="800000" and
   .services.commerce.environment.AI_DRAFT_PROVIDER=="openai" and
   .services.commerce.environment.OPENAI_DRAFT_REASONING=="medium" and
   (.services.commerce.environment.OPENAI_API_KEY|length>0) and
   (.services.commerce.environment.OPENROUTER_API_KEY|length>0) and
   (.services.commerce.environment.GEMINI_API_KEY|length==0) and
   (.services.commerce.environment.GEMINI_FALLBACK_API_KEY|length>0) and
   .services.commerce.environment.IMAGE_MODERATION_ENABLED=="true" and
   .services.commerce.environment.IMAGE_GENERATION_ENABLED=="true" and
   .services.commerce.environment.IMAGE_GEN_DAILY_LIMIT=="200" and
   .services.commerce.environment.IMAGE_GEN_VENDOR_DAILY_LIMIT=="30" and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_1_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_1_TOKEN|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_2_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_2_TOKEN|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_3_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_3_TOKEN|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_4_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_4_TOKEN|length>0) and
   .services.commerce.environment.INQUIRY_CHAT_ENABLED=="true" and
   .services.commerce.environment.SERVICE_REVIEWS_ENABLED=="true" and
   .services.commerce.environment.PUBLIC_AI_ASSISTANT_ENABLED=="true" and
   .services.storefront.environment.INQUIRY_CHAT_ENABLED=="true" and
   .services.storefront.environment.SERVICE_REVIEWS_ENABLED=="true" and
   .services.storefront.environment.PUBLIC_AI_ASSISTANT_ENABLED=="true"' >/dev/null

docker pull "$COMMERCE"
docker pull "$STOREFRONT"
test "$(docker image inspect --format '{{.Architecture}}' "$COMMERCE")" = amd64
test "$(docker image inspect --format '{{.Architecture}}' "$STOREFRONT")" = amd64

# Stop if operator configuration or installed keys changed during backup/pull.
cmp -s docker-compose.prod.yml "$STATE/compose.before.yml"
sha256sum -c "$STATE/environment.sha256" >/dev/null
verify_credentials
compose "$CANDIDATE" config --format json | jq -e \
  '.services.commerce.environment.OPENAI_ASSISTANT_ENABLED=="true" and
   .services.commerce.environment.OPENAI_MODERATION_SHADOW_ENABLED=="false" and
   .services.commerce.environment.OPENAI_DAILY_TOKEN_LIMIT=="800000" and
   .services.commerce.environment.AI_DRAFT_PROVIDER=="openai" and
   .services.commerce.environment.OPENAI_DRAFT_REASONING=="medium" and
   (.services.commerce.environment.OPENAI_API_KEY|length>0) and
   (.services.commerce.environment.OPENROUTER_API_KEY|length>0) and
   (.services.commerce.environment.GEMINI_API_KEY|length==0) and
   (.services.commerce.environment.GEMINI_FALLBACK_API_KEY|length>0) and
   .services.commerce.environment.IMAGE_MODERATION_ENABLED=="true" and
   .services.commerce.environment.IMAGE_GENERATION_ENABLED=="true" and
   .services.commerce.environment.IMAGE_GEN_DAILY_LIMIT=="200" and
   .services.commerce.environment.IMAGE_GEN_VENDOR_DAILY_LIMIT=="30" and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_1_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_1_TOKEN|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_2_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_2_TOKEN|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_3_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_3_TOKEN|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_4_ID|length>0) and
   (.services.commerce.environment.CLOUDFLARE_AI_ACCOUNT_4_TOKEN|length>0) and
   .services.commerce.environment.INQUIRY_CHAT_ENABLED=="true" and
   .services.commerce.environment.SERVICE_REVIEWS_ENABLED=="true" and
   .services.commerce.environment.PUBLIC_AI_ASSISTANT_ENABLED=="true" and
   .services.storefront.environment.INQUIRY_CHAT_ENABLED=="true" and
   .services.storefront.environment.SERVICE_REVIEWS_ENABLED=="true" and
   .services.storefront.environment.PUBLIC_AI_ASSISTANT_ENABLED=="true"' >/dev/null
assert_runtime "$OLD_C" "$OLD_S"
health || exit 1
# Bounded additive migration after verified backup and digest, with application writes paused.
if ! migration_preflight; then
  echo 'STOP: migration preflight failed; schema and applications unchanged.' >&2
  exit 1
fi
MUTATED=1
compose "$DIR/docker-compose.prod.yml" stop --timeout 30 storefront commerce
apps_stopped || exit 1
if (( ${#EXPECTED_MIGRATIONS[@]} == 0 )); then
  # No schema change in this grant: preflight proved zero pending migrations. Record NO_MIGRATION
  # (not MIGRATION_STARTED/COMPLETE) and verify the cumulative schema instead of running a migrator.
  touch "$STATE/NO_MIGRATION"
  verify_schema || { echo 'STOP: schema postconditions failed; prior pair recovery requested; no DB restore/prune.' >&2; exit 1; }
else
  migration_counts > "$STATE/migration.before.txt"
  # Irreversible schema marker: this release ID may not resume or migrate again.
  touch "$STATE/MIGRATION_STARTED"
  if ! run_bounded_migration || ! verify_migration_result; then
    echo 'STOP: bounded migration failed or did not verify; services remain stopped; no DB restore/prune.' >&2
    exit 1
  fi
  touch "$STATE/MIGRATION_COMPLETE"
fi
cmp -s docker-compose.prod.yml "$STATE/compose.before.yml"
sha256sum -c "$STATE/environment.sha256" >/dev/null
verify_credentials
# Irreversible attempt marker: no automatic/manual re-promotion after cutover begins.
touch "$STATE/CUTOVER_STARTED"
MUTATED=1
atomic_compose "$CANDIDATE"
start_apps
assert_runtime "$COMMERCE" "$STOREFRONT"
verify_ai_runtime
verify_schema
health
touch "$STATE/PROMOTION_COMPLETE"
MUTATED=0
refs
echo 'Promotion passed; inspect /, /catalog and /checkout in the browser before customer communication.'
