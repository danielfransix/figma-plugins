#!/usr/bin/env node
// Figlink — Launcher & Watcher
// Starts the link server and watches source files for changes.

// Check before loading host modules, installing dependencies or prompting for a
// token. node:sqlite DatabaseSync is provided by the supported Node runtime.
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13)) {
  console.error(`\n  FigLink requires Node.js 22.13.0 or newer. This terminal is using ${process.version}.`);
  console.error('  Install a supported Node.js release from https://nodejs.org/en/download, then reopen this terminal.');
  console.error('  The conversation store uses Node\'s built-in SQLite; no native npm database build is needed.\n');
  process.exit(1);
}

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const figmaToken = require('./lib/figma-token');
const { createDevWatcher } = require('./lib/dev-watch');
const DEV_WATCH = process.argv.includes('--watch') || process.env.FIGLINK_DEV_WATCH === '1';

// ─── Paths ────────────────────────────────────────────────────────────────────

const ROOT             = __dirname;
const SERVER_DIR       = path.join(ROOT, 'link-server');
const SERVER_FILE      = path.join(SERVER_DIR, 'server.js');
const PLUGIN_DIR       = path.join(ROOT, 'figma-plugin');
const PLUGIN_CODE      = path.join(PLUGIN_DIR, 'code.js');
const NODE_MODS        = path.join(SERVER_DIR, 'node_modules');
const PROMPTS_DIR      = path.join(ROOT, 'prompts');
const SYSTEM_PROMPT    = path.join(PROMPTS_DIR, 'system.md');
const AGENT_DIR        = path.join(ROOT, 'agent-host');
const AGENT_FILE       = path.join(AGENT_DIR, 'server.js');
const AGENT_NODE_MODS  = path.join(AGENT_DIR, 'node_modules');
const AGENT_PORT       = parseInt(process.env.FIGLINK_AGENT_PORT || '9002', 10);

// ─── ANSI helpers ─────────────────────────────────────────────────────────────

const P  = '\x1b[38;2;139;92;246m\x1b[1m'; // purple bold  (#8B5CF6)
const LP = '\x1b[38;2;196;181;253m';        // light purple (#C4B5FD)
const W  = '\x1b[38;2;255;255;255m\x1b[1m'; // white bold
const D  = '\x1b[2m';                       // dim
const Y  = '\x1b[38;2;251;191;36m';         // yellow (#FBBf24)
const G  = '\x1b[38;2;74;222;128m';         // green
const R  = '\x1b[0m';                       // reset

// ─── Banner ───────────────────────────────────────────────────────────────────

function printBanner() {
  const lines = [
    '',
    `${P}  ╔═══════════════════════════════════════════════╗${R}`,
    `${P}  ║${R}                                               ${P}║${R}`,
    `${P}  ║${R}  ${W}Figlink${R}                                      ${P}║${R}`,
    `${P}  ║${R}                                               ${P}║${R}`,
    `${P}  ║${R}  ${LP}Design <-> Code, linked in real time.${R}        ${P}║${R}`,
    `${P}  ║${R}                                               ${P}║${R}`,
    `${P}  ╠═══════════════════════════════════════════════╣${R}`,
    `${P}  ║${R}                                               ${P}║${R}`,
    `${P}  ║${R}  ${D}Author: Daniel Fransix │ x.com/danielfransix ${R}${P}║${R}`,
    `${P}  ║${R}                                               ${P}║${R}`,
    `${P}  ║${R}  ${D}Buy me a Coffee:                             ${R}${P}║${R}`,
    `${P}  ║${R}  ${D}danielfransix.short.gy/buy-coffee            ${R}${P}║${R}`,
    `${P}  ║${R}                                               ${P}║${R}`,
    `${P}  ╚═══════════════════════════════════════════════╝${R}`,
    '',
  ];
  lines.forEach(l => console.log(l));
}

function log(color, msg) {
  const colors = { purple: P, yellow: Y, green: G, dim: D, white: W };
  console.log(`${colors[color] || ''}${msg}${R}`);
}

// ─── System prompt check ─────────────────────────────────────────────────────

function checkSystemPrompt() {
  if (!fs.existsSync(SYSTEM_PROMPT)) {
    log('yellow', `  ⚠  prompts/system.md not found — AI will not receive system context.`);
  }
}

// ─── Dependency check ─────────────────────────────────────────────────────────

function ensureDeps() {
  if (!fs.existsSync(NODE_MODS)) {
    log('yellow', '  Installing link-server dependencies…');
    try {
      execSync('npm install', { cwd: SERVER_DIR, stdio: 'inherit' });
      log('green', '  Dependencies installed.\n');
    } catch (e) {
      console.error('  Failed to install dependencies. Run: cd link-server && npm install');
      process.exit(1);
    }
  }
}

// Agent host (built-in chat) dependencies. Failure here must not stop the link server.
function ensureAgentDeps() {
  if (!fs.existsSync(AGENT_FILE) || fs.existsSync(AGENT_NODE_MODS)) return true;
  log('yellow', '  [agent-host] Installing dependencies…');
  try {
    execSync('npm install', { cwd: AGENT_DIR, stdio: 'inherit' });
    log('green', '  [agent-host] Dependencies installed.\n');
    return true;
  } catch (e) {
    console.error('  [agent-host] Failed to install dependencies. Run: cd agent-host && npm install');
    return false;
  }
}

// ─── Port cleanup ─────────────────────────────────────────────────────────────

const PORT = parseInt(process.env.FIGLINK_PORT || '9001', 10);

function killPortHolders(port) {
  try {
    if (process.platform === 'win32') {
      const out = execSync(`netstat -ano`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      const pids = new Set();
      for (const line of out.split('\n')) {
        if (!line.includes(`:${port} `) || !line.includes('LISTENING')) continue;
        const parts = line.trim().split(/\s+/);
        const pid = parts[parts.length - 1];
        if (pid && /^\d+$/.test(pid) && pid !== '0') pids.add(pid);
      }
      for (const pid of pids) {
        try { execSync(`taskkill /F /PID ${pid}`, { stdio: 'pipe' }); } catch (_) {}
      }
    } else {
      execSync(`lsof -ti tcp:${port} | xargs kill -9`, { shell: true, stdio: 'pipe' });
    }
  } catch (_) {
    // No process was using the port — nothing to do
  }
}

function isPortInUse(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('error', () => resolve(false));
  });
}

// Only a Figlink link server answers list_connected_files, so this tells a stale
// Figlink apart from an unrelated program that happens to use the port.
function portHolderIsFiglink(port) {
  const WebSocket = require('./link-server/node_modules/ws');
  return new Promise((resolve) => {
    let ws;
    const timer = setTimeout(() => finish(false), 1500);
    function finish(answer) {
      clearTimeout(timer);
      try { ws.terminate(); } catch (_) {}
      resolve(answer);
    }
    try { ws = new WebSocket(`ws://127.0.0.1:${port}`); } catch (_) { return finish(false); }
    ws.on('open', () => ws.send(JSON.stringify({ id: 'probe', command: 'list_connected_files' })));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.id === 'probe' && Array.isArray(msg.result)) finish(true);
      } catch (_) {}
    });
    ws.on('error', () => finish(false));
  });
}

// ─── Server process ───────────────────────────────────────────────────────────

let serverProcess = null;
let restarting = false;
let recentExits = [];
let hostChangePending = false;

async function startServer() {
  if (serverProcess) {
    serverProcess.removeAllListeners();
    try { serverProcess.kill('SIGTERM'); } catch (_) {}
  }

  if (await isPortInUse(PORT)) {
    if (await portHolderIsFiglink(PORT)) {
      if (DEV_WATCH) {
        log('yellow', `  [Watch] A Figlink relay already owns port ${PORT}; leaving it running. This launcher cannot auto-reload it.`);
        return;
      }
      killPortHolders(PORT); // a previous Figlink server (or the child we just stopped)
      await new Promise((r) => setTimeout(r, 300));
    } else {
      console.error(`\n  Port ${PORT} is in use by another program (not Figlink). Close it, then start Figlink again.`);
      process.exit(1);
    }
  }

  serverProcess = spawn(process.execPath, [SERVER_FILE], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    cwd: SERVER_DIR,
  });

  serverProcess.on('exit', (code, signal) => {
    serverProcess = null;
    if (code === 75) {
      log('green', '\n  [Watch] Link server drained — applying update…');
      void startServer();
      return;
    }
    // Auto-restart on unexpected crashes (not on our own SIGTERM or during restart)
    if (signal === 'SIGTERM' || restarting) return;
    const now = Date.now();
    recentExits = recentExits.filter((t) => now - t < 15000);
    recentExits.push(now);
    if (recentExits.length >= 4) {
      console.error('\n  [Figlink] The link server keeps crashing — giving up. Check the messages above.');
      process.exit(1);
    }
    setTimeout(() => {
      log('yellow', '\n  [Figlink] Server exited unexpectedly — restarting…');
      startServer();
    }, 1000);
  });
}

function restartServer() {
  if (DEV_WATCH) {
    log('yellow', '  [Watch] Relay source changed. Restart this launcher manually after all agent and Figma work is idle; the running relay and host were kept.');
    return;
  }
  requestRelayReload();
}

function requestRelayReload() {
  if (!serverProcess?.connected) return;
  log('yellow', '\n  [Watch] Link server update queued; waiting for active Figma commands to finish…');
  sendReloadMessage(serverProcess, { type: 'dev_reload' });
}

// ─── Agent host process (built-in chat) ───────────────────────────────────────
// Runs next to the link server. Its output (including the pairing token banner)
// goes straight to this terminal. Development watch requests a restart only at
// an idle boundary, so active provider turns and children are never killed.

let agentProcess = null;
let agentStopping = false;
let agentExits = [];

async function startAgentHost() {
  if (await isPortInUse(AGENT_PORT)) {
    log('yellow', `  [agent-host] Port ${AGENT_PORT} is already in use (agent host already running?). Not starting a second one.`);
    log('white', `  Copy its existing pairing token without stopping it:`);
    log('white', `  node "${path.join(AGENT_DIR, 'pairing.js')}" --copy`);
    return;
  }
  log('purple', `  [agent-host] Starting built-in chat host on ws://127.0.0.1:${AGENT_PORT} …`);
  agentProcess = spawn(process.execPath, [AGENT_FILE], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    cwd: AGENT_DIR,
  });
  agentProcess.on('exit', (code, signal) => {
    agentProcess = null;
    if (code === 75 && !agentStopping) {
      hostChangePending = false;
      log('green', '\n  [Watch] Agent host idle — applying update. Chats reconnect to their saved sessions.');
      void startAgentHost();
      return;
    }
    if (agentStopping || signal === 'SIGTERM') return;
    const now = Date.now();
    agentExits = agentExits.filter((t) => now - t < 15000);
    agentExits.push(now);
    if (agentExits.length >= 4) {
      console.error('\n  [agent-host] The agent host keeps crashing — giving up. The link server keeps running.');
      return;
    }
    setTimeout(() => {
      log('yellow', '\n  [agent-host] Exited unexpectedly — restarting…');
      startAgentHost();
    }, 1000);
  });
  agentProcess.on('message', message => {
    if (message?.type === 'dev_reload_pending') log('dim', '  [Watch] Agent host update queued; active turns, tools, requests and subagents will finish first.');
    if (message?.type === 'dev_reload_error') console.error('  [Watch] Agent host reload failed: ' + message.message);
  });
}

function requestAgentReload() {
  if (!agentProcess?.connected) {
    log('yellow', '  [Watch] The running agent host is not owned by this launcher; leaving it running. Restart its own launcher when idle to apply host changes.');
    return;
  }
  sendReloadMessage(agentProcess, { type: 'dev_reload' });
}

function sendReloadMessage(child, message) {
  if (!child?.connected) return;
  try { child.send(message, error => { if (error) log('yellow', '  [Watch] Reload IPC unavailable: ' + error.message); }); }
  catch (error) { log('yellow', '  [Watch] Reload IPC unavailable: ' + error.message); }
}

function cancelPendingReload() {
  sendReloadMessage(agentProcess, { type: 'dev_reload_cancel' });
}

function applyPendingReloads() {
  if (hostChangePending) requestAgentReload();
}

function runNode(args, cwd = ROOT) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Node command exited with code ' + code)));
  });
}

// ─── Code-change notification ─────────────────────────────────────────────────

function notifyCodeChanged() {
  console.log('');
  log('yellow', '  ┌─────────────────────────────────────────────────┐');
  log('yellow', '  │  ⚠  Plugin source or UI was updated            │');
  log('yellow', '  │                                                  │');
  log('white',  '  │  Close and re-run the Figma plugin to apply      │');
  log('white',  '  │  the latest changes.                             │');
  log('white',  '  │                                                  │');
  log('dim',    '  │  Shortcut: ⌘⌥P (Mac)  ·  Ctrl+Alt+P (Windows)  │');
  log('yellow', '  └─────────────────────────────────────────────────┘');
  console.log('');

  // Notify the plugin UI via IPC → server broadcasts to connected plugin
  if (serverProcess && serverProcess.connected) {
    try {
      serverProcess.send({ type: 'code_changed' });
    } catch (e) {
      console.error('  [Figlink] IPC send failed:', e.message);
    }
  }
}

// ─── File watchers ────────────────────────────────────────────────────────────

let serverRestartTimer = null;
let notifyTimer = null;
let devWatcher = null;

function watchFiles() {
  if (DEV_WATCH) {
    devWatcher = createDevWatcher({
      root: ROOT,
      build: () => runNode([path.join(ROOT, 'chat-ui', 'build.js')], path.join(ROOT, 'chat-ui')),
      validate: async files => {
        for (const file of files) {
          if (file.endsWith('.json')) JSON.parse(fs.readFileSync(file, 'utf8'));
          else await runNode(['--check', file]);
        }
      },
      requestHostReload: () => { hostChangePending = true; },
      requestRelayReload: restartServer,
      cancelReload: cancelPendingReload,
      afterUpdate: applyPendingReloads,
      notifyPlugin: notifyCodeChanged,
      log: message => log('yellow', '  ' + message),
    }).start();
    log('dim', '  [Watch] Development watch: UI sources rebuild; the owned agent host reloads only when idle.');
    log('dim', '  [Watch] Relay source changes require a manual launcher restart after work is idle.');
    log('dim', '  [Watch] Figma plugin code/UI changes still need close and rerun in Figma.\n');
    return;
  }
  // Watch link-server directory for server.js changes
  fs.watch(SERVER_DIR, (event, filename) => {
    if (filename === 'server.js') {
      clearTimeout(serverRestartTimer);
      serverRestartTimer = setTimeout(restartServer, 300);
    }
  });

  // Watch figma-plugin directory for code.js changes
  fs.watch(PLUGIN_DIR, (event, filename) => {
    if (filename === 'code.js') {
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(notifyCodeChanged, 300);
    }
  });

  log('dim', '  [Watch] Watching link-server/server.js and figma-plugin/code.js');
  log('dim', '  [Watch] Server auto-restarts on server.js changes.');
  log('dim', '  [Watch] You will be prompted to reload the plugin on code.js changes.\n');
}

// ─── Graceful shutdown ────────────────────────────────────────────────────────

function shutdown() {
  console.log('');
  log('dim', '  [Figlink] Shutting down…');
  devWatcher?.close();
  if (serverProcess) {
    try { serverProcess.kill('SIGTERM'); } catch (_) {}
  }
  agentStopping = true;
  if (agentProcess) {
    try { agentProcess.kill('SIGTERM'); } catch (_) {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ─── Mac double-click hint ────────────────────────────────────────────────────

function checkMacLauncher() {
  if (process.platform !== 'darwin') return;
  const commandFile = path.join(ROOT, 'Mac Start Figlink.command');
  if (!fs.existsSync(commandFile)) return;
  try {
    fs.accessSync(commandFile, fs.constants.X_OK);
    // Already executable — no hint needed
  } catch {
    console.log(`${Y}  ⓘ  To enable double-click launch on Mac, run this once in Terminal:${R}`);
    console.log(`${W}     chmod +x "${commandFile}"${R}`);
    console.log('');
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

printBanner();
checkMacLauncher();
ensureDeps();
checkSystemPrompt();
(async () => {
  // Children inherit process.env, so FIGMA_TOKEN reaches them without being printed.
  figmaToken.loadEnv();
  try { await figmaToken.ensureFigmaToken(); } catch (_) {} // never blocks startup
  log('purple', '  Starting link server…\n');
  startServer();
  watchFiles();
  if (fs.existsSync(AGENT_FILE) && ensureAgentDeps()) startAgentHost();
})();
