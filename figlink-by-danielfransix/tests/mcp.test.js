'use strict';
// MCP server: tool surface (grouped and granular), end-to-end calls through a mock plugin, and access control.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { startLinkServer, startMcpServer, connect, sleep, ROOT } = require('./helpers/servers');
const { loadPlugin } = require('./helpers/figma-mock');

const SDK = path.join(ROOT, 'figma-mcp', 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'cjs');
const { Client } = require(path.join(SDK, 'client', 'index.js'));
const { StreamableHTTPClientTransport } = require(path.join(SDK, 'client', 'streamableHttp.js'));
const { loadOps } = require(path.join(ROOT, 'figma-mcp', 'tools.js'));

// Every tool name v1 exposed. Granular mode must keep all of them.
const LEGACY_TOOLS = ["figma_ping","figma_list_connected_files","figma_parse_link","figma_get_pages","figma_set_current_page","figma_get_page_frames","figma_get_selection","figma_get_nodes","figma_get_nodes_flat","figma_rename_node","figma_set_characters","figma_apply_text_style","figma_apply_fill_style","figma_apply_fill_variable","figma_set_variable_binding","figma_remove_variable_binding","figma_import_variables_by_key","figma_set_property","figma_get_local_styles","figma_get_all_available_styles","figma_duplicate_text_style","figma_set_style_property","figma_set_style_variable_binding","figma_delete_style","figma_get_local_variables","figma_get_all_available_variables","figma_get_all_document_variables","figma_resolve_variables","figma_create_node","figma_create_node_tree","figma_set_node_raw","figma_delete_node","figma_group_as_component_set","figma_flatten_node","figma_clone_component_set","figma_swap_instances","figma_reset_instance_spacing","figma_reset_instance_text_styles","figma_unclip_text_parent_frames","figma_find_image_nodes","figma_export_node","figma_screenshot_selection","figma_screenshot_node","figma_screenshot_by_link","figma_screenshot_page_overview","figma_find_and_screenshot","figma_screenshot_frame_thumbnails","figma_screenshot_node_with_context","figma_get_viewport_info","figma_find_visible_nodes","figma_screenshot_viewport_region","figma_scroll_to_node","figma_execute","figma_clone_node","figma_move_node","figma_resize_node","figma_search_components","figma_get_component_details","figma_get_library_components","figma_instantiate_component","figma_add_component_property","figma_edit_component_property","figma_delete_component_property","figma_set_description","figma_analyze_component_set","figma_create_variable_collection","figma_create_variable","figma_update_variable","figma_rename_variable","figma_delete_variable","figma_delete_variable_collection","figma_add_mode","figma_rename_mode","figma_get_annotations","figma_set_annotations","figma_set_image_fill"];

let link;
const stops = [];
test.before(async () => { link = await startLinkServer(); stops.push(() => link.stop()); });
test.after(() => stops.forEach((s) => s()));

async function mcp(env = {}, opts = {}) {
  const srv = await startMcpServer({ FIGLINK_URL: link.url, ...env });
  stops.push(() => srv.stop());
  const transport = new StreamableHTTPClientTransport(new URL(srv.url + (opts.query || '')), { requestInit: { headers: opts.headers || {} } });
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(transport);
  return { srv, client, close: () => client.close() };
}

// A fake Figma plugin that records commands and answers with canned results.
async function fakePlugin(fileKey, answers = {}) {
  const p = await connect(link.url);
  p.send({ type: 'register', role: 'plugin', fileKey, fileName: fileKey });
  await p.next((m) => m.type === 'registered');
  const seen = [];
  p.ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (!m.command) return;
    seen.push({ command: m.command, params: m.params });
    const answer = answers[m.command];
    p.send({ id: m.id, result: typeof answer === 'function' ? answer(m.params) : (answer ?? { ok: true }) });
  });
  return { p, seen };
}

const request = (url, { method = 'POST', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const u = new URL(url);
  const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
    let data = '';
    res.on('data', (c) => { data += c; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
  });
  req.on('error', reject);
  if (body) req.write(body);
  req.end();
});
const INIT = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

test('grouped mode exposes a handful of tools, each with annotations', async () => {
  const { client, close } = await mcp();
  const { tools } = await client.listTools();
  assert.ok(tools.length <= 10, `expected <= 10 tools, got ${tools.length}`);
  assert.deepEqual(tools.map((t) => t.name).sort(), ['figma_board', 'figma_capture', 'figma_comments', 'figma_components', 'figma_edit', 'figma_execute', 'figma_inspect', 'figma_session', 'figma_styles', 'figma_variables']);
  for (const t of tools) assert.ok(t.annotations && typeof t.annotations.readOnlyHint === 'boolean', t.name);
  assert.equal(tools.find((t) => t.name === 'figma_inspect').annotations.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === 'figma_edit').annotations.readOnlyHint, false);
  await close();
});

test('external MCP clients receive the required Figlink browser policy during initialization', async () => {
  const { client, close } = await mcp();
  try {
    const instructions = client.getInstructions();
    assert.match(instructions, /MUST use OpenCode Browse/);
    assert.match(instructions, /Do not fall back to standalone Playwright/);
    assert.match(instructions, /Figma canvas operations stay on this Figlink connection/);
  } finally {
    await close();
  }
});

test('every v1 operation is reachable as a grouped action and as a granular tool', async () => {
  const ops = loadOps();
  const ids = new Set(ops.map((o) => o.id));
  for (const name of LEGACY_TOOLS) assert.ok(ids.has(name.replace(/^figma_/, '')), `lost operation ${name}`);
  const { client, close } = await mcp({ FIGLINK_MCP_TOOLS: 'granular' });
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const name of LEGACY_TOOLS) assert.ok(names.includes(name), `granular mode is missing ${name}`);
  assert.equal(names.length, ops.length);
  await close();
});

test('operation ids are unique and every plugin command an op targets exists in the plugin', async () => {
  const ops = loadOps();
  assert.equal(new Set(ops.map((o) => o.id)).size, ops.length);
  // Every command must exist in at least one editor: Design-only and FigJam-only ones show up in one ping or the other.
  const known = new Set([
    ...(await loadPlugin().call('ping')).commands,
    ...(await loadPlugin({}, { editorType: 'figjam' }).call('ping')).commands,
  ]);
  // Commands issued by handler-based ops (split local/by-key variants and the link-server command)
  const indirect = ['bulk_apply_text_style', 'bulk_apply_text_style_by_key', 'bulk_apply_fill_variable', 'bulk_apply_fill_variable_by_key', 'bulk_set_variable_binding', 'bulk_set_variable_binding_by_key', 'screenshot_node'];
  const used = new Set([...ops.filter((o) => o.command && !o.noFile).map((o) => o.command), ...indirect]);
  for (const c of used) assert.ok(known.has(c), `plugin has no command "${c}"`);
});

test('help returns parameter docs for an action', async () => {
  const { client, close } = await mcp();
  const res = await client.callTool({ name: 'figma_edit', arguments: { action: 'help', params: { action: 'create_node' } } });
  const doc = JSON.parse(res.content[0].text);
  assert.equal(doc.action, 'create_node');
  assert.ok(doc.params.some((p) => p.name === 'type' && p.required));
  await close();
});

test('an action runs through the relay with params mapped to the plugin command', async () => {
  const { seen } = await fakePlugin('FILE-MCP-1');
  const { client, close } = await mcp();
  const res = await client.callTool({ name: 'figma_edit', arguments: { action: 'rename_node', params: { items: [{ nodeId: '1:2', name: 'Hero' }] }, fileKey: 'FILE-MCP-1' } });
  assert.ok(!res.isError, JSON.stringify(res));
  assert.deepEqual(seen.find((s) => s.command === 'bulk_rename').params, { renames: [{ nodeId: '1:2', name: 'Hero' }] });
  await close();
});

test('apply_text_style splits local ids and library keys into separate plugin commands', async () => {
  const { seen } = await fakePlugin('FILE-MCP-2', { bulk_apply_text_style: [{ ok: true }], bulk_apply_text_style_by_key: [{ ok: true }] });
  const { client, close } = await mcp();
  const res = await client.callTool({ name: 'figma_styles', arguments: { action: 'apply_text_style', fileKey: 'FILE-MCP-2', params: { items: [{ nodeId: '1:1', styleId: 'S:1' }, { nodeId: '1:2', styleKey: 'abc' }] } } });
  assert.deepEqual(JSON.parse(res.content[0].text), [{ ok: true }, { ok: true }]);
  assert.deepEqual(seen.map((s) => s.command).sort(), ['bulk_apply_text_style', 'bulk_apply_text_style_by_key']);
  await close();
});

test('screenshot_by_link parses the URL locally and returns an image', async () => {
  const png = Buffer.from([137, 80, 78, 71]).toString('base64');
  const { seen } = await fakePlugin('FILE-MCP-3', { screenshot_node: { __figlink_result_type: 'image', data: png, mimeType: 'image/png', metadata: { nodeId: '12:34' } } });
  const { client, close } = await mcp();
  const res = await client.callTool({ name: 'figma_capture', arguments: { action: 'screenshot_by_link', params: { url: 'https://www.figma.com/design/FILE-MCP-3/Name?node-id=12-34' } } });
  assert.equal(res.content[0].type, 'image');
  assert.equal(seen[0].params.nodeId, '12:34');
  await close();
});

test('invalid params come back as a readable tool error with the signature', async () => {
  const { client, close } = await mcp();
  const res = await client.callTool({ name: 'figma_edit', arguments: { action: 'create_node', params: { type: 'NOPE' } } });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /Invalid params for create_node/);
  assert.match(res.content[0].text, /create_node\(/);
  await close();
});

test('parse_link works without a connected plugin and rejects look-alike hosts', async () => {
  const { client, close } = await mcp();
  const ok = await client.callTool({ name: 'figma_session', arguments: { action: 'parse_link', params: { url: 'https://www.figma.com/design/ABC/x?node-id=1-2' } } });
  assert.deepEqual(JSON.parse(ok.content[0].text), { fileKey: 'ABC', nodeId: '1:2', kind: 'design', editorType: 'figma' });
  const board = await client.callTool({ name: 'figma_session', arguments: { action: 'parse_link', params: { url: 'https://www.figma.com/board/XYZ/x' } } });
  assert.equal(JSON.parse(board.content[0].text).editorType, 'figjam');
  const bad = await client.callTool({ name: 'figma_session', arguments: { action: 'parse_link', params: { url: 'https://evil-figma.com/design/ABC/x' } } });
  assert.match(JSON.parse(bad.content[0].text).error, /Not a Figma/);
  await close();
});

test('results larger than the configured limit are truncated with a hint', async () => {
  await fakePlugin('FILE-MCP-4', { get_nodes: { blob: 'x'.repeat(5000) } });
  const { client, close } = await mcp({ FIGLINK_MCP_MAX_RESULT_CHARS: '500' });
  const res = await client.callTool({ name: 'figma_inspect', arguments: { action: 'get_nodes', params: { nodeId: '1:1' }, fileKey: 'FILE-MCP-4' } });
  assert.match(res.content[0].text, /\[truncated/);
  await close();
});

// ─── Access control ──────────────────────────────────────────────────────────

test('a foreign Host header is refused without a token (DNS rebinding)', async () => {
  const srv = await startMcpServer({ FIGLINK_URL: link.url }); stops.push(() => srv.stop());
  const res = await request(srv.url + '/', { headers: { ...JSON_HEADERS, Host: 'attacker.example' }, body: INIT });
  assert.equal(res.status, 403);
});

test('a foreign browser Origin is refused and never gets CORS headers', async () => {
  const srv = await startMcpServer({ FIGLINK_URL: link.url }); stops.push(() => srv.stop());
  const res = await request(srv.url + '/', { headers: { ...JSON_HEADERS, Origin: 'https://evil.example' }, body: INIT });
  assert.equal(res.status, 403);
  const preflight = await request(srv.url + '/', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  assert.equal(preflight.headers['access-control-allow-origin'], undefined);
  const local = await request(srv.url + '/', { headers: { ...JSON_HEADERS, Origin: 'http://localhost:3000' }, body: INIT });
  assert.equal(local.status, 200);
  assert.notEqual(local.headers['access-control-allow-origin'], '*');
});

test('with FIGLINK_MCP_TOKEN, requests need the token (bearer, header or query)', async () => {
  const srv = await startMcpServer({ FIGLINK_URL: link.url, FIGLINK_MCP_TOKEN: 's3cret' }); stops.push(() => srv.stop());
  assert.equal((await request(srv.url + '/', { headers: JSON_HEADERS, body: INIT })).status, 401);
  assert.equal((await request(srv.url + '/', { headers: { ...JSON_HEADERS, Authorization: 'Bearer wrong' }, body: INIT })).status, 401);
  assert.equal((await request(srv.url + '/', { headers: { ...JSON_HEADERS, Authorization: 'Bearer s3cret' }, body: INIT })).status, 200);
  assert.equal((await request(srv.url + '/', { headers: { ...JSON_HEADERS, 'X-Figlink-Token': 's3cret' }, body: INIT })).status, 200);
  assert.equal((await request(srv.url + '/?token=s3cret', { headers: JSON_HEADERS, body: INIT })).status, 200);
  // a tunnel forwards its own Host; the token is what protects the server then
  assert.equal((await request(srv.url + '/', { headers: { ...JSON_HEADERS, Authorization: 'Bearer s3cret', Host: 'abc.ngrok-free.app' }, body: INIT })).status, 200);
});

test('oversized request bodies are rejected with 413', async () => {
  const srv = await startMcpServer({ FIGLINK_URL: link.url, FIGLINK_MCP_MAX_BODY: '1000' }); stops.push(() => srv.stop());
  const res = await request(srv.url + '/', { headers: JSON_HEADERS, body: JSON.stringify({ pad: 'x'.repeat(5000) }) });
  assert.equal(res.status, 413);
});

test('the server only listens on loopback by default', async () => {
  const os = require('os');
  const srv = await startMcpServer({ FIGLINK_URL: link.url }); stops.push(() => srv.stop());
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!lan) return; // no LAN interface on this machine
  await assert.rejects(() => request(`http://${lan.address}:${srv.port}/`, { headers: JSON_HEADERS, body: INIT }), /ECONNREFUSED|ETIMEDOUT/);
});
