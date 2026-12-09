#!/bin/bash
# Figlink — Mac Launcher
# Double-click this file in Finder to start Figlink.
# (If macOS asks, click Open to allow it to run.)

# Move to the directory containing this script
cd "$(dirname "$0")"

# Source common Node.js paths (nvm, Homebrew, system installs)
export PATH="/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin:/opt/homebrew/sbin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && \. "$HOME/.nvm/nvm.sh"
[ -s "$HOME/.nvm/bash_completion" ] && \. "$HOME/.nvm/bash_completion"

# Validate the runtime before JavaScript or dependency installation starts.
node_help() {
  echo "  Install a supported Node.js LTS release (minimum 22.13) from:"
  echo "  https://nodejs.org/en/download"
  echo ""
  echo "  Close and reopen Terminal after installation, then rerun this file."
  echo ""
  read -r -p "  Press Enter to close..."
  exit 1
}
if ! command -v node > /dev/null 2>&1; then
  echo "  Node.js was not found in this terminal."
  node_help
fi
if ! node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || major === 22 && minor >= 13 ? 0 : 1)" > /dev/null 2>&1; then
  echo "  Node.js could not run or is older than 22.13."
  node_help
fi
if ! npm --version > /dev/null 2>&1; then
  echo "  npm could not run. The Node.js installation may be incomplete."
  node_help
fi

# Run the launcher
node start.js
figlink_status=$?

# Keep window open if it exits unexpectedly
echo ""
read -r -p "  Figlink stopped. Press Enter to close..."
exit "$figlink_status"
