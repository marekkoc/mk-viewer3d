#!/usr/bin/env bash
# Serve the viewer locally: http://127.0.0.1:7600/ (Ctrl+C to stop).
#
# Static files only (python3 http.server); needed because ES modules and the dcm2niix
# Web Worker do not load from file://. Bound to 127.0.0.1, so not visible on the network.
# Sends "Cache-Control: no-store", so the browser always gets the current files
# (data/, src/, lib/) after a change - no stale cache while developing.
# Usage: scripts/serve.sh [port]
#
# Created: 2026.12.09
# Updated: 2026.12.09

set -euo pipefail

PORT="${1:-7600}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "mk-viewer3d: http://127.0.0.1:$PORT/  (root: $ROOT)"
exec python3 - "$PORT" "$ROOT" <<'EOF'
import functools
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


port, root = int(sys.argv[1]), sys.argv[2]
handler = functools.partial(NoCacheHandler, directory=root)
with ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print()
EOF
