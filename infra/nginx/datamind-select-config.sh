#!/bin/sh
# datamind-select-config [--reload]
#
# Writes /etc/nginx/conf.d/active.conf from one of two templates:
#   https      when /etc/letsencrypt/live/$PUBLIC_IP/{fullchain,privkey}.pem are readable
#   http-only  otherwise (only Let's Encrypt challenges and /healthz are served)
# so the container always starts, and so the first certificate can be obtained before HTTPS
# exists. With --reload it also validates the result and reloads the running Nginx; if the
# new configuration does not validate, the previous one stays in place and the exit code is 1.
#
# Used by the container entrypoint (40-datamind-config.sh) and after certificate issuance
# (infra/scripts/issue-certificate.sh). Renewals only replace the certificate files, which
# Nginx reads again on a plain reload (infra/certbot/renew-hook.sh).
set -eu

MODES=/opt/datamind/nginx/modes
OUT=/etc/nginx/conf.d/active.conf
RELOAD=0
[ "${1:-}" = "--reload" ] && RELOAD=1

: "${PUBLIC_IP:?PUBLIC_IP must be set to the instance public IPv4 address}"
case "$PUBLIC_IP" in
  *[!0-9.]*|"") echo "datamind-select-config: PUBLIC_IP must be an IPv4 address" >&2; exit 2 ;;
esac
if ! printf '%s' "$PUBLIC_IP" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$'; then
  echo "datamind-select-config: PUBLIC_IP must be an IPv4 address" >&2
  exit 2
fi

CERT="/etc/letsencrypt/live/$PUBLIC_IP/fullchain.pem"
KEY="/etc/letsencrypt/live/$PUBLIC_IP/privkey.pem"
if [ -r "$CERT" ] && [ -r "$KEY" ]; then
  MODE=https
else
  MODE=http-only
fi

render() {
  envsubst '${PUBLIC_IP}' < "$MODES/$1.conf.template" > "$OUT.new"
  [ -f "$OUT" ] && cp "$OUT" "$OUT.previous"
  mv "$OUT.new" "$OUT"
}

render "$MODE"
if ! nginx -t >/dev/null 2>&1; then
  echo "datamind-select-config: the $MODE configuration did not validate" >&2
  if [ "$RELOAD" -eq 1 ] && [ -f "$OUT.previous" ]; then
    mv "$OUT.previous" "$OUT"
    exit 1
  fi
  if [ "$MODE" != "http-only" ]; then
    echo "datamind-select-config: falling back to http-only" >&2
    MODE=http-only
    render http-only
    nginx -t >/dev/null
  else
    exit 1
  fi
fi

echo "datamind-select-config: mode=$MODE"
if [ "$RELOAD" -eq 1 ]; then
  nginx -s reload
fi
