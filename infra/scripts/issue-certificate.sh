#!/usr/bin/env bash
# Obtain the HTTPS certificate for this server's public IP address and switch Nginx to HTTPS.
#
#   sudo bash /opt/datamind/app/infra/scripts/issue-certificate.sh [--dry-run]
#
# Let's Encrypt issues certificates for IP addresses only through its "shortlived" profile
# (about six days), validated with HTTP-01 on port 80. Certbot 5.4 or later is required for
# `--ip-address`; the compose file pins certbot v5.12.1. This script uses:
#
#   certbot certonly --webroot -w /var/www/certbot --ip-address <IP> --cert-name <IP> \
#           --preferred-profile shortlived
#
# The files appear under /etc/letsencrypt/live/<PUBLIC-IP>/ (fullchain.pem, privkey.pem).
# Renewal is automatic: the `certbot` service re-checks every 12 hours and its deploy hook
# (infra/certbot/renew-hook.sh) reloads Nginx after each successful renewal.
#
# Requirements: deploy.sh has run, and the security group allows inbound TCP 80 from the
# internet (Let's Encrypt validates from several networks). TCP 443 may be limited to the
# viewers' addresses.
#
# Optional environment: CERTBOT_EMAIL (expiry contact; otherwise registration without e-mail).
# --dry-run asks the Let's Encrypt staging server to validate the setup and saves nothing.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

require_root
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

ip="$(get_env PUBLIC_IP)"
valid_ipv4 "${ip:-}" || die "PUBLIC_IP is not set in compose.env; run deploy.sh first"
compose ps -q web | grep -q . || die "the web service is not running; run deploy.sh first"
curl -fsS -o /dev/null http://127.0.0.1/healthz || die "Nginx does not answer on port 80"

args=(certonly --non-interactive --agree-tos
  --webroot --webroot-path /var/www/certbot
  --ip-address "$ip" --cert-name "$ip"
  --preferred-profile shortlived
  --deploy-hook "sh /opt/datamind/certbot/renew-hook.sh")
if [ -n "${CERTBOT_EMAIL:-}" ]; then
  args+=(--email "$CERTBOT_EMAIL")
else
  args+=(--register-unsafely-without-email)
fi
[ "$DRY_RUN" -eq 1 ] && args+=(--dry-run)

log "requesting a certificate for $ip (profile: shortlived, challenge: http-01 on port 80)"
compose --profile tls run --rm -T --no-deps --entrypoint certbot certbot "${args[@]}"

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry run succeeded: Let's Encrypt can reach port 80 on $ip. Run again without --dry-run."
  exit 0
fi

compose exec -T web test -r "/etc/letsencrypt/live/$ip/fullchain.pem" \
  || die "certbot finished but the certificate files are not visible to Nginx"

log "switching Nginx to HTTPS"
compose exec -T web datamind-select-config --reload

log "starting the renewal service"
compose --profile tls up -d certbot

log "done: https://$ip/  (the certificate is valid for about six days and renews itself)"
