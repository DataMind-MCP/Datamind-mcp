#!/bin/sh
# Renewal loop of the certbot service (profile "tls").
#
# Let's Encrypt short-lived certificates for IP addresses are valid for about six days, so the
# loop checks twice a day. `certbot renew` does nothing until a certificate is due, and runs
# the deploy hook (infra/certbot/renew-hook.sh) only after a successful renewal. The hook is
# also stored in the certificate's renewal configuration by issue-certificate.sh.
set -eu

: "${PUBLIC_IP:?PUBLIC_IP must be set}"
trap 'exit 0' TERM INT

while :; do
  certbot renew \
    --non-interactive \
    --webroot --webroot-path /var/www/certbot \
    --preferred-profile shortlived \
    --deploy-hook "sh /opt/datamind/certbot/renew-hook.sh" \
    || echo "renew-loop: certbot renew failed; retrying in 12 hours" >&2
  sleep 43200 &
  wait $!
done
