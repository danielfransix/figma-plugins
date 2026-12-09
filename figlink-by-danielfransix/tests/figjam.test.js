'use strict';
// Editor awareness (Design vs FigJam), file identity, and board objects.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin } = require('./helpers/figma-mock');

const add = (parent, node) => { parent.appendChild(node); return node; };

// ── Editor type and capabilities ─────────────────────────────────────────────

test('ping reports a Design file; only the FigJam board commands are unavailable', async () => {
  const p = loadPlugin();
  const ping = await p.call('ping');
  assert.equal(ping.editorType, 'figma');
  assert.equal(ping.capabilities.components, true);
  assert.equal(ping.capabilities.nativeSticky, false);
  assert.deepEqual(Object.keys(ping.unavailable).sort(), ['create_connector', 'create_shape_with_text', 'create_sticky']);
  assert.ok(ping.commands.includes('create_component_from_node'));
});

test('ping reports a FigJam file and lists what it cannot run', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const ping = await p.call('ping');
  assert.equal(ping.editorType, 'figjam');
  assert.equal(ping.capabilities.nativeSticky, true);
  assert.equal(ping.capabilities.components, false);
  assert.equal(ping.unavailable.create_component_from_node, 'components');
  assert.ok(!ping.commands.includes('create_component_from_node'));
  assert.ok(ping.commands.includes('create_sticky'));
});

test('a Design-only command in FigJam fails with a clear message, not a TypeError', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const rect = add(p.figma.currentPage, new p.MockNode('RECTANGLE'));
  await assert.rejects(() => p.call('create_component_from_node', { nodeId: rect.id }), /not available in a FigJam file.*Figma Design/);
  await assert.rejects(() => p.call('create_style', { kind: 'PAINT', name: 'x' }), /not available in a FigJam file/);
});

test('commands that work in both editors are not gated', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const res = await p.call('get_pages');
  assert.equal(res.length, 1);
});

// ── File identity ────────────────────────────────────────────────────────────

function fileInfo(p) {
  return p.posted.find((m) => m.type === 'file_info');
}

test('the real file key is used when Figma exposes it', async () => {
  const p = loadPlugin({}, { fileKey: 'REALKEY' });
  assert.equal(fileInfo(p).fileKey, 'REALKEY');
  assert.equal(fileInfo(p).idSource, 'figma');
  assert.equal(fileInfo(p).editorType, 'figma');
});

test('without a file key the plugin stores an id in the file and reuses it', async () => {
  const p = loadPlugin({}, { fileKey: null });
  const first = fileInfo(p);
  assert.equal(first.idSource, 'document');
  assert.match(first.fileKey, /^fl_/);
  assert.equal(p.figma.root.getPluginData('figlinkFileId'), first.fileKey);
  assert.notEqual(first.fileKey, first.fileName);

  // Same file opened again: the stored id comes back, even if the file was renamed.
  const again = loadPlugin({}, { fileKey: null }, (env) => env.figma.root.setPluginData('figlinkFileId', first.fileKey));
  assert.equal(fileInfo(again).fileKey, first.fileKey);
});

test('two files with the same name get different ids', () => {
  const a = fileInfo(loadPlugin({}, { fileKey: null }));
  const b = fileInfo(loadPlugin({}, { fileKey: null }));
  assert.equal(a.fileName, b.fileName);
  assert.notEqual(a.fileKey, b.fileKey);
});

test('a read-only file falls back to a per-run id', () => {
  const p = loadPlugin({}, { fileKey: null }, (env) => { env.figma.root.setPluginData = () => { throw new Error('read-only'); }; });
  assert.equal(fileInfo(p).idSource, 'ephemeral');
  assert.match(fileInfo(p).fileKey, /^fl_/);
});

test('an id_conflict from the relay makes a document-id file issue a new id and re-announce', async () => {
  const p = loadPlugin({}, { fileKey: null });
  const before = fileInfo(p).fileKey;
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'id_conflict' });
  const after = fileInfo(p);
  assert.notEqual(after.fileKey, before);
  assert.equal(p.figma.root.getPluginData('figlinkFileId'), after.fileKey);
});

test('an id_conflict never changes a real Figma file key', async () => {
  const p = loadPlugin({}, { fileKey: 'REALKEY' });
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'id_conflict' });
  assert.equal(fileInfo(p), undefined);
});

// ── Board objects: FigJam (native) ───────────────────────────────────────────

test('create_sticky makes a native sticky in FigJam and writes its text', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const res = await p.call('create_sticky', { text: 'Hello', color: 'PINK', x: 10, y: 20 });
  assert.equal(res.type, 'STICKY');
  assert.equal(res.native, undefined);
  assert.equal(res.warnings, undefined);
  const node = p.figma.getNodeById(res.id);
  assert.equal(node.text.characters, 'Hello');
  assert.equal(node.x, 10);
  assert.equal(node.parent, p.figma.currentPage);
});

test('create_connector wires a native connector between two objects', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const a = (await p.call('create_sticky', { text: 'A', x: 0, y: 0 })).id;
  const b = (await p.call('create_sticky', { text: 'B', x: 400, y: 0 })).id;
  const res = await p.call('create_connector', { startId: a, endId: b, lineType: 'STRAIGHT', label: 'then' });
  const node = p.figma.getNodeById(res.id);
  assert.equal(node.connectorStart.endpointNodeId, a);
  assert.equal(node.connectorEnd.endpointNodeId, b);
  assert.equal(node.connectorEndStrokeCap, 'ARROW_LINES');
  assert.equal(node.text.characters, 'then');
});

test('find_nodes and set_characters reach the text inside stickies', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const id = (await p.call('create_sticky', { text: 'Ship the login flow' })).id;
  const found = await p.call('find_nodes', { text: 'login' });
  assert.deepEqual(found.nodes.map((n) => n.id), [id]);
  await p.call('bulk_set_characters', { items: [{ nodeId: id, text: 'Ship login v2' }] });
  assert.equal(p.figma.getNodeById(id).text.characters, 'Ship login v2');
});

test('get_nodes returns the sticky text and author', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const id = (await p.call('create_sticky', { text: 'Hi' })).id;
  const first = await p.call('get_nodes', { nodeId: id, depth: 0 });
  assert.equal(first.text, 'Hi');
  assert.equal(first.authorName, 'Tester');
});

// ── Board objects: Design files refuse them, nothing is imitated ─────────────

test('stickies, shapes and connectors are refused in a Design file and leave nothing behind', async () => {
  const p = loadPlugin();
  const before = p.figma.currentPage.children.length;
  await assert.rejects(() => p.call('create_sticky', { text: 'x' }), /"create_sticky" is not available in a Figma Design file. Sticky notes exist only in FigJam/);
  await assert.rejects(() => p.call('create_shape_with_text', { text: 'x' }), /not available in a Figma Design file.*Shapes with text exist only in FigJam/);
  const a = add(p.figma.currentPage, new p.MockNode('FRAME'));
  const b = add(p.figma.currentPage, new p.MockNode('FRAME'));
  await assert.rejects(() => p.call('create_connector', { startId: a.id, endId: b.id }), /not available in a Figma Design file.*Connectors exist only in FigJam/);
  assert.equal(p.figma.currentPage.children.length, before + 2); // only the two frames this test made
});

test('ping in a Design file lists the board commands as unavailable', async () => {
  const ping = await loadPlugin().call('ping');
  assert.equal(ping.unavailable.create_sticky, 'nativeSticky');
  assert.ok(!ping.commands.includes('create_sticky'));
  assert.ok(ping.commands.includes('create_section'));
});

test('a native creation that fails halfway is removed and the error is raised', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const before = p.figma.currentPage.children.length;
  await assert.rejects(() => p.call('create_sticky', { text: 'x', color: 'not-a-colour' }), /Invalid color/);
  await assert.rejects(() => p.call('create_shape_with_text', { text: 'x', color: '#12' }), /Invalid color/);
  assert.equal(p.figma.currentPage.children.length, before);
});

test('create_connector in FigJam fails on an unknown node instead of guessing', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  const a = (await p.call('create_sticky', { text: 'A' })).id;
  await assert.rejects(() => p.call('create_connector', { startId: a, endId: '999:999' }), /not found/);
});

test('native board objects can only be made through create_node_tree in FigJam', async () => {
  const design = loadPlugin();
  await assert.rejects(() => design.call('create_node_tree', { tree: { type: 'STICKY' } }), /only be created in FigJam/);
  const figjam = loadPlugin({}, { editorType: 'figjam' });
  const out = await figjam.call('create_node_tree', { tree: { type: 'STICKY', name: 'S' } });
  assert.ok(out.S);
});

// ── Sections ─────────────────────────────────────────────────────────────────

test('create_section wraps nodes with padding and leaves them where they were', async () => {
  const p = loadPlugin();
  const a = add(p.figma.currentPage, new p.MockNode('FRAME', { x: 500, y: 300, width: 200, height: 100 }));
  const b = add(p.figma.currentPage, new p.MockNode('FRAME', { x: 900, y: 300, width: 200, height: 100 }));
  const res = await p.call('create_section', { name: 'Flow', nodeIds: [a.id, b.id] });
  const section = p.figma.getNodeById(res.id);
  assert.equal(section.x, 400);
  assert.equal(section.y, 200);
  assert.equal(section.width, 800); // 100 + (500..1100) + 100
  assert.equal(section.height, 300);            // 100 + 100 + 100
  assert.equal(a.parent, section);
  assert.equal(section.x + a.x, 500);           // still at 500 on the page
  assert.equal(section.y + a.y, 300);
});

test('fit_section_to_content hugs the children with the requested padding', async () => {
  const p = loadPlugin();
  const section = add(p.figma.currentPage, new p.MockNode('SECTION', { x: 1000, y: 1000, width: 2000, height: 2000 }));
  add(section, new p.MockNode('FRAME', { x: 300, y: 50, width: 240, height: 240 }));
  add(section, new p.MockNode('FRAME', { x: 640, y: 50, width: 240, height: 240 }));
  const res = await p.call('fit_section_to_content', { sectionId: section.id }); // default padding 100
  assert.equal(res.width, 200 + 2 * 240 + 100); // 200 padding + two cards + 100 gap
  assert.equal(res.height, 200 + 240);
  const [c1, c2] = section.children;
  assert.deepEqual([c1.x, c1.y, c2.x], [100, 100, 440]);
  assert.equal(section.x + c1.x, 1300);         // content did not move on the page
  assert.equal(section.y + c1.y, 1050);
  await assert.rejects(() => p.call('fit_section_to_content', { sectionId: p.figma.currentPage.id }), /not a SECTION/);
});

test('page overview thumbnails include everything on a FigJam board', async () => {
  const p = loadPlugin({}, { editorType: 'figjam' });
  await p.call('create_sticky', { text: 'one', x: 0, y: 0 });
  const res = await p.call('screenshot_frame_thumbnails', {}).catch((e) => ({ error: e.message }));
  const text = JSON.stringify(res);
  assert.doesNotMatch(text, /No frames found/);
});
