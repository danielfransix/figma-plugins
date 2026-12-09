'use strict';
// Link server: registration, routing and the local-only access policy.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const { startLinkServer, connect, sleep } = require('./helpers/servers');

let server;
test.before(async () => { server = await startLinkServer(); });
test.after(() => server && server.stop());

const plugin = async (fileKey, fileName = fileKey, headers) => {
  const p = await connect(server.url, headers);
  p.send({ type: 'register', role: 'plugin', ...(fileKey ? { fileKey } : {}), fileName });
  await p.next((m) => m.type === 'registered');
  return p;
};
const files = async () => {
  const c = await connect(server.url);
  c.send({ id: 'lf', command: 'list_connected_files' });
  const res = await c.next((m) => m.id === 'lf');
  await c.close();
  return res.result;
};

test('a stale socket closing does not unregister the plugin that replaced it', async () => {
  const first = await plugin('FILE-A');
  const second = await plugin('FILE-A');
  await first.close();
  await sleep(150);
  assert.deepEqual((await files()).map((f) => f.fileKey), ['FILE-A']);
  await second.close();
  await sleep(100);
});

test('registering twice on one socket replaces the earlier key instead of leaking it', async () => {
  const p = await connect(server.url);
  p.send({ type: 'register', role: 'plugin', fileName: 'early' }); // no fileKey yet
  await p.next((m) => m.type === 'registered');
  p.send({ type: 'register', role: 'plugin', fileKey: 'FILE-B', fileName: 'late' });
  await p.next((m) => m.type === 'registered');
  assert.deepEqual((await files()).map((f) => f.fileKey), ['FILE-B']);
  await p.close();
  await sleep(100);
  assert.deepEqual(await files(), []);
});

test('a command without fileKey reaches the only connected plugin', async () => {
  const p = await plugin('FILE-C');
  p.ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.command === 'ping') p.send({ id: m.id, result: { status: 'ok' } });
  });
  const c = await connect(server.url);
  c.send({ id: '1', command: 'ping', params: {} });
  assert.deepEqual((await c.next((m) => m.id === '1')).result, { status: 'ok' });
  await c.close();
  await p.close();
  await sleep(100);
});

test('a plugin cannot answer a request that was sent to a different file', async () => {
  const a = await plugin('FILE-D1');
  const b = await plugin('FILE-D2');
  const seen = [];
  a.ws.on('message', (raw) => seen.push(JSON.parse(raw.toString())));
  const c = await connect(server.url);
  c.send({ id: 'x1', command: 'ping', fileKey: 'FILE-D1', params: {} });
  await sleep(100);
  b.send({ id: 'x1', result: 'spoofed' });
  await assert.rejects(() => c.next((m) => m.id === 'x1', 300), /timeout/);
  a.send({ id: 'x1', result: 'real' });
  assert.equal((await c.next((m) => m.id === 'x1')).result, 'real');
  await Promise.all([a.close(), b.close(), c.close()]);
  await sleep(100);
});

test('pending work of a client that disconnected is dropped, not delivered later', async () => {
  const p = await plugin('FILE-E');
  const received = [];
  p.ws.on('message', (raw) => received.push(JSON.parse(raw.toString())));
  const c = await connect(server.url);
  c.send({ id: 'gone', command: 'ping', params: {} });
  await sleep(100);
  await c.close();
  await sleep(100);
  p.send({ id: 'gone', result: 'late' }); // must be ignored without error
  await sleep(100);
  assert.equal(received.filter((m) => m.command === 'ping').length, 1);
  await p.close();
  await sleep(100);
});

test('browser pages from foreign origins are rejected', async () => {
  await assert.rejects(() => connect(server.url, { Origin: 'https://evil.example' }), /403/);
});

test('origin-less clients, figma.com and loopback pages are accepted', async () => {
  for (const origin of [undefined, 'https://www.figma.com', 'http://localhost:3000']) {
    const c = await connect(server.url, origin ? { Origin: origin } : {});
    await c.close();
  }
});

test('an opaque ("null") origin may register as a plugin but cannot issue commands', async () => {
  const p = await plugin('FILE-F', 'F', { Origin: 'null' });
  const c = await connect(server.url, { Origin: 'null' });
  c.send({ id: 'n1', command: 'list_connected_files' });
  const res = await c.next((m) => m.id === 'n1');
  assert.ok(res.error, 'expected an error for a command from an opaque origin');
  await Promise.all([p.close(), c.close()]);
  await sleep(100);
});

test('the server is not reachable on a LAN address', async (t) => {
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!lan) return t.skip('no LAN interface on this machine');
  await assert.rejects(() => connect(`ws://${lan.address}:${server.port}`), /ECONNREFUSED|ETIMEDOUT|ECONNRESET/);
});

// ── File identity and editor type ───────────────────────────────────────────

const registerAs = async (info, headers) => {
  const p = await connect(server.url, headers);
  p.send({ type: 'register', role: 'plugin', ...info });
  return p;
};

test('list_connected_files reports the editor type and where the id came from', async () => {
  const a = await registerAs({ fileKey: 'KEY-DESIGN', fileName: 'Spec', editorType: 'figma', idSource: 'figma', instanceId: 'i1' });
  const b = await registerAs({ fileKey: 'fl_board', fileName: 'Spec', editorType: 'figjam', idSource: 'document', instanceId: 'i2' });
  await a.next((m) => m.type === 'registered');
  await b.next((m) => m.type === 'registered');
  const list = (await files()).sort((x, y) => (x.fileKey < y.fileKey ? -1 : 1));
  assert.deepEqual(list, [
    { fileKey: 'KEY-DESIGN', name: 'Spec', editorType: 'figma', idSource: 'figma' },
    { fileKey: 'fl_board', name: 'Spec', editorType: 'figjam', idSource: 'document' },
  ]);
  await Promise.all([a.close(), b.close()]);
  await sleep(100);
});

test('two files with the same name are told apart by key, and a name never selects a file', async () => {
  const a = await registerAs({ fileKey: 'fl_one', fileName: 'Untitled', editorType: 'figma', idSource: 'document', instanceId: 'i1' });
  const b = await registerAs({ fileKey: 'fl_two', fileName: 'Untitled', editorType: 'figjam', idSource: 'document', instanceId: 'i2' });
  await a.next((m) => m.type === 'registered');
  await b.next((m) => m.type === 'registered');
  a.ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.command === 'ping') a.send({ id: m.id, result: 'from-one' }); });
  const c = await connect(server.url);
  c.send({ id: 'k1', command: 'ping', fileKey: 'fl_one', params: {} });
  assert.equal((await c.next((m) => m.id === 'k1')).result, 'from-one');
  c.send({ id: 'k2', command: 'ping', fileKey: 'Untitled', params: {} });
  assert.match((await c.next((m) => m.id === 'k2')).error, /key "Untitled" is not connected.*fl_one.*fl_two/);
  c.send({ id: 'k3', command: 'ping', params: {} });
  assert.match((await c.next((m) => m.id === 'k3')).error, /Multiple files connected.*fl_one.*fl_two/);
  await Promise.all([a.close(), b.close(), c.close()]);
  await sleep(100);
});

test('a duplicated file (same stored id, different plugin run) is asked for a new id instead of stealing the first', async () => {
  const original = await registerAs({ fileKey: 'fl_copy', fileName: 'Brand', editorType: 'figma', idSource: 'document', instanceId: 'run-1' });
  await original.next((m) => m.type === 'registered');
  const copy = await registerAs({ fileKey: 'fl_copy', fileName: 'Brand (Copy)', editorType: 'figma', idSource: 'document', instanceId: 'run-2' });
  assert.equal((await copy.next((m) => m.type === 'id_conflict')).fileKey, 'fl_copy');
  assert.deepEqual((await files()).map((f) => f.name), ['Brand']); // the copy is not registered yet

  copy.send({ type: 'register', role: 'plugin', fileKey: 'fl_new', fileName: 'Brand (Copy)', editorType: 'figma', idSource: 'document', instanceId: 'run-2' });
  await copy.next((m) => m.type === 'registered');
  assert.deepEqual((await files()).map((f) => f.fileKey).sort(), ['fl_copy', 'fl_new']);
  await Promise.all([original.close(), copy.close()]);
  await sleep(100);
});

test('the same plugin run reconnecting with its stored id replaces the old socket without a conflict', async () => {
  const first = await registerAs({ fileKey: 'fl_re', fileName: 'Re', editorType: 'figma', idSource: 'document', instanceId: 'run-1' });
  await first.next((m) => m.type === 'registered');
  const second = await registerAs({ fileKey: 'fl_re', fileName: 'Re', editorType: 'figma', idSource: 'document', instanceId: 'run-1' });
  await second.next((m) => m.type === 'registered');
  await Promise.all([first.close(), second.close()]);
  await sleep(100);
});
