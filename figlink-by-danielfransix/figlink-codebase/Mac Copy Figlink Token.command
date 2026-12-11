#!/bin/bash
SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd -P)" || exit 1
cd "$SCRIPT_DIR" || exit 1
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$PATH:/usr/bin:/bin"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install Node.js 22.13 or newer and reopen this file."
  [ -t 0 ] && read -r -p "Press Return to close..."
  exit 1
fi
if ! node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 13 ? 0 : 1)" >/dev/null 2>&1; then
  echo "Node.js 22.13 or newer is required. Install a supported release and reopen this file."
  [ -t 0 ] && read -r -p "Press Return to close..."
  exit 1
fi
node agent-host/pairing.js --copy
figlink_pairing_status=$?
if [ "$figlink_pairing_status" -ne 0 ] && [ -t 0 ]; then
  read -r -p "Press Return to close..."
fi
exit "$figlink_pairing_status"
