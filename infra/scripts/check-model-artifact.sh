#!/usr/bin/env bash
# Verify the churn model binary against the checksum committed in its metadata.
#
#   expected: "artifact_sha256" in server/models/churn/<version>.json (committed to Git)
#   actual:   SHA-256 of $MODEL_ARTIFACT_DIR/<version>/model.joblib (never committed)
#
# Exit 0 when they match, 1 when the file is missing or differs. The Python server performs
# the same check itself when it loads the model and refuses a mismatching file; this script
# lets deploy.sh and a person see the result before the stack starts.
set -Eeuo pipefail
# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

version="$(get_env CHURN_MODEL_VERSION)"
version="${version:-$MODEL_VERSION_DEFAULT}"
metadata="$APP_DIR/server/models/churn/$version.json"
artifact="$MODEL_ARTIFACT_DIR/$version/model.joblib"

[ -f "$metadata" ] || die "model metadata not found: $metadata"
expected="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["artifact_sha256"])' "$metadata")"
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die "the committed metadata has no valid artifact_sha256"

if [ ! -f "$artifact" ]; then
  warn "model artifact missing: $artifact"
  exit 1
fi
actual="$(sha256sum "$artifact" | cut -d' ' -f1)"
if [ "$actual" != "$expected" ]; then
  warn "model artifact checksum MISMATCH (expected ${expected:0:12}..., found ${actual:0:12}...)"
  exit 1
fi
log "model artifact verified: $version sha256=${actual:0:12}... matches the committed metadata"
