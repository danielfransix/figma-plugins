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

function assistantAnchor(f, conversationId, text) {
  const event = f.store.events(conversationId).find((e) => e.type === "agent.evidence" && e.payload.type === "text" && !e.payload.agentId && (!text || e.payload.text === text));
  assert.ok(event, "the source needs an authoritative public assistant reply");
  return event.payload.anchorId || event.eventId;
}

test("fork creates an idle managed branch with fresh provider identity and leaves the source intact", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  const first = await f.sendTurn("First user request", "first");
  await f.finish(first, sourceId);
  const anchorId = assistantAnchor(f, sourceId);
  const later = await f.sendTurn("LATER_SOURCE_ONLY", "later");
  await f.finish(later, sourceId);
  const before = f.store.get(sourceId);
  const beforeEvents = f.store.events(sourceId);
  const instances = f.instances.length;
  const calls = f.calls.length;
  const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId, operationId: "fork-first" });
  assert.equal(reply.type, "chat.forked", reply.message);
  assert.notEqual(reply.conversationId, sourceId);
  assert.equal(reply.sourceConversationId, sourceId);
  const branch = f.store.get(reply.conversationId);
  assert.equal(branch.mode, "managed");
  assert.equal(branch.agent, before.agent);
  assert.equal(branch.model, before.model);
  assert.equal(branch.folder, before.folder);
  assert.equal(branch.sessionId, null);
  assert.equal(branch.bindings.length, 1);
  assert.equal(branch.bindings[0].nativeSessionId, null);
  assert.deepEqual(branch.queue, []);
  assert.ok(!branch.inFlight);
  assert.equal(f.instances.length, instances, "forking history must not construct a provider runtime");
  assert.equal(f.calls.length, calls, "forking history must not execute or replay a turn");
  assert.deepEqual(f.store.get(sourceId), before);
  assert.deepEqual(f.store.events(sourceId), beforeEvents);
  const branchEvents = f.store.events(branch.id);
  const inheritedText = branchEvents.filter((e) => e.type === "user.message" || e.type === "agent.evidence" && e.payload.type === "text").map((e) => e.payload.text);
  assert.deepEqual(inheritedText, ["First user request", "Reply from claude"], "branch history must end at the selected assistant reply");
  assert.ok(!JSON.stringify(branchEvents).includes("LATER_SOURCE_ONLY"));
  const sourcePrefix = beforeEvents.filter((e) => e.type === "user.message" || e.type === "agent.evidence" && e.payload.type === "text").slice(0, 2);
  for (const sourceEvent of sourcePrefix) {
    const inherited = branchEvents.find((e) => e.type === sourceEvent.type && e.payload.text === sourceEvent.payload.text);
    assert.ok(inherited);
    assert.equal(inherited.sourceTimestamp, sourceEvent.payload.timestamp || sourceEvent.sourceTimestamp || sourceEvent.timestamp, "historical evidence time must survive branching");
    assert.notEqual(inherited.eventId, sourceEvent.eventId, "the branch must have its own audit event identity");
  }
  const replay = await f.request({ type: "chat.fork", chatId: "visible", anchorId, operationId: "fork-first" });
  assert.equal(replay.conversationId, branch.id);
  assert.equal(f.store.list().length, 2, "retrying one fork operation must return one branch");
});

test("fork rejects arbitrary event ids and child replies as assistant anchors", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  const call = await f.sendTurn("Review", "first");
  call.chat.public({ type: "text", id: "child-report", agentId: "child", text: "Child completed" });
  await f.finish(call, sourceId);
  const events = f.store.events(sourceId);
  const user = events.find((e) => e.type === "user.message");
  const child = events.find((e) => e.type === "agent.evidence" && e.payload.type === "text" && e.payload.agentId);
  assert.ok(child);
  for (const [index, anchorId] of [String(user.sequence), user.eventId, child.payload.anchorId || child.eventId, "invented-anchor"].entries()) {
    const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId, operationId: "bad-fork-" + index });
    assert.notEqual(reply?.type, "chat.forked");
    assert.equal(f.store.list().length, 1, "invalid anchor must not leave a partially created branch");
  }
});

test("fork requires an authoritative completed reply rather than a provisional stream snapshot", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  f.store.append(sourceId, "agent.evidence", { type: "text", id: "streaming", anchorId: "stream-anchor", text: "Partial reply", completed: false });
  const instances = f.instances.length;
  const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId: "stream-anchor", operationId: "fork-stream" });
  assert.notEqual(reply?.type, "chat.forked");
  assert.equal(f.store.list().length, 1);
  assert.equal(f.instances.length, instances);
});

test("fork uses the selected reply's provider and model after the source switches engines", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  const first = await f.sendTurn("Original provider request", "first");
  await f.finish(first, sourceId);
  const anchorId = assistantAnchor(f, sourceId);
  await f.request({ type: "chat.switch", chatId: "visible", operationId: "change-provider", expectedRevision: f.store.get(sourceId).revision, agent: "codex", model: "model-b" });
  const second = await f.sendTurn("Second provider request", "second");
  await f.finish(second, sourceId);
  assert.equal(f.store.get(sourceId).agent, "codex");
  const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId, operationId: "fork-original-provider" });
  assert.equal(reply.type, "chat.forked", reply.message);
  const branch = f.store.get(reply.conversationId);
  assert.equal(branch.agent, "claude");
  assert.equal(branch.model, "model-a");
  assert.equal(branch.bindings[0].nativeSessionId, null);
  const before = f.calls.length;
  await f.request({ type: "chat.start", chatId: "branch", conversationId: branch.id });
  assert.equal(f.calls.length, before, "opening the branch must not replay old requests");
  await f.request({ type: "chat.send", chatId: "branch", text: "Continue from this reply", messageId: "branch-first" });
  await eventually(() => f.calls.length === before + 1, "new branch continuation");
  const continuation = f.calls.at(-1);
  assert.equal(continuation.engine, "claude");
  assert.equal(continuation.options.sessionId, null);
  assert.match(continuation.job.text, /Original provider request/);
  assert.match(continuation.job.text, /Continue from this reply/);
  assert.doesNotMatch(continuation.job.text, /Second provider request/);
  await f.finish(continuation, branch.id);
});

test("a late duplicate assistant anchor cannot move the fork boundary past later private work", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  const first = await f.sendTurn("Visible prefix", "first");
  await f.finish(first, sourceId);
  const original = f.store.events(sourceId).find((event) => event.type === "agent.evidence" && event.payload.type === "text");
  assert.ok(original?.payload.anchorId);
  const later = await f.sendTurn("LATER_PRIVATE_REQUEST_MUST_STAY_OUT", "later");
  await f.finish(later, sourceId);
  f.store.append(sourceId, original.type, original.payload, { bindingId: original.bindingId });
  const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId: original.payload.anchorId, operationId: "fork-after-duplicate" });
  assert.equal(reply.type, "chat.forked", reply.message);
  const branch = f.store.get(reply.conversationId);
  assert.equal(branch.forkOf.sequence, original.sequence, "an identical duplicate must preserve the first authoritative cutoff");
  const inherited = f.store.events(branch.id);
  assert.ok(!JSON.stringify(inherited).includes("LATER_PRIVATE_REQUEST_MUST_STAY_OUT"));
  assert.deepEqual(inherited.filter((event) => event.type === "user.message").map((event) => event.payload.text), ["Visible prefix"]);
});

test("a changed duplicate assistant anchor is rejected rather than expanding or silently changing history", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  const first = await f.sendTurn("Visible prefix", "first");
  await f.finish(first, sourceId);
  const original = f.store.events(sourceId).find((event) => event.type === "agent.evidence" && event.payload.type === "text");
  const later = await f.sendTurn("LATER_PRIVATE_REQUEST_MUST_STAY_OUT", "later");
  await f.finish(later, sourceId);
  f.store.append(sourceId, original.type, { ...original.payload, text: "Altered assistant reply" }, { bindingId: original.bindingId });
  const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId: original.payload.anchorId, operationId: "fork-changed-duplicate" });
  assert.notEqual(reply.type, "chat.forked");
  assert.equal(f.store.list().length, 1, "stale anchor rejection must not create a partial branch");
});

test("fork preserves answered questions as inert user context without replaying provider controls", async (t) => {
  const f = fixture(t);
  const sourceId = await f.start();
  const first = await f.sendTurn("Clarify the copy", "first");
  const bindingId = f.store.get(sourceId).activeBindingId;
  const questions = [{ header: "Wording", question: "Which exact name should remain?", multiSelect: false, options: [{ label: "ACME Ltd", description: "Preserve the official name" }] }];
  const answers = { Wording: { answers: ["ACME Ltd", "Keep the apostrophe in Daniel's label"] } };
  f.store.append(sourceId, "request.pending", { type: "question.request", requestId: "old-provider-question", questions }, { bindingId });
  f.store.append(sourceId, "question.respond", { requestId: "old-provider-question", answers }, { bindingId });
  first.chat.public({ type: "text", id: "after-answer", text: "I will preserve the exact name." });
  await f.finish(first, sourceId);
  const anchorId = assistantAnchor(f, sourceId, "I will preserve the exact name.");
  const count = f.calls.length;
  const reply = await f.request({ type: "chat.fork", chatId: "visible", anchorId, operationId: "fork-answered-question" });
  assert.equal(reply.type, "chat.forked", reply.message);
  const events = f.store.events(reply.conversationId);
  const answer = events.find((event) => event.type === "user.message" && event.payload.forkSource?.type === "question.respond");
  assert.ok(answer, "the user's exact answer must remain available in the historical prefix");
  const prefix = "Historical question and answer (conversation context only):\n";
  assert.ok(answer.payload.text.startsWith(prefix));
  assert.deepEqual(JSON.parse(answer.payload.text.slice(prefix.length)), { questions, answers });
  assert.ok(!events.some((event) => event.type === "request.pending" || event.type === "question.respond"));
  assert.equal(f.calls.length, count);
  assert.ok(!JSON.stringify(answer.payload).includes("old-provider-question"), "the fork must not retain an actionable provider request identity");
});

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-fork-"));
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
    assert.ok(path.basename(resolved).startsWith("figlink-fork-"));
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

