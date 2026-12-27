'use strict';
// tools/bulk-operations.js run as a real CLI against a private relay, with code.js on the in-memory mock as the plugin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { startLinkServer, connect, ROOT } = require('./helpers/servers');
const { loadPlugin } = require('./helpers/figma-mock');

const BULK = path.join(ROOT, 'figlink-codebase', 'tools', 'bulk-operations.js');

async function withPlugin(fn) {
  const link = await startLinkServer();
  try {
    const p = loadPlugin({}, {}, (env) => { env.figma.loadAllPagesAsync = async () => {}; });
    const conn = await connect(link.url);
    conn.send({ type: 'register', role: 'plugin', fileKey: 'BULK', fileName: 'BULK' });
    await conn.next((m) => m.type === 'registered');
    const commands = [];
    conn.ws.on('message', async (raw) => {
      const m = JSON.parse(raw.toString());
      if (!m.command) return;
      commands.push(m.command);
      try { conn.send({ id: m.id, result: await p.call(m.command, m.params) }); } catch (e) { conn.send({ id: m.id, error: e.message }); }
    });
    await fn({ link, p, commands });
  } finally { link.stop(); }
}

function bulk(link, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BULK, ...args], { env: { ...process.env, FIGLINK_URL: link.url } });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const text = (p, chars) => { const t = new p.MockText(); t._chars = chars; p.figma.currentPage.appendChild(t); return t; };

test('replace_text sends bulk_set_characters, handles an empty text layer and reports failures', async () => {
  await withPlugin(async ({ link, p, commands }) => {
    const full = text(p, 'Old');
    const empty = text(p, '');
    const map = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'figlink-bulk-')), 'map.json');
    fs.writeFileSync(map, JSON.stringify({ [full.id]: 'New', [empty.id]: 'Filled', 'nope:1': 'x' }));
    const r = await bulk(link, ['replace_text', map]);
    assert.equal(full.characters, 'New');
    assert.equal(empty.characters, 'Filled');
    assert.ok(commands.includes('bulk_set_characters'));
    assert.ok(!commands.includes('figma_execute'));
    assert.match(r.stdout, /modified: 2, failed: 1/);
    assert.match(r.stdout, /failed nope:1: /);
    assert.equal(r.code, 1);
  });
});

test('set_property reports how many nodes rejected the value', async () => {
  await withPlugin(async ({ link, p }) => {
    const ok = new p.MockNode('FRAME', { clipContent: true });
    p.figma.currentPage.appendChild(ok);
    const bad = new p.MockNode('FRAME');
    Object.defineProperty(bad, 'clipContent', { get: () => true, set() { throw new Error('read only'); } });
    p.figma.currentPage.appendChild(bad);
    const r = await bulk(link, ['set_property', 'clipContent', 'false', 'FRAME']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /modified: 1, failed: 1/);
    assert.match(r.stdout, /1 node\(s\) rejected the value/);
    assert.equal(ok.clipContent, false);
  });
});

function connectorFixture(p) {
  const page = p.figma.currentPage;
  const start = new p.MockNode('SPEC_BLOCK', {
    absoluteBoundingBox: { x: 0, y: 50, width: 100, height: 100 },
  });
  const end = new p.MockNode('SPEC_BLOCK', {
    absoluteBoundingBox: { x: 300, y: 100, width: 100, height: 100 },
  });
  const previousStart = { endpointNodeId: page.id, position: { x: 120, y: 100 } };
  const previousEnd = { endpointNodeId: page.id, position: { x: 280, y: 100 } };
  const connector = new p.MockNode('CONNECTOR', {
    connectorStart: previousStart,
    connectorEnd: previousEnd,
    connectorEndStrokeCap: 'ARROW_LINES',
    text: { characters: 'Existing label' },
  });
  for (const node of [start, end, connector]) page.appendChild(node);
  return { start, end, connector, previousStart, previousEnd };
}

test('attach_connector connects existing Design spec blocks using automatic or explicit magnets', async () => {
  await withPlugin(async ({ link, p }) => {
    const { start, end, connector } = connectorFixture(p);
    const args = ['--file', 'BULK', 'attach_connector', connector.id, start.id, end.id];

    const automatic = await bulk(link, args);
    assert.equal(automatic.code, 0, automatic.stderr);
    assert.equal(connector.connectorStart.endpointNodeId, start.id);
    assert.equal(connector.connectorStart.magnet, 'RIGHT');
    assert.equal(connector.connectorEnd.endpointNodeId, end.id);
    assert.equal(connector.connectorEnd.magnet, 'LEFT');

    const explicit = await bulk(link, [...args, 'TOP', 'BOTTOM']);
    assert.equal(explicit.code, 0, explicit.stderr);
    assert.equal(connector.connectorStart.magnet, 'TOP');
    assert.equal(connector.connectorEnd.magnet, 'BOTTOM');
    assert.equal(connector.connectorEndStrokeCap, 'ARROW_LINES');
    assert.equal(connector.text.characters, 'Existing label');
    assert.equal(p.figma.currentPage.children.length, 3);
  });
});

test('attach_connector preserves both endpoints after validation or a failed attachment', async () => {
  await withPlugin(async ({ link, p }) => {
    const { start, end, connector, previousStart, previousEnd } = connectorFixture(p);
    const args = ['--file', 'BULK', 'attach_connector', connector.id, start.id];

    const invalid = await bulk(link, [...args, '999:999']);
    assert.equal(invalid.code, 1);
    assert.deepEqual(connector.connectorStart, previousStart);
    assert.deepEqual(connector.connectorEnd, previousEnd);

    Object.defineProperty(connector, 'connectorEnd', {
      get: () => previousEnd,
      set(value) {
        if (value.endpointNodeId === end.id) throw new Error('Figma rejected the destination');
      },
    });
    const rejected = await bulk(link, [...args, end.id]);
    assert.equal(rejected.code, 1);
    assert.match(rejected.stderr, /Figma rejected the destination/);
    assert.deepEqual(connector.connectorStart, previousStart);
    assert.deepEqual(connector.connectorEnd, previousEnd);
  });
});
