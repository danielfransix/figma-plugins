"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const { createExecutionGate: createRealExecutionGate } = require("../lib/execution-gate");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, reason) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 1)); }
  assert.fail(reason || "expected lifecycle transition");
}

function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-steer-gate-"));
  const folder = path.join(root, "work"); fs.mkdirSync(folder);
  const store = createStore({ dataDir: path.join(root, "data") });
  const gates = [], calls = [], messages = [], chats = [];
  class Chat extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.emitsEvidence = true; this.abortCount = 0;
      this.contextCapabilities = Object.freeze({ canReadLocalFiles: true }); chats.push(this);
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) { calls.push({ chat: this, job }); return new Promise((resolve) => { this.resolve = resolve; }); }
    tool(id) { this.publish({ type: "tool_use", toolUseId: id, name: "figma_execute", input: {} }); }
    result(id) { this.publish({ type: "tool_result", toolUseId: id, content: "mutation completed", isError: false }); }
    abort() { this.abortCount++; this.publish({ type: "done", isError: true, result: "aborted" }); this.resolve?.(); return Promise.resolve(); }
    finish() { this.publish({ type: "done", isError: false }); this.resolve?.(); }
    close() { this.closed = true; this.resolve?.(); }
    updateOptions(options) { Object.assign(this.options, options); }
  }
  function createExecutionGate() {
    let resolveDrain, rejectDrain;
    const drained = new Promise((resolve, reject) => { resolveDrain = resolve; rejectDrain = reject; });
    // The production gate owns transport execution. This double controls its
    // admission/drain ordering while the actual service and SQLite journal run.
    const gate = {
      url: `ws://127.0.0.1:1/gate-${gates.length}`,
      mcpUrl: `http://127.0.0.1:1/gate-${gates.length}`,
      activeCount: 0, paused: false, pauseCount: 0, closeCount: 0,
      pause() { this.paused = true; this.pauseCount++; if (!this.activeCount) resolveDrain(); return drained; },
      resume() { this.paused = false; },
      close() { this.closed = true; this.closeCount++; return Promise.resolve(); },
      finishCall() { this.activeCount--; if (!this.activeCount) resolveDrain(); },
      loseOutcome() { rejectDrain(Object.assign(new Error("Admitted call lost its result"), { code: "GATE_OUTCOME_UNKNOWN" })); },
    };
    gates.push(gate); return Promise.resolve(gate);
  }
  const adapter = { usesExecutionGate: true, createChat: options => new Chat(options) };
  const service = createConversationService({ store, dataDir: path.join(root, "data"), createExecutionGate: options.createExecutionGate ? async () => {
    const gate = await options.createExecutionGate(); gates.push(gate); return gate;
  } : createExecutionGate, getAdapter: () => adapter });
  let sequence = 0, conversationId;
  const send = message => messages.push(message);
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: "visible", ...message, reqId }, send);
    return messages.find(item => item.reqId === reqId);
  }
  t.after(async () => {
    service.close(); await tick(); store.close();
    await Promise.all(gates.map(gate => gate.close()));
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-steer-gate-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { gates, calls, chats, messages, request, get record() { return store.get(conversationId); },
    async start(mode = "native") {
      conversationId = (await request({ type: "chat.start", folder, agent: "fake", mode })).conversationId;
      await request({ type: "chat.send", text: "old instruction", messageId: "old" });
      await until(() => calls.length === 1, "first gated turn must dispatch");
      return calls[0].chat;
    },
  };
}

async function transportFixture(t) {
  const bridgeCalls = [], held = new Map();
  const bridge = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const message = JSON.parse(Buffer.concat(chunks).toString());
    bridgeCalls.push(message);
    const complete = () => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: message.id }] } }));
    };
    if (message.id === "admitted") held.set(message.id, complete);
    else complete();
  });
  await new Promise(resolve => bridge.listen(0, "127.0.0.1", resolve));
  const f = fixture(t, { createExecutionGate: () => createRealExecutionGate({ upstreamMcpUrl: `http://127.0.0.1:${bridge.address().port}/` }) });
  t.after(async () => {
    bridge.closeAllConnections();
    await new Promise(resolve => bridge.close(resolve));
  });
  async function command(gate, id) {
    const response = await fetch(gate.mcpUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "figma_execute", arguments: {} } }),
    });
    return response.json();
  }
  return { gates: f.gates, calls: f.calls, request: f.request, get record() { return f.record; }, bridgeCalls, command,
    release() { assert.ok(held.has("admitted")); held.get("admitted")(); held.delete("admitted"); },
    async start() {
      const chat = await f.start();
      chat.persistentRuntime = true; chat.runtimeAlive = true;
      return chat;
    },
  };
}

test("a retained runtime completing successfully during deferred Steer rotates its revoked gate", async t => {
  const f = await transportFixture(t), chat = await f.start(), oldGate = f.gates[0];
  chat.finish();
  await until(() => !f.record.inFlight, "first successful turn retains the Codex-style runtime");
  await f.request({ type: "chat.send", text: "long-running turn", messageId: "long-running" });
  await until(() => f.calls.length === 2);
  assert.equal(f.calls[1].chat, chat);
  assert.equal(f.gates.length, 1);
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  const admitted = f.command(oldGate, "admitted");
  await until(() => f.bridgeCalls.length === 1, "old command reaches the bridge before Steer");
  await f.request({ type: "chat.send", text: "ping again", messageId: "steer", steer: true });
  assert.equal(chat.abortCount, 0, "an admitted bridge call holds the interrupt");
  // The held transport result makes this race deterministic: success occurs
  // while steering is pending, before native interruption can be requested.
  chat.finish();
  await tick();
  const late = await f.command(oldGate, "late-old-runtime");
  assert.match(late.error?.message || "", /STEER_SUPERSEDED/);
  assert.equal(f.bridgeCalls.length, 1, "late old-runtime work never reaches the bridge");
  assert.equal(f.calls.length, 2, "the next turn waits for the admitted operation's result");
  assert.equal(chat.closed, undefined, "the old runtime preserves its admitted result channel during drain");
  f.release();
  assert.equal((await admitted).result.content[0].text, "admitted", "the admitted result survives success and steering");
  await until(() => f.calls.length === 3, "queued fresh turn dispatches after the old result drains");
  assert.equal(chat.abortCount, 0, "successful completion does not need a native interrupt");
  const nextGate = f.gates.at(-1);
  assert.equal(f.calls[2].chat.options.env.FIGLINK_URL, nextGate.url);
  assert.equal(f.calls[2].chat.options.mcpUrl, nextGate.mcpUrl);
  const fresh = await f.command(f.calls[2].chat.options, "fresh-turn");
  assert.equal(fresh.error, undefined, "a fresh turn must not inherit STEER_SUPERSEDED");
  assert.equal(fresh.result.content[0].text, "fresh-turn");
  assert.deepEqual(f.bridgeCalls.map(call => call.id), ["admitted", "fresh-turn"]);
  assert.notEqual(nextGate.mcpUrl, oldGate.mcpUrl);
  assert.notEqual(f.calls[2].chat, chat, "the superseded runtime keeps no access to the new capability");
  assert.equal(chat.closed, true);
  assert.ok(!f.record.recoveryRequired);
  f.calls[2].chat.finish();
});

test("ordinary successful persistent turns retain the gate for active background work", async t => {
  const f = await transportFixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  const admitted = f.command(gate, "admitted");
  await until(() => f.bridgeCalls.length === 1);
  chat.finish();
  await until(() => !f.record.inFlight, "ordinary successful parent completes with its child still active");
  assert.equal(chat.closed, undefined);
  assert.equal(gate.activeCount, 1);
  await f.request({ type: "chat.send", text: "ordinary next", messageId: "next" });
  await until(() => f.calls.length === 2);
  assert.equal(f.calls[1].chat, chat);
  assert.equal(f.gates.length, 1);
  assert.equal((await f.command(gate, "background-next")).result.content[0].text, "background-next");
  f.release();
  assert.equal((await admitted).result.content[0].text, "admitted");
  assert.deepEqual(f.bridgeCalls.map(call => call.id), ["admitted", "background-next"]);
  chat.finish();
});

test("Steer revokes execution immediately, drains parallel calls and their evidence, then dispatches with a fresh gate", async (t) => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  assert.equal(chat.options.env.FIGLINK_URL, gate.url);
  assert.equal(chat.options.mcpUrl, gate.mcpUrl);
  gate.activeCount = 2; chat.tool("one"); chat.tool("two");
  const steering = f.request({ type: "chat.send", text: "new direction", messageId: "steer", steer: true });
  assert.equal(gate.paused, true, "admission closes before yielding back to the event loop");
  await steering;
  gate.finishCall(); chat.result("one"); await tick();
  assert.equal(chat.abortCount, 0, "the other admitted operation is still running");
  gate.finishCall(); await tick();
  assert.equal(chat.abortCount, 0, "transport drain does not replace the provider's tool result");
  chat.result("two");
  await until(() => f.calls.length === 2, "the steered turn must run after the result boundary");
  assert.equal(chat.abortCount, 1);
  assert.equal(f.calls[1].job.text, "new direction");
  assert.equal(f.gates.length, 2);
  assert.notEqual(f.calls[1].chat.options.env.FIGLINK_URL, gate.url);
  assert.equal(gate.closed, true, "old capability is closed when its adapter finishes");
  assert.ok(!f.record.recoveryRequired);
  f.calls[1].chat.finish();
});

test("an admitted call with a lost outcome holds the steered queue for review", async (t) => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  gate.activeCount = 1; chat.tool("one");
  await f.request({ type: "chat.send", text: "new direction", messageId: "steer", steer: true });
  gate.loseOutcome();
  await until(() => f.record.recoveryRequired, "lost execution outcomes require review");
  assert.equal(f.calls.length, 1, "the new instruction must not start beside an uncertain operation");
  assert.equal(f.record.queue.length, 1);
  assert.equal(f.record.queue[0].messageId, "steer");
  assert.equal(f.gates.length, 1);
});

test("ordinary completion closes each gate before another queued turn uses a fresh capability", async (t) => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  await f.request({ type: "chat.send", text: "ordinary next", messageId: "next" });
  chat.finish();
  await until(() => f.calls.length === 2);
  assert.equal(gate.closed, true);
  assert.equal(f.calls[1].job.text, "ordinary next");
  assert.equal(f.gates.length, 2);
  assert.notEqual(f.gates[1].url, gate.url);
  assert.equal(f.gates[1].paused, false);
  f.calls[1].chat.finish();
});

test("removing the deferred Steer message reopens admission without interrupting its running call", async (t) => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  gate.activeCount = 1; chat.tool("one");
  await f.request({ type: "chat.send", text: "changed mind", messageId: "steer", steer: true });
  assert.equal(gate.paused, true);
  await f.request({ type: "chat.cancel_queued", messageId: "steer" });
  assert.equal(gate.paused, false, "removing the steering intent must not leave the active turn fenced off");
  gate.finishCall(); chat.result("one"); await tick();
  assert.equal(chat.abortCount, 0);
  assert.equal(f.calls.length, 1);
  chat.finish(); await until(() => !f.record.inFlight);
  assert.ok(!f.record.recoveryRequired);
});

test("the first dispatch after an idle agent switch uses the new turn's gate", async (t) => {
  const f = fixture(t), chat = await f.start("managed"), firstGate = f.gates[0];
  chat.finish(); await until(() => !f.record.inFlight);
  const response = await f.request({ type: "chat.switch", operationId: "switch-gated", expectedRevision: f.record.revision, agent: "codex", model: "other-model" });
  assert.notEqual(response?.type, "error");
  await f.request({ type: "chat.send", text: "continue in the new agent", messageId: "new-agent" });
  await until(() => f.calls.length === 2);
  const nextGate = f.gates[1], next = f.calls[1].chat;
  assert.ok(nextGate);
  assert.notEqual(nextGate.url, firstGate.url);
  assert.equal(next.options.env?.FIGLINK_URL, nextGate.url, "lazy switch adapter must not retain an ungated default connection");
  assert.equal(next.options.mcpUrl, nextGate.mcpUrl);
  next.finish();
});

test("native interruption rejection is not hidden by swallowed abort events", async (t) => {
  const f = fixture(t), chat = await f.start();
  chat.abort = () => {
    chat.abortCount++;
    chat.publish({ type: "error", message: "Native interrupt was rejected" });
    chat.publish({ type: "done", isError: true });
    chat.resolve();
    return Promise.reject(new Error("Native interrupt was rejected"));
  };
  await f.request({ type: "chat.send", text: "new direction", messageId: "steer", steer: true });
  await until(() => f.record.recoveryRequired, "rejected interruptions must require review");
  await tick();
  assert.equal(chat.abortCount, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.record.queue[0].messageId, "steer");
  assert.ok(!f.messages.some(message => message.type === "chat.event" && message.event.type === "done" && message.event.isError === false && /Interrupted/.test(message.event.result || "")));
});

test("an archived adapter settling late cannot close or idle the reopened turn's gate", async (t) => {
  const f = fixture(t), oldChat = await f.start(), oldGate = f.gates[0];
  // Model a child whose close request has returned but whose process/stdio has
  // not settled yet. The archived generation must lose authority immediately.
  oldChat.close = () => { oldChat.closed = true; };
  await f.request({ type: "chat.close" });
  assert.equal(f.record.status, "closed");
  assert.equal(oldGate.closed, true);
  await f.request({ type: "chat.attach", conversationId: f.record.id });
  const recovered = await f.request({ type: "chat.recover", action: "discard_pending" });
  assert.equal(recovered.recoveryRequired, false);
  await f.request({ type: "chat.send", text: "new generation", messageId: "reopened" });
  await until(() => f.calls.length === 2);
  const currentGate = f.gates[1], currentChat = f.calls[1].chat;
  assert.equal(f.record.inFlight.messageId, "reopened");
  assert.equal(currentGate.pauseCount, 0);
  assert.equal(currentGate.closeCount, 0);
  oldChat.finish(); await tick(); await tick();
  assert.equal(currentGate.pauseCount, 0, "the old continuation must pause only its captured gate");
  assert.equal(currentGate.closeCount, 0, "the old continuation must never retire the new capability");
  assert.equal(f.record.inFlight.messageId, "reopened");
  const snapshot = await f.request({ type: "chat.snapshot" });
  assert.equal(snapshot.state, "busy", "the late old continuation must not reset the new turn's running flag");
  assert.ok(!f.record.recoveryRequired);
  currentChat.finish();
});

test("Stop can force-close an old model after gate failure and leave review available", async (t) => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  gate.activeCount = 1; chat.tool("lost-result");
  await f.request({ type: "chat.send", text: "new direction", messageId: "steer", steer: true });
  gate.loseOutcome();
  await until(() => f.record.recoveryRequired);
  assert.ok(f.record.inFlight, "a failed drain does not pretend the old model stopped");
  assert.equal(chat.closed, undefined);
  await f.request({ type: "chat.abort" });
  await until(() => !f.record.inFlight, "Stop must settle the old adapter instead of leaving recovery permanently busy");
  assert.equal(chat.closed, true, "Stop falls back to closing the model after an unconfirmed outcome");
  assert.equal(f.calls.length, 1);
  assert.equal(f.record.queue.length, 0);
  assert.equal(f.record.recoveryRequired, true, "closing the model must not erase the uncertain operation");
  const reviewed = await f.request({ type: "chat.recover", action: "discard_pending" });
  assert.equal(reviewed.type, "chat.snapshot");
  assert.equal(reviewed.recoveryRequired, false);
  assert.equal(reviewed.state, "idle");
});
