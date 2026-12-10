"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

async function eventually(predicate, label = "condition") {
  const until = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > until) throw new Error("Timed out waiting for " + label);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-lifecycle-"));
  const dataDir = path.join(directory, "data");
  const folder = path.join(directory, "work");
  fs.mkdirSync(folder);
  const calls = [];
  const instances = [];
  let nativeSequence = 0;
  let store;
  let service;
  let requestSequence = 0;
  class ControlledChat extends EventEmitter {
    constructor(engine, options) {
      super();
      this.engine = engine; this.options = options;
      this.sessionId = options.sessionId || `native-${engine}-${++nativeSequence}`;
      this.emitsEvidence = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      instances.push(this);
    }
    public(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push({ engine: this.engine, options: { ...this.options }, job, chat: this });
      return new Promise((resolve) => {
        this.resolve = resolve;
        this.public({ type: "init", sessionId: this.sessionId, model: this.options.model });
        this.emit("session", { sessionId: this.sessionId });
        this.public({ type: "text", id: "item_0", text: `Reply from ${this.engine}` });
        if (job.text.endsWith("open tool")) this.public({ type: "tool_use", toolUseId: "tool_0", name: "Write", input: { file_path: "result.txt" } });
      });
    }
    finish() { this.public({ type: "done", sessionId: this.sessionId, isError: false }); this.resolve?.(); }
    abort() { this.public({ type: "done", sessionId: this.sessionId, isError: true, result: "aborted" }); this.resolve?.(); }
    close() { this.resolve?.(); }
    updateOptions(patch) { Object.assign(this.options, patch); }
    respondPermission() {}
    respondQuestion() {}
  }
  const getAdapter = (engine) => ["claude", "codex", "fake"].includes(engine)
    ? { id: engine, createChat: (options) => new ControlledChat(engine, options) } : null;
  function boot() {
    store = createStore({ dataDir });
    service = createConversationService({ store, dataDir, getAdapter });
  }
  boot();
  const inbox = [];
  const send = (message) => inbox.push(message);
  t.after(() => {
    service.close(); store.close();
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith("figlink-lifecycle-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  async function request(message, sender = send, messages = inbox) {
    const reqId = "request-" + ++requestSequence;
    const after = messages.length;
    await service.handle({ ...message, reqId }, sender);
    return messages.slice(after).find((item) => item.reqId === reqId);
  }
  async function start(mode = "managed") {
    const reply = await request({ type: "chat.start", chatId: "visible", folder, mode, agent: "claude", model: "model-a" });
    assert.equal(reply.type, "chat.started", reply.message);
    return reply.conversationId;
  }
  async function sendTurn(text, messageId) {
    const count = calls.length;
    const reply = await request({ type: "chat.send", chatId: "visible", text, messageId });
    assert.equal(reply.type, "chat.accepted", reply.message);
    await eventually(() => calls.length > count, "adapter dispatch");
    return calls[calls.length - 1];
  }
  async function finish(call, conversationId) {
    call.chat.finish();
    await eventually(() => !store.get(conversationId).inFlight, "durable completion");
  }
  return { directory, folder, dataDir, inbox, send, calls, instances, request, start, sendTurn, finish,
    get store() { return store; }, get service() { return service; },
    restart() { service.close(); store.close(); boot(); } };
}

test("managed engine round trip resumes each binding and sends missing context only when switching", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  const first = await f.sendTurn("Keep the label exact: ACME", "first");
  await f.finish(first, conversationId);
  const firstSession = f.store.get(conversationId).bindings[0].nativeSessionId;
  const ordinary = await f.sendTurn("Ordinary second turn", "ordinary");
  assert.equal(ordinary.job.text, "Ordinary second turn");
  assert.equal(ordinary.options.sessionId, firstSession);
  await f.finish(ordinary, conversationId);
  const switched = await f.request({ type: "chat.switch", chatId: "visible", operationId: "switch-b", expectedRevision: f.store.get(conversationId).revision, agent: "codex", model: "model-b" });
  assert.equal(switched.type, "chat.switch_pending");
  assert.equal(f.store.get(conversationId).agent, "codex");
  assert.equal(f.calls.length, 2, "selecting an engine must not run a warmup turn");
  const other = await f.sendTurn("Continue on the next engine", "other");
  assert.equal(other.engine, "codex");
  assert.match(other.job.text, /Keep the label exact: ACME/);
  assert.match(other.job.text, /Ordinary second turn/);
  await f.finish(other, conversationId);
  await f.request({ type: "chat.switch", chatId: "visible", operationId: "switch-a", expectedRevision: f.store.get(conversationId).revision, agent: "claude", model: "model-a" });
  const back = await f.sendTurn("Back to the first engine", "back");
  assert.equal(back.options.sessionId, firstSession);
  assert.match(back.job.text, /Continue on the next engine/);
  await f.finish(back, conversationId);
});

test("native mode fixes its requested agent/model while keeping provider resolution separate", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start("native");
  const switched = await f.request({ type: "chat.switch", chatId: "visible", operationId: "no-switch", expectedRevision: 0, agent: "codex", model: "model-b" });
  assert.equal(switched.code, "NATIVE_LOCKED");
  const changed = await f.request({ type: "chat.configure", chatId: "visible", model: "different" });
  assert.equal(changed.code, "NATIVE_LOCKED");
  const call = await f.sendTurn("Native turn", "native-turn");
  call.chat.public({ type: "init", sessionId: call.chat.sessionId, model: "resolved-physical-model" });
  assert.equal(f.store.get(conversationId).model, "model-a");
  assert.equal(f.store.get(conversationId).bindings[0].resolvedModel, "resolved-physical-model");
  await f.finish(call, conversationId);
});

test("durable send receipts replay one accepted intent and reject changed reuse", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start("native");
  const call = await f.sendTurn("Execute once", "same-intent");
  const replay = await f.request({ type: "chat.send", chatId: "visible", text: "Execute once", messageId: "same-intent" });
  assert.equal(replay.type, "chat.accepted");
  assert.equal(f.calls.length, 1);
  assert.equal(f.store.get(conversationId).queue.length, 0);
  const changed = await f.request({ type: "chat.send", chatId: "visible", text: "Different task", messageId: "same-intent" });
  assert.equal(changed.code, "ID_CONFLICT");
  await f.finish(call, conversationId);
});

test("pending switch keeps accepted jobs on their original engine and blocks new sends until drained", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  const first = await f.sendTurn("First", "first");
  await f.request({ type: "chat.send", chatId: "visible", text: "Queued before switch", messageId: "second" });
  await f.request({ type: "chat.switch", chatId: "visible", operationId: "after-queue", expectedRevision: f.store.get(conversationId).revision, agent: "codex", model: "model-b" });
  const rejected = await f.request({ type: "chat.send", chatId: "visible", text: "Must remain draft", messageId: "blocked" });
  assert.equal(rejected.code, "SWITCH_PENDING");
  first.chat.finish();
  await eventually(() => f.calls.length === 2, "queued turn");
  assert.equal(f.calls[1].engine, "claude");
  assert.equal(f.store.get(conversationId).agent, "claude");
  await f.finish(f.calls[1], conversationId);
  await eventually(() => f.store.get(conversationId).agent === "codex", "pending switch commit");
  assert.equal(f.calls.length, 2);
});

test("cancelled switches have a terminal replay result instead of becoming pending again", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  const first = await f.sendTurn("First", "first");
  const message = { type: "chat.switch", chatId: "visible", operationId: "cancel-target", expectedRevision: f.store.get(conversationId).revision, agent: "codex", model: "model-b" };
  await f.request(message);
  const cancelled = await f.request({ type: "chat.cancel_switch", chatId: "visible", operationId: "cancel-operation", targetOperationId: "cancel-target" });
  assert.equal(cancelled.type, "chat.switch_cancelled");
  const replay = await f.request(message);
  assert.equal(replay.type, "chat.switch_cancelled");
  await f.finish(first, conversationId);
  assert.equal(f.store.get(conversationId).agent, "claude");
});

test("socket detach preserves a running turn, queue, public IDs, and pending approval for reattachment", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start("native");
  const first = await f.sendTurn("First", "first");
  first.chat.emit("permission", { requestId: "permission-1", tool: "Read", input: { path: "a.txt" } });
  await f.request({ type: "chat.send", chatId: "visible", text: "Queued", messageId: "second" });
  f.service.detach(f.send);
  const messages = [];
  const reattached = (message) => messages.push(message);
  const snap = await f.request({ type: "chat.attach", chatId: "reloaded", conversationId }, reattached, messages);
  assert.equal(snap.state, "busy");
  assert.equal(snap.queue[0].text, "Queued");
  assert.equal(snap.permissions[0].requestId, "permission-1");
  assert.ok(snap.history.some((item) => item.id === "a:first:item_0"));
  await f.request({ type: "permission.respond", requestId: "permission-1", allow: true }, reattached, messages);
  first.chat.finish();
  await eventually(() => f.calls.length === 2, "promoted queued message");
  const promoted = messages.find((message) => message.type === "chat.user_message" && message.messageId === "second");
  assert.equal(promoted.chatId, "reloaded");
  assert.equal(promoted.text, "Queued");
  await f.finish(f.calls[1], conversationId);
});

test("restart holds unknown work and requires explicit review, then managed recovery starts fresh without replay", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  await f.sendTurn("Unconfirmed previous task", "first");
  await f.request({ type: "chat.send", chatId: "visible", text: "Do not auto replay", messageId: "second" });
  f.restart();
  const snap = await f.request({ type: "chat.attach", chatId: "visible", conversationId });
  assert.equal(snap.recoveryRequired, true);
  assert.equal(snap.state, "unknown");
  assert.equal(snap.queue.length, 1);
  assert.equal(f.calls.length, 1);
  const recovered = await f.request({ type: "chat.recover", chatId: "visible", action: "discard_pending" });
  assert.equal(recovered.type, "chat.snapshot");
  assert.equal(recovered.recoveryRequired, false);
  assert.equal(recovered.sessionId, null);
  assert.equal(f.store.get(conversationId).queue.length, 0);
  const next = await f.sendTurn("Continue after my review", "reviewed");
  assert.equal(next.options.sessionId, null);
  assert.match(next.job.text, /Verify actual artifacts/);
  assert.equal(f.calls.length, 2);
  await f.finish(next, conversationId);
});

test("interrupted tools with unknown effects hold queued work and prevent a pending handoff", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  await f.sendTurn("open tool", "first");
  await f.request({ type: "chat.send", chatId: "visible", text: "Queued next", messageId: "second" });
  await f.request({ type: "chat.switch", chatId: "visible", operationId: "waiting", expectedRevision: f.store.get(conversationId).revision, agent: "codex", model: "model-b" });
  await f.request({ type: "chat.steer", chatId: "visible", messageId: "second" });
  await eventually(() => f.store.get(conversationId).recoveryRequired, "unknown tool recovery state");
  assert.equal(f.calls.length, 1);
  assert.equal(f.store.get(conversationId).queue.length, 1);
  assert.equal(f.store.get(conversationId).agent, "claude");
  assert.match(f.store.get(conversationId).recoveryMessage, /External effects/);
});

test("reused provider IDs stay distinct per turn and late old-adapter output is ignored", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start("native");
  const first = await f.sendTurn("First", "first");
  await f.finish(first, conversationId);
  const second = await f.sendTurn("Second", "second");
  first.chat.public({ type: "text", id: "late", text: "Must not enter the current turn" });
  await f.finish(second, conversationId);
  const snap = await f.request({ type: "chat.snapshot", chatId: "visible" });
  assert.ok(snap.history.some((item) => item.id === "a:first:item_0"));
  assert.ok(snap.history.some((item) => item.id === "a:second:item_0"));
  assert.ok(!snap.history.some((item) => /Must not enter/.test(item.text || "")));
});

test("a transient stream-retry notice does not turn a completed turn into one needing recovery", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  const queued = f.sendTurn("Do the work", "work");
  const call = await queued;
  call.chat.public({ type: "error", message: "Reconnecting... 2/5 (stream disconnected before completion)", transient: true });
  await f.finish(call, conversationId);
  const record = f.store.get(conversationId);
  assert.ok(!record.recoveryRequired, "a retried stream that completed is not a failed turn");
  assert.equal(f.store.events(conversationId, { after: 0, through: record.lastSequence, limit: 500 }).some((event) => event.type === "turn.unknown"), false);
  // The notice itself is still delivered to the chat.
  assert.ok(f.inbox.some((item) => item.type === "chat.event" && item.event.type === "error" && item.event.transient));
});

test("a real agent error still requires recovery and holds the queue", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  const call = await f.sendTurn("Do the work", "work");
  call.chat.public({ type: "error", message: "Codex turn failed" });
  await f.finish(call, conversationId);
  assert.equal(f.store.get(conversationId).recoveryRequired, true);
});

test("a managed chat is titled from the user's message, not the context packet", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start();
  const call = await f.sendTurn("  Map the   spec\ninto small cards ", "first");
  call.chat.emit("session", { sessionId: call.chat.sessionId, title: "# FigLink historical conversation context This packet is conve" });
  await f.finish(call, conversationId);
  assert.equal(f.store.get(conversationId).title, "Map the spec into small cards");
});

test("a native chat keeps the title the agent reports", async (t) => {
  const f = fixture(t);
  const conversationId = await f.start("native");
  const call = await f.sendTurn("Native turn", "native");
  call.chat.emit("session", { sessionId: call.chat.sessionId, title: "Agent title" });
  await f.finish(call, conversationId);
  assert.equal(f.store.get(conversationId).title, "Agent title");
});
