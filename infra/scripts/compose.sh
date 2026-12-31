#!/usr/bin/env bash
# docker compose for the DataMind demo, with the right file and the secrets file already set.
#
#   sudo bash /opt/datamind/app/infra/scripts/compose.sh ps
#   sudo bash /opt/datamind/app/infra/scripts/compose.sh logs --tail 100 host
#   sudo bash /opt/datamind/app/infra/scripts/compose.sh restart host
#
# Never use the `config` subcommand: it prints the interpolated secrets.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root
[ "${1:-}" != "config" ] || die "refused: 'config' prints secrets"
compose "$@"
