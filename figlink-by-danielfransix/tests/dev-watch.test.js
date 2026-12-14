'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDevWatcher, classifyChange } = require('../figlink-codebase/lib/dev-watch');

test('development watch classifies source changes and excludes generated/live/test files', () => {
  for (const file of ['chat-ui/src/App.tsx', '../../design-system/src/react/ui/badge.tsx', '../../design-system/tokens.css']) assert.equal(classifyChange(file), 'ui', file);
  assert.equal(classifyChange('agent-host/lib/conversation-service.js'), 'host');
  assert.equal(classifyChange('link-server/server.js'), 'relay');
  assert.equal(classifyChange('figma-plugin/code.js'), 'plugin');
  assert.equal(classifyChange('figma-plugin/status.css'), 'ui');
  assert.equal(classifyChange('prompts/system.md'), 'host');
  assert.equal(classifyChange('chat-ui/build.js'), 'ui');
  for (const file of ['figma-plugin/ui.html', 'agent-host/node_modules/ws/index.js', 'agent-host/.figlink-local/config.json', 'chat-ui/src/host/store.test.ts', 'agent-host/test/lifecycle.test.js', 'temp/probe.js']) assert.equal(classifyChange(file), null, file);
});

function fixture(t, overrides = {}) {
  const calls = [];
  const watcher = createDevWatcher({ root: __dirname, debounceMs: 100000,
    build: async () => { calls.push('build'); }, validate: async () => { calls.push('validate'); },
    requestHostReload: () => calls.push('host'), requestRelayReload: () => calls.push('relay'),
    notifyPlugin: () => calls.push('plugin'), log: message => calls.push(message), ...overrides });
  t.after(() => watcher.close());
  return { watcher, calls };
}

test('save burst builds once before requesting reload and plugin rerun notification', async t => {
  const { watcher, calls } = fixture(t);
  watcher.changed('chat-ui/src/App.tsx'); watcher.changed('chat-ui/src/App.tsx');
  watcher.changed('agent-host/server.js'); watcher.changed('link-server/server.js');
  await watcher.flush();
  assert.deepEqual(calls, ['validate', 'build', 'relay', 'host', 'plugin']);
});

test('failed build keeps running services and does not announce an unapplied plugin update', async t => {
  const { watcher, calls } = fixture(t, { build: async () => { throw new Error('syntax error'); } });
  watcher.changed('chat-ui/src/App.tsx'); watcher.changed('agent-host/server.js');
  await watcher.flush();
  assert.equal(calls[0], 'validate'); assert.match(calls[1], /Update failed.*running services were kept.*syntax error/);
  assert.equal(calls.length, 2);
});

test('invalid server source never requests a service restart', async t => {
  const { watcher, calls } = fixture(t, { validate: async () => { throw new Error('invalid host'); } });
  watcher.changed('agent-host/server.js'); await watcher.flush();
  assert.equal(calls.length, 1); assert.match(calls[0], /invalid host/);
});

test('changes during a build are serialized into the next build', async t => {
  let finish;
  let builds = 0;
  const { watcher, calls } = fixture(t, { build: () => { builds++; return new Promise(resolve => { finish = resolve; }); } });
  watcher.changed('chat-ui/src/App.tsx'); const first = watcher.flush();
  await new Promise(resolve => setImmediate(resolve));
  watcher.changed('chat-ui/src/styles.css'); await watcher.flush();
  assert.equal(builds, 1); finish(); await first;
  const second = watcher.flush(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(builds, 2); finish(); await second;
  assert.equal(calls.filter(call => call === 'plugin').length, 1);
});

test('closing during a build prevents service reload after shutdown', async t => {
  let finish;
  const { watcher, calls } = fixture(t, { build: () => new Promise(resolve => { finish = resolve; }) });
  watcher.changed('chat-ui/src/App.tsx'); const pending = watcher.flush();
  await new Promise(resolve => setImmediate(resolve)); watcher.close(); finish(); await pending;
  assert.deepEqual(calls, ['validate']);
});

test('an invalid deferred host save is revalidated before a later UI-only update can retry reload', async t => {
  let invalid = false;
  const { watcher, calls } = fixture(t, { validate: async files => {
    if (invalid && files.some(file => file.endsWith('server.js'))) throw new Error('invalid deferred host');
  } });
  watcher.changed('agent-host/server.js'); await watcher.flush();
  assert.deepEqual(calls, ['host']);
  invalid = true; watcher.changed('agent-host/server.js'); await watcher.flush();
  watcher.changed('chat-ui/src/App.tsx'); await watcher.flush();
  assert.equal(calls.filter(call => call === 'host').length, 1);
  assert.equal(calls.filter(call => call === 'build').length, 0);
  assert.match(calls.at(-1), /invalid deferred host/);
});
