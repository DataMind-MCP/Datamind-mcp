#!/usr/bin/env bash
# Read-only checks of a running DataMind demo. Safe to run at any time; prints no secret.
#
#   sudo bash /opt/datamind/app/infra/scripts/verify-deployment.sh
#
# Verifies: containers are healthy; only Nginx publishes ports; PostgreSQL and MongoDB are
# not reachable from outside their network; the Python server is not proxied; HTTPS answers
# with a valid certificate and the security headers; the Host and Python readiness
# endpoints; the model artifact checksum; memory and disk headroom.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root

failures=0
check() {   # check "description" command...
  local what="$1"; shift
  if "$@" >/dev/null 2>&1; then printf '  PASS  %s\n' "$what"; else printf '  FAIL  %s\n' "$what"; failures=$((failures + 1)); fi
}
ip="$(get_env PUBLIC_IP)"

echo "Containers"
for service in postgres mongo python host web; do
  cid="$(compose ps -q "$service" | head -n1)"
  check "$service is healthy" test "$(docker inspect -f '{{.State.Health.Status}}' "$cid" 2>/dev/null)" = healthy
done

echo "Network exposure"
published="$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0|:::' || true)"
check "only the web container publishes ports" bash -c "! echo \"\$1\" | grep -v web | grep -q ." _ "$published"
check "port 5432 (PostgreSQL) is not open on the host" bash -c '! (exec 3<>/dev/tcp/127.0.0.1/5432) 2>/dev/null'
check "port 27017 (MongoDB) is not open on the host" bash -c '! (exec 3<>/dev/tcp/127.0.0.1/27017) 2>/dev/null'
check "port 4000 (Host) is not open on the host" bash -c '! (exec 3<>/dev/tcp/127.0.0.1/4000) 2>/dev/null'
check "port 8000 (Python) is not open on the host" bash -c '! (exec 3<>/dev/tcp/127.0.0.1/8000) 2>/dev/null'

echo "Application"
check "Host liveness through the web tier's network" compose exec -T host node -e "fetch('http://127.0.0.1:4000/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
check "Host readiness (database and Python reachable)" compose exec -T host node -e "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
check "Python readiness (PostgreSQL and MongoDB up)" compose exec -T python python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health/ready', timeout=5).status==200 else 1)"
check "churn model artifact matches the committed checksum" bash "$APP_DIR/infra/scripts/check-model-artifact.sh"

echo "HTTPS ($ip)"
check "HTTP redirects to HTTPS" bash -c "curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' http://127.0.0.1/ | grep -q '^301 https://$ip'"
check "HTTPS certificate is trusted for the IP (no -k)" curl -fsS -o /dev/null --resolve "$ip:443:127.0.0.1" "https://$ip/"
check "Content-Security-Policy header is sent" bash -c "curl -sSI --resolve $ip:443:127.0.0.1 https://$ip/ | grep -qi '^content-security-policy:'"
check "Strict-Transport-Security header is sent" bash -c "curl -sSI --resolve $ip:443:127.0.0.1 https://$ip/ | grep -qi '^strict-transport-security:'"
check "API answers through Nginx" curl -fsS -o /dev/null --resolve "$ip:443:127.0.0.1" "https://$ip/api/v1/health/live"
# Unknown paths fall back to the single-page app (HTML). Anything else would mean Python answered.
check "/mcp is not proxied to Python (only the app shell answers)" bash -c "curl -s -D - -o /dev/null --resolve $ip:443:127.0.0.1 https://$ip/mcp | grep -qi '^content-type: text/html'"
check "/internal/v1 is not proxied to Python (only the app shell answers)" bash -c "curl -s -D - -o /dev/null --resolve $ip:443:127.0.0.1 https://$ip/internal/v1/overview | grep -qi '^content-type: text/html'"
check "the certbot renewal service is running" test -n "$(compose --profile tls ps -q certbot)"

echo "Secrets"
check "compose.env is mode 600" test "$(stat -c %a "$ENV_FILE")" = 600
check "the secrets folder is mode 700" test "$(stat -c %a "$SECRETS_DIR")" = 700
check "demo-accounts.txt is mode 600" test "$(stat -c %a "$SECRETS_DIR/demo-accounts.txt")" = 600
check "no password or key appears in the container logs" bash -c "! docker compose -f '$COMPOSE_FILE' --env-file '$ENV_FILE' logs --no-color --tail 2000 2>&1 | grep -F -f <(grep -E '^(PG_|MONGO_|JWT_|INTERNAL_|SEED_|LLM_CRED|DATA_SOURCE_MASTER)' '$ENV_FILE' | cut -d= -f2- | awk 'length > 12') -q"

echo "Capacity"
mem_free_mb="$(awk '/MemAvailable/ {printf "%d", $2/1024}' /proc/meminfo)"
disk_free_pct="$(df --output=pcent / | tail -n1 | tr -dc '0-9')"
check "at least 1 GiB of memory available (${mem_free_mb} MiB)" test "$mem_free_mb" -ge 1024
check "root volume less than 85% full (${disk_free_pct}% used)" test "$disk_free_pct" -lt 85

echo
if [ "$failures" -eq 0 ]; then log "all checks passed"; else die "$failures check(s) failed"; fi
