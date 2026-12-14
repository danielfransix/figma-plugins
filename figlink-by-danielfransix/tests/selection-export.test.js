const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin } = require('./helpers/figma-mock');
test('export captures requested nodes even after canvas selection changes', async () => {
  const p = loadPlugin();
  const a = new p.MockNode('RECTANGLE'), b = new p.MockNode('RECTANGLE');
  p.figma.currentPage.appendChild(a); p.figma.currentPage.appendChild(b);
  p.figma.currentPage.selection = [b]; p.posted.length = 0;
  await p.figma.ui.onmessage({type:'chat/export-selection',requestId:'first',nodeIds:[a.id]});
  const reply = p.posted.find(m => m.type === 'chat/selection-image');
  assert.equal(reply.requestId,'first');
  assert.deepEqual(Array.from(reply.nodeIds),[a.id]);
  assert.equal(p.figma.currentPage.selection[0],b);
});
test('missing captured nodes return a correlated error', async () => {
  const p = loadPlugin(); p.posted.length = 0;
  await p.figma.ui.onmessage({type:'chat/export-selection',requestId:'gone',nodeIds:['missing']});
  const reply = p.posted.find(m => m.type === 'chat/selection-image');
  assert.equal(reply.requestId,'gone'); assert.ok(reply.error);
});

test('each selected layer exports its own screenshot with a stable source association', async () => {
  const p = loadPlugin();
  const nodes = Array.from({ length: 4 }, (_, index) => new p.MockNode('RECTANGLE', { name: `Layer ${index + 1}` }));
  nodes.forEach(node => p.figma.currentPage.appendChild(node));
  p.figma.currentPage.selection = nodes; p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'all-four' });
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.equal(reply.requestId, 'all-four');
  assert.equal(reply.images.length, 4);
  assert.deepEqual(Array.from(reply.nodeIds), nodes.map(node => node.id));
  assert.deepEqual(Array.from(reply.images, image => Array.from(image.nodeIds)), nodes.map(node => [node.id]));
  assert.deepEqual(Array.from(reply.images, image => image.name), ['Layer 1.png', 'Layer 2.png', 'Layer 3.png', 'Layer 4.png']);
  assert.ok(reply.images.every(image => image.data && image.mime === 'image/png'));
  assert.equal(reply.errors.length, 0);
  assert.equal(reply.error, undefined);
  assert.equal(reply.data, reply.images[0].data, 'legacy first-image consumers keep working');
});

test('selection changes and renames during an asynchronous export do not retarget later screenshots', async () => {
  const p = loadPlugin();
  const first = new p.MockNode('RECTANGLE', { name: 'Captured first' });
  const second = new p.MockNode('RECTANGLE', { name: 'Captured second' });
  const replacement = new p.MockNode('RECTANGLE', { name: 'New selection' });
  [first, second, replacement].forEach(node => p.figma.currentPage.appendChild(node));
  p.figma.currentPage.selection = [first, second];
  let release, started;
  const pending = new Promise(resolve => { started = resolve; });
  first.exportAsync = async () => { started(); return new Promise(resolve => { release = () => resolve(new Uint8Array([1, 2, 3])); }); };
  p.posted.length = 0;
  const exporting = p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'snapshot' });
  await pending;
  second.name = 'Renamed while first exports';
  p.figma.currentPage.selection = [replacement];
  release(); await exporting;
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.deepEqual(Array.from(reply.images, image => Array.from(image.nodeIds)), [[first.id], [second.id]]);
  assert.deepEqual(Array.from(reply.images, image => image.name), ['Captured first.png', 'Captured second.png']);
  assert.equal(p.figma.currentPage.selection[0], replacement, 'capture never rewrites the live canvas selection');
});

test('missing and failed layers report individual errors while other captured screenshots survive', async () => {
  const p = loadPlugin();
  const first = new p.MockNode('RECTANGLE', { name: 'Good first' });
  const bad = new p.MockNode('RECTANGLE', { name: 'Broken export' });
  const last = new p.MockNode('RECTANGLE', { name: 'Good last' });
  [first, bad, last].forEach(node => p.figma.currentPage.appendChild(node));
  bad.exportAsync = async () => { throw new Error('Figma export failed'); };
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'partial', nodeIds: [first.id, 'missing-id', bad.id, last.id] });
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.equal(reply.images.length, 2);
  assert.deepEqual(Array.from(reply.images, image => image.nodeIds[0]), [first.id, last.id]);
  assert.equal(reply.errors.length, 2);
  assert.deepEqual(Array.from(reply.errors, error => error.nodeId), ['missing-id', bad.id]);
  assert.match(reply.errors[0].error, /no longer exists/);
  assert.match(reply.errors[1].error, /Figma export failed/);
  assert.equal(reply.error, undefined, 'partial success must not discard the successful screenshots');
});

test('a layer removed during an earlier export gets an explicit error without dropping later valid nodes', async () => {
  const p = loadPlugin();
  const first = new p.MockNode('RECTANGLE');
  const removed = new p.MockNode('RECTANGLE', { name: 'Removed later' });
  const last = new p.MockNode('RECTANGLE');
  [first, removed, last].forEach(node => p.figma.currentPage.appendChild(node));
  first.exportAsync = async () => { removed.remove(); return new Uint8Array([1, 2, 3]); };
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'removed', nodeIds: [first.id, removed.id, last.id] });
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.deepEqual(Array.from(reply.images, image => image.nodeIds[0]), [first.id, last.id]);
  assert.equal(reply.errors[0].nodeId, removed.id);
  assert.equal(reply.errors[0].name, 'Removed later');
});

test('capture count limits report each omitted source instead of silently truncating images', async () => {
  const p = loadPlugin();
  const nodes = Array.from({ length: 32 }, (_, index) => new p.MockNode('RECTANGLE', { name: `Capture ${index}` }));
  nodes.forEach(node => p.figma.currentPage.appendChild(node));
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'count-limit', nodeIds: nodes.map(node => node.id) });
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.equal(reply.images.length, 30);
  assert.equal(reply.errors.length, 2);
  assert.deepEqual(Array.from(reply.errors, error => error.nodeId), nodes.slice(30).map(node => node.id));
  assert.ok(reply.errors.every(error => /30 images/.test(error.error)));
});

test('capture byte budget preserves earlier images and reports the over-budget source', async () => {
  const large = 'AAAA'.repeat(Math.ceil(13 * 1024 * 1024 / 3));
  let exports = 0;
  const p = loadPlugin({ btoa: value => ++exports <= 2 ? large : Buffer.from(value, 'binary').toString('base64') });
  const nodes = ['Large first', 'Large second', 'Small last'].map(name => new p.MockNode('RECTANGLE', { name }));
  nodes.forEach(node => p.figma.currentPage.appendChild(node));
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'byte-limit', nodeIds: nodes.map(node => node.id) });
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.deepEqual(Array.from(reply.images, image => image.nodeIds[0]), [nodes[0].id, nodes[2].id]);
  assert.equal(reply.errors.length, 1);
  assert.equal(reply.errors[0].nodeId, nodes[1].id);
  assert.match(reply.errors[0].error, /25 MB/);
  assert.equal(reply.error, undefined);
});

test('unsupported selected nodes fail individually and a wholly unsupported batch has a clear error', async () => {
  const p = loadPlugin();
  const node = new p.MockNode('WIDGET', { name: 'Non-exportable widget', exportAsync: undefined });
  p.figma.currentPage.appendChild(node); p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/export-selection', requestId: 'unsupported', nodeIds: [node.id] });
  const reply = p.posted.find(message => message.type === 'chat/selection-image');
  assert.equal(reply.images.length, 0);
  assert.equal(reply.errors[0].nodeId, node.id);
  assert.match(reply.error, /Non-exportable widget.*does not support PNG export/);
});
