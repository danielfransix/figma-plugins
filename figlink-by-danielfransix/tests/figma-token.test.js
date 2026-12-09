'use strict';
// Figma token module: .env parsing, saving, validation. No network, no prompts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tok = require('../figlink-codebase/lib/figma-token');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'figlink-env-'));
const file = path.join(dir, '.env');
process.env.FIGLINK_ENV_FILE = file;
test.after(() => { delete process.env.FIGLINK_ENV_FILE; delete process.env.FIGMA_TOKEN; delete process.env.FT_A; delete process.env.FT_B; fs.rmSync(dir, { recursive: true, force: true }); });

const res = (status, body = {}) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('envPath honours the override', () => assert.equal(tok.envPath(), file));

test('loadEnv parses lines and a real env var wins', () => {
  fs.writeFileSync(file, '# c\n\nFT_A=one\nFT_B="two words"\nbad line\n');
  process.env.FT_B = 'shell';
  delete process.env.FT_A;
  tok.loadEnv();
  assert.equal(process.env.FT_A, 'one');
  assert.equal(process.env.FT_B, 'shell');
});

test('saveFigmaToken updates one line and keeps others', () => {
  fs.writeFileSync(file, '# note\nOTHER=1\nFIGMA_TOKEN=old\nLAST=2\n');
  tok.saveFigmaToken('new');
  assert.equal(fs.readFileSync(file, 'utf8'), '# note\nOTHER=1\nFIGMA_TOKEN=new\nLAST=2\n');
  assert.equal(process.env.FIGMA_TOKEN, 'new');
  fs.rmSync(file);
  tok.saveFigmaToken('fresh');
  assert.equal(fs.readFileSync(file, 'utf8'), 'FIGMA_TOKEN=fresh\n');
});

test('validateFigmaToken: 200, 401, network error', async () => {
  let seen;
  const ok = await tok.validateFigmaToken('t', async (u, o) => { seen = { u, o }; return res(200, { handle: 'dan', email: 'd@x.io' })(); });
  assert.deepEqual(ok, { ok: true, handle: 'dan', email: 'd@x.io' });
  assert.equal(seen.u, 'https://api.figma.com/v1/me');
  assert.equal(seen.o.headers['X-Figma-Token'], 't');
  const bad = await tok.validateFigmaToken('t', res(401));
  assert.equal(bad.ok, false); assert.equal(bad.status, 401);
  const net = await tok.validateFigmaToken('t', async () => { throw new Error('offline'); });
  assert.equal(net.ok, false); assert.match(net.message, /offline/);
});

test('ensureFigmaToken non-interactive, and it never logs the token', async () => {
  const logs = [];
  const orig = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  try {
    process.env.FIGMA_TOKEN = 'SECRET123';
    assert.deepEqual(await tok.ensureFigmaToken({ interactive: false, fetchImpl: res(200) }), { ok: true });
    assert.equal((await tok.ensureFigmaToken({ interactive: false, fetchImpl: res(401) })).ok, false);
    delete process.env.FIGMA_TOKEN;
    fs.writeFileSync(file, '');
    assert.equal((await tok.ensureFigmaToken({ interactive: false, fetchImpl: res(200) })).ok, false);
    if (!process.stdin.isTTY) assert.equal(await tok.promptHidden('q'), null);
  } finally { console.log = orig; }
  assert.ok(!logs.join('\n').includes('SECRET123'));
});
