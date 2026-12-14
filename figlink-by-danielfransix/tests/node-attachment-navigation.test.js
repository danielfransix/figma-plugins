'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin } = require('./helpers/figma-mock');

function fixture() {
  const p = loadPlugin();
  const zoomed = [], opened = [];
  p.figma.viewport.scrollAndZoomIntoView = nodes => zoomed.push(Array.from(nodes));
  p.figma.openExternal = async url => { opened.push(url); };
  async function request(message) {
    const start = p.posted.length;
    await p.figma.ui.onmessage(message);
    return p.posted.slice(start).find(reply => reply.requestId === message.requestId);
  }
  return { ...p, zoomed, opened, request };
}

test('a real-key-only reference cannot select when the current file exposes no verifiable identity', async () => {
  const p = loadPlugin({}, { fileKey: null });
  const node = new p.MockNode('RECTANGLE');
  p.figma.currentPage.appendChild(node);
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/select-node', requestId: 'unverified', nodeId: node.id, fileKey: 'OTHERKEY' });
  const reply = p.posted.find(message => message.requestId === 'unverified');
  assert.equal(reply.ok, false);
  assert.match(reply.error, /cannot be verified/);
  assert.equal(p.figma.currentPage.selection.length, 0);
});

test('a local node attachment selects and reveals its layer with a correlated result', async () => {
  const f = fixture();
  const node = new f.MockNode('RECTANGLE', { name: 'Attached layer' });
  f.figma.currentPage.appendChild(node);
  const result = await f.request({ type: 'chat/select-node', requestId: 'local', nodeId: node.id, fileKey: 'FILEKEY', figlinkFileId: 'FILEKEY' });
  assert.equal(result.type, 'chat/select-node-result');
  assert.equal(result.requestId, 'local');
  assert.equal(result.nodeId, node.id);
  assert.equal(result.ok, true);
  assert.equal(f.figma.currentPage.selection[0], node);
  assert.equal(f.zoomed.length, 1);
  assert.equal(f.zoomed[0][0], node);
  assert.deepEqual(f.opened, []);
});

test('a layer on another page switches pages before selecting and revealing it', async () => {
  const f = fixture();
  const original = f.figma.currentPage;
  const targetPage = f.figma.createPage();
  const frame = new f.MockNode('FRAME'), node = new f.MockNode('RECTANGLE');
  targetPage.appendChild(frame); frame.appendChild(node);
  const changed = [];
  f.figma.setCurrentPageAsync = async page => { changed.push(page); await Promise.resolve(); f.figma.currentPage = page; };
  f.figma.viewport.scrollAndZoomIntoView = nodes => {
    assert.equal(f.figma.currentPage, targetPage, 'page change must finish before reveal');
    f.zoomed.push(Array.from(nodes));
  };
  const result = await f.request({ type: 'chat/select-node', requestId: 'other-page', nodeId: node.id, fileKey: 'FILEKEY' });
  assert.equal(result.ok, true);
  assert.equal(changed[0], targetPage);
  assert.equal(targetPage.selection[0], node);
  assert.deepEqual(original.selection, []);
  assert.equal(f.zoomed[0][0], node);
});

test('cross-page selection supports the synchronous page API fallback', async () => {
  const f = fixture();
  const targetPage = f.figma.createPage(), node = new f.MockNode('RECTANGLE');
  targetPage.appendChild(node);
  const result = await f.request({ type: 'chat/select-node', requestId: 'legacy-page', nodeId: node.id, figlinkFileId: 'FILEKEY' });
  assert.equal(result.ok, true);
  assert.equal(f.figma.currentPage, targetPage);
  assert.equal(f.zoomed[0][0], node);
});

test('deleted and missing attachment layers return correlated failures without changing selection', async () => {
  const f = fixture();
  const current = new f.MockNode('RECTANGLE'), deleted = new f.MockNode('RECTANGLE');
  f.figma.currentPage.appendChild(current); f.figma.currentPage.appendChild(deleted);
  f.figma.currentPage.selection = [current]; deleted.remove();
  for (const [index, nodeId] of [deleted.id, 'missing-layer'].entries()) {
    const result = await f.request({ type: 'chat/select-node', requestId: 'missing-' + index, nodeId, fileKey: 'FILEKEY' });
    assert.equal(result.requestId, 'missing-' + index);
    assert.equal(result.nodeId, nodeId);
    assert.equal(result.ok, false);
    assert.match(result.error, /no longer exists/);
  }
  assert.equal(f.figma.currentPage.selection[0], current);
  assert.equal(f.zoomed.length, 0);
});

test('file identity mismatches are rejected before looking up or selecting a layer', async () => {
  const f = fixture();
  const current = new f.MockNode('RECTANGLE');
  f.figma.currentPage.appendChild(current); f.figma.currentPage.selection = [current];
  let lookups = 0;
  f.figma.getNodeByIdAsync = async () => { lookups++; return current; };
  for (const [index, identity] of [{ fileKey: 'OTHERFILE' }, { figlinkFileId: 'OTHERFILE' }].entries()) {
    const result = await f.request({ type: 'chat/select-node', requestId: 'wrong-file-' + index, nodeId: current.id, ...identity });
    assert.equal(result.requestId, 'wrong-file-' + index);
    assert.equal(result.ok, false);
    assert.match(result.error, /different Figma file/);
  }
  assert.equal(lookups, 0);
  assert.equal(f.figma.currentPage.selection[0], current);
  assert.equal(f.zoomed.length, 0);
});

test('untrusted attachment URLs cannot invoke openExternal', async () => {
  const f = fixture();
  const urls = [
    'javascript:alert(1)',
    'file:///C:/private',
    'http://www.figma.com/design/KEY/?node-id=1%3A2',
    'https://evil.example/design/KEY/?node-id=1%3A2',
    'https://www.figma.com.evil.example/design/KEY/?node-id=1%3A2',
    'https://www.figma.com@evil.example/design/KEY/?node-id=1%3A2',
    'https://user@www.figma.com/design/KEY/?node-id=1%3A2',
    'https://www.figma.com/design/KEY/?node-id=1%3A2&redirect=https://evil.example',
    'https://www.figma.com/design/KEY/?node-id=1%3A2#fragment',
    'https://www.figma.com/proto/KEY/?node-id=1%3A2',
    'https://www.figma.com/design/KEY/',
    'https://www.figma.com/design/KEY/?node-id=' + '1'.repeat(2100),
  ];
  for (const [index, url] of urls.entries()) {
    const result = await f.request({ type: 'chat/open-node-url', requestId: 'deny-' + index, url });
    assert.equal(result.type, 'chat/open-node-url-result');
    assert.equal(result.requestId, 'deny-' + index);
    assert.equal(result.ok, false, url);
    assert.match(result.error, /valid Figma layer link/);
  }
  assert.deepEqual(f.opened, []);
});

test('valid encoded Design and FigJam node URLs open with correlated acknowledgements', async () => {
  const f = fixture();
  const urls = ['design', 'board'].map(kind => `https://www.figma.com/${kind}/AbC123/?node-id=${encodeURIComponent('123:456')}`);
  for (const [index, url] of urls.entries()) {
    const result = await f.request({ type: 'chat/open-node-url', requestId: 'open-' + index, url });
    assert.equal(result.type, 'chat/open-node-url-result');
    assert.equal(result.requestId, 'open-' + index);
    assert.equal(result.ok, true);
  }
  assert.deepEqual(f.opened, urls);
  assert.equal(f.zoomed.length, 0);
});

test('native URL-open failures preserve their correlated error result', async () => {
  const f = fixture();
  f.figma.openExternal = async () => { throw new Error('Browser could not open the layer'); };
  const result = await f.request({ type: 'chat/open-node-url', requestId: 'open-failed', url: 'https://www.figma.com/design/KEY123/?node-id=1%3A2' });
  assert.equal(result.requestId, 'open-failed');
  assert.equal(result.ok, false);
  assert.match(result.error, /Browser could not open the layer/);
});

test('file context reports the active page identity for attachment navigation', async () => {
  const f = fixture();
  f.figma.clientStorage = { getAsync: async () => undefined };
  f.posted.length = 0;
  await f.figma.ui.onmessage({ type: 'chat/ready' });
  const info = f.posted.find(message => message.type === 'chat/file-info');
  assert.equal(info.pageId, f.figma.currentPage.id);
  assert.equal(info.fileKey, 'FILEKEY');
  assert.equal(info.figlinkFileId, 'FILEKEY');
});
