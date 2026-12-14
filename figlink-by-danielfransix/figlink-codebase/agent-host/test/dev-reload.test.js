'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { conversationBusyForReload, installDevReload } = require('../lib/dev-reload');

test('host reload waits for turns, preparing work, queues, tool calls, approvals and children', () => {
  assert.equal(conversationBusyForReload({ value: {}, requests: new Map(), subagents: new Map() }), false);
  const busy = [
    { running: true }, { preparing: true }, { retiringRuntime: true }, { interrupting: true }, { storageError: 'disk' },
    { value: { inFlight: { id: 'turn' } } }, { value: { queue: [{}] } }, { value: { pendingSwitch: {} } },
    { requests: new Map([['approval', {}]]) }, { pendingTools: new Map([['tool', {}]]) },
    { gate: { activeCount: 1 } }, { gate: { uncertain: true } },
    { subagents: new Map([['child', { status: 'running' }]]) },
  ];
  for (const rec of busy) assert.equal(conversationBusyForReload(rec), true, JSON.stringify(rec));
  assert.equal(conversationBusyForReload({ subagents: new Map([['child', { status: 'completed' }]]) }), false);
});

test('IPC reload waits indefinitely while busy then closes once at an idle boundary', async t => {
  const channel = new EventEmitter(); channel.send = () => {};
  let busy = true, closed = 0; const exits = [];
  const remove = installDevReload({ channel, intervalMs: 5, prepareReload: () => !busy, close: async () => { closed++; }, exit: code => exits.push(code) });
  t.after(remove);
  channel.emit('message', { type: 'dev_reload' });
  channel.emit('message', { type: 'dev_reload' });
  await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(closed, 0); assert.deepEqual(exits, []);
  busy = false;
  for (let n = 0; n < 100 && !exits.length; n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(closed, 1); assert.deepEqual(exits, [75]);
  channel.emit('message', { type: 'dev_reload' }); assert.equal(closed, 1);
});

test('unrelated IPC cannot request a reload', async t => {
  const channel = new EventEmitter(); let checked = 0;
  const remove = installDevReload({ channel, prepareReload: () => { checked++; return true; }, close: async () => {}, exit: () => assert.fail('unexpected exit') });
  t.after(remove); channel.emit('message', { type: 'other' });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(checked, 0);
});

test('a pending reload can be cancelled before busy work finishes', async t => {
  const channel = new EventEmitter(); channel.send = () => {};
  let busy = true;
  const remove = installDevReload({ channel, intervalMs: 5, prepareReload: () => !busy, close: () => assert.fail('cancelled reload'), exit: () => assert.fail('cancelled exit') });
  t.after(remove);
  channel.emit('message', { type: 'dev_reload' }); channel.emit('message', { type: 'dev_reload_cancel' }); busy = false;
  await new Promise(resolve => setTimeout(resolve, 20));
});
