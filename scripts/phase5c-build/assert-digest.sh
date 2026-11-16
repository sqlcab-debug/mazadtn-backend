#!/usr/bin/env bash
# Phase 5C — fail-closed validation of an image digest.
# Arg1 = digest string (e.g. sha256:<64hex>). Exits non-zero if empty/malformed.
set -euo pipefail

DIGEST="${1:-}"

[ -n "$DIGEST" ] || { echo "FATAL: empty digest (retrieval failed / fail-open blocked)"; exit 1; }

printf '%s' "$DIGEST" | grep -Eq '^sha256:[0-9a-f]{64}$' \
  || { echo "FATAL: malformed digest (need ^sha256:[0-9a-f]{64}\$): $DIGEST"; exit 1; }

echo "DIGEST_OK=$DIGEST"
