"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const WebSocket = require("ws");
const { createExecutionGate } = require("../lib/execution-gate");
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) {
  const timeout = Date.now() + 3000;
  while (!check()) { if (Date.now() > timeout) assert.fail("Timed out waiting for controlled operation"); await tick(); }
}
async function fixture(t, options = {}) {
  const calls = [], httpCalls = [], pending = new Map();
  const wss = new WebSocket.WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise(resolve => wss.once("listening", resolve));
  wss.on("connection", ws => ws.on("message", raw => {
    const message = JSON.parse(raw); calls.push(message);
    pending.set(message.id, { ws, message });
  }));
  const httpServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", data => chunks.push(data));
    req.on("end", () => {
      const call = { req, res, body: Buffer.concat(chunks).toString() };
      httpCalls.push(call); options.onHttpCall?.(call);
    });
  });
  await new Promise(resolve => httpServer.listen(0, "127.0.0.1", resolve));
  const gates = [], clients = [];
  async function gate(overrides = {}) {
    const g = await createExecutionGate({ upstreamWsUrl: `ws://127.0.0.1:${wss.address().port}`, upstreamMcpUrl: `http://127.0.0.1:${httpServer.address().port}/?token=upstream-test`, ...options, ...overrides });
    gates.push(g); return g;
  }
  async function client(url) {
    const ws = new WebSocket(url); clients.push(ws);
    const inbox = [];
    ws.on("message", raw => inbox.push(JSON.parse(raw)));
    await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
    return { ws, inbox, send(id, command = "figma_execute") { ws.send(JSON.stringify({ id, command, params: {} })); } };
  }
  t.after(async () => {
    for (const c of clients) c.terminate();
    for (const g of gates) await g.close();
    for (const ws of wss.clients) ws.terminate();
    await new Promise(resolve => wss.close(resolve));
    httpServer.closeAllConnections();
    await new Promise(resolve => httpServer.close(resolve));
  });
  return { calls, httpCalls, httpServer, pending, gate, client,
    result(id) { const p = pending.get(id); assert.ok(p); p.ws.send(JSON.stringify({ id, result: { completed: id } })); pending.delete(id); } };
}
function post(url, id = 1, method = "tools/call", headers = {}) {
  return fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { name: "figma_execute", arguments: {} } }) });
}

test("pause atomically blocks new WS commands while admitted parallel calls complete once", async t => {
  const f = await fixture(t), gate = await f.gate(), c = await f.client(gate.url);
  c.send("one"); c.send("two"); await until(() => f.calls.length === 2);
  assert.equal(gate.activeCount, 2);
  let drained = false; const paused = gate.pause().then(() => { drained = true; });
  c.send("old-next"); await until(() => c.inbox.some(m => m.id === "old-next"));
  assert.match(c.inbox.find(m => m.id === "old-next").error, /STEER_SUPERSEDED/);
  assert.equal(f.calls.length, 2);
  f.result("one"); await until(() => gate.activeCount === 1); assert.equal(drained, false);
  f.result("two"); await paused;
  assert.equal(gate.activeCount, 0);
  assert.equal(f.calls.filter(m => m.id === "one").length, 1);
  await until(() => c.inbox.some(m => m.id === "two"));
});

test("a disconnected caller does not lose an admitted WS result or release the gate early", async t => {
  const f = await fixture(t), gate = await f.gate(), c = await f.client(gate.url);
  c.send("mutation"); await until(() => f.calls.length === 1);
  c.ws.close(); await tick();
  let drained = false; const paused = gate.pause().then(() => { drained = true; });
  await tick(); assert.equal(drained, false);
  f.result("mutation"); await paused;
  assert.equal(gate.uncertain, false);
});

test("upstream disappearance with an admitted WS call is unknown, never successful drain", async t => {
  const f = await fixture(t), gate = await f.gate(), c = await f.client(gate.url);
  c.send("mutation"); await until(() => f.calls.length === 1);
  const paused = gate.pause();
  f.pending.get("mutation").ws.terminate();
  await assert.rejects(paused, { code: "EXECUTION_OUTCOME_UNKNOWN" });
  assert.equal(gate.uncertain, true);
  await assert.rejects(gate.pause(), { code: "EXECUTION_OUTCOME_UNKNOWN" });
});

test("revoked turn and fresh turn have separate capabilities and admission", async t => {
  const f = await fixture(t), old = await f.gate(), fresh = await f.gate();
  await old.pause();
  const a = await f.client(old.url), b = await f.client(fresh.url);
  a.send("old"); b.send("new", "list_connected_files");
  await until(() => f.calls.length === 1 && a.inbox.length === 1);
  assert.equal(f.calls[0].id, "new");
  assert.match(a.inbox[0].error, /STEER_SUPERSEDED/);
  f.result("new"); await fresh.pause();
});

test("streamable HTTP tracks a tools/call through its actual JSON result and preserves upstream query and session headers", async t => {
  const f = await fixture(t), gate = await f.gate();
  const operation = post(gate.mcpUrl, 7, "tools/call", { "mcp-session-id": "session-one", authorization: "Bearer test" });
  await until(() => f.httpCalls.length === 1);
  const call = f.httpCalls[0];
  assert.equal(call.req.url, "/?token=upstream-test");
  assert.equal(call.req.headers["mcp-session-id"], "session-one");
  assert.equal(call.req.headers.authorization, "Bearer test");
  let drained = false; const paused = gate.pause().then(() => { drained = true; });
  const refused = await (await post(gate.mcpUrl, 8)).json();
  assert.match(refused.error.message, /STEER_SUPERSEDED/);
  assert.equal(f.httpCalls.length, 1); assert.equal(drained, false);
  call.res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "session-one" });
  call.res.end(JSON.stringify({ jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: "changed" }] } }));
  assert.equal((await (await operation).json()).id, 7);
  await paused; assert.equal(gate.uncertain, false);
});

test("streamable HTTP SSE does not drain on progress; only the matching final result counts", async t => {
  const f = await fixture(t), gate = await f.gate();
  const response = post(gate.mcpUrl, "sse"); await until(() => f.httpCalls.length === 1);
  const res = f.httpCalls[0].res;
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\n');
  let drained = false; const paused = gate.pause().then(() => { drained = true; });
  await tick(); assert.equal(drained, false);
  res.end('event: message\ndata: {"jsonrpc":"2.0","id":"sse","result":{"content":[]}}\n\n');
  await (await response).text(); await paused;
  assert.equal(gate.activeCount, 0); assert.equal(gate.uncertain, false);
});

test("HTTP success without a terminal MCP result remains an unknown outcome", async t => {
  const f = await fixture(t), gate = await f.gate();
  const response = post(gate.mcpUrl, 19); await until(() => f.httpCalls.length === 1);
  const paused = gate.pause();
  f.httpCalls[0].res.writeHead(202); f.httpCalls[0].res.end();
  await assert.rejects(paused, { code: "EXECUTION_OUTCOME_UNKNOWN" });
  await (await response).text();
});

test("HTTP transport initialization passes through but legacy SSE and wrong capabilities cannot bypass admission", async t => {
  const f = await fixture(t), gate = await f.gate();
  const init = post(gate.mcpUrl, 1, "initialize"); await until(() => f.httpCalls.length === 1);
  assert.equal(gate.activeCount, 0);
  f.httpCalls[0].res.writeHead(200, { "content-type": "application/json" });
  f.httpCalls[0].res.end('{"jsonrpc":"2.0","id":1,"result":{}}');
  await (await init).json();
  assert.equal((await fetch(gate.mcpUrl)).status, 405);
  const wrong = new URL(gate.mcpUrl); wrong.pathname = "/wrong/mcp";
  assert.equal((await fetch(wrong)).status, 404);
  assert.equal(f.httpCalls.length, 1);
});

test("oversized MCP bodies are refused before admission", async t => {
  const f = await fixture(t, { maxBodyBytes: 64 }), gate = await f.gate();
  const response = await post(gate.mcpUrl, 1);
  assert.equal(response.status, 413); assert.equal(f.httpCalls.length, 0); assert.equal(gate.activeCount, 0);
});

test("only an in-process host resume can reopen a deferred turn; closed turns stay retired", async t => {
  const f = await fixture(t), gate = await f.gate(), c = await f.client(gate.url);
  c.send("running"); await until(() => f.calls.length === 1);
  const paused = gate.pause();
  c.send("rejected"); await until(() => c.inbox.some(m => m.id === "rejected"));
  gate.resume();
  c.send("after-cancel"); await until(() => f.calls.length === 2);
  f.result("running"); f.result("after-cancel"); await paused;
  await gate.close();
  assert.throws(() => gate.resume(), { code: "GATE_CLOSED" });
});

test("an HTTP caller disappearing still waits for the admitted external result", async t => {
  const f = await fixture(t), gate = await f.gate(), controller = new AbortController();
  const response = fetch(gate.mcpUrl, { method: "POST", signal: controller.signal, headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":41,"method":"tools/call","params":{}}' });
  await until(() => f.httpCalls.length === 1);
  controller.abort(); await assert.rejects(response);
  let drained = false; const paused = gate.pause().then(() => { drained = true; });
  await tick(); assert.equal(drained, false);
  f.httpCalls[0].res.writeHead(200, { "content-type": "application/json" });
  f.httpCalls[0].res.end('{"jsonrpc":"2.0","id":41,"result":{"content":[]}}');
  await paused; assert.equal(gate.uncertain, false);
});

test("duplicate batch IDs cannot falsely confirm multiple tool calls with one response", async t => {
  const f = await fixture(t), gate = await f.gate();
  const response = await fetch(gate.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/call" }, { jsonrpc: "2.0", id: 1, method: "tools/call" }]) });
  assert.equal(response.status, 400);
  assert.equal(f.httpCalls.length, 0); assert.equal(gate.activeCount, 0);
});

test("chunked HTTP POST is reframed once and strips connection-nominated hop headers", async t => {
  const f = await fixture(t), gate = await f.gate();
  const body = '{"jsonrpc":"2.0","id":51,"method":"tools/call","params":{}}';
  const response = new Promise((resolve, reject) => {
    const req = http.request(gate.mcpUrl, { method: "POST", headers: { "content-type": "application/json", connection: "keep-alive, x-hop", "x-hop": "remove-me", authorization: "Bearer kept" } }, res => {
      const chunks = []; res.on("data", data => chunks.push(data));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.write(body.slice(0, 20)); req.end(body.slice(20));
  });
  await until(() => f.httpCalls.length === 1);
  const call = f.httpCalls[0];
  assert.equal(call.body, body);
  assert.equal(call.req.headers["content-length"], String(Buffer.byteLength(body)));
  assert.equal(call.req.headers["transfer-encoding"], undefined);
  assert.equal(call.req.headers["x-hop"], undefined);
  assert.equal(call.req.headers.authorization, "Bearer kept");
  const paused = gate.pause();
  call.res.writeHead(200, { "content-type": "application/json" });
  call.res.end('{"jsonrpc":"2.0","id":51,"result":{"content":[]}}');
  assert.equal((await response).status, 200); await paused;
  assert.equal(gate.uncertain, false);
});

test("slow HTTP readers can disconnect during a streamed result without stalling outcome capture", async t => {
  const f = await fixture(t), gate = await f.gate();
  let caller;
  const connected = new Promise((resolve, reject) => {
    const req = http.request(gate.mcpUrl, { method: "POST", headers: { "content-type": "application/json" } }, res => { caller = res; res.pause(); resolve(); });
    req.on("error", reject);
    req.end('{"jsonrpc":"2.0","id":61,"method":"tools/call","params":{}}');
  });
  await until(() => f.httpCalls.length === 1);
  const upstream = f.httpCalls[0].res;
  upstream.writeHead(200, { "content-type": "text/event-stream" });
  upstream.write('data: {"method":"notifications/progress","params":{"message":"started"}}\n\n');
  await connected;
  const paused = gate.pause();
  const progress = `data: ${JSON.stringify({ method: "notifications/progress", params: { message: "x".repeat(64 * 1024) } })}\n\n`;
  for (let n = 0; n < 16; n++) upstream.write(progress);
  caller.destroy();
  upstream.end('data: {"jsonrpc":"2.0","id":61,"result":{"content":[]}}\n\n');
  await paused;
  assert.equal(gate.activeCount, 0); assert.equal(gate.uncertain, false);
});

async function initialize(gate, id = 1) {
  const response = await fetch(gate.mcpUrl, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer session-test", "mcp-protocol-version": "2025-03-26" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: "2025-03-26" } }),
  });
  await response.json(); return response.headers.get("mcp-session-id");
}

test("per-turn gates DELETE their initialized upstream MCP sessions instead of exhausting the shared server", async t => {
  const sessions = new Set(), deleted = []; let sequence = 0;
  const f = await fixture(t, { onHttpCall({ req, res }) {
    if (req.method === "DELETE") {
      deleted.push({ id: req.headers["mcp-session-id"], authorization: req.headers.authorization, protocol: req.headers["mcp-protocol-version"], url: req.url });
      sessions.delete(req.headers["mcp-session-id"]); res.writeHead(204); res.end(); return;
    }
    assert.ok(sessions.size < 50, "normal turn retirement must not leak the shared server's session slots");
    const session = "session-" + ++sequence; sessions.add(session);
    res.writeHead(200, { "content-type": "application/json", "mcp-session-id": session });
    res.end('{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26"}}');
  } });
  for (let n = 0; n < 55; n++) {
    const gate = await f.gate(); const session = await initialize(gate);
    await gate.pause(); await gate.close();
    assert.equal(sessions.has(session), false);
  }
  assert.equal(deleted.length, 55); assert.equal(sessions.size, 0);
  assert.ok(deleted.every(entry => entry.authorization === "Bearer session-test" && entry.protocol === "2025-03-26" && entry.url === "/?token=upstream-test"));
});

test("explicit successful MCP DELETE is not sent again when the gate closes", async t => {
  let deletes = 0;
  const f = await fixture(t, { onHttpCall({ req, res }) {
    if (req.method === "DELETE") { deletes++; res.writeHead(204); res.end(); return; }
    res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "delete-once" });
    res.end('{"jsonrpc":"2.0","id":1,"result":{}}');
  } });
  const gate = await f.gate(), session = await initialize(gate);
  const response = await fetch(gate.mcpUrl, { method: "DELETE", headers: { "mcp-session-id": session } });
  await response.text(); await gate.close();
  assert.equal(deletes, 1);
});

test("MCP session cleanup is bounded when DELETE hangs and never changes a tool outcome", async t => {
  const f = await fixture(t, { cleanupTimeoutMs: 30, onHttpCall({ req, res }) {
    if (req.method === "DELETE") return;
    res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "hanging-delete" });
    res.end('{"jsonrpc":"2.0","id":1,"result":{}}');
  } });
  const gate = await f.gate(); await initialize(gate); await gate.pause();
  const start = Date.now(); await gate.close();
  assert.ok(Date.now() - start < 1000, "transport teardown must have a bounded deadline");
  assert.equal(f.httpCalls.filter(call => call.req.method === "DELETE").length, 1);
  assert.equal(gate.uncertain, false);
});

test("MCP cleanup tolerates an unreachable upstream without hanging or reporting a tool failure", async t => {
  const f = await fixture(t, { cleanupTimeoutMs: 30, onHttpCall({ res }) {
    res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "unreachable-delete" });
    res.end('{"jsonrpc":"2.0","id":1,"result":{}}');
  } });
  const gate = await f.gate(); await initialize(gate); await gate.pause();
  f.httpServer.closeAllConnections(); await new Promise(resolve => f.httpServer.close(resolve));
  const start = Date.now(); await gate.close();
  assert.ok(Date.now() - start < 1000); assert.equal(gate.uncertain, false);
});

test("session DELETE uses the negotiated initialization protocol rather than the requested version", async t => {
  let protocol;
  const f = await fixture(t, { onHttpCall({ req, res }) {
    if (req.method === "DELETE") { protocol = req.headers["mcp-protocol-version"]; res.writeHead(204); res.end(); return; }
    res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "negotiated-session" });
    res.end('{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2024-11-05"}}');
  } });
  const gate = await f.gate(); await initialize(gate); await gate.close();
  assert.equal(protocol, "2024-11-05");
});

for (const [name, error] of [
  ["structured transport uncertainty", { error: "Connection dropped after dispatch", code: "EXECUTION_OUTCOME_UNKNOWN", outcomeUnknown: true }],
  ["legacy relay timeout", { error: "Request timed out — plugin did not respond in time." }],
  ["legacy plugin disconnect", { error: "Figma plugin disconnected: Test file" }],
]) test(`WS ${name} blocks further effects and rejects drain`, async t => {
  const f = await fixture(t), gate = await f.gate(), c = await f.client(gate.url);
  c.send("unknown"); await until(() => f.calls.length === 1);
  f.pending.get("unknown").ws.send(JSON.stringify({ id: "unknown", ...error }));
  await until(() => gate.uncertain);
  await assert.rejects(gate.pause(), { code: "EXECUTION_OUTCOME_UNKNOWN" });
  c.send("must-not-run"); await until(() => c.inbox.some(item => item.id === "must-not-run"));
  assert.match(c.inbox.find(item => item.id === "must-not-run").error, /STEER_SUPERSEDED/);
  assert.equal(f.calls.length, 1);
});

test("ordinary WS validation errors are confirmed and do not automatically stop a subsequent call", async t => {
  const f = await fixture(t), gate = await f.gate(), c = await f.client(gate.url);
  c.send("invalid"); await until(() => f.calls.length === 1);
  f.pending.get("invalid").ws.send('{"id":"invalid","error":"Node does not exist"}');
  await until(() => c.inbox.some(item => item.id === "invalid"));
  assert.equal(gate.uncertain, false); assert.equal(gate.activeCount, 0);
  c.send("valid"); await until(() => f.calls.length === 2); f.result("valid"); await gate.pause();
});

for (const [name, payload] of [
  ["MCP result metadata", { result: { isError: true, content: [{ type: "text", text: "Connection lost" }], _meta: { code: "EXECUTION_OUTCOME_UNKNOWN", outcomeUnknown: true } } }],
  ["structuredContent metadata", { result: { isError: true, content: [], structuredContent: { code: "EXECUTION_OUTCOME_UNKNOWN", outcomeUnknown: true } } }],
  ["JSON-RPC error data", { error: { code: -32000, message: "Connection lost", data: { code: "EXECUTION_OUTCOME_UNKNOWN", outcomeUnknown: true } } }],
  ["legacy MCP bridge timeout", { result: { isError: true, content: [{ type: "text", text: 'Command "figma_execute" timed out after 300000ms' }] } }],
  ["legacy MCP bridge disconnect", { result: { isError: true, content: [{ type: "text", text: "Error: Figlink connection closed" }] } }],
]) test(`${name} remains an unknown external outcome even with a terminal response`, async t => {
  const f = await fixture(t), gate = await f.gate();
  const response = post(gate.mcpUrl, 71); await until(() => f.httpCalls.length === 1);
  const drained = gate.pause();
  f.httpCalls[0].res.writeHead(200, { "content-type": "application/json" });
  f.httpCalls[0].res.end(JSON.stringify({ jsonrpc: "2.0", id: 71, ...payload }));
  await assert.rejects(drained, { code: "EXECUTION_OUTCOME_UNKNOWN" });
  await (await response).json();
  const rejected = await (await post(gate.mcpUrl, 72)).json();
  assert.match(rejected.error.message, /STEER_SUPERSEDED/);
  assert.equal(f.httpCalls.length, 1); assert.equal(gate.uncertain, true);
});

test("ordinary MCP validation errors and successful timeout text remain confirmed results", async t => {
  const f = await fixture(t), gate = await f.gate();
  for (const [id, result] of [[81, { isError: true, content: [{ type: "text", text: "Node does not exist" }] }], [82, { content: [{ type: "text", text: 'Command "figma_execute" timed out after 300000ms' }] }]]) {
    const response = post(gate.mcpUrl, id); await until(() => f.httpCalls.length === id - 80);
    const call = f.httpCalls.at(-1);
    call.res.writeHead(200, { "content-type": "application/json" }); call.res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    await (await response).json();
    assert.equal(gate.uncertain, false); assert.equal(gate.activeCount, 0);
  }
  await gate.pause(); assert.equal(f.httpCalls.length, 2);
});
