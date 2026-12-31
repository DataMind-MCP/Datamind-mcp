#!/usr/bin/env bash
# Print the demo account logins on THIS terminal only (use an AWS Systems Manager session).
#
#   sudo bash /opt/datamind/app/infra/scripts/show-demo-credentials.sh
#
# The passwords are generated on the server by generate-secrets.sh and live only in
# /opt/datamind/secrets (root, mode 600). They are not in Git, in an image, in the user data
# or in any log. Copy the supervisor's login into a private message; do not paste it into
# chat rooms, tickets or this repository. When the demo ends the instance is terminated and
# the passwords cease to exist.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root
[ -f "$SECRETS_DIR/demo-accounts.txt" ] || die "no demo-accounts.txt yet; run deploy.sh first"
ip="$(get_env PUBLIC_IP)"
echo
echo "URL: https://${ip:-<public-ip>}/"
echo
cat "$SECRETS_DIR/demo-accounts.txt"
echo
