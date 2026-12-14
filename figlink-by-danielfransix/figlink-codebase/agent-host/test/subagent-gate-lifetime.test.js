"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate, label) {
  for (let n = 0, end = Date.now() + 5000; n < 300 || Date.now() < end; n++) { if (predicate()) return; await tick(); }
  assert.fail(label || "Expected gate transition");
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-child-gate-"));
  const folder = path.join(root, "work"); fs.mkdirSync(folder);
  const dataDir = path.join(root, "data"), store = createStore({ dataDir });
  const gates = [], calls = [], messages = [];
  let conversationId, sequence = 0;
  class Chat extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.emitsEvidence = true;
      this.persistentRuntime = true; this.runtimeAlive = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      this.abortCount = 0;
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push({ chat: this, job, url: this.options.env.FIGLINK_URL, mcpUrl: this.options.mcpUrl });
      return new Promise(resolve => { this.resolve = resolve; });
    }
    finish() { this.publish({ type: "done", isError: false }); this.resolve?.(); }
    abort() { this.abortCount++; this.publish({ type: "done", isError: true }); this.resolve?.(); return Promise.resolve(); }
    close() { this.runtimeAlive = false; this.closed = true; this.resolve?.(); }
    updateOptions(options) { Object.assign(this.options, options); }
  }
  function createExecutionGate() {
    let resolveDrain;
    const drain = new Promise(resolve => { resolveDrain = resolve; });
    const gate = {
      url: `ws://127.0.0.1:1/child-gate-${gates.length}`,
      mcpUrl: `http://127.0.0.1:1/child-gate-${gates.length}`,
      activeCount: 0, paused: false, closed: false,
      admit() { if (this.paused || this.closed) return false; this.activeCount++; return true; },
      release() { assert.ok(this.activeCount > 0); this.activeCount--; if (!this.activeCount) resolveDrain(); },
      pause() { this.paused = true; if (!this.activeCount) resolveDrain(); return drain; },
      resume() { this.paused = false; },
      close() { this.closed = true; this.paused = true; return Promise.resolve(); },
    };
    gates.push(gate); return Promise.resolve(gate);
  }
  const adapter = { usesExecutionGate: true, createChat: options => new Chat(options) };
  const service = createConversationService({ store, dataDir, createExecutionGate, getAdapter: () => adapter });
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: "visible", ...message, reqId }, message => messages.push(message));
    return messages.find(message => message.reqId === reqId);
  }
  async function sendTurn(messageId) {
    const count = calls.length;
    await request({ type: "chat.send", text: messageId, messageId });
    await until(() => calls.length > count, "provider dispatch");
    return calls.at(-1).chat;
  }
  async function finish(chat) {
    chat.finish(); await until(() => !store.get(conversationId).inFlight, "parent completion");
  }
  t.after(async () => {
    for (const gate of gates) while (gate.activeCount) gate.release();
    service.close(); await tick(); store.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-child-gate-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { gates, calls, request, sendTurn, finish,
    get record() { return store.get(conversationId); },
    async start(mode = "native") {
      const response = await request({ type: "chat.start", folder, mode, agent: "codex" });
      conversationId = response.conversationId;
      return sendTurn("first");
    },
  };
}

test("an admitted background call keeps its open capability across successful parent turns", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  assert.equal(gate.admit(), true);
  await f.finish(chat);
  assert.equal(gate.paused, false, "parent completion must not pause a child's live capability");
  assert.equal(gate.closed, false);
  await f.sendTurn("next");
  assert.equal(f.calls[1].url, f.calls[0].url);
  assert.equal(f.calls[1].mcpUrl, f.calls[0].mcpUrl);
  assert.equal(f.gates.length, 1);
  gate.release();
  assert.equal(gate.admit(), true, "the same child can make another call during the next parent turn");
  gate.release(); await f.finish(chat);
});

test("idle Stop revokes child admission immediately while preserving an admitted result drain", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  await f.finish(chat);
  assert.equal(gate.admit(), true);
  let stopped = false;
  const stopping = f.request({ type: "chat.abort" }).then(() => { stopped = true; });
  assert.equal(gate.admit(), false, "Stop must synchronously revoke the old capability");
  await tick();
  assert.equal(stopped, false, "Stop must await the admitted call's drain");
  chat.publish({ type: "subagent", agentId: "worker", status: "running", task: "Progress during drain" });
  const queued = await f.request({ type: "chat.send", text: "after-stop", messageId: "after-stop" });
  assert.equal(queued.type, "chat.accepted");
  await tick(); await tick();
  assert.equal(f.calls.length, 1, "a concurrent send cannot dispatch while the old runtime drains");
  assert.equal(f.gates.length, 1, "the next capability is not created before retirement completes");
  gate.release(); await stopping;
  assert.equal(gate.closed, true);
  await until(() => f.calls.length === 2, "queued send after retirement");
  const snapshot = await f.request({ type: "chat.snapshot" });
  const retiredChild = snapshot.history.find(row => row.kind === "subagent");
  assert.equal(retiredChild.status, "unknown", "progress during drain cannot revive a retired child");
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  const lateSnapshot = await f.request({ type: "chat.snapshot" });
  assert.equal(lateSnapshot.history.find(row => row.kind === "subagent").status, "unknown", "late old-runtime events stay fenced off");
  assert.notEqual(f.calls[1].url, f.calls[0].url);
  assert.equal(gate.admit(), false, "a retired child's inherited URL stays revoked");
  await f.finish(f.calls[1].chat);
});

test("Steer drains admitted child calls and gives the next runtime a distinct capability", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  assert.equal(gate.admit(), true);
  await f.request({ type: "chat.send", text: "new direction", messageId: "steered", steer: true });
  assert.equal(gate.admit(), false);
  assert.equal(chat.abortCount, 0, "provider interruption waits for admitted bridge work");
  assert.equal(f.calls.length, 1);
  gate.release();
  await until(() => f.calls.length === 2, "fresh steered runtime");
  assert.equal(gate.closed, true);
  assert.equal(chat.abortCount, 1);
  assert.notEqual(f.calls[1].url, f.calls[0].url);
  assert.notEqual(f.calls[1].mcpUrl, f.calls[0].mcpUrl);
  assert.equal(f.gates[1].admit(), true);
  assert.equal(gate.admit(), false);
  f.gates[1].release(); await f.finish(f.calls[1].chat);
});

test("an idle provider switch waits for admitted child work and its recorded result before rotating capability", async t => {
  const f = fixture(t), chat = await f.start("managed"), gate = f.gates[0];
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  chat.publish({ type: "tool_use", agentId: "worker", toolUseId: "pending-child", name: "Read", input: {} });
  assert.equal(gate.admit(), true);
  await f.finish(chat);
  const response = await f.request({ type: "chat.switch", operationId: "switch-after-child", expectedRevision: f.record.revision, agent: "claude", model: "other" });
  assert.equal(response.type, "chat.switch_pending");
  assert.equal(chat.closed, undefined, "an admitted operation retains its provider result channel");
  assert.equal(gate.closed, false);
  gate.release(); await tick();
  assert.equal(chat.closed, undefined, "transport drain does not replace the child's durable result");
  chat.publish({ type: "tool_result", agentId: "worker", toolUseId: "pending-child", content: "Finished before switch", isError: false });
  await until(() => !f.record.pendingSwitch, "switch after durable child result");
  assert.equal(chat.closed, true);
  assert.equal(gate.closed, true);
  await f.sendTurn("new-provider");
  assert.notEqual(f.calls[1].url, f.calls[0].url);
  assert.equal(f.calls[1].chat.options.sessionId || null, null);
  await f.finish(f.calls[1].chat);
  assert.ok(!f.record.recoveryRequired, "old child pending tools do not contaminate the new runtime");
});
