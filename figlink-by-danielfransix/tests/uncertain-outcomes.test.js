'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter, once } = require('node:events');
const { startLinkServer, connect, ROOT, WS } = require('./helpers/servers');
const { FiglinkBridge } = require('../figma-mcp/bridge');
const { registerTools } = require('../figma-mcp/tools');
const SDK = path.join(ROOT, 'figma-mcp/node_modules/@modelcontextprotocol/sdk/dist/cjs');
const { McpServer } = require(path.join(SDK, 'server/mcp.js'));
const { Client } = require(path.join(SDK, 'client/index.js'));
const { InMemoryTransport } = require(path.join(SDK, 'inMemory.js'));

function isUnknown(error) {
  assert.equal(error.code, 'EXECUTION_OUTCOME_UNKNOWN');
  assert.equal(error.outcomeUnknown, true);
  return true;
}

test('relay TTL expiration is an unknown execution outcome, not a normal tool error', () => {
  let wss, reap, clock = 100;
  class Socket extends EventEmitter {
    constructor() { super(); this.readyState = 1; this._policy = 'trusted'; this.messages = []; }
    send(raw, callback) { this.messages.push(JSON.parse(raw)); callback?.(); }
    input(message) { this.emit('message', Buffer.from(JSON.stringify(message))); }
  }
  class Server extends EventEmitter { constructor() { super(); wss = this; } }
  const context = {
    require(name) {
      if (name === 'ws') return { OPEN: 1, Server };
      if (name === 'http') return { createServer() { const server = new EventEmitter(); server.listen = (_port, _host, done) => done(); return server; } };
      return require(name);
    },
    process: { env: { FIGLINK_PENDING_TTL_MS: '1' }, on() {}, exit(code) { throw new Error('unexpected exit ' + code); } },
    __dirname: path.join(ROOT, 'figlink-codebase/link-server'),
    Date: { now: () => clock }, console: { log() {}, warn() {}, error() {} },
    setInterval(fn) { reap = fn; return { unref() {} }; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(context.__dirname, 'server.js'), 'utf8'), context);
  const plugin = new Socket(), client = new Socket();
  wss.emit('connection', plugin); wss.emit('connection', client);
  plugin.input({ type: 'register', role: 'plugin', fileKey: 'fixture' });
  client.input({ id: 'operation', command: 'execute_code', params: { code: 'fixture' } });
  assert.ok(plugin.messages.some(message => message.id === 'operation'));
  clock += 2; reap();
  assert.ok(client.messages.some(message => message.id === 'operation' && message.outcomeUnknown === true && message.code === 'EXECUTION_OUTCOME_UNKNOWN'));
});

test('real relay marks an already-dispatched operation unknown when its plugin disconnects', async (t) => {
  const relay = await startLinkServer(); t.after(() => relay.stop());
  const plugin = await connect(relay.url), client = await connect(relay.url);
  t.after(async () => { await client.close(); });
  plugin.send({ type: 'register', role: 'plugin', fileKey: 'fixture' });
  await plugin.next(message => message.type === 'registered');
  client.send({ id: 'dispatched', command: 'execute_code', params: { code: 'fixture' } });
  await plugin.next(message => message.id === 'dispatched');
  await plugin.close();
  const reply = await client.next(message => message.id === 'dispatched');
  assert.equal(reply.code, 'EXECUTION_OUTCOME_UNKNOWN'); assert.equal(reply.outcomeUnknown, true);
  client.send({ id: 'not-dispatched', command: 'execute_code', params: {} });
  const rejected = await client.next(message => message.id === 'not-dispatched');
  assert.equal(rejected.outcomeUnknown, undefined, 'no target means no external operation started');
});

test('bridge preserves structured relay failures and marks its own dispatched timeout unknown', async (t) => {
  const server = new WS.WebSocketServer({ port: 0, host: '127.0.0.1' }); await once(server, 'listening');
  const bridge = new FiglinkBridge(`ws://127.0.0.1:${server.address().port}`);
  t.after(async () => { bridge.disconnect(); for (const peer of server.clients) peer.terminate(); await new Promise(resolve => server.close(resolve)); });
  const connected = once(server, 'connection'); bridge.connect();
  const [peer] = await connected; await once(bridge.ws, 'open');
  peer.on('message', raw => {
    const message = JSON.parse(raw);
    if (message.command === 'relay-error') peer.send(JSON.stringify({ id: message.id, error: 'Disconnected after dispatch', code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true }));
    if (message.command === 'validation') peer.send(JSON.stringify({ id: message.id, error: 'Unknown node' }));
  });
  await assert.rejects(bridge.sendCommand('relay-error', {}), isUnknown);
  await assert.rejects(bridge.sendCommand('validation', {}), error => { assert.equal(error.outcomeUnknown, undefined); return true; });
  await assert.rejects(bridge.sendCommand('timeout', {}, null, 10), isUnknown);
  const inFlight = bridge.sendCommand('disconnect', {}); bridge.disconnect();
  await assert.rejects(inFlight, isUnknown);
  await assert.rejects(bridge.sendCommand('never-sent', {}), error => { assert.equal(error.outcomeUnknown, undefined); return true; });
});

for (const mode of ['grouped', 'granular']) test(`${mode} MCP wire retains uncertainty metadata from direct operations and custom handlers`, async (t) => {
  const server = new McpServer({ name: 'fixture', version: '1' });
  let sends = 0;
  registerTools(server, async () => { sends++; throw Object.assign(new Error('External result was not confirmed'), { code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true }); }, mode);
  const client = new Client({ name: 'fixture', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (group, action, params) => client.callTool(mode === 'grouped'
    ? { name: `figma_${group}`, arguments: { action, params } }
    : { name: `figma_${action}`, arguments: params });
  const direct = await call('execute', 'execute', { code: 'fixture' });
  assert.equal(direct.isError, true); isUnknown(direct._meta);
  const custom = await call('capture', 'screenshot_by_link', { url: 'https://www.figma.com/design/abc/Fixture?node-id=1-2' });
  assert.equal(custom.isError, true); isUnknown(custom._meta);
  assert.equal(sends, 2);
  const invalid = await call('capture', 'screenshot_by_link', { url: 'not a figma URL' });
  assert.equal(invalid.isError, true); assert.equal(invalid._meta, undefined);
  assert.equal(sends, 2, 'invalid custom parameters cannot start an operation');
});
