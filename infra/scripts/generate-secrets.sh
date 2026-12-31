#!/usr/bin/env bash
# Generate fresh production secrets for this server. Run once by deploy.sh as root.
#
#   - Writes /opt/datamind/secrets/compose.env (mode 600, root only). Nothing is printed.
#   - Idempotent: a value that already exists is kept, so a second run never rotates a
#     password out from under a running database. To rotate, delete compose.env AND the
#     database volumes (a fresh demo), or follow docs/deployment for a manual rotation.
#   - Every value is random and specific to this server; none is copied from a workstation or
#     from any other environment. No AI provider key and no external database credential is
#     created here: an ADMIN enters provider keys in the application (Settings) after login.
#   - The three demo accounts get random passwords, written to demo-accounts.txt (mode 600).
#     They are shown only by show-demo-credentials.sh over a Session Manager session.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

require_root
command -v openssl >/dev/null || die "openssl is required"
umask 077
mkdir -p "$SECRETS_DIR" "$STATE_DIR"
chmod 700 "$SECRETS_DIR"
[ -f "$ENV_FILE" ] || : > "$ENV_FILE"
chmod 600 "$ENV_FILE"

hex()      { openssl rand -hex "$1"; }
pass()     { openssl rand -base64 18 | tr '+/' '-_'; }     # 24 characters, URL-safe
key32()    { openssl rand -base64 32; }                     # standard base64 of 32 bytes

ensure() {   # ensure NAME VALUE-COMMAND...
  local name="$1"; shift
  if [ -z "$(get_env "$name")" ]; then
    set_env "$name" "$("$@")"
    created=$((created + 1))
  fi
}
created=0

# Database logins (URL-safe: they appear inside connection URLs).
ensure PG_SUPERUSER_PASSWORD hex 24
ensure PG_HOST_PASSWORD hex 24
ensure PG_OWNER_PASSWORD hex 24
ensure PG_LOADER_PASSWORD hex 24
ensure PG_SCORING_PASSWORD hex 24
ensure PG_ANALYTICS_RO_PASSWORD hex 24
[ -n "$(get_env MONGO_ADMIN_USER)" ] || set_env MONGO_ADMIN_USER datamind_admin
ensure MONGO_ADMIN_PASSWORD hex 24
ensure MONGO_OWNER_PASSWORD hex 24
ensure MONGO_LOADER_PASSWORD hex 24
ensure MONGO_READER_PASSWORD hex 24

# Host and service-to-service secrets: distinct from each other (the Host refuses reuse).
ensure JWT_ACCESS_SECRET hex 32
ensure JWT_REFRESH_SECRET hex 32
ensure INTERNAL_SERVICE_SECRET hex 32

# Encryption keyrings: v1:<base64 of 32 random bytes>. Two separate keys for two purposes.
if [ -z "$(get_env LLM_CREDENTIALS_KEYS)" ]; then
  set_env LLM_CREDENTIALS_KEYS "v1:$(key32)"; created=$((created + 1))
fi
if [ -z "$(get_env DATA_SOURCE_MASTER_KEYS)" ]; then
  set_env DATA_SOURCE_MASTER_KEYS "v1:$(key32)"; created=$((created + 1))
fi

# Demo accounts (seeded by `prisma db seed`; at least 12 characters each).
ensure SEED_ADMIN_PASSWORD pass
ensure SEED_ANALYST_PASSWORD pass
ensure SEED_VIEWER_PASSWORD pass

[ -n "$(get_env CHURN_MODEL_VERSION)" ] || set_env CHURN_MODEL_VERSION "$MODEL_VERSION_DEFAULT"
[ -n "$(get_env DATAMIND_TAG)" ] || set_env DATAMIND_TAG demo

# The credentials handed to the people who use the demo. Root-only; read it with
# show-demo-credentials.sh. It repeats values that are already in compose.env.
{
  echo "DataMind demo accounts (synthetic data only)"
  echo
  echo "Administrator       admin@datamind.com     $(get_env SEED_ADMIN_PASSWORD)"
  echo "Supervisor (ANALYST) analyst@datamind.com   $(get_env SEED_ANALYST_PASSWORD)"
  echo "Viewer (optional)   viewer@datamind.com    $(get_env SEED_VIEWER_PASSWORD)"
} > "$SECRETS_DIR/demo-accounts.txt"
chmod 600 "$SECRETS_DIR/demo-accounts.txt"

log "secrets: $created new value(s) generated, compose.env is mode 600 and was not printed"
