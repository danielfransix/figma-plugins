'use strict';
// Plugin side of chat comment chips: select a layer, report the real file key.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin } = require('./helpers/figma-mock');

function setup(mockOptions) {
  const p = loadPlugin({}, mockOptions);
  p.figma.clientStorage = { getAsync: async () => undefined, setAsync: async () => {} };
  const zoomed = [];
  p.figma.viewport.scrollAndZoomIntoView = (n) => zoomed.push(n);
  p.posted.length = 0;
  return { p, zoomed };
}
const last = (p, type) => { const m = p.posted.filter((x) => x.type === type).pop(); return m && JSON.parse(JSON.stringify(m)); };

test('chat/select-node selects the layer and zooms to it', async () => {
  const { p, zoomed } = setup();
  const frame = p.figma.createFrame();
  p.figma.currentPage.appendChild(frame);
  await p.figma.ui.onmessage({ type: 'chat/select-node', nodeId: frame.id });
  assert.deepEqual(last(p, 'chat/select-node-result'), { type: 'chat/select-node-result', ok: true, nodeId: frame.id });
  assert.equal(p.figma.currentPage.selection[0], frame);
  assert.equal(zoomed.length, 1);
  assert.equal(zoomed[0][0], frame);
});

test('chat/select-node switches to the layer page', async () => {
  const { p } = setup();
  const other = p.figma.createPage();
  const frame = p.figma.createFrame();
  other.appendChild(frame);
  await p.figma.ui.onmessage({ type: 'chat/select-node', nodeId: frame.id });
  assert.equal(p.figma.currentPage, other);
  assert.equal(last(p, 'chat/select-node-result').ok, true);
});

test('chat/select-node reports a missing layer', async () => {
  const { p } = setup();
  await p.figma.ui.onmessage({ type: 'chat/select-node', nodeId: '999:999' });
  const r = last(p, 'chat/select-node-result');
  assert.equal(r.ok, false);
  assert.match(r.error, /no longer exists/);
});

test('chat/ready sends chat/file-key only when the plugin exposes it', async () => {
  const a = setup();
  await a.p.figma.ui.onmessage({ type: 'chat/ready' });
  assert.deepEqual(last(a.p, 'chat/file-key'), { type: 'chat/file-key', fileKey: 'FILEKEY' });
  const b = setup({ fileKey: null });
  await b.p.figma.ui.onmessage({ type: 'chat/ready' });
  assert.equal(last(b.p, 'chat/file-key'), undefined);
});
