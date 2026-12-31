#!/bin/sh
# Runs from /docker-entrypoint.d before Nginx starts: choose the http-only or https server
# configuration for the current PUBLIC_IP (see datamind-select-config).
set -eu
exec /usr/local/bin/datamind-select-config
