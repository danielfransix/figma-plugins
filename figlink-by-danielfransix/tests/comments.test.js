'use strict';
// Figma comments: REST client (fake fetch) and the figma_comments MCP actions (client stubbed).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createClient, FigmaAuthError, toFileKey } = require('../figlink-codebase/lib/figma-comments.js');
const comments = require('../figlink-codebase/lib/figma-comments.js');

const res = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] }, json: async () => body });
const user = { handle: 'Ann', id: 'u1' };

function setup(responses, extra = {}) {
  const calls = [];
  const queue = [...responses];
  const client = createClient({
    fetchImpl: async (url, init) => { calls.push({ url, ...init }); return queue.shift(); },
    getToken: extra.getToken || (() => 'SECRET-TOKEN'),
    replaceToken: extra.replaceToken || (async () => false),
    sleep: async (ms) => { calls.push({ slept: ms }); },
  });
  return { client, calls };
}

test('listComments builds threads and extracts node ids', async () => {
  const { client, calls } = setup([res(200, { comments: [
    { id: '1', parent_id: '', user, message: 'top', created_at: 't1', resolved_at: null, client_meta: { node_id: '5:6', node_offset: { x: 1, y: 2 } } },
    { id: '2', parent_id: '1', user, message: 'reply', created_at: 't2', resolved_at: null, client_meta: null },
    { id: '3', parent_id: '', user, message: 'free', created_at: 't3', resolved_at: 'r', client_meta: { x: 10, y: 20 } },
  ] })]);
  const out = await client.listComments('KEY');
  assert.equal(calls[0].url, 'https://api.figma.com/v1/files/KEY/comments');
  assert.equal(calls[0].headers['X-Figma-Token'], 'SECRET-TOKEN');
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { id: '1', parentId: null, author: { handle: 'Ann', id: 'u1' }, message: 'top', createdAt: 't1', resolvedAt: null, nodeId: '5:6',
    replies: [{ id: '2', author: { handle: 'Ann', id: 'u1' }, message: 'reply', createdAt: 't2' }] });
  assert.equal(out[1].nodeId, null);
  assert.equal(out[1].resolvedAt, 'r');
});

test('addComment: pin payload vs reply payload', async () => {
  const c = { id: '9', parent_id: '', user, message: 'm', created_at: 't' };
  const { client, calls } = setup([res(200, c), res(200, c), res(200, c)]);
  await client.addComment('K', { message: 'm', nodeId: '1:2' });
  assert.deepEqual(JSON.parse(calls[0].body), { message: 'm', client_meta: { node_id: '1:2', node_offset: { x: 0, y: 0 } } });
  await client.addComment('K', { message: 'm', nodeId: '1:2', x: 3, y: 4 });
  assert.deepEqual(JSON.parse(calls[1].body).client_meta.node_offset, { x: 3, y: 4 });
  await client.addComment('K', { message: 'r', parentId: '7' });
  assert.deepEqual(JSON.parse(calls[2].body), { message: 'r', comment_id: '7' });
  assert.equal(calls[2].method, 'POST');
});

test('deleteComment sends DELETE and surfaces Figma errors', async () => {
  const { client, calls } = setup([res(200, { status: 200 }), res(404, { status: 404, err: 'Not found' })]);
  assert.deepEqual(await client.deleteComment('K', '12'), { deleted: '12' });
  assert.equal(calls[0].method, 'DELETE');
  assert.ok(calls[0].url.endsWith('/v1/files/K/comments/12'));
  await assert.rejects(client.deleteComment('K', '13'), /404: Not found/);
});

test('401 asks for a new token and retries once', async () => {
  let token = 'OLD-TOKEN';
  const reasons = [];
  const { client, calls } = setup([res(401, { err: 'Invalid token' }), res(200, { comments: [] })], {
    getToken: () => token,
    replaceToken: async (r) => { reasons.push(r); token = 'NEW-TOKEN'; return true; },
  });
  assert.deepEqual(await client.listComments('K'), []);
  assert.equal(reasons.length, 1);
  assert.equal(calls[1].headers['X-Figma-Token'], 'NEW-TOKEN');
});

test('401 without a replacement throws FigmaAuthError and never leaks the token', async () => {
  const { client } = setup([res(403, { err: 'bad SECRET-TOKEN' })]);
  await assert.rejects(client.listComments('K'), (e) => {
    assert.ok(e instanceof FigmaAuthError);
    assert.equal(e.code, 'FIGMA_AUTH');
    assert.equal(e.status, 403);
    assert.match(e.message, /FIGMA_TOKEN/);
    assert.match(e.message, /file_comments:write/);
    assert.ok(!e.message.includes('SECRET-TOKEN'));
    return true;
  });
});

test('401 after the retry stops instead of looping', async () => {
  const { client, calls } = setup([res(401, {}), res(401, {})], { replaceToken: async () => true });
  await assert.rejects(client.listComments('K'), FigmaAuthError);
  assert.equal(calls.length, 2);
});

test('missing token throws FigmaAuthError', async () => {
  const { client, calls } = setup([], { getToken: () => '' });
  await assert.rejects(client.listComments('K'), FigmaAuthError);
  assert.equal(calls.length, 0);
});

test('429 retries once using Retry-After, capped at 5s', async () => {
  const { client, calls } = setup([res(429, {}, { 'retry-after': '60' }), res(200, { comments: [] }), res(429, {}), res(429, {})]);
  await client.listComments('K');
  assert.deepEqual(calls.filter((c) => c.slept).map((c) => c.slept), [5000]);
  await assert.rejects(client.listComments('K'), /429/);
});

test('toFileKey accepts keys and URLs', () => {
  assert.equal(toFileKey('abc'), 'abc');
  assert.equal(toFileKey('https://www.figma.com/design/abc123/Name?node-id=1-2'), 'abc123');
  assert.throws(() => toFileKey('https://example.com/x'), /file key/);
  assert.equal(comments.editComment, undefined);
});

// ─── MCP layer: figma_comments with the client stubbed ──────────────────────

const { registerTools } = require(path.join(__dirname, '..', 'figma-mcp', 'tools.js'));

function mcpHarness(send) {
  const tools = {};
  registerTools({ registerTool: (name, _def, fn) => { tools[name] = fn; } }, send);
  return (action, params) => tools.figma_comments({ action, params });
}

test('figma_comments list/add/reply/delete go through the client', async () => {
  const orig = { l: comments.listComments, a: comments.addComment, d: comments.deleteComment };
  const seen = [];
  comments.listComments = async (k, o) => { seen.push(['list', k, o]); return [{ id: '1' }]; };
  comments.addComment = async (k, o) => { seen.push(['add', k, o]); return { id: '2' }; };
  comments.deleteComment = async (k, id) => { seen.push(['delete', k, id]); return { deleted: id }; };
  try {
    const call = mcpHarness(async (command) => (command === 'ping' ? { fileKey: 'PLUGINKEY', idSource: 'figma' } : {}));
    assert.deepEqual(JSON.parse((await call('list_comments', {})).content[0].text), [{ id: '1' }]);
    await call('list_comments', { fileKey: 'https://www.figma.com/design/URLKEY/x' });
    await call('add_comment', { message: 'hi', nodeId: '1:2', fileKey: 'K' });
    await call('reply_comment', { message: 'yo', commentId: '7', fileKey: 'K' });
    await call('delete_comment', { commentId: '7', fileKey: 'K' });
    assert.equal(seen[0][1], 'PLUGINKEY');
    assert.equal(seen[1][1], 'URLKEY');
    assert.deepEqual(seen[2], ['add', 'K', { message: 'hi', nodeId: '1:2', fileKey: 'K' }]);
    assert.deepEqual(seen[3], ['add', 'K', { message: 'yo', parentId: '7' }]);
    assert.deepEqual(seen[4], ['delete', 'K', '7']);

    const noKey = mcpHarness(async () => ({ fileKey: 'ephemeral', idSource: 'ephemeral' }));
    const r = await noKey('list_comments', {});
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /fileKey is required/);
    assert.equal((await call('add_comment', {})).isError, true);
  } finally {
    comments.listComments = orig.l; comments.addComment = orig.a; comments.deleteComment = orig.d;
  }
});

test('a Figlink internal id is rejected before any network call', async () => {
  const { client, calls } = setup([res(200, { comments: [] })]);
  await assert.rejects(client.listComments('fl_jgwl5wi0to3wbueamxfz1kh1'), /Figlink's internal file id, not a Figma file key/);
  await assert.rejects(client.addComment('fl_abc', { message: 'x' }), /internal file id/);
  await assert.rejects(client.listComments('not a key/..'), /not a Figma file key/);
  assert.equal(calls.length, 0);
});
