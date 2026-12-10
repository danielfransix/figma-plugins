#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

# Finder launches do not inherit a developer terminal's Node.js search path.
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$PATH"
if [[ -x "runtime/node" ]]; then
  node_bin="./runtime/node"
else
  if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    . "$HOME/.nvm/nvm.sh"
  fi
  node_bin="$(command -v node || true)"
fi

if [[ -z "$node_bin" ]] || ! "$node_bin" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' >/dev/null 2>&1; then
  printf 'Node.js 20 or later is required. Install it, then run this launcher again.\n'
  if [[ -t 0 ]]; then
    read -r -p 'Press Return to close.' || true
  fi
  exit 1
fi
exec "$node_bin" scripts/local-ui.mjs
