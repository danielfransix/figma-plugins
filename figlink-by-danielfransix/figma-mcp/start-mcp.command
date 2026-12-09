#!/bin/bash
cd "$(dirname "$0")"

echo ""
echo "  ============================================================"
echo "    Figlink MCP — Expose Figma to Web AI Models"
echo "  ============================================================"
echo ""

# ── 1. Start Figlink link-server (ws://localhost:9001) ──────────
FIGLINK_DIR="$(dirname "$0")/../figlink-codebase"
cd "$FIGLINK_DIR"

if [ ! -d "link-server/node_modules" ]; then
    echo "  Installing Figlink dependencies..."
    (cd link-server && npm install)
fi

echo "  Starting Figlink server on ws://localhost:9001..."
osascript -e 'tell app "Terminal" to do script "cd \"'"$FIGLINK_DIR"'\" && node start.js"' > /dev/null 2>&1 || true

cd "$(dirname "$0")"

# ── 2. Install MCP deps if needed ───────────────────────────────
if [ ! -d "node_modules" ]; then
    echo "  Installing MCP dependencies..."
    npm install
    echo ""
fi

# ── 3. Access token (required once the server is exposed through a tunnel) ──
if [ -z "$FIGLINK_MCP_TOKEN" ]; then
    FIGLINK_MCP_TOKEN="$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")"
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
