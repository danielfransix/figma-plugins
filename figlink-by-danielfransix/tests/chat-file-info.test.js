'use strict';
// Plugin side of the agent chat: which file the chat is working in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin, plain } = require('./helpers/figma-mock');

function setup(mockOptions) {
  const p = loadPlugin({}, mockOptions);
  p.figma.clientStorage = { getAsync: async () => undefined, setAsync: async () => {} };
  return p;
}
const infos = (p) => p.posted.filter((m) => m.type === 'chat/file-info').map(plain);

test('chat/ready reports the file name, link-server id, editor, page and the real key', async () => {
  const p = setup({ fileKey: 'RealKey123' });
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/ready' });
  assert.deepEqual(infos(p), [{
    type: 'chat/file-info', fileName: 'Test file', figlinkFileId: 'RealKey123',
    editorType: 'figma', page: 'Page 1', pageId: p.figma.currentPage.id, fileKey: 'RealKey123',
  }]);
  assert.ok(p.posted.some((m) => m.type === 'chat/file-key' && m.fileKey === 'RealKey123'), 'chat/file-key still sent');
});

test('without figma.fileKey the Figlink id is reported and fileKey is omitted', async () => {
  const p = setup({ fileKey: null });
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/ready' });
  const [info] = infos(p);
  assert.match(info.figlinkFileId, /^fl_/);
  assert.equal('fileKey' in info, false);
  assert.equal(info.fileName, 'Test file');
  assert.equal(p.posted.some((m) => m.type === 'chat/file-key'), false);
});

test('changing page re-sends the file info with the new page name', async () => {
  const p = setup({ fileKey: null });
  p.posted.length = 0;
  p.figma.currentPage.name = 'Second';
  p.figma.emit('currentpagechange');
  const [info] = infos(p);
  assert.equal(info.page, 'Second');
  assert.match(info.figlinkFileId, /^fl_/);
});

test('FigJam files report their editor type', async () => {
  const p = setup({ editorType: 'figjam', fileKey: null });
  p.posted.length = 0;
  await p.figma.ui.onmessage({ type: 'chat/ready' });
  assert.equal(infos(p)[0].editorType, 'figjam');
});
