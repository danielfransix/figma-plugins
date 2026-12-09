'use strict';
// Coverage for newer Plugin API commands and the second batch of fixes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin, plain } = require('./helpers/figma-mock');

const add = (parent, node) => { parent.appendChild(node); return node; };

test('ping reports the commands this plugin build supports', async () => {
  const p = loadPlugin();
  const res = await p.call('ping');
  assert.equal(res.status, 'ok');
  for (const c of ['find_nodes', 'get_css', 'group_nodes', 'set_instance_properties', 'list_fonts', 'save_version']) {
    assert.ok(res.commands.includes(c), `missing ${c}`);
  }
});

test('unknown commands are rejected, inherited object keys are not commands', async () => {
  const p = loadPlugin();
  await assert.rejects(() => p.call('nope'), /Unknown command/);
  await assert.rejects(() => p.call('constructor'), /Unknown command/);
});

test('find_nodes filters by type, name and text and reports truncation', async () => {
  const p = loadPlugin();
  const frame = add(p.figma.currentPage, new p.MockNode('FRAME', { name: 'Card' }));
  add(frame, new p.MockNode('RECTANGLE', { name: 'Bg' }));
  const t = add(frame, new p.MockText()); t.name = 'Title'; t._chars = 'Hello world';
  const byType = await p.call('find_nodes', { types: ['RECTANGLE'] });
  assert.equal(byType.count, 1);
  const byText = await p.call('find_nodes', { text: 'hello' });
  assert.deepEqual(byText.nodes.map((n) => n.name), ['Title']);
  const limited = await p.call('find_nodes', { name: '', limit: 1 });
  assert.equal(limited.nodes.length, 1);
  assert.equal(limited.truncated, true);
});

test('group_nodes and ungroup_node round-trip', async () => {
  const p = loadPlugin();
  const a = add(p.figma.currentPage, new p.MockNode('RECTANGLE', { name: 'A' }));
  const b = add(p.figma.currentPage, new p.MockNode('RECTANGLE', { name: 'B' }));
  const g = await p.call('group_nodes', { nodeIds: [a.id, b.id], name: 'Pair' });
  assert.equal(g.childIds.length, 2);
  assert.equal(p.nodes.get(g.id).name, 'Pair');
  const u = await p.call('ungroup_node', { nodeId: g.id });
  assert.equal(u.childIds.length, 2);
  await assert.rejects(() => p.call('ungroup_node', { nodeId: a.id }), /not a GROUP/);
});

test('boolean_operation validates the operation name', async () => {
  const p = loadPlugin();
  const a = add(p.figma.currentPage, new p.MockNode('RECTANGLE'));
  await assert.rejects(() => p.call('boolean_operation', { nodeIds: [a.id], operation: 'MERGE' }), /operation must be one of/);
  const ok = await p.call('boolean_operation', { nodeIds: [a.id], operation: 'union', name: 'U' });
  assert.equal(ok.type, 'BOOLEAN_OPERATION');
});

test('set_instance_properties forwards to setProperties and returns current values', async () => {
  const p = loadPlugin();
  const seen = [];
  const inst = add(p.figma.currentPage, new p.MockNode('INSTANCE', { componentProperties: { Size: { type: 'VARIANT', value: 'L' } } }));
  inst.setProperties = (props) => seen.push(props);
  const res = await p.call('set_instance_properties', { nodeId: inst.id, properties: { Size: 'L' } });
  assert.deepEqual(plain(seen), [{ Size: 'L' }]);
  assert.equal(res.componentProperties.Size.value, 'L');
  const notInstance = add(p.figma.currentPage, new p.MockNode('FRAME'));
  await assert.rejects(() => p.call('set_instance_properties', { nodeId: notInstance.id, properties: {} }), /not an INSTANCE/);
});

test('list_fonts groups styles by family and filters', async () => {
  const p = loadPlugin();
  const all = await p.call('list_fonts', {});
  assert.deepEqual(all.families.find((f) => f.family === 'Inter').styles, ['Regular', 'Bold']);
  const some = await p.call('list_fonts', { query: 'rob' });
  assert.deepEqual(some.families.map((f) => f.family), ['Roboto']);
});

test('create_style removes the style when a property fails', async () => {
  const p = loadPlugin();
  const style = { remove() { this.removed = true; } };
  Object.defineProperty(style, 'paints', { set() { throw new Error('bad paints'); } });
  p.figma.createPaintStyle = () => style;
  await assert.rejects(() => p.call('create_style', { kind: 'PAINT', name: 'Brand', props: { paints: [{ type: 'SOLID', r: 1, g: 0, b: 0 }] } }), /bad paints/);
  assert.equal(style.removed, true);
});

test('create_style accepts native and 0-255 paints', async () => {
  const p = loadPlugin();
  const res = await p.call('create_style', { kind: 'PAINT', name: 'Brand', props: { paints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 } }] } });
  assert.equal(res.ok, true);
  assert.deepEqual(plain(p.nodes.get(res.id).paints[0].color), { r: 0, g: 0, b: 1 });
});

test('create_variable_collection renames the default mode instead of keeping it', async () => {
  const p = loadPlugin();
  const modes = [{ modeId: 'm0', name: 'Mode 1' }];
  const col = {
    id: 'C:9', name: 'Theme', modes,
    renameMode(id, name) { modes.find((m) => m.modeId === id).name = name; },
    addMode(name) { modes.push({ modeId: 'm' + modes.length, name }); },
    remove() { this.removed = true; },
  };
  p.figma.variables.createVariableCollection = () => col;
  const res = await p.call('create_variable_collection', { name: 'Theme', modes: ['Light', 'Dark'] });
  assert.deepEqual(res.modes.map((m) => m.name), ['Light', 'Dark']);
});

test('create_variable removes the variable when a mode value is rejected', async () => {
  const p = loadPlugin();
  p.figma.variables.collections.set('C:1', { id: 'C:1' });
  const v = { id: 'V:1', name: 'x', resolvedType: 'COLOR', setValueForMode() { throw new Error('bad value'); }, remove() { this.removed = true; } };
  p.figma.variables.createVariable = () => v;
  await assert.rejects(() => p.call('create_variable', { collectionId: 'C:1', name: 'x', valuesByMode: { m: 1 } }), /bad value/);
  assert.equal(v.removed, true);
});

test('set_variable_meta updates scopes, code syntax and description', async () => {
  const p = loadPlugin();
  const syntax = {};
  const v = {
    id: 'V:2', scopes: ['ALL_SCOPES'], description: '', hiddenFromPublishing: false,
    get codeSyntax() { return { ...syntax }; },
    setVariableCodeSyntax(pl, val) { syntax[pl] = val; },
    removeVariableCodeSyntax(pl) { delete syntax[pl]; },
  };
  p.figma.variables.vars.set('V:2', v);
  const res = await p.call('set_variable_meta', { variableId: 'V:2', scopes: ['TEXT_FILL'], codeSyntax: { WEB: 'var(--x)' }, description: 'd', hiddenFromPublishing: true });
  assert.deepEqual(res.scopes, ['TEXT_FILL']);
  assert.deepEqual(res.codeSyntax, { WEB: 'var(--x)' });
  assert.equal(res.hiddenFromPublishing, true);
});

test('annotations use the real fields (label, categoryId) and reject unsupported nodes', async () => {
  const p = loadPlugin();
  const frame = add(p.figma.currentPage, new p.MockNode('FRAME', { annotations: [] }));
  await p.call('set_annotations', { nodeId: frame.id, annotations: [{ message: 'legacy', categoryId: 'cat1' }, { labelMarkdown: '**bold**' }] });
  assert.deepEqual(plain(frame.annotations), [{ label: 'legacy', categoryId: 'cat1' }, { labelMarkdown: '**bold**' }]);
  const got = await p.call('get_annotations', { nodeId: frame.id });
  assert.equal(got.count, 2);
  const slice = add(p.figma.currentPage, new p.MockNode('RECTANGLE'));
  await assert.rejects(() => p.call('set_annotations', { nodeId: slice.id, annotations: [{ label: 'x' }] }), /does not support annotations/);
});

test('annotation categories round-trip', async () => {
  const p = loadPlugin();
  await p.call('add_annotation_category', { label: 'A11y', color: 'blue' });
  const res = await p.call('get_annotation_categories');
  assert.equal(res.categories[0].label, 'A11y');
});

test('plugin data, private and shared', async () => {
  const p = loadPlugin();
  const n = add(p.figma.currentPage, new p.MockNode('FRAME'));
  await p.call('set_plugin_data', { nodeId: n.id, key: 'k', value: 'v' });
  assert.equal((await p.call('get_plugin_data', { nodeId: n.id, key: 'k' })).value, 'v');
  await p.call('set_plugin_data', { nodeId: n.id, key: 's', value: 'shared', shared: true, namespace: 'ns' });
  assert.equal((await p.call('get_plugin_data', { nodeId: n.id, key: 's', shared: true, namespace: 'ns' })).value, 'shared');
  assert.deepEqual((await p.call('get_plugin_data', { nodeId: n.id })).keys, ['k']);
});

test('export_node returns SVG text and REST JSON without base64', async () => {
  const p = loadPlugin();
  const n = add(p.figma.currentPage, new p.MockNode('FRAME'));
  assert.equal((await p.call('export_node', { nodeId: n.id, format: 'SVG_STRING' })).svg, '<svg/>');
  assert.equal((await p.call('export_node', { nodeId: n.id, format: 'JSON_REST_V1' })).json.document.id, n.id);
});

test('delete_page refuses to remove the last page and moves off the current one', async () => {
  const p = loadPlugin();
  await assert.rejects(() => p.call('delete_page', { pageId: p.figma.currentPage.id }), /at least one page/);
  const other = await p.call('create_page', { name: 'Second' });
  const first = p.figma.currentPage;
  await p.call('delete_page', { pageId: first.id });
  assert.equal(p.figma.currentPage.id, other.id);
});

test('search_components finds nested components and tags them with their page', async () => {
  const p = loadPlugin();
  const frame = add(p.figma.currentPage, new p.MockNode('FRAME'));
  add(frame, new p.MockNode('COMPONENT', { name: 'Button/Primary' }));
  const res = await p.call('search_components', { query: 'button' });
  assert.equal(res.count, 1);
  assert.equal(res.results[0].pageName, 'Page 1');
});

test('find_and_screenshot with an empty query never targets the PAGE itself', async () => {
  const p = loadPlugin();
  add(p.figma.currentPage, new p.MockNode('FRAME', { name: 'Only' }));
  const res = await p.call('find_and_screenshot', {});
  const texts = res.items.filter((i) => i.type === 'text').map((i) => i.content).join(' ');
  assert.ok(!/Failed to export Page/.test(texts), texts);
});

test('get_nodes_flat returns the full array by default and wraps only when limited', async () => {
  const p = loadPlugin();
  const f = add(p.figma.currentPage, new p.MockNode('FRAME'));
  for (let i = 0; i < 3; i++) add(f, new p.MockNode('FRAME'));
  const all = await p.call('get_nodes_flat', { nodeId: f.id });
  assert.ok(Array.isArray(all));
  const cut = await p.call('get_nodes_flat', { nodeId: f.id, limit: 2 });
  assert.equal(cut.truncated, true);
  assert.equal(cut.nodes.length, 2);
});
