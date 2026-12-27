'use strict';
// tools/export.js run as a real CLI against a private relay, with code.js on the in-memory mock as the plugin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { startLinkServer, connect, ROOT } = require('./helpers/servers');
const { loadPlugin } = require('./helpers/figma-mock');

const EXPORT = path.join(ROOT, 'figlink-codebase', 'tools', 'export.js');

async function withPlugin(fn) {
  const link = await startLinkServer();
  try {
    const p = loadPlugin();
    const conn = await connect(link.url);
    conn.send({ type: 'register', role: 'plugin', fileKey: 'EXP', fileName: 'EXP' });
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

function exportCli(link, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [EXPORT, ...args], { env: { ...process.env, FIGLINK_URL: link.url } });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const imageNode = (p, name, hash) => {
  const n = new p.MockNode('RECTANGLE', { fills: [{ type: 'IMAGE', imageHash: hash }] });
  n.name = name;
  p.figma.currentPage.appendChild(n);
  return n;
};

test('export leaves layer names alone unless --rename is given', async () => {
  await withPlugin(async ({ link, p, commands }) => {
    const node = imageNode(p, 'Hero Image 2', 'h1');
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'figlink-export-'));

    const plain = await exportCli(link, [p.figma.currentPage.id, out]);
    assert.equal(plain.code, 0, plain.stderr);
    assert.equal(node.name, 'Hero Image 2');
    assert.ok(!commands.includes('rename_node'));
    assert.ok(fs.existsSync(path.join(out, 'hero-image.png')));

    const renamed = await exportCli(link, [p.figma.currentPage.id, out, '--rename']);
    assert.equal(renamed.code, 0, renamed.stderr);
    assert.equal(node.name, 'hero-image');
    assert.ok(commands.includes('rename_node'));
  });
});

test('export exits 1 when any node fails to export', async () => {
  await withPlugin(async ({ link, p }) => {
    imageNode(p, 'Good', 'h1');
    const bad = imageNode(p, 'Bad', 'h2');
    bad.exportAsync = async () => { throw new Error('cannot export'); };
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'figlink-export-'));

    const r = await exportCli(link, [p.figma.currentPage.id, out]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /1\/2 file\(s\) saved/);
    assert.ok(fs.existsSync(path.join(out, 'good.png')));
  });
});
