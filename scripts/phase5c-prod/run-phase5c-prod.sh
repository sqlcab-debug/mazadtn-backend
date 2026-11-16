#!/bin/bash
# Phase 5C-PROD operator entrypoint — thin wrapper over the Node orchestrator.
# DEFAULT is DRY-RUN. Real PROD execution requires: --environment prod --execute
# --confirm MAZADTN-PHASE5C-PROD AND PHASE5C_ALLOW_EXECUTE=1 (RealFlagDriver not wired this sprint).
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "$DIR/orchestrator.cjs" "$@"
