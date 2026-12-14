"use strict";
// Read-only access to an existing host's pairing token. Never initializes,
// rotates or rewrites configuration, and never interrupts an active chat.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const WebSocket = require("ws");
const { resolveDataDir, assertRegularFile } = require("./lib/data-root");

function readPairingToken(dataDir = resolveDataDir()) {
  const file = path.join(dataDir, "config.json");
  try {
    assertRegularFile(file);
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data || typeof data.token !== "string" || data.token.length < 16) throw new Error("invalid token");
    return data.token;
  } catch {
    throw new Error("Could not read the existing FigLink pairing configuration. Use the same installation and FIGLINK_DATA_DIR as the running host; no configuration was changed.");
  }
}

function verifyPairingToken(token, options = {}) {
  const port = Number(options.port ?? process.env.FIGLINK_AGENT_PORT ?? 9002);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.reject(new Error("FIGLINK_AGENT_PORT must be a valid port number."));
  const Socket = options.WebSocket || WebSocket;
  return new Promise((resolve, reject) => {
    let ws, settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      try { ws?.close(); } catch { /* already closed */ }
      error ? reject(error) : resolve();
    };
    const timer = setTimeout(() => {
      finish(new Error("The FigLink host did not answer. Check that the launcher is running and FIGLINK_AGENT_PORT matches it."));
      try { ws?.terminate(); } catch { /* already closed */ }
    }, options.timeoutMs ?? 3000);
    try { ws = new Socket(`ws://127.0.0.1:${port}`); }
    catch { finish(new Error("Could not connect to the FigLink host.")); return; }
    ws.on("open", () => ws.send(JSON.stringify({ type: "hello", token, client: "pairing-helper", version: "1" })));
    ws.on("message", raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (message.type === "hello.ok") finish();
      else if (message.type === "hello.error") finish(new Error("This pairing token does not match the running host. Check the installation, FIGLINK_DATA_DIR and FIGLINK_AGENT_PORT; do not restart an active chat just to retrieve its token."));
    });
    ws.on("error", () => finish(new Error("Could not reach the FigLink host. Check that the launcher is running and FIGLINK_AGENT_PORT matches it.")));
    ws.on("close", () => finish(new Error("The FigLink host closed before pairing could be verified.")));
  });
}

function copyToken(token, options = {}) {
  const platform = options.platform || process.platform;
  const run = options.spawnSync || spawnSync;
  let command, args;
  if (platform === "win32") {
    command = "powershell.exe";
    args = ["-NoProfile", "-NonInteractive", "-Command", "$pairingValue = [Console]::In.ReadToEnd(); Set-Clipboard -Value $pairingValue"];
  } else if (platform === "darwin") { command = "/usr/bin/pbcopy"; args = []; }
  else throw new Error("Automatic clipboard copy is available on Windows and macOS. Use --show in a private terminal to copy the verified token manually.");
  const result = run(command, args, { input: token, encoding: "utf8", windowsHide: true, timeout: 5000, stdio: ["pipe", "pipe", "pipe"] });
  if (result.error || result.status !== 0) throw new Error("Could not copy to the clipboard. Use --show in a private terminal to copy the verified token manually.");
}

async function main(args = process.argv.slice(2), dependencies = {}) {
  const output = dependencies.output || console.log;
  if (args.includes("--help")) {
    output("Usage: node agent-host/pairing.js [--copy|--show]\nCopies the verified pairing token by default. --show explicitly displays it. Uses the existing installation, FIGLINK_DATA_DIR and FIGLINK_AGENT_PORT without restarting the host.");
    return;
  }
  if (args.length > 1 || args.some(arg => !["--copy", "--show"].includes(arg))) throw new Error("Use --copy or --show. Run with --help for usage.");
  (dependencies.loadEnv || require("../lib/figma-token").loadEnv)();
  const token = (dependencies.readToken || readPairingToken)();
  await (dependencies.verify || verifyPairingToken)(token);
  if (args[0] === "--show") output(token);
  else {
    (dependencies.copy || copyToken)(token);
    output("FigLink pairing token copied. Paste it into the other Figma app's Connect field. The running chats were not interrupted.");
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { readPairingToken, verifyPairingToken, copyToken, main };
