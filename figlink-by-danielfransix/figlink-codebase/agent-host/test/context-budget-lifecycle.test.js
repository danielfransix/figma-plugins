"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

async function until(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail("Context-budget fixture did not reach expected state");
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

function fixture(t, { deferFirstCapabilities = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-budget-lifecycle-"));
  const folder = path.join(root, "workspace"); fs.mkdirSync(folder);
  const dataDir = path.join(root, "data"), store = createStore({ dataDir });
  const inbox = [], calls = [], capabilityRequests = [], instances = [];
  let sequence = 0;
  class Chat extends EventEmitter {
    constructor(options) { super(); this.options = options; this.emitsEvidence = true; this.contextCapabilities = { canReadLocalFiles: true }; instances.push(this); }
    async getContextBudgetCapabilities() {
      const first = capabilityRequests.length === 0;
      const request = { chat: this }; capabilityRequests.push(request);
      if (first && deferFirstCapabilities) await new Promise(resolve => { request.release = resolve; });
      if (this.options.model === "unknown-model") return { confidence: "unknown", source: "fixture-unavailable" };
      return { contextWindowTokens: 200000, maxOutputTokens: 16384, hiddenOverheadTokens: 8192,
        existingInputTokens: this.options.sessionId ? undefined : 0, existingContextKnown: !this.options.sessionId,
        confidence: "reported", source: "fixture-runtime" };
    }
    async measureContextRequest(job) {
      const bytes = Math.max(1, Buffer.byteLength(job.text || ""));
      return { inputTokens: bytes, requestBytes: bytes, confidence: "estimated", source: "fixture-counter" };
    }
    updateOptions(patch) { Object.assign(this.options, patch); }
    send(job) {
      calls.push({ job, chat: this });
      const sessionId = this.options.sessionId || "native-" + calls.length;
      this.emit("session", { sessionId });
      return new Promise(resolve => { this.finish = () => {
        const done = { type: "done", sessionId, isError: false };
        this.emit("evidence", done); this.emit("event", done); resolve();
      }; });
    }
    abort() { this.finish?.(); }
    close() { this.finish?.(); }
  }
  const service = createConversationService({ store, dataDir, getAdapter: () => ({ createChat: options => new Chat(options) }) });
  t.after(() => {
    service.close(); store.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-budget-lifecycle-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  async function request(message) {
    const reqId = "request-" + ++sequence, start = inbox.length;
    await service.handle({ chatId: "view", ...message, reqId }, value => inbox.push(value));
    return inbox.slice(start).find(value => value.reqId === reqId);
  }
  async function start(model = "known-model") {
    const result = await request({ type: "chat.start", folder, mode: "managed", agent: "claude", model });
    assert.equal(result.type, "chat.started", result.message); return result.conversationId;
  }
  async function send(text, messageId) {
    const result = await request({ type: "chat.send", text, messageId });
    assert.equal(result.type, "chat.accepted", result.message);
  }
  async function finish(conversationId) { calls.at(-1).chat.finish(); await until(() => !store.get(conversationId).inFlight); }
  async function switchTo(conversationId, agent, model) {
    const result = await request({ type: "chat.switch", operationId: "switch-" + ++sequence,
      expectedRevision: store.get(conversationId).revision, agent, model });
    assert.equal(result.type, "chat.switch_pending", result.message);
  }
  return { store, calls, inbox, start, send, finish, switchTo, request, capabilityRequests, instances };
}

function assertHeld(f, conversationId, messageId) {
  const saved = f.store.get(conversationId);
  assert.equal(saved.queue.length, 1);
  assert.equal(saved.queue[0].messageId, messageId);
  assert.ok(!saved.inFlight);
  const dispatched = f.store.events(conversationId, { after: 0, limit: 1000 })
    .filter(event => event.type === "user.message" && event.payload.messageId === messageId);
  assert.equal(dispatched.length, 0, "an unsent message must not become delivered history");
}

test("unknown destination limit holds the first queued message without dispatch or cursor advancement", async t => {
  const f = fixture(t), conversationId = await f.start("unknown-model");
  await f.send("Preserve this unsent instruction", "held-first");
  await until(() => f.inbox.some(value => value.code === "CONTEXT_LIMIT_UNKNOWN"));
  assert.equal(f.calls.length, 0);
  assertHeld(f, conversationId, "held-first");
  assert.equal(f.store.get(conversationId).bindings[0].deliveredThrough, 0);
});

test("switching to an unknown destination keeps its accepted queue and prior completed history", async t => {
  const f = fixture(t), conversationId = await f.start();
  await f.send("Keep this completed instruction", "completed-first");
  await until(() => f.calls.length === 1); await f.finish(conversationId);
  await f.switchTo(conversationId, "codex", "unknown-model");
  await f.send("Hold this next instruction", "held-switch");
  await until(() => f.inbox.some(value => value.code === "CONTEXT_LIMIT_UNKNOWN"));
  assert.equal(f.calls.length, 1);
  assertHeld(f, conversationId, "held-switch");
  assert.ok(f.store.events(conversationId, { after: 0, limit: 1000 }).some(event => event.type === "turn.completed"));
});

test("returning to a native binding with unknown occupied context holds the handoff", async t => {
  const f = fixture(t), conversationId = await f.start();
  await f.send("First native binding", "first");
  await until(() => f.calls.length === 1); await f.finish(conversationId);
  await f.switchTo(conversationId, "codex", "second-model");
  await f.send("Second native binding", "second");
  await until(() => f.calls.length === 2); await f.finish(conversationId);
  await f.switchTo(conversationId, "claude", "known-model");
  await f.send("Return without assuming free capacity", "held-resume");
  await until(() => f.inbox.some(value => value.code === "CONTEXT_SESSION_BUDGET_UNKNOWN"));
  assert.equal(f.calls.length, 2);
  assertHeld(f, conversationId, "held-resume");
});

test("a native session that already owns its history is resumed without a context transfer", async t => {
  const f = fixture(t), conversationId = await f.start();
  await f.send("First turn", "first");
  await until(() => f.calls.length === 1);
  // A stopped turn leaves a native session but never confirms completion, so the
  // delivered cursor does not advance.
  await f.request({ type: "chat.abort" });
  await until(() => !f.store.get(conversationId).inFlight);
  const saved = f.store.get(conversationId).bindings[0];
  assert.ok(saved.nativeSessionId);
  assert.ok(!saved.deliveredThrough);
  assert.ok(!f.store.get(conversationId).recoveryRequired);
  const before = f.capabilityRequests.length;
  await f.send("Second turn", "second");
  await until(() => f.calls.length === 2);
  assert.equal(f.capabilityRequests.length, before, "no transfer budget should be requested for a resumed native session");
  assert.ok(!f.inbox.some(value => value.code === "CONTEXT_SESSION_BUDGET_UNKNOWN"));
  assert.equal(f.calls[1].job.text, "Second turn");
});

test("editing a queued message during asynchronous capability discovery rebuilds its preflight before dispatch", async t => {
  const f = fixture(t, { deferFirstCapabilities: true }), conversationId = await f.start();
  const original = "Original queued instruction";
  const edited = "Updated instruction with substantially more context: " + "updated detail ".repeat(2000);
  await f.send(original, "edited-during-preflight");
  await until(() => !!f.capabilityRequests[0]?.release);
  assert.equal(f.calls.length, 0);
  const result = await f.request({ type: "chat.edit_queued", messageId: "edited-during-preflight", expectedText: original, text: edited });
  assert.equal(result.type, "chat.queue", result.message);
  f.capabilityRequests[0].release();
  await until(() => f.calls.length === 1);
  assert.ok(f.capabilityRequests.length >= 2, "an accepted edit must get a fresh destination preflight");
  assert.ok(f.calls[0].job.text.endsWith(edited));
  assert.ok(!f.calls[0].job.text.includes(original));
  const sent = f.store.events(conversationId, { after: 0, limit: 1000 }).filter(event => event.type === "user.message");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.text, edited);
  await f.finish(conversationId);
});

test("cancelling the queued message during asynchronous preflight sends nothing and returns idle", async t => {
  const f = fixture(t, { deferFirstCapabilities: true }), conversationId = await f.start();
  await f.send("Cancel this before dispatch", "cancelled-during-preflight");
  await until(() => !!f.capabilityRequests[0]?.release);
  const beforeCancel = f.inbox.length;
  const result = await f.request({ type: "chat.cancel_queued", messageId: "cancelled-during-preflight" });
  assert.equal(result.type, "chat.queue", result.message);
  f.capabilityRequests[0].release();
  await until(() => f.inbox.slice(beforeCancel).some(value => value.type === "chat.state" && value.state === "idle" && value.queued === 0));
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.store.get(conversationId).queue, []);
  assert.ok(!f.store.get(conversationId).inFlight);
  assert.ok(!f.store.events(conversationId, { after: 0, limit: 1000 }).some(event => event.type === "turn.dispatching"));
});

test("stopping during asynchronous preflight retires its generation and recovery dispatches only through a replacement adapter", async t => {
  const f = fixture(t, { deferFirstCapabilities: true }), conversationId = await f.start();
  await f.send("Old generation must never dispatch", "retired-preflight");
  await until(() => !!f.capabilityRequests[0]?.release);
  const previous = f.capabilityRequests[0].chat;
  const beforeStop = f.inbox.length;
  await f.request({ type: "chat.abort" });
  f.capabilityRequests[0].release();
  await until(() => f.inbox.slice(beforeStop).some(value => value.type === "chat.state" && value.state === "idle" && value.queued === 0));
  assert.equal(f.calls.length, 0);
  const recovered = await f.request({ type: "chat.recover", action: "discard_pending" });
  assert.equal(recovered.type, "chat.snapshot", recovered.message);
  await f.send("Only this replacement instruction may dispatch", "replacement-preflight");
  await until(() => f.calls.length === 1);
  assert.notEqual(f.calls[0].chat, previous);
  assert.ok(f.calls[0].job.text.endsWith("Only this replacement instruction may dispatch"));
  const userMessages = f.store.events(conversationId, { after: 0, limit: 1000 }).filter(event => event.type === "user.message");
  assert.deepEqual(userMessages.map(event => event.payload.messageId), ["replacement-preflight"]);
  await f.finish(conversationId);
});
