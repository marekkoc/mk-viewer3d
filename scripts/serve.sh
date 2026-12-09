#!/usr/bin/env bash
# Serve the viewer locally: http://127.0.0.1:7600/ (Ctrl+C to stop).
#
# Static files only (python3 http.server); needed because ES modules and the dcm2niix
# Web Worker do not load from file://. Bound to 127.0.0.1, so not visible on the network.
# Usage: scripts/serve.sh [port]
#
# Created: 2026.12.09
# Updated: 2026.12.09

set -euo pipefail

PORT="${1:-7600}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "mk-viewer3d: http://127.0.0.1:$PORT/  (root: $ROOT)"
exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT"
