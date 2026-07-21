#!/usr/bin/env bash
# install.sh — install the metrics-dashboard desktop plugin for Hermes.
#
# Usage:
#   ./install.sh [DASHBOARD_URL]
#
# Copies plugin.js into ~/.hermes/desktop-plugins/metrics-dashboard/ and,
# if DASHBOARD_URL is given (e.g. http://192.168.1.10:8899), bakes it in as
# the DEFAULT_API so no post-install configuration is needed.
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${HERMES_PLUGINS_DIR:-$HOME/.hermes/desktop-plugins}/metrics-dashboard"
DASHBOARD_URL="${1:-}"

mkdir -p "$DEST_DIR"
cp "$SRC_DIR/plugin.js" "$DEST_DIR/plugin.js"

if [ -n "$DASHBOARD_URL" ]; then
  # Replace the DEFAULT_API line in the installed copy.
  sed -i.bak "s|^const DEFAULT_API = .*|const DEFAULT_API = '${DASHBOARD_URL%/}'|" "$DEST_DIR/plugin.js"
  rm -f "$DEST_DIR/plugin.js.bak"
  echo "Installed with dashboard URL: ${DASHBOARD_URL%/}"
else
  echo "Installed with default dashboard URL (edit DEFAULT_API in the file,"
  echo "or see README for the localStorage override)."
fi

echo "Plugin at: $DEST_DIR/plugin.js"
echo "Restart the Hermes desktop app (or wait ~5s for the plugin scanner)."
