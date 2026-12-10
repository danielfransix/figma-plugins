#!/bin/bash
SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd -P)" || exit 1
cd "$SCRIPT_DIR" || exit 1

# Finder does not necessarily inherit a developer terminal's Node.js paths.
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$PATH:/usr/bin:/bin"
[ -s "$HOME/.nvm/nvm.sh" ] && \. "$HOME/.nvm/nvm.sh"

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

echo ""
echo "  ============================================================"
echo "    Figlink MCP — Expose Figma to Web AI Models"
echo "  ============================================================"
echo ""

# ── 1. Start Figlink link-server (ws://localhost:9001) ──────────
FIGLINK_DIR="$(cd "$SCRIPT_DIR/../figlink-codebase" && pwd -P)" || exit 1

# Install before opening another terminal, so a failure stays visible here.
if [ ! -d "$FIGLINK_DIR/link-server/node_modules" ]; then
    echo "  Installing Figlink dependencies..."
    (cd "$FIGLINK_DIR/link-server" && npm install) || exit 1
fi
if [ ! -d "$SCRIPT_DIR/node_modules" ]; then
    echo "  Installing MCP dependencies..."
    npm install || exit 1
fi

echo "  Starting Figlink server on ws://localhost:9001..."
# Pass paths as arguments, never interpolate them into AppleScript source.
# The launcher restores Finder's Node paths and also checks host dependencies.
if ! osascript - "$FIGLINK_DIR/Mac Start Figlink.command" "$PATH" <<'APPLESCRIPT'
on run argv
    tell application "Terminal"
        do script "export PATH=" & quoted form of (item 2 of argv) & "; /bin/bash " & quoted form of (item 1 of argv)
    end tell
end run
APPLESCRIPT
then
    echo "  Could not open Terminal to start Figlink. Check Terminal automation permissions."
    exit 1
fi

# ── 3. Access token (required once the server is exposed through a tunnel) ──
if [ -z "$FIGLINK_MCP_TOKEN" ]; then
    FIGLINK_MCP_TOKEN="$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")" || exit 1
    [ -n "$FIGLINK_MCP_TOKEN" ] || exit 1
fi
export FIGLINK_MCP_TOKEN

# ── 4. Start MCP server ─────────────────────────────────────────
echo ""
echo "  Starting MCP server on http://localhost:39399"
echo ""
echo "  ------------------------------------------------------------"
echo ""
echo "  NEXT: Expose to the web with ngrok."
echo ""
echo "  Run from any terminal:"
echo "    ngrok http 127.0.0.1:39399"
echo ""
echo "  Copy the Forwarding URL (e.g. https://xxxx.ngrok-free.app), add"
echo "      /?token=$FIGLINK_MCP_TOKEN"
echo "  to the end, and paste the result into your web AI's MCP endpoint field."
echo "  Anyone with that token can control your open Figma file. Keep it private."
echo ""
echo "  ------------------------------------------------------------"
echo ""

node server.js
