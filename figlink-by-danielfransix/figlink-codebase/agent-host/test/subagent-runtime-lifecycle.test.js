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
  assert.fail(label || "Expected lifecycle transition");
}

function fixture(t, persistent = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-child-runtime-"));
  const folder = path.join(directory, "work"); fs.mkdirSync(folder);
  const dataDir = path.join(directory, "data");
  const store = createStore({ dataDir });
  const calls = [], chats = [], gates = [], messages = [];
  let conversationId, sequence = 0;
  class Chat extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.emitsEvidence = true;
      this.persistentRuntime = persistent; this.runtimeAlive = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      this.closeCount = 0; this.abortCount = 0; chats.push(this);
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push({ chat: this, job });
      return new Promise(resolve => {
        this.resolve = resolve;
        this.publish({ type: "init", sessionId: "native-session" });
      });
    }
    finish(isError = false) { this.publish({ type: "done", isError }); this.resolve?.(); }
    abort() { this.abortCount++; this.finish(true); return Promise.resolve(); }
    close() { this.closeCount++; this.runtimeAlive = false; this.resolve?.(); }
    updateOptions(options) { Object.assign(this.options, options); }
  }
  function createExecutionGate() {
    const gate = {
      url: `ws://127.0.0.1:1/gate-${gates.length}`,
      mcpUrl: `http://127.0.0.1:1/gate-${gates.length}`,
      activeCount: 0, pauseCount: 0, closeCount: 0,
      pause() { this.pauseCount++; return Promise.resolve(); },
      resume() {},
      close() { this.closeCount++; return Promise.resolve(); },
    };
    gates.push(gate); return Promise.resolve(gate);
  }
  const adapter = { usesExecutionGate: true, createChat: options => new Chat(options) };
  const service = createConversationService({ store, dataDir, createExecutionGate, getAdapter: () => adapter });
  const send = message => messages.push(message);
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: "visible", ...message, reqId }, send);
    return messages.find(item => item.reqId === reqId);
  }
  async function sendTurn(text = "Continue") {
    const count = calls.length;
    const response = await request({ type: "chat.send", text, messageId: `message-${sequence}` });
    assert.equal(response.type, "chat.accepted", response.message);
    await until(() => calls.length > count, "provider dispatch");
    return calls.at(-1).chat;
  }
  async function finish(chat, isError = false) {
    chat.finish(isError);
    await until(() => !store.get(conversationId).inFlight, "durable parent completion");
  }
  async function snapshot() { return request({ type: "chat.snapshot" }); }
  t.after(async () => {
    service.close(); await tick(); store.close();
    const target = path.resolve(directory);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
    assert.ok(path.basename(target).startsWith("figlink-child-runtime-"));
    fs.rmSync(target, { recursive: true, force: true });
  });
  return { calls, chats, gates, messages, request, sendTurn, finish, snapshot, service,
    get record() { return store.get(conversationId); },
    async start() {
      const response = await request({ type: "chat.start", folder, agent: "codex", model: "model-a", mode: "managed" });
      assert.equal(response.type, "chat.started", response.message);
      conversationId = response.conversationId;
      return sendTurn("Start workers");
    },
  };
}

const child = { type: "subagent", agentId: "worker-1", name: "Researcher", status: "running" };

test("development reload waits for the parent, background child and gate, then freezes new sends atomically", async t => {
  const f = fixture(t), chat = await f.start();
  assert.equal(f.service.prepareReload(), false, "active parent must finish");
  chat.publish(child); await f.finish(chat);
  assert.equal(f.service.prepareReload(), false, "parent completion cannot terminate its running child");
  chat.publish({ type: "subagent", agentId: child.agentId, status: "completed", report: "Done" });
  f.gates[0].activeCount = 1;
  assert.equal(f.service.prepareReload(), false, "admitted tool must finish");
  f.gates[0].activeCount = 0;
  assert.equal(f.service.prepareReload(), true);
  const denied = await f.request({ type: "chat.send", text: "must not run", messageId: "during-reload" });
  assert.equal(denied.code, "HOST_CLOSING");
  assert.equal(f.calls.length, 1, "no replay or extra provider turn");
});

test("successful parent turns retain a capable provider and execution gate for background children", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish(child);
  await f.finish(chat);
  assert.equal(chat.closeCount, 0);
  assert.equal(gate.closeCount, 0);
  assert.equal(gate.pauseCount, 0, "ordinary completion must leave child execution admitted");
  const snap = await f.snapshot();
  assert.equal(snap.state, "idle");
  assert.equal(snap.history.find(row => row.kind === "subagent").status, "running");
  const next = await f.sendTurn();
  assert.equal(next, chat, "the next parent turn reuses the runtime that owns its children");
  assert.equal(f.gates.length, 1);
  await f.finish(next);
});

test("child evidence after parent completion reaches subscribers and reconnect snapshots", async t => {
  const f = fixture(t), chat = await f.start();
  chat.publish(child); await f.finish(chat);
  chat.publish({ type: "text", id: "child-reply", agentId: child.agentId, text: "Research result" });
  chat.publish({ type: "subagent", agentId: child.agentId, status: "completed", report: "Research complete" });
  const snap = await f.snapshot();
  assert.ok(f.messages.some(m => m.type === "chat.event" && m.event.text === "Research result"));
  const trackedId = snap.history.find(row => row.kind === "subagent").agentId;
  assert.ok(snap.history.some(row => row.agentId === trackedId && row.text === "Research result"));
  assert.equal(snap.history.find(row => row.kind === "subagent").status, "completed");
  assert.equal(snap.state, "idle", "child terminal events do not settle or restart a parent turn");
});

test("a child tool result keeps its identity when its parent starts another turn", async t => {
  const f = fixture(t), chat = await f.start();
  chat.publish(child);
  chat.publish({ type: "tool_use", agentId: child.agentId, toolUseId: "child-tool", name: "Read", input: {} });
  await f.finish(chat);
  await f.sendTurn();
  chat.publish({ type: "tool_result", agentId: child.agentId, toolUseId: "child-tool", content: "Read complete", isError: false });
  await f.finish(chat);
  const snap = await f.snapshot();
  const trackedId = snap.history.find(row => row.kind === "subagent").agentId;
  const rows = snap.history.filter(row => row.kind === "tool" && row.agentId === trackedId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].result, "Read complete");
  assert.equal(rows[0].status, "ok");
});

test("stopping an idle parent retires its background runtime and records unconfirmed child outcomes", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish(child); await f.finish(chat);
  await f.request({ type: "chat.abort" });
  await until(() => chat.closeCount > 0 && gate.closeCount > 0, "idle runtime retirement");
  const snap = await f.snapshot();
  assert.equal(snap.history.find(row => row.kind === "subagent").status, "unknown");
  assert.equal(f.calls.length, 1, "Stop never starts another provider turn");
});

test("an idle engine switch retires the old runtime and gate before the next provider dispatch", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish(child); await f.finish(chat);
  await f.request({ type: "chat.switch", operationId: "switch-engine", expectedRevision: f.record.revision, agent: "claude", model: "model-b" });
  await until(() => chat.closeCount > 0 && gate.closeCount > 0, "old binding retirement");
  const next = await f.sendTurn();
  assert.notEqual(next, chat);
  assert.equal(f.gates.length, 2);
  await f.finish(next);
});

test("Steer retires the superseded runtime while the queued instruction gets a fresh capability", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish(child);
  await f.request({ type: "chat.send", text: "New direction", messageId: "steered", steer: true });
  await until(() => f.calls.length === 2, "steered dispatch");
  assert.equal(chat.abortCount, 1);
  assert.ok(chat.closeCount > 0);
  assert.ok(gate.closeCount > 0);
  assert.notEqual(f.calls[1].chat, chat);
  assert.equal(f.gates.length, 2);
  await f.finish(f.calls[1].chat);
});

test("failed parent turns retire capable runtimes and hold recovery instead of replaying", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  chat.publish(child); await f.finish(chat, true);
  assert.ok(chat.closeCount > 0);
  assert.ok(gate.closeCount > 0);
  assert.equal(f.record.recoveryRequired, true);
  assert.equal(f.calls.length, 1);
  const snap = await f.snapshot();
  assert.equal(snap.history.find(row => row.kind === "subagent").status, "unknown");
});

test("unexpected idle provider exit records child uncertainty and requires review", async t => {
  const f = fixture(t), chat = await f.start();
  chat.publish(child); await f.finish(chat);
  chat.runtimeAlive = false;
  chat.emit("runtimeClosed", { message: "Provider process exited" });
  await until(() => f.record.recoveryRequired, "unexpected child runtime loss");
  const snap = await f.snapshot();
  assert.equal(snap.history.find(row => row.kind === "subagent").status, "unknown");
  assert.equal(f.calls.length, 1);
});

test("host shutdown closes an idle persistent provider and its gate", async t => {
  const f = fixture(t), chat = await f.start(), gate = f.gates[0];
  await f.finish(chat); f.service.close();
  await until(() => chat.closeCount > 0 && gate.closeCount > 0, "shutdown retirement");
  assert.equal(f.calls.length, 1);
});

test("legacy adapters still retire after each turn instead of retaining an unsupported runtime", async t => {
  const f = fixture(t, false), chat = await f.start(), gate = f.gates[0];
  await f.finish(chat);
  assert.ok(chat.closeCount > 0);
  assert.ok(gate.closeCount > 0);
  const next = await f.sendTurn();
  assert.notEqual(next, chat);
  assert.equal(f.gates.length, 2);
  await f.finish(next);
});
