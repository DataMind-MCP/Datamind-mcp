#!/usr/bin/env bash
# Shared helpers for the on-instance deployment scripts. Source it; do not run it.
#
# Layout on the server (created by infra/aws/user-data.sh.tpl):
#   /opt/datamind/app              the release checked out from the bundle (git archive of develop)
#   /opt/datamind/secrets          root-only: compose.env and demo-accounts.txt (never in Git)
#   /opt/datamind/model-artifacts  the churn model binary, mounted read-only into Python
#   /opt/datamind/state            markers that make the data load run exactly once
# shellcheck shell=bash

DATAMIND_HOME="${DATAMIND_HOME:-/opt/datamind}"
APP_DIR="${APP_DIR:-$DATAMIND_HOME/app}"
SECRETS_DIR="$DATAMIND_HOME/secrets"
STATE_DIR="$DATAMIND_HOME/state"
ENV_FILE="$SECRETS_DIR/compose.env"
COMPOSE_FILE="$APP_DIR/infra/compose/docker-compose.prod.yml"
MODEL_VERSION_DEFAULT="churn-rf-ds-6f4f387c9517-v1"
DATASET_SEED=20261223
DATASET_AS_OF=2026-12-23
export MODEL_ARTIFACT_DIR="${MODEL_ARTIFACT_DIR:-$DATAMIND_HOME/model-artifacts}"
export COMPOSE_PARALLEL_LIMIT=1   # one image build at a time: lowest peak memory

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
warn() { printf '[%s] WARNING: %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
die() { printf '[%s] ERROR: %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; exit 1; }

require_root() { [ "$(id -u)" -eq 0 ] || die "run as root (sudo)"; }

# docker compose with the production file and the secrets file. Never run `compose config`.
compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

# Read VAR from compose.env without exporting or echoing anything else.
get_env() {
  local name="$1"
  grep -E "^${name}=" "$ENV_FILE" 2>/dev/null | head -n1 | cut -d= -f2-
}

# Set or replace VAR in compose.env (value must not contain a newline).
set_env() {
  local name="$1" value="$2" tmp
  tmp="$(mktemp "$SECRETS_DIR/.env.XXXXXX")"
  grep -vE "^${name}=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# The instance's auto-assigned public IPv4 address, from the metadata service (IMDSv2).
public_ip() {
  local token
  token="$(curl -fsS -X PUT 'http://169.254.169.254/latest/api/token' \
    -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')" || return 1
  curl -fsS -H "X-aws-ec2-metadata-token: $token" \
    'http://169.254.169.254/latest/meta-data/public-ipv4'
}

valid_ipv4() { [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; }

# Wait until a compose service reports healthy (or running, for services without a check).
wait_healthy() {
  local service="$1" timeout="${2:-180}" waited=0 cid status
  while [ "$waited" -lt "$timeout" ]; do
    cid="$(compose ps -q "$service" 2>/dev/null | head -n1)"
    if [ -n "$cid" ]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)"
      case "$status" in
        healthy|running) return 0 ;;
        unhealthy|exited|dead) die "service $service is $status (docker compose logs $service)" ;;
      esac
    fi
    sleep 3
    waited=$((waited + 3))
  done
  die "service $service did not become healthy within ${timeout}s"
}
