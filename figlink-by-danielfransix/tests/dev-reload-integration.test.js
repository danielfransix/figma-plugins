'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { startLinkServer, connect, sleep } = require('./helpers/servers');

test('real relay waits for a disconnected caller operation before cooperative restart', async t => {
  const server = await startLinkServer(); t.after(() => server.stop());
  const plugin = await connect(server.url); t.after(() => { plugin.ws.terminate(); });
  plugin.send({ type: 'register', role: 'plugin', fileKey: 'reload-fixture', fileName: 'Reload fixture' });
  await plugin.next(message => message.type === 'registered');
  const client = await connect(server.url);
  client.send({ id: 'delayed-operation', command: 'ping', fileKey: 'reload-fixture', params: {} });
  await plugin.next(message => message.id === 'delayed-operation');
  await client.close();
  let exited = false; const exit = once(server.child, 'exit').then(args => { exited = true; return args; });
  server.child.send({ type: 'dev_reload' });
  await sleep(350); assert.equal(exited, false, 'caller disconnect is not operation completion');
  plugin.send({ id: 'delayed-operation', result: 'completed once' });
  const [code] = await exit; assert.equal(code, 75);
});

test('cancelling a queued relay restart leaves its service running after the command finishes', async t => {
  const server = await startLinkServer(); t.after(() => server.stop());
  const plugin = await connect(server.url); const client = await connect(server.url);
  t.after(() => { plugin.ws.terminate(); client.ws.terminate(); });
  plugin.send({ type: 'register', role: 'plugin', fileKey: 'cancel-fixture', fileName: 'Cancel fixture' });
  await plugin.next(message => message.type === 'registered');
  client.send({ id: 'cancel-operation', command: 'ping', fileKey: 'cancel-fixture', params: {} });
  await plugin.next(message => message.id === 'cancel-operation');
  server.child.send({ type: 'dev_reload' }); server.child.send({ type: 'dev_reload_cancel' });
  plugin.send({ id: 'cancel-operation', result: 'done' });
  assert.equal((await client.next(message => message.id === 'cancel-operation')).result, 'done');
  await sleep(350); assert.equal(server.child.exitCode, null);
  client.send({ id: 'still-running', command: 'list_connected_files' });
  assert.equal((await client.next(message => message.id === 'still-running')).result.length, 1);
});
