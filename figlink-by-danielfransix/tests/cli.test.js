'use strict';
// CLI tools: Figma URL parsing and the figma.js command line against a real relay.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const { startLinkServer, connect, ROOT } = require('./helpers/servers');

const { parseFigmaUrl, normalizeNodeId, isFigmaHost } = require(path.join(ROOT, 'figlink-codebase', 'tools', 'lib', 'figma-url.js'));
const FIGMA_CLI = path.join(ROOT, 'figlink-codebase', 'tools', 'figma.js');

test('parseFigmaUrl handles design, board, make, slides and proto URLs', () => {
  assert.deepEqual(parseFigmaUrl('https://www.figma.com/design/ABC/Name?node-id=488-513'), { fileKey: 'ABC', nodeId: '488:513', kind: 'design' });
  assert.equal(parseFigmaUrl('https://www.figma.com/board/BRD/Jam').kind, 'board');
  assert.equal(parseFigmaUrl('https://www.figma.com/make/MK/App').fileKey, 'MK');
  assert.equal(parseFigmaUrl('https://www.figma.com/slides/SL/Deck?node-id=3-4').nodeId, '3:4');
  assert.equal(parseFigmaUrl('https://figma.com/proto/PR/Flow').fileKey, 'PR');
  assert.equal(parseFigmaUrl('https://figma.com/file/OLD/Legacy').fileKey, 'OLD');
});

test('parseFigmaUrl returns the branch key for branch URLs', () => {
  assert.equal(parseFigmaUrl('https://www.figma.com/design/MAIN/branch/BR1/Name?node-id=1-2').fileKey, 'BR1');
});

test('node ids keep every dash-to-colon conversion, including instance ids', () => {
  assert.equal(normalizeNodeId('I5666-180910;1-10515'), 'I5666:180910;1:10515');
  assert.equal(normalizeNodeId('488%3A513'), '488:513');
  assert.equal(normalizeNodeId('1:2'), '1:2');
  assert.equal(normalizeNodeId(null), null);
});

test('look-alike hosts are not Figma', () => {
  assert.equal(isFigmaHost('evil-figma.com'), false);
  assert.equal(isFigmaHost('figma.com.evil.example'), false);
  assert.equal(isFigmaHost('www.figma.com'), true);
  assert.equal(parseFigmaUrl('https://evil-figma.com/design/ABC/x').fileKey, null);
  assert.equal(parseFigmaUrl('not a url').fileKey, null);
});

function cli(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [FIGMA_CLI, ...args], { env: { ...process.env, ...env } });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

// The relay prints the active prompt before the first result; drop it to get at the JSON.
const resultOf = (stdout) => JSON.parse(stdout.replace(/--- Active Prompt:[\s\S]*?--- End Prompt ---/, '').trim());

test('figma.js parse_link works offline and exits 1 for a non-Figma URL', async () => {
  const ok = await cli(['parse_link', 'https://www.figma.com/design/ABC/x?node-id=1-2'], { FIGLINK_URL: 'ws://127.0.0.1:1' });
  assert.equal(ok.code, 0);
  assert.equal(JSON.parse(ok.stdout).nodeId, '1:2');
  const bad = await cli(['parse_link', 'https://evil-figma.com/design/ABC/x'], { FIGLINK_URL: 'ws://127.0.0.1:1' });
  assert.equal(bad.code, 1);
});

test('figma.js sends a command to the plugin selected by --file (key or URL) and prints the result', async () => {
  const link = await startLinkServer();
  try {
    const answered = [];
    for (const key of ['FILE-ONE', 'FILE-TWO']) {
      const p = await connect(link.url);
      p.send({ type: 'register', role: 'plugin', fileKey: key, fileName: key });
      await p.next((m) => m.type === 'registered');
      p.ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.command) { answered.push([key, m.command, m.params]); p.send({ id: m.id, result: { from: key } }); }
      });
    }
    const env = { FIGLINK_URL: link.url };
    const byKey = await cli(['--file', 'FILE-TWO', 'get_nodes', '{"nodeId":"1:1"}'], env);
    assert.equal(byKey.code, 0, byKey.stderr);
    assert.deepEqual(resultOf(byKey.stdout), { from: 'FILE-TWO' });
    const byUrl = await cli(['--file', 'https://www.figma.com/design/FILE-ONE/Name?node-id=1-2', 'ping'], env);
    assert.deepEqual(resultOf(byUrl.stdout), { from: 'FILE-ONE' });
    assert.deepEqual(answered.map((a) => [a[0], a[1]]), [['FILE-TWO', 'get_nodes'], ['FILE-ONE', 'ping']]);
    assert.deepEqual(answered[0][2], { nodeId: '1:1' });
  } finally {
    link.stop();
  }
});

test('figma.js reports a failure and exit code 1 when no plugin is connected', async () => {
  const link = await startLinkServer();
  try {
    const res = await cli(['ping'], { FIGLINK_URL: link.url });
    assert.equal(res.code, 1);
    assert.match(res.stderr, /error/i);
  } finally {
    link.stop();
  }
});

test('figma.js rejects invalid JSON params and a bad --timeout', async () => {
  const badJson = await cli(['ping', '{nope'], { FIGLINK_URL: 'ws://127.0.0.1:1' });
  assert.equal(badJson.code, 1);
  const badTimeout = await cli(['--timeout', 'soon', 'ping'], { FIGLINK_URL: 'ws://127.0.0.1:1' });
  assert.equal(badTimeout.code, 1);
});
