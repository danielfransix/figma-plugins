'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

function launcher() {
  const file = path.resolve(__dirname, '../figlink-codebase/start.js');
  const source = fs.readFileSync(file, 'utf8').split('// ─── Boot')[0];
  const load = createRequire(file), children = [];
  const context = vm.createContext({ __dirname: path.dirname(file), Buffer, Set, Map,
    console: { log() {}, error() {} }, setTimeout: () => 0, clearTimeout() {},
    process: { versions: { node: '24.0.0' }, argv: ['node', file, '--watch'], env: {}, platform: 'win32', execPath: process.execPath, on() {}, exit: code => assert.fail('unexpected launcher exit ' + code) },
    require: name => name === 'child_process' ? {
      spawn(_file, args) {
        const child = new EventEmitter(); child.connected = true; child.messages = []; child.args = args;
        child.send = (message, callback) => { child.messages.push(message.type); callback?.(); };
        child.kill = () => assert.fail('watch must not kill its live child');
        children.push(child); return child;
      },
      execSync: () => assert.fail('must not kill/take over an existing listener'),
    } : load(name),
  });
  vm.runInContext(source, context);
  vm.runInContext('isPortInUse = async () => false;', context);
  const run = code => vm.runInContext(code, context);
  return { children, context, run };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('development relay edit leaves both live children running and requires manual restart', async () => {
  const f = launcher(); await f.run('startServer()'); await f.run('startAgentHost()');
  const [relay, host] = f.children;
  f.run('restartServer()');
  assert.deepEqual(relay.messages, []); assert.deepEqual(host.messages, []);
  assert.equal(f.children.length, 2);
});

test('watch startup leaves an existing Figlink relay owned by another launcher running', async () => {
  const f = launcher(); f.run('isPortInUse = async () => true; portHolderIsFiglink = async () => true;');
  await f.run('startServer()'); assert.equal(f.children.length, 0);
});

test('failed IPC is reported without crashing the watcher', async () => {
  const f = launcher(); await f.run('startAgentHost()');
  f.children[0].send = () => { throw new Error('closed channel'); };
  assert.doesNotThrow(() => f.run('requestAgentReload()'));
});
