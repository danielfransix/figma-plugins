'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDevWatcher } = require('../figlink-codebase/lib/dev-watch');

test('actual source saves rebuild and request host reload while generated output stays ignored', async t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'figlink-watch-filesystem-'));
  for (const folder of ['chat-ui/src', 'agent-host', 'figma-plugin']) fs.mkdirSync(path.join(root, folder), { recursive: true });
  const events = [];
  const watcher = createDevWatcher({
    root, debounceMs: 25,
    build: async () => events.push('build'),
    validate: async () => {},
    requestHostReload: () => events.push('host'),
    requestRelayReload: () => assert.fail('no relay source changed'),
    notifyPlugin: () => events.push('plugin'),
    log: message => events.push(message),
  });
  t.after(() => { watcher.close(); fs.rmSync(root, { recursive: true, force: true }); });
  watcher.start();
  async function until(predicate, touch) {
    const deadline = Date.now() + 10000;
    let version = 0, lastTouch = 0;
    while (!predicate() && Date.now() < deadline) {
      // Native recursive watchers (notably FSEvents on macOS) can attach a moment after start(),
      // missing a write made immediately. Re-save the source until the change is seen.
      if (touch && Date.now() - lastTouch > 400) { touch(++version); lastTouch = Date.now(); }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.ok(predicate(), JSON.stringify(events));
  }
  await until(() => events.includes('build') && events.includes('plugin'), n => fs.writeFileSync(path.join(root, 'chat-ui/src/App.tsx'), `export const App = () => ${n};`));
  await until(() => events.includes('host'), n => fs.writeFileSync(path.join(root, 'agent-host/server.js'), `module.exports = ${n};`));
  // Allow any duplicate native change notifications to settle before checking
  // generated output. Those must not create a rebuild loop.
  await new Promise(resolve => setTimeout(resolve, 100));
  const beforeGenerated = [...events];
  fs.writeFileSync(path.join(root, 'figma-plugin/ui.html'), '<html>generated bundle</html>');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(events, beforeGenerated);
});
