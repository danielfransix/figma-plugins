'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin, plain } = require('./helpers/figma-mock');

function setup(count = 3) {
  const p = loadPlugin();
  const page = p.figma.currentPage;
  const nodes = Array.from({ length: count }, (_, index) => {
    const node = new p.MockNode('RECTANGLE', { name: 'Layer ' + index });
    page.appendChild(node);
    return node;
  });
  page.selection = nodes.slice();
  p.figma.getNodeByIdAsync = () => { throw new Error('Deselection must not look up a node'); };
  p.figma.setCurrentPageAsync = () => { throw new Error('Deselection must not change pages'); };
  p.figma.viewport.scrollAndZoomIntoView = () => { throw new Error('Deselection must not change the viewport'); };
  p.posted.length = 0;
  return { ...p, page, selected: nodes };
}

test('deselecting one layer preserves other selection order and canvas nodes', async () => {
  const p = setup();
  await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId: p.selected[1].id });
  assert.deepEqual(p.page.selection.map((node) => node.id), [p.selected[0].id, p.selected[2].id]);
  assert.equal(p.figma.currentPage, p.page);
  assert.equal(p.page.children.length, 3);
  assert.ok(p.selected.every((node) => !node.removed));
  assert.deepEqual(plain(p.posted.map((message) => message.type)), ['chat/selection', 'chat/deselect-node-result']);
  assert.deepEqual(plain(p.posted[0].nodes.map((node) => node.id)), [p.selected[0].id, p.selected[2].id]);
  assert.deepEqual(plain(p.posted[1]), { type: 'chat/deselect-node-result', nodeId: p.selected[1].id, ok: true });
});

test('deselecting the last layer clears canvas selection without deleting it', async () => {
  const p = setup(1);
  await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId: p.selected[0].id });
  assert.equal(p.page.selection.length, 0);
  assert.equal(p.page.children.length, 1);
  assert.deepEqual(plain(p.posted[0].nodes), []);
  assert.equal(p.posted[1].ok, true);
});

test('a stale chip cannot replace a newer live selection with its old snapshot', async () => {
  const p = setup(4);
  const staleSnapshot = p.selected.slice(0, 2).map((node) => ({ id: node.id }));
  p.page.selection = [p.selected[3], p.selected[1], p.selected[2]];
  await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId: p.selected[1].id, nodes: staleSnapshot, selection: staleSnapshot });
  assert.deepEqual(p.page.selection.map((node) => node.id), [p.selected[3].id, p.selected[2].id]);
  assert.equal(p.posted.at(-1).ok, true);
});

test('a stale or already deselected layer id succeeds without changing live selected nodes', async () => {
  const p = setup();
  const original = p.page.selection.slice();
  await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId: 'no-longer-selected:1' });
  assert.deepEqual(p.page.selection, original);
  assert.equal(p.posted.at(-1).ok, true);
  assert.equal(p.posted[0].nodes.length, 3);
});

test('deselecting one visible chip keeps all selection beyond the 50-node UI cap', async () => {
  const p = setup(65);
  await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId: p.selected[10].id });
  assert.equal(p.page.selection.length, 64);
  assert.deepEqual(p.page.selection.map((node) => node.id), p.selected.filter((node) => node !== p.selected[10]).map((node) => node.id));
  assert.equal(p.posted[0].nodes.length, 50);
  assert.ok(p.page.selection.includes(p.selected[64]));
});

test('invalid layer ids receive a safe failure and preserve the current selection', async () => {
  const p = setup();
  const original = p.page.selection;
  for (const nodeId of [undefined, null, {}, 12, '', '   ', ' leading-space']) {
    p.posted.length = 0;
    await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId });
    assert.equal(p.page.selection, original);
    assert.equal(p.posted.length, 1);
    assert.equal(p.posted[0].type, 'chat/deselect-node-result');
    assert.equal(p.posted[0].ok, false);
    assert.equal(typeof p.posted[0].error, 'string');
  }
});

test('a rejected selection assignment receives a failure without dropping selection', async () => {
  const p = setup();
  const original = p.page.selection;
  Object.defineProperty(p.page, 'selection', { configurable: true, get: () => original, set() { throw new Error('Selection is read-only'); } });
  await p.figma.ui.onmessage({ type: 'chat/deselect-node', nodeId: p.selected[1].id });
  assert.equal(p.page.selection, original);
  assert.equal(p.posted.length, 1);
  assert.equal(p.posted[0].ok, false);
  assert.equal(p.posted[0].error, 'Selection is read-only');
});
