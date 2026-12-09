'use strict';
// Plugin side of the agent chat: window resize and its stored size.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlugin } = require('./helpers/figma-mock');

function setup(storedSize) {
  const p = loadPlugin();
  const resizes = [];
  const store = new Map(storedSize ? [['figlink-chat:size', storedSize]] : []);
  p.figma.ui.resize = (w, h) => resizes.push([w, h]);
  p.figma.clientStorage = {
    getAsync: async (k) => store.get(k),
    setAsync: async (k, v) => { store.set(k, v); },
  };
  return { p, resizes, store };
}

test('the Status tab still fits its own height until the user resizes the chat window', async () => {
  const { p, resizes } = setup();
  await p.figma.ui.onmessage({ type: 'resize', height: 640 });
  assert.deepEqual(resizes, [[500, 640]]);
});

test('chat/resize clamps the size, and later automatic fitting is ignored', async () => {
  const { p, resizes } = setup();
  await p.figma.ui.onmessage({ type: 'chat/resize', width: 2000, height: 100 });
  assert.deepEqual(resizes, [[1200, 400]]);
  await p.figma.ui.onmessage({ type: 'resize', height: 640 });
  assert.equal(resizes.length, 1, 'legacy resize must not override the chosen size');
});

test('chat/resize is stored, and chat/ready restores it', async () => {
  const first = setup();
  await first.p.figma.ui.onmessage({ type: 'chat/resize', width: 700, height: 900 });
  await new Promise((r) => setTimeout(r, 450));
  assert.deepEqual(JSON.parse(JSON.stringify(first.store.get('figlink-chat:size'))), { width: 700, height: 900 });

  const second = setup({ width: 700, height: 900 });
  second.p.posted.length = 0;
  await second.p.figma.ui.onmessage({ type: 'chat/ready' });
  assert.deepEqual(second.resizes, [[700, 900]]);
  const size = second.p.posted.find((m) => m.type === 'chat/size');
  assert.deepEqual(JSON.parse(JSON.stringify(size)), { type: 'chat/size', width: 700, height: 900 });
});
