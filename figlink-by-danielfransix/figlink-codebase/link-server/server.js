const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('UNHANDLED REJECTION:', err);
});

const PORT = parseInt(process.env.FIGLINK_PORT || '9001', 10);

// Figlink drives a live design file, so the relay only listens on loopback and
// only accepts browser pages it recognises (see classifyOrigin).
const LOOPBACK_HOSTS = ['127.0.0.1', '::1'];
const EXTRA_ORIGINS = (process.env.FIGLINK_ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const plugins = new Map(); // fileKey → { ws, name, editorType, idSource, instanceId }
const pending = new Map(); // id → { sender: ws, target: ws, createdAt }
let reloading = false;
let reloadTimer = null;
let reloadUncertain = false;
let activeReplies = 0;

// Pending entries older than this are answered with a timeout error (e.g. hung plugin).
// Longer than the slowest client timeout (bulk operations wait up to 40 minutes), so a live request is never reaped.
const PENDING_TTL_MS = parseInt(process.env.FIGLINK_PENDING_TTL_MS || String(45 * 60 * 1000), 10);
setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of pending) {
    if (now - entry.createdAt > PENDING_TTL_MS) {
      reloadUncertain = true;
      send(entry.sender, { id, error: 'Request timed out — plugin did not respond in time.', code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true });
      pending.delete(id);
    }
  }
}, 10000).unref();

const SYSTEM_PROMPT_PATH = path.join(__dirname, '..', 'prompts', 'system.md');

function send(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  activeReplies++;
  try {
    ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload), () => { activeReplies--; });
  } catch { activeReplies--; }
}

// ─── Origin policy ────────────────────────────────────────────────────────────
// Browsers always send an Origin header on WebSocket handshakes, so this stops any
// website from driving Figma through localhost.
//   trusted      Node clients (no Origin), Figma itself, loopback pages, FIGLINK_ALLOWED_ORIGINS
//   plugin-only  opaque origin ("null"), which is what a sandboxed plugin iframe may send.
//                May register as a plugin but may not issue commands.
//   rejected     everything else
function classifyOrigin(origin) {
  if (!origin) return 'trusted';
  const value = origin.toLowerCase();
  if (value === 'null') return 'plugin-only';
  if (EXTRA_ORIGINS.includes(value)) return 'trusted';
  try {
    const host = new URL(value).hostname.replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return 'trusted';
    if (host === 'figma.com' || host.endsWith('.figma.com')) return 'trusted';
    if (EXTRA_ORIGINS.includes(host)) return 'trusted';
  } catch (_) { /* fall through */ }
  return 'rejected';
}

// ─── Registry helpers ─────────────────────────────────────────────────────────

function unregisterPlugin(ws) {
  const entry = plugins.get(ws._fileKey);
  if (entry && entry.ws === ws) {
    plugins.delete(ws._fileKey);
    console.log(`[Figlink] Plugin disconnected: ${entry.name}`);
  }
}

// File identity: the plugin sends a fileKey (the real Figma key, or an id it stored in the file),
// the editor type it runs in ("figma" = Design, "figjam"), where the id came from (idSource)
// and an instanceId that stays the same across that plugin run's reconnects.
function registerPlugin(ws, msg) {
  const fileKey = msg.fileKey || `unnamed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const fileName = msg.fileName || 'Unknown File';
  const editorType = typeof msg.editorType === 'string' ? msg.editorType : 'figma';
  const idSource = typeof msg.idSource === 'string' ? msg.idSource : 'figma';
  const instanceId = typeof msg.instanceId === 'string' ? msg.instanceId : null;

  // A stored id is copied when a file is duplicated. If another live connection from a
  // different plugin run already holds this id, this is a different file: refuse the id
  // and let the plugin issue a fresh one. (Real Figma keys, and reconnects of the same run,
  // just replace the old socket.)
  const holder = plugins.get(fileKey);
  if (idSource === 'document' && holder && holder.ws !== ws && holder.ws.readyState === WebSocket.OPEN
      && holder.instanceId && instanceId && holder.instanceId !== instanceId) {
    console.log(`[Figlink] Id clash for "${fileName}" (${fileKey}); asking the plugin for a new id`);
    send(ws, { type: 'id_conflict', fileKey });
    return;
  }

  // The plugin UI may announce itself before the file identity is known and again
  // afterwards. Keep only the latest identity for this socket.
  if (ws._fileKey && ws._fileKey !== fileKey) unregisterPlugin(ws);
  plugins.set(fileKey, { ws, name: fileName, editorType, idSource, instanceId }); // a reconnect replaces the old socket
  ws._role = 'plugin';
  ws._fileKey = fileKey;
  console.log(`[Figlink] Plugin registered: ${fileName} [${editorType}] (${fileKey})`);
  send(ws, { type: 'registered', role: 'plugin', fileKey, fileName, editorType });
}

function describeFile(fileKey, entry) {
  return `"${entry.name}" (${entry.editorType === 'figjam' ? 'FigJam' : 'Design'}, key ${fileKey})`;
}

// Picks the file a command is for. Files are matched by key only: names repeat ("Untitled"),
// so a name is never used to choose a file.
function resolveTarget(msg) {
  const all = [...plugins.entries()];
  if (msg.fileKey) {
    const entry = plugins.get(msg.fileKey);
    if (entry) return { entry };
    return { error: `File key "${msg.fileKey}" is not connected. Connected: ${all.length ? all.map(([k, e]) => describeFile(k, e)).join('; ') : 'none'}. Use list_connected_files for the keys.` };
  }
  if (all.length === 1) return { entry: all[0][1] };
  if (all.length === 0) return { error: 'No Figma plugin connected. Open the Figlink plugin in Figma first.' };
  return { error: `Multiple files connected: ${all.map(([k, e]) => describeFile(k, e)).join('; ')}. Specify --file <fileKey>.` };
}

// ─── Connections ──────────────────────────────────────────────────────────────

const wss = new WebSocket.Server({ noServer: true });

wss.on('connection', (ws) => {
  ws._promptSent = false;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch {
      console.warn(`[Figlink] Received unparseable message: ${raw.toString().slice(0, 120)}`);
      return;
    }

    // ── Plugin registration ───────────────────────────────────────────────────
    if (msg.type === 'register' && msg.role === 'plugin') {
      registerPlugin(ws, msg);
      return;
    }

    // ── Plugin sending a result back → route to the client that asked ─────────
    if (ws._role === 'plugin') {
      const entry = pending.get(msg.id);
      // Only the socket that received the command may answer it.
      if (entry && entry.target === ws) {
        pending.delete(msg.id); // Always clean up, even if the sender has since closed
        send(entry.sender, raw.toString());
      }
      return;
    }

    // ── Client: inject system prompt on first command ─────────────────────────
    if (!ws._promptSent && ws._policy === 'trusted') {
      ws._promptSent = true;
      try {
        const content = fs.readFileSync(SYSTEM_PROMPT_PATH, 'utf8');
        send(ws, { type: 'active_prompt', id: 'system', content });
      } catch (_) {
        // system.md not found — skip injection silently
      }
    }

    // ── Client sending a command ──────────────────────────────────────────────
    if (reloading) {
      send(ws, { id: msg.id, error: 'The link server is applying an update. Reconnect and try again.', code: 'SERVER_RELOADING' });
      return;
    }
    if (msg.id == null) {
      send(ws, { error: 'Missing id field' });
      return;
    }
    if (ws._policy !== 'trusted') {
      send(ws, { id: msg.id, error: 'This connection may only register a Figlink plugin; commands are not allowed from this origin.' });
      return;
    }
    if (typeof msg.command !== 'string' || !msg.command) {
      send(ws, { id: msg.id, error: 'Missing command field' });
      return;
    }

    // list_connected_files is answered directly by the server
    if (msg.command === 'list_connected_files') {
      const files = [...plugins.entries()].map(([fileKey, { name, editorType, idSource }]) => ({ fileKey, name, editorType, idSource }));
      send(ws, { id: msg.id, result: files });
      return;
    }

    const { entry: target, error } = resolveTarget(msg);
    if (error) {
      send(ws, { id: msg.id, error });
      return;
    }
    if (target.ws.readyState !== WebSocket.OPEN) {
      send(ws, { id: msg.id, error: 'Figma plugin not connected. Open the Figlink plugin in Figma first.' });
      return;
    }
    if (pending.has(msg.id)) {
      send(ws, { id: msg.id, error: `Request id "${msg.id}" is already in flight.` });
      return;
    }

    // Strip fileKey before forwarding to plugin — it doesn't need it
    const { fileKey: _fk, ...forwardMsg } = msg;
    pending.set(msg.id, { sender: ws, target: target.ws, createdAt: Date.now() });
    const forwardingFailed = () => {
      const entry = pending.get(msg.id);
      if (!entry || entry.target !== target.ws || entry.sender !== ws) return;
      pending.delete(msg.id);
      reloadUncertain = true;
      send(ws, { id: msg.id, error: 'Figma connection failed while forwarding the operation; its outcome is unknown.', code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true });
    };
    try { target.ws.send(JSON.stringify(forwardMsg), (error) => { if (error) forwardingFailed(); }); }
    catch { forwardingFailed(); }
  });

  ws.on('close', () => {
    // A disconnected caller does not mean its Figma operation stopped. Keep
    // tracking completion for reload safety; send() drops replies to that caller.
    if (ws._role !== 'plugin') return;

    const entry = plugins.get(ws._fileKey);
    const fileName = entry && entry.ws === ws ? entry.name : ws._fileKey;
    unregisterPlugin(ws);

    // Fail the requests that were sent to this socket.
    for (const [id, p] of pending) {
      if (p.target === ws) {
        reloadUncertain = true;
        send(p.sender, { id, error: `Figma plugin disconnected: ${fileName}`, code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true });
        pending.delete(id);
      }
    }
  });

  ws.on('error', (err) => console.error('[Figlink] WebSocket error:', err.message));
});

// ─── Listeners (loopback only) ────────────────────────────────────────────────

function onUpgrade(req, socket, head) {
  const origin = req.headers.origin;
  const policy = classifyOrigin(origin);
  if (policy === 'rejected') {
    console.warn(`[Figlink] Rejected connection from origin "${origin}". Set FIGLINK_ALLOWED_ORIGINS to allow it.`);
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws._policy = policy;
    wss.emit('connection', ws, req);
  });
}

function listen(host, { required }) {
  return new Promise((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(426, { 'Content-Type': 'text/plain' });
      res.end('Figlink link server: WebSocket connections only.');
    });
    server.on('upgrade', onUpgrade);
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && required) {
        console.error(`[Figlink] Port ${PORT} already in use.`);
        process.exit(1);
      }
      resolve(false); // optional stack (e.g. IPv6 disabled) — carry on without it
    });
    server.listen(PORT, host, () => resolve(true));
  });
}

(async () => {
  const [v4, v6] = await Promise.all([
    listen(LOOPBACK_HOSTS[0], { required: true }),
    listen(LOOPBACK_HOSTS[1], { required: false }),
  ]);
  if (!v4 && !v6) {
    console.error('[Figlink] Could not listen on a loopback address.');
    process.exit(1);
  }
  console.log(`[Figlink] Listening on ws://localhost:${PORT} (loopback only)`);
  if (process.send) process.send({ type: 'ready' });
})();

// IPC from start.js
process.on('message', (msg) => {
  if (msg?.type === 'dev_reload_cancel' && !reloading) {
    clearInterval(reloadTimer);
    reloadTimer = null;
    return;
  }
  if (msg?.type === 'dev_reload' && !reloadTimer) {
    const attempt = () => {
      if (pending.size || activeReplies || reloadUncertain) return;
      // Idle check and admission freeze are atomic in this event-loop turn.
      reloading = true;
      clearInterval(reloadTimer);
      setImmediate(() => process.exit(75));
    };
    reloadTimer = setInterval(attempt, 250);
    reloadTimer.unref?.();
    attempt();
    return;
  }
  if (msg && msg.type === 'code_changed') {
    let notified = 0;
    for (const { ws } of plugins.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'code_changed' }));
        notified++;
      }
    }
    if (notified > 0) console.log(`[Figlink] Code-change notification sent to ${notified} plugin(s).`);
  }
});
