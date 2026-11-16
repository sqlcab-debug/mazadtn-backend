#!/usr/bin/env bash
# Phase 5C — fail-closed validation of the AUTHORIZED candidate identity.
# Requires env: CANDIDATE_TAG, SOURCE_MANIFEST_SHA256. NO defaults.
# Exits non-zero (build must abort BEFORE docker login/build) on ANY violation.
set -euo pipefail

CT="${CANDIDATE_TAG:-}"
MS="${SOURCE_MANIFEST_SHA256:-}"

[ -n "$CT" ] || { echo "FATAL: CANDIDATE_TAG absent/empty"; exit 1; }
[ -n "$MS" ] || { echo "FATAL: SOURCE_MANIFEST_SHA256 absent/empty"; exit 1; }

printf '%s' "$MS" | grep -Eq '^[0-9a-f]{64}$' \
  || { echo "FATAL: SOURCE_MANIFEST_SHA256 malformed (need ^[0-9a-f]{64}\$): $MS"; exit 1; }

printf '%s' "$CT" | grep -Eq '^phase5c-[0-9]{8}-[0-9a-f]{12}$' \
  || { echo "FATAL: CANDIDATE_TAG malformed (need ^phase5c-[0-9]{8}-[0-9a-f]{12}\$): $CT"; exit 1; }

SUFFIX="${CT##*-}"
FIRST12="$(printf '%s' "$MS" | cut -c1-12)"
[ "$SUFFIX" = "$FIRST12" ] \
  || { echo "FATAL: candidate suffix ($SUFFIX) != manifest first12 ($FIRST12)"; exit 1; }

echo "IDENTITY_OK CANDIDATE_TAG=$CT SOURCE_MANIFEST_SHA256=$MS"
