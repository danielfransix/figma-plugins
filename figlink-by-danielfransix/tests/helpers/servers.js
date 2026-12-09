'use strict';
// Helpers that start the real link server / MCP server as child processes.

const { spawn } = require('child_process');
const net = require('net');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LINK_SERVER = path.join(ROOT, 'figlink-codebase', 'link-server', 'server.js');
const MCP_SERVER = path.join(ROOT, 'figma-mcp', 'server.js');
const WS = require(path.join(ROOT, 'figlink-codebase', 'link-server', 'node_modules', 'ws'));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
  });
}

function start(file, env, readyPattern) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`server did not become ready:\n${out}`)); }, 10000);
    const onData = (d) => {
      out += d.toString();
      if (readyPattern.test(out)) { clearTimeout(timer); resolve({ child, log: () => out, stop: () => child.kill() }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early (${code}):\n${out}`)); });
  });
}

async function startLinkServer() {
  const port = Number(process.env.FIGLINK_TEST_PORT) || await freePort();
  const srv = await start(LINK_SERVER, { FIGLINK_PORT: String(port) }, /Listening on/);
  return { ...srv, port, url: `ws://127.0.0.1:${port}` };
}

async function startMcpServer(env = {}) {
  const port = await freePort();
  const srv = await start(MCP_SERVER, { PORT: String(port), ...env }, /Ready/);
  return { ...srv, port, url: `http://127.0.0.1:${port}` };
}

// Small WebSocket wrapper: connect, send JSON, wait for the next matching message.
function connect(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WS(url, { headers });
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const i = waiters.findIndex((w) => w.pred(msg));
      if (i >= 0) waiters.splice(i, 1)[0].resolve(msg); else inbox.push(msg);
    });
    ws.on('open', () => resolve({
      ws,
      send: (m) => ws.send(JSON.stringify(m)),
      next: (pred = () => true, ms = 1500) => new Promise((res, rej) => {
        const i = inbox.findIndex(pred);
        if (i >= 0) return res(inbox.splice(i, 1)[0]);
        const w = { pred, resolve: res };
        waiters.push(w);
        setTimeout(() => { const k = waiters.indexOf(w); if (k >= 0) { waiters.splice(k, 1); rej(new Error('timeout waiting for message')); } }, ms);
      }),
      close: () => new Promise((r) => { ws.once('close', r); ws.close(); }),
    }));
    ws.on('unexpected-response', (_req, res) => reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { statusCode: res.statusCode })));
    ws.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { startLinkServer, startMcpServer, connect, sleep, freePort, ROOT, WS };
