'use strict';
const fs = require('node:fs');
const path = require('node:path');

function classifyChange(relative) {
  const file = relative.replace(/\\/g, '/');
  if (/\.(test|spec)\.[^.]+$/.test(file)) return null;
  if (file === 'lib/dev-watch.js') return null; // launcher closure needs a manual launcher restart
  if (/(^|\/)(node_modules|\.git|\.figlink-local|\.generated|storybook-static|test|tests|temp)(\/|$)/.test(file)) return null;
  if (/^chat-ui\/(src\/.*\.(tsx?|css)|build\.js)$/.test(file) || /^\.\.\/\.\.\/design-system\/(src\/.*\.(tsx?|js|css)|tokens\.css|theme\.css|figlink\.css)$/.test(file)) return 'ui';
  if (file === 'prompts/system.md') return 'host';
  if (file === 'figma-plugin/status.css') return 'ui'; // embedded into ui.html by the chat build
  if (/^agent-host\/.*\.(js|json)$/.test(file) || /^lib\/.*\.js$/.test(file)) return 'host';
  if (/^link-server\/.*\.(js|json)$/.test(file)) return 'relay';
  if (file === 'figma-plugin/code.js') return 'plugin';
  return null;
}

/** Coalesce saves, serialize builds, and only request reload after validation.
 * Running services own the decision to wait until their work is idle. */
function createDevWatcher({ root, build, validate = async () => {}, requestHostReload, requestRelayReload, cancelReload = () => {}, afterUpdate = () => {}, notifyPlugin, log = console.log, debounceMs = 300, watch = fs.watch }) {
  let timer, running = false, closed = false;
  const pending = new Map();
  const runtimeFiles = new Set();
  const watchers = [];
  function changed(file) {
    const kind = classifyChange(file);
    if (!kind || closed) return;
    if (kind === 'host' || kind === 'relay') cancelReload();
    if ((kind === 'host' || kind === 'relay') && /\.(js|json)$/.test(file)) runtimeFiles.add(file);
    pending.set(file, kind);
    clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  }
  async function flush() {
    if (closed || running || !pending.size) return;
    clearTimeout(timer);
    running = true;
    const files = [...pending.keys()];
    const kinds = new Set(pending.values());
    pending.clear();
    try {
      // Recheck earlier deferred runtime edits too. An invalid later save must
      // not be restarted by a subsequent valid UI-only update.
      await validate([...new Set([...runtimeFiles, ...files.filter(file => /\.(js|json)$/.test(file))])].map(file => path.resolve(root, file)));
      if (kinds.has('ui')) await build();
      if (pending.size) {
        // A newer save may have replaced a validated server file while the UI
        // build ran. Revalidate the complete batch before restarting anything.
        for (const [file, kind] of files.map(file => [file, classifyChange(file)])) if (!pending.has(file)) pending.set(file, kind);
        return;
      }
      if (!closed) {
        if (kinds.has('relay')) requestRelayReload();
        if (kinds.has('host')) requestHostReload();
        afterUpdate();
        if (kinds.has('ui') || kinds.has('plugin')) notifyPlugin();
      }
    } catch (error) {
      log('[Watch] Update failed; running services were kept. ' + error.message);
    } finally {
      running = false;
      clearTimeout(timer);
      if (!closed && pending.size) timer = setTimeout(flush, debounceMs);
    }
  }
  function start() {
    const folders = ['chat-ui/src', 'agent-host', 'link-server', 'lib', 'figma-plugin', '../../design-system/src'];
    const files = ['chat-ui/build.js', 'prompts/system.md', '../../design-system/tokens.css', '../../design-system/theme.css', '../../design-system/figlink.css'];
    for (const relative of [...folders, ...files]) {
      const target = path.resolve(root, relative);
      if (!fs.existsSync(target)) continue;
      const directory = fs.statSync(target).isDirectory();
      const watcher = watch(target, { recursive: directory }, (_event, filename) => {
        if (directory && !filename) return;
        const file = directory ? path.join(relative, String(filename)) : relative;
        changed(file);
      });
      watcher.on?.('error', error => log('[Watch] ' + relative + ': ' + error.message));
      watchers.push(watcher);
    }
    return api;
  }
  const api = { start, changed, flush, close() { closed = true; clearTimeout(timer); for (const watcher of watchers) watcher.close(); } };
  return api;
}
module.exports = { classifyChange, createDevWatcher };
