#!/bin/sh
# Certbot deploy hook: runs only after a certificate was issued or renewed successfully.
#
# The certbot container shares the PID namespace of the web container (compose
# `pid: service:web`), where the Nginx master process is PID 1. A HUP makes it re-read the
# configuration and the new certificate files without dropping connections.
set -eu

if [ "$(cat /proc/1/comm 2>/dev/null)" != "nginx" ]; then
  echo "renew-hook: PID 1 is not the Nginx master process; not signalling" >&2
  exit 1
fi
kill -HUP 1
echo "renew-hook: Nginx reload requested for ${RENEWED_LINEAGE:-the renewed certificate}"
