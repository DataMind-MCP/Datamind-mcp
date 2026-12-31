#!/usr/bin/env bash
# Deploy the DataMind demo stack on this server. Run as root, from the release directory:
#
#   sudo bash /opt/datamind/app/infra/scripts/deploy.sh [--without-model]
#
# Safe to run again: secrets are kept, migrations are forward-only, the synthetic dataset is
# loaded exactly once (marker in /opt/datamind/state), the account seed never changes an
# existing account. It never resets a database and never prints a secret.
#
# Order (each step stops the script on failure):
#   1. fresh secrets                      generate-secrets.sh
#   2. public IP address                  instance metadata (IMDSv2)
#   3. churn model checksum               check-model-artifact.sh
#   4. image builds, ONE AT A TIME        python, host, host-tools, web
#   5. PostgreSQL and MongoDB             started and healthy
#   6. logins, databases, Mongo users     infra/db/bootstrap_databases.py
#   7. Host schema                        prisma migrate deploy (existing migrations)
#   8. business schema and privileges     scripts.migrate     (0001, 0002)
#   9. Mongo validator and indexes        scripts.mongo_setup
#  10. synthetic dataset ds-6f4f387c9517  scripts.reset_dataset (seed 20261223), verified
#  11. churn predictions                  scripts.score_batch, consistency check
#  12. demo accounts                      prisma db seed
#  13. application services               python, host, web
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

WITHOUT_MODEL=0
for arg in "$@"; do
  case "$arg" in
    --without-model) WITHOUT_MODEL=1 ;;
    -h|--help) sed -n '2,22p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "unknown option: $arg" ;;
  esac
done

require_root
command -v docker >/dev/null || die "docker is not installed"
docker compose version >/dev/null 2>&1 || die "the docker compose plugin is not installed"
[ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"

log "1/13 secrets"
bash "$APP_DIR/infra/scripts/generate-secrets.sh"

log "2/13 public IP address"
ip="$(public_ip)" || die "cannot read the public IPv4 address from the instance metadata (does the instance have a public IP?)"
valid_ipv4 "$ip" || die "unexpected public IP value"
set_env PUBLIC_IP "$ip"
log "public IP: $ip"

log "3/13 churn model artifact"
model_ok=1
if ! bash "$APP_DIR/infra/scripts/check-model-artifact.sh"; then
  model_ok=0
  [ "$WITHOUT_MODEL" -eq 1 ] || die "the churn model is missing or does not match the committed checksum. Upload it (docs/deployment) or run with --without-model; churn prediction then falls back to the rule engine."
  warn "continuing without the model: predictions use the documented rule engine only"
fi
MODEL_VERSION="$(get_env CHURN_MODEL_VERSION)"

log "4/13 building images one at a time"
for service in python host host-tools web; do
  log "  building $service"
  compose build "$service"
done

log "5/13 databases"
compose up -d postgres mongo
wait_healthy postgres 120
wait_healthy mongo 180

log "6/13 database logins, databases and MongoDB users"
compose run --rm -T --no-deps db-bootstrap

log "7/13 Host schema (prisma migrate deploy)"
compose run --rm -T --no-deps host-tools npx prisma migrate deploy

log "8/13 business schema and privileges (migrations 0001 and 0002)"
compose run --rm -T --no-deps python-tools python -m scripts.migrate --profile dev

log "9/13 MongoDB validator and indexes"
compose run --rm -T --no-deps python-tools python -m scripts.mongo_setup --profile dev

DATASET_DIR=/var/lib/datamind/data/dataset
if [ -f "$STATE_DIR/dataset-loaded" ]; then
  log "10/13 synthetic dataset already loaded (marker present); skipping"
else
  log "10/13 generating and loading the synthetic dataset (seed $DATASET_SEED, as-of $DATASET_AS_OF)"
  compose run --rm -T --no-deps python-tools python -m scripts.reset_dataset \
    --profile dev \
    --confirm-business-db datamind_business --confirm-activity-db datamind_activity \
    --seed "$DATASET_SEED" --as-of "$DATASET_AS_OF" \
    --dataset-dir "$DATASET_DIR"
  touch "$STATE_DIR/dataset-loaded"
fi

log "  verifying the dataset identity against the committed model metadata"
compose run --rm -T --no-deps -e MODEL_VERSION="$MODEL_VERSION" -e DATASET_DIR="$DATASET_DIR" python-tools python - <<'PY'
import json, os, sys
version = os.environ["MODEL_VERSION"]
meta = json.load(open(f"/app/server/models/churn/{version}.json", encoding="utf-8"))["dataset"]
manifest = json.load(open(os.path.join(os.environ["DATASET_DIR"], "manifest.json"), encoding="utf-8"))
problems = [k for k in ("dataset_version", "dataset_checksum", "seed", "as_of_date")
            if str(manifest.get(k)) != str(meta.get({"seed": "dataset_seed"}.get(k, k)))]
if problems:
    sys.exit("dataset differs from the committed metadata: " + ", ".join(problems))
print("dataset", manifest["dataset_version"], "matches the committed metadata;",
      manifest["row_counts"]["customers"], "customers,", manifest["row_counts"]["activity_events"], "events")
PY

if [ "$model_ok" -eq 1 ]; then
  log "11/13 churn predictions (score_batch) and consistency check"
  compose run --rm -T --no-deps python-tools python -m scripts.score_batch \
    --profile dev --model-version "$MODEL_VERSION" --confirm-business-db datamind_business \
    --models-dir /app/server/models/churn --artifacts-dir /opt/datamind/model-artifacts
else
  log "11/13 skipped churn predictions (no verified model); running the consistency check only"
fi
compose run --rm -T --no-deps python-tools python -m scripts.check_consistency --profile dev

log "12/13 demo accounts"
compose run --rm -T --no-deps host-tools npx prisma db seed

log "13/13 starting the application"
compose up -d python host web
wait_healthy python 120
wait_healthy host 120
wait_healthy web 60

curl -fsS -o /dev/null http://127.0.0.1/healthz || die "Nginx health check failed"
log "stack is up. HTTPS is not available until a certificate is issued."
log "next: sudo bash $APP_DIR/infra/scripts/issue-certificate.sh   (then verify-deployment.sh)"
