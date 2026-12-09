'use strict';
// Plugin command behaviour, run against code.js with an in-memory Figma mock.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin, plain } = require('./helpers/figma-mock');

const add = (parent, node) => { parent.appendChild(node); return node; };

test('flatten_node keeps child order and absolute position (page parent)', async () => {
  const p = loadPlugin();
  const frame = add(p.figma.currentPage, new p.MockNode('FRAME', { name: 'F', x: 100, y: 50 }));
  const kids = ['A', 'B', 'C'].map((name, i) => add(frame, new p.MockNode('RECTANGLE', { name, x: i * 10, y: 5 })));
  const res = await p.call('flatten_node', { nodeId: frame.id });
  assert.deepEqual(p.figma.currentPage.children.map((c) => c.name), ['A', 'B', 'C']);
  assert.deepEqual(res.newChildrenIds, kids.map((k) => k.id));
  assert.equal(kids[1].x, 110);
  assert.equal(kids[1].y, 55);
});

test('flatten_node leaves positions alone inside an auto-layout parent', async () => {
  const p = loadPlugin();
  const outer = add(p.figma.currentPage, new p.MockNode('FRAME', { layoutMode: 'VERTICAL' }));
  const inner = add(outer, new p.MockNode('FRAME', { x: 40, y: 40, layoutMode: 'NONE' }));
  const kid = add(inner, new p.MockNode('RECTANGLE', { x: 3, y: 4 }));
  await p.call('flatten_node', { nodeId: inner.id });
  assert.equal(kid.parent, outer);
  assert.equal(kid.x, 3);
});

test('flatten_node rejects nodes without children', async () => {
  const p = loadPlugin();
  const rect = add(p.figma.currentPage, new p.MockNode('RECTANGLE'));
  await assert.rejects(() => p.call('flatten_node', { nodeId: rect.id }), /no children|cannot be flattened/i);
});

test('swap_instances treats an empty searchPattern as "match all"', async () => {
  const p = loadPlugin();
  const set = add(p.figma.currentPage, new p.MockNode('COMPONENT_SET', { name: 'NewSet' }));
  const variant = add(set, new p.MockNode('COMPONENT', { name: 'Size=M' }));
  set.defaultVariant = variant;
  const swapped = [];
  const inst = add(p.figma.currentPage, new p.MockNode('INSTANCE', { name: 'Card', componentProperties: {} }));
  inst.swapComponent = (c) => swapped.push(c.id);
  const res = await p.call('swap_instances', { containerId: p.figma.currentPage.id, newComponentSetId: set.id, searchPattern: '' });
  assert.equal(res.length, 1);
  assert.equal(res[0].ok, true);
  assert.deepEqual(swapped, [variant.id]);
});

test('swap_instances does not rename instances or change layout it was not asked to', async () => {
  const p = loadPlugin();
  const set = add(p.figma.currentPage, new p.MockNode('COMPONENT_SET', { name: 'NewSet' }));
  set.defaultVariant = add(set, new p.MockNode('COMPONENT', { name: 'Size=M' }));
  const group = add(p.figma.currentPage, new p.MockNode('GROUP'));
  const inst = add(group, new p.MockNode('INSTANCE', { name: 'Primary Button', componentProperties: {}, layoutAlign: 'INHERIT' }));
  inst.swapComponent = () => {};
  await p.call('swap_instances', { containerId: group.id, newComponentSetId: set.id, searchPattern: 'button' });
  assert.equal(inst.name, 'Primary Button');
  assert.equal(inst.layoutAlign, 'INHERIT');
});

test('set_image_fill decodes base64 input and honours the scale mode', async () => {
  const p = loadPlugin();
  const rect = add(p.figma.currentPage, new p.MockNode('RECTANGLE', { fills: [] }));
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
  const res = await p.call('set_image_fill', { nodeId: rect.id, imageData: `data:image/png;base64,${png}`, format: 'FIT' });
  assert.equal(res.ok, true);
  assert.equal(rect.fills[0].type, 'IMAGE');
  assert.equal(rect.fills[0].scaleMode, 'FIT');
  assert.equal(rect.fills[0].imageHash, 'HASH8');
});

test('rename_mode uses the real VariableCollection.renameMode API', async () => {
  const p = loadPlugin();
  const renamed = [];
  p.figma.variables.collections.set('C:1', {
    id: 'C:1',
    modes: [{ modeId: 'm1', name: 'Light' }],
    renameMode: (id, name) => renamed.push([id, name]),
  });
  await p.call('rename_mode', { collectionId: 'C:1', oldName: 'Light', newName: 'Day' });
  assert.deepEqual(renamed, [['m1', 'Day']]);
});

test('component details expose variant property values', async () => {
  const p = loadPlugin();
  const set = add(p.figma.currentPage, new p.MockNode('COMPONENT_SET', {
    name: 'Button',
    variantGroupProperties: { Size: { values: ['S', 'M'] } },
    componentPropertyDefinitions: {},
  }));
  add(set, new p.MockNode('COMPONENT', { name: 'Size=S', componentPropertyDefinitions: {} }));
  add(set, new p.MockNode('COMPONENT', { name: 'Size=M', componentPropertyDefinitions: {} }));
  const details = await p.call('get_component_details', { nodeId: set.id });
  assert.deepEqual(details.variantProperties, [{ property: 'Size', values: ['S', 'M'] }]);
  const analysis = await p.call('analyze_component_set', { nodeId: set.id });
  assert.deepEqual(analysis.variantProperties, [{ property: 'Size', values: ['S', 'M'] }]);
});

test('set_property loads the font before writing text fields', async () => {
  const p = loadPlugin();
  const text = add(p.figma.currentPage, new p.MockText());
  const res = await p.call('bulk_set_property', { items: [{ nodeId: text.id, field: 'lineHeight', value: { unit: 'PIXELS', value: 24 } }] });
  assert.equal(res[0].ok, true, res[0].error);
  assert.deepEqual(text.lineHeight, { unit: 'PIXELS', value: 24 });
});

test('set_style_property loads the NEW font before changing fontName', async () => {
  const p = loadPlugin();
  const style = { id: 'S:1', type: 'TEXT', name: 'Body', _font: { family: 'Inter', style: 'Regular' } };
  Object.defineProperty(style, 'fontName', {
    get() { return this._font; },
    set(f) { if (!p.loadedFonts.has(`${f.family}:${f.style}`)) throw new Error('Cannot use unloaded font'); this._font = f; },
  });
  p.nodes.set(style.id, style);
  const res = await p.call('bulk_set_style_property', { items: [{ styleId: 'S:1', field: 'fontName', value: { family: 'Roboto', style: 'Bold' } }] });
  assert.equal(res[0].ok, true, res[0].error);
  assert.equal(style.fontName.family, 'Roboto');
});

test('set_characters on a mixed-font text node loads every font in the range', async () => {
  const p = loadPlugin();
  const text = add(p.figma.currentPage, new p.MockText());
  text._chars = 'Old text';
  text.fontRanges = [{ family: 'Roboto', style: 'Bold' }, { family: 'Inter', style: 'Regular' }];
  const res = await p.call('bulk_set_characters', { items: [{ nodeId: text.id, text: 'Hello' }] });
  assert.equal(res[0].ok, true, res[0].error);
  assert.equal(text.characters, 'Hello');
});

test('create_node accepts native Figma paints as well as {r,g,b} 0-255 paints', async () => {
  const p = loadPlugin();
  const native = await p.call('create_node', { type: 'RECTANGLE', props: { fills: [{ type: 'SOLID', color: { r: 0.5, g: 0.25, b: 0.125 } }] } });
  assert.deepEqual(plain(p.nodes.get(native.id).fills[0].color), { r: 0.5, g: 0.25, b: 0.125 });
  const legacy = await p.call('create_node', { type: 'RECTANGLE', props: { fills: [{ type: 'SOLID', r: 255, g: 0, b: 51 }] } });
  assert.deepEqual(plain(p.nodes.get(legacy.id).fills[0].color), { r: 1, g: 0, b: 0.2 });
});

test('a numeric itemSpacing keeps an explicit alignment instead of resetting it', async () => {
  const p = loadPlugin();
  const res = await p.call('create_node', { type: 'FRAME', props: { primaryAxisAlignItems: 'CENTER', itemSpacing: 8 } });
  const node = p.nodes.get(res.id);
  assert.equal(node.itemSpacing, 8);
  assert.equal(node.primaryAxisAlignItems, 'CENTER');
});

test('create_node reports properties it could not apply', async () => {
  const p = loadPlugin();
  const res = await p.call('create_node', { type: 'FRAME', props: { fills: 'not-an-array' } });
  assert.ok(Array.isArray(res.warnings) && res.warnings.length > 0, 'expected warnings');
});

test('create_node_tree rolls back everything it created when a node fails', async () => {
  const p = loadPlugin();
  const realLoad = p.figma.loadFontAsync;
  p.figma.loadFontAsync = async (f) => { if (f.family === 'Missing') throw new Error('Font not found'); return realLoad(f); };
  const before = p.figma.currentPage.children.length;
  await assert.rejects(() => p.call('create_node_tree', {
    tree: { type: 'FRAME', name: 'Card', children: [{ type: 'TEXT', name: 't', fontName: { family: 'Missing', style: 'Regular' } }] },
  }), /Font not found/);
  assert.equal(p.figma.currentPage.children.length, before);
});

test('get_nodes tolerates a mixed fillStyleId (cannot cross postMessage)', async () => {
  const p = loadPlugin();
  const vec = add(p.figma.currentPage, new p.MockNode('VECTOR', { fills: [], fillStyleId: p.figma.mixed }));
  const res = await p.call('get_nodes', { nodeId: vec.id, depth: 0 });
  assert.notEqual(typeof res.fillStyleId, 'symbol');
});
