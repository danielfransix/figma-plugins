'use strict';
// The plugin window's error log: collection, display, copy and clear. Runs the real ui.html
// scripts against a small fake DOM and WebSocket.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'figlink-codebase', 'figma-plugin', 'ui.html'), 'utf8');
// The React chat bundle (id="figlink-chat-js") needs a real DOM, and it is not part of the error log under test.
const scripts = [...HTML.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
  .filter((m) => !/id="figlink-chat-js"/.test(m[1]))
  .map((m) => m[2]);

function fakeElement(id) {
  const el = {
    id, children: [], hidden: false, textContent: '', className: '', style: {}, value: '', scrollTop: 0, scrollHeight: 0, offsetHeight: 100,
    attrs: {}, handlers: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); },
    select() {},
  };
  // textContent = '' clears children, like the real DOM
  let text = '';
  Object.defineProperty(el, 'textContent', {
    get() { return this.children.length ? this.children.map((c) => c.textContent).join('') : text; },
    set(v) { text = v; if (v === '') this.children.length = 0; },
  });
  return el;
}

function loadUi({ copyWorks = true } = {}) {
  const els = new Map();
  const get = (id) => { if (!els.has(id)) { const e = fakeElement(id); if (id === 'logBody') e.hidden = true; els.set(id, e); } return els.get(id); };
  const posted = [];
  const sockets = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() {}
  }
  FakeWS.OPEN = 1;
  const windowHandlers = {};
  const copied = [];
  const sandbox = {
    document: {
      getElementById: get,
      createElement: (tag) => fakeElement(tag),
      body: Object.assign(fakeElement('body'), { offsetHeight: 300 }),
      execCommand: (cmd) => { if (cmd === 'copy' && copyWorks) { copied.push(sandbox.__lastArea && sandbox.__lastArea.value); return true; } return false; },
    },
    navigator: { platform: 'Win32', userAgent: 'Windows' },
    WebSocket: FakeWS,
    ResizeObserver: class { observe() {} },
    parent: { postMessage: (m) => posted.push(m.pluginMessage) },
    setTimeout, clearTimeout, console, JSON, Map, Set, Date, Math, Promise, String, Object, Array, Error,
    addEventListener: (type, fn) => { windowHandlers[type] = fn; },
  };
  sandbox.window = sandbox;
  // capture the textarea used for copying
  const create = sandbox.document.createElement;
  sandbox.document.createElement = (tag) => { const e = create(tag); if (tag === 'textarea') sandbox.__lastArea = e; return e; };
  vm.createContext(sandbox);
  scripts.forEach((code, i) => vm.runInContext(code, sandbox, { filename: `ui-script-${i}.js` }));
  const ws = () => sockets[sockets.length - 1];
  return { sandbox, get, posted, sockets, ws, copied, windowHandlers, log: () => vm.runInContext('log', sandbox) };
}

const connectAndRegister = (ui) => {
  ui.ws().readyState = 1;
  ui.ws().onopen();
  ui.ws().onmessage({ data: JSON.stringify({ type: 'registered' }) });
};
const fromPlugin = (ui, pluginMessage) => ui.sandbox.window.onmessage({ data: { pluginMessage } });

test('the log starts empty and collapsed', () => {
  const ui = loadUi();
  assert.equal(ui.get('logBody').hidden, true);
  assert.equal(ui.get('logCount').textContent, '0');
});

test('a failed command is logged with the command that caused it, and a successful one is not', () => {
  const ui = loadUi();
  connectAndRegister(ui);
  ui.ws().onmessage({ data: JSON.stringify({ id: 'a1', command: 'create_sticky', params: {} }) });
  ui.ws().onmessage({ data: JSON.stringify({ id: 'a2', command: 'get_pages', params: {} }) });
  fromPlugin(ui, { id: 'a1', error: '"create_sticky" is not available in a Figma Design file.' });
  fromPlugin(ui, { id: 'a2', result: [] });
  const log = ui.log();
  assert.equal(log.entries.length, 1);
  assert.equal(log.entries[0].level, 'error');
  assert.equal(log.entries[0].source, 'command');
  assert.equal(log.entries[0].command, 'create_sticky');
  assert.match(log.entries[0].message, /not available in a Figma Design file/);
  assert.equal(ui.get('logCount').textContent, '1');
  assert.equal(ui.get('logCount').classList.contains('has-errors'), true);
  // the reply is still forwarded to the link server
  assert.ok(ui.ws().sent.some((m) => m.id === 'a1' && m.error));
});

test('a link outage is logged once, however many retries fail, and recovery is noted', () => {
  const ui = loadUi();
  for (let i = 0; i < 5; i++) { ui.ws().onerror(); ui.ws().onclose(); }
  assert.equal(ui.log().entries.filter((e) => e.source === 'connection').length, 1);
  assert.match(ui.log().entries[0].message, /Could not reach the link server/);
  connectAndRegister(ui);
  const last = ui.log().entries.at(-1);
  assert.equal(last.level, 'info');
  assert.match(last.message, /again/);
  assert.equal(ui.get('logCount').textContent, '1'); // info does not count as a problem
});

test('a link that drops after working is logged', () => {
  const ui = loadUi();
  connectAndRegister(ui);
  ui.get('dot').className = 'dot connected';
  ui.ws().onclose();
  assert.match(ui.log().entries.at(-1).message, /connection closed/);
});

test('notes from the plugin main thread are logged and not sent to the link server', () => {
  const ui = loadUi();
  connectAndRegister(ui);
  fromPlugin(ui, { type: 'log', level: 'warn', source: 'plugin', message: 'This file is read-only' });
  assert.equal(ui.log().entries[0].source, 'plugin');
  assert.equal(ui.ws().sent.some((m) => m.type === 'log'), false);
});

test('an id clash from the relay is logged', () => {
  const ui = loadUi();
  connectAndRegister(ui);
  ui.ws().onmessage({ data: JSON.stringify({ type: 'id_conflict' }) });
  assert.match(ui.log().entries[0].message, /duplicate/);
});

test('uncaught errors inside the window are logged', () => {
  const ui = loadUi();
  ui.windowHandlers.error({ message: 'boom' });
  ui.windowHandlers.unhandledrejection({ reason: new Error('rejected') });
  assert.deepEqual(JSON.parse(JSON.stringify(ui.log().entries.map((e) => [e.source, e.message]))), [['ui', 'boom'], ['ui', 'rejected']]);
});

test('expanding shows the entries, newest last, as text (never markup)', () => {
  const ui = loadUi();
  ui.sandbox.addLog('error', 'command', '<img src=x onerror=alert(1)>', 'set_property');
  ui.get('logToggle').handlers.click();
  assert.equal(ui.get('logBody').hidden, false);
  assert.equal(ui.get('logToggle').attrs['aria-expanded'], 'true');
  const rows = ui.get('logList').children;
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /ERROR command set_property: <img src=x onerror=alert\(1\)>/);
  ui.get('logToggle').handlers.click();
  assert.equal(ui.get('logBody').hidden, true);
});

test('an expanded empty log says so', () => {
  const ui = loadUi();
  ui.get('logToggle').handlers.click();
  assert.match(ui.get('logList').children[0].textContent, /No errors since the plugin was opened/);
});

test('Copy logs puts a header and every entry on the clipboard', () => {
  const ui = loadUi();
  connectAndRegister(ui);
  fromPlugin(ui, { type: 'file_info', fileKey: 'fl_abc', fileName: 'Roadmap', editorType: 'figjam', idSource: 'document', instanceId: 'i1' });
  ui.sandbox.addLog('error', 'command', 'Node 9:9 not found', 'get_nodes');
  ui.get('logCopy').handlers.click();
  assert.equal(ui.copied.length, 1);
  const text = ui.copied[0];
  assert.match(text, /^Figlink: v1\.2\nFile: Roadmap\nFile type: figjam\nFile key: fl_abc\nCopied at: /);
  assert.match(text, /\[\d{4}-\d\d-\d\dT[\d:.]+Z\] ERROR command get_nodes: Node 9:9 not found$/);
  assert.match(ui.get('logStatus').textContent, /Copied 1 entries/);
});

test('when copying is blocked the user is told, not left guessing', () => {
  const ui = loadUi({ copyWorks: false });
  ui.sandbox.addLog('error', 'command', 'x', 'y');
  ui.get('logCopy').handlers.click();
  assert.match(ui.get('logStatus').textContent, /Copy failed/);
  assert.equal(ui.get('logStatus').classList.contains('failed'), true);
});

test('Clear empties the log and the count', () => {
  const ui = loadUi();
  ui.sandbox.addLog('error', 'command', 'x', 'y');
  ui.get('logClear').handlers.click();
  assert.equal(ui.log().entries.length, 0);
  assert.equal(ui.get('logCount').textContent, '0');
});

test('the log keeps only the most recent 200 entries', () => {
  const ui = loadUi();
  for (let i = 0; i < 250; i++) ui.sandbox.addLog('error', 'command', 'e' + i, 'c');
  assert.equal(ui.log().entries.length, 200);
  assert.equal(ui.log().entries[0].message, 'e50');
  assert.equal(ui.log().entries.at(-1).message, 'e249');
});

test('the plugin tells the window when a read-only file forced a session-only id', () => {
  const { loadPlugin } = require('./helpers/figma-mock');
  const p = loadPlugin({}, { fileKey: null }, (env) => { env.figma.root.setPluginData = () => { throw new Error('read-only'); }; });
  const note = p.posted.find((m) => m.type === 'log');
  assert.equal(note.level, 'warn');
  assert.match(note.message, /read-only/);
});
