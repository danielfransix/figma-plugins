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

function fixture(t, emitsEvidence = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-reply-metadata-"));
  const folder = path.join(directory, "work"); fs.mkdirSync(folder);
  const dataDir = path.join(directory, "data");
  let store, service, conversationId, requestSequence = 0;
  const messages = [], calls = [];
  class Chat extends EventEmitter {
    constructor() {
      super(); this.emitsEvidence = emitsEvidence; this.persistentRuntime = true; this.runtimeAlive = true;
      this.contextCapabilities = { canReadLocalFiles: true };
    }
    send(job) { calls.push({ chat: this, job }); return new Promise(resolve => { this.resolve = resolve; }); }
    publish(event) { if (this.emitsEvidence) this.emit("evidence", event); this.emit("event", event); }
    finish() { this.publish({ type: "done", sessionId: "provider-session", isError: false }); this.resolve?.(); }
    close() { this.runtimeAlive = false; this.resolve?.(); }
    abort() { this.finish(); }
    updateOptions() {}
  }
  function boot() {
    store = createStore({ dataDir });
    service = createConversationService({ store, dataDir, getAdapter: () => ({ createChat: () => new Chat() }) });
  }
  boot();
  const send = message => messages.push(message);
  async function request(message) {
    const reqId = `request-${++requestSequence}`;
    await service.handle({ chatId: "visible", ...message, reqId }, send);
    return messages.find(item => item.reqId === reqId);
  }
  async function snapshot() { return request({ type: "chat.snapshot" }); }
  t.after(async () => {
    service.close(); await tick(); store.close();
    const target = path.resolve(directory);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
    assert.ok(path.basename(target).startsWith("figlink-reply-metadata-"));
    fs.rmSync(target, { recursive: true, force: true });
  });
  return { calls, messages, request, snapshot,
    get store() { return store; }, get id() { return conversationId; },
    get textEvents() { return messages.filter(m => m.type === "chat.event" && m.event.type === "text").map(m => m.event); },
    async start() {
      const started = await request({ type: "chat.start", folder, agent: "codex", model: "model-a", mode: "managed" });
      assert.equal(started.type, "chat.started", started.message);
      conversationId = started.conversationId;
      await request({ type: "chat.send", text: "Reply with a finding", messageId: "user-message" });
      await until(() => calls.length === 1, "provider dispatch");
      return calls[0].chat;
    },
    async finish(chat) { chat.finish(); await until(() => !store.get(conversationId).inFlight, "durable completion"); },
    async restart() {
      service.close(); await tick(); store.close(); boot();
      return request({ type: "chat.attach", conversationId });
    },
  };
}

function assistant(snapshot, text) { return snapshot.history.find(row => row.kind === "assistant" && row.text === text); }
function validTimestamp(value) { assert.equal(typeof value, "string"); assert.ok(Number.isFinite(Date.parse(value))); }

test("composer display whitespace survives queue and journal without entering the provider prompt", async t => {
  const f = fixture(t), first = await f.start();
  const displayText = "\nRead this\n\n";
  const accepted = await f.request({ type: "chat.send", messageId: "display-layout", text: "Read this", displayText, attachments: [
    { kind: "node", id: "1:2", name: "Reference", type: "FRAME", inlineOffset: 11 },
  ] });
  assert.equal(accepted.type, "chat.accepted");
  const waiting = (await f.snapshot()).queue.find(row => row.messageId === "display-layout");
  assert.equal(waiting.text, "Read this");
  assert.equal(waiting.displayText, displayText);
  assert.equal(waiting.attachmentDetails[0].inlineOffset, 11);
  first.finish();
  await until(() => f.calls.length === 2, "display-layout provider dispatch");
  // The chip sat at the end of the message, so the provider text carries a tag there.
  assert.ok(f.calls[1].job.text.includes('Read this [Layer 1 "Reference" (FRAME, 1:2)]'));
  assert.equal(f.calls[1].job.displayText, undefined, "display metadata is not passed to the provider");
  const dispatched = f.messages.find(message => message.type === "chat.user_message" && message.messageId === "display-layout");
  assert.equal(dispatched.displayText, displayText);
  const restored = (await f.snapshot()).history.find(row => row.messageId === "display-layout");
  assert.equal(restored.displayText, displayText);
  assert.equal(restored.attachments[0].inlineOffset, 11);
  const rejected = await f.request({ type: "chat.send", messageId: "invalid-layout", text: "Read this", displayText: "Different text" });
  assert.equal(rejected.code, "BAD_REQUEST");
  const padded = await f.request({ type: "chat.send", messageId: "oversized-layout", text: "Read this", displayText: " ".repeat(65537) + "Read this" });
  assert.equal(padded.code, "BAD_REQUEST");
});

test("streamed root replies retain their first host timestamp and fork anchor when authoritative text arrives", async t => {
  const f = fixture(t), chat = await f.start();
  const lowerBound = Date.now();
  chat.emit("event", { type: "text", id: "reply", text: "Partial", timestamp: "2000-01-01T00:00:00.000Z", anchorId: "untrusted-provider-anchor" });
  const first = f.textEvents.at(-1);
  validTimestamp(first.timestamp);
  assert.ok(Date.parse(first.timestamp) >= lowerBound && Date.parse(first.timestamp) <= Date.now());
  assert.ok(first.anchorId && first.anchorId !== "untrusted-provider-anchor");
  assert.equal(first.completed, false);
  chat.emit("event", { type: "text", id: "reply", text: "Partial update" });
  chat.publish({ type: "text", id: "reply", text: "Complete answer" });
  const final = f.textEvents.at(-1);
  assert.equal(final.timestamp, first.timestamp);
  assert.equal(final.anchorId, first.anchorId);
  assert.equal(final.completed, true);
  await f.finish(chat);
  const projected = assistant(await f.snapshot(), "Complete answer");
  assert.equal(projected.timestamp, first.timestamp);
  assert.equal(projected.anchorId, first.anchorId);
  assert.equal(projected.completed, true);
  const durable = f.store.events(f.id).find(e => e.type === "agent.evidence" && e.payload.type === "text");
  assert.equal(durable.payload.timestamp, first.timestamp);
  assert.equal(durable.payload.anchorId, first.anchorId);
});

test("a durable reply keeps identical metadata through socket reconnect and host restart", async t => {
  const f = fixture(t), chat = await f.start();
  chat.publish({ type: "text", id: "reply", text: "Saved answer" });
  const live = f.textEvents.at(-1);
  await f.finish(chat);
  const reattached = await f.request({ type: "chat.attach", chatId: "reconnected", conversationId: f.id });
  const beforeRestart = assistant(reattached, "Saved answer");
  assert.equal(beforeRestart.timestamp, live.timestamp);
  assert.equal(beforeRestart.anchorId, live.anchorId);
  const afterRestart = assistant(await f.restart(), "Saved answer");
  assert.equal(afterRestart.timestamp, live.timestamp);
  assert.equal(afterRestart.anchorId, live.anchorId);
  assert.equal(afterRestart.completed, true);
});

test("authoritative evidence alone advertises a durable completed reply when a provider omits its duplicate UI event", async t => {
  const f = fixture(t), chat = await f.start();
  chat.emit("event", { type: "text", id: "reply", text: "Partial" });
  const initial = f.textEvents.at(-1);
  chat.emit("evidence", { type: "text", id: "reply", text: "Evidence-only final answer" });
  const authoritative = f.textEvents.at(-1);
  assert.equal(authoritative.text, "Evidence-only final answer");
  assert.equal(authoritative.completed, true);
  assert.equal(authoritative.timestamp, initial.timestamp);
  assert.equal(authoritative.anchorId, initial.anchorId);
  const durable = f.store.events(f.id).find(e => e.payload.text === authoritative.text);
  assert.equal(durable.payload.anchorId, authoritative.anchorId, "the advertised anchor is already durable");
  await f.finish(chat);
});

test("root and child replies with the same provider item ID have separate stable metadata", async t => {
  const f = fixture(t), chat = await f.start();
  chat.publish({ type: "subagent", agentId: "worker", status: "running" });
  chat.publish({ type: "text", id: "same-item", text: "Parent reply" });
  chat.publish({ type: "text", id: "same-item", agentId: "worker", text: "Child reply" });
  const root = f.textEvents.find(event => event.text === "Parent reply");
  const child = f.textEvents.find(event => event.text === "Child reply");
  validTimestamp(root.timestamp); validTimestamp(child.timestamp);
  assert.notEqual(root.anchorId, child.anchorId);
  assert.notEqual(root.id, child.id);
  assert.ok(child.agentId.endsWith(":worker"));
  await f.finish(chat);
  const snap = await f.snapshot();
  assert.equal(assistant(snap, "Child reply").agentId, child.agentId);
  assert.equal(assistant(snap, "Child reply").anchorId, child.anchorId);
  assert.equal(assistant(snap, "Parent reply").anchorId, root.anchorId);
});

test("different root reply IDs receive distinct anchors even within one parent turn", async t => {
  const f = fixture(t), chat = await f.start();
  chat.publish({ type: "text", id: "commentary", text: "Working on it" });
  chat.publish({ type: "text", id: "final", text: "Finished" });
  const first = f.textEvents.find(event => event.text === "Working on it");
  const second = f.textEvents.find(event => event.text === "Finished");
  assert.ok(first.anchorId); assert.ok(second.anchorId);
  assert.notEqual(first.anchorId, second.anchorId);
  await f.finish(chat);
});

test("legacy adapters without a separate evidence stream publish authoritative replies", async t => {
  const f = fixture(t, false), chat = await f.start();
  chat.publish({ type: "text", id: "legacy-reply", text: "Legacy public answer" });
  const event = f.textEvents.at(-1);
  validTimestamp(event.timestamp);
  assert.ok(event.anchorId);
  assert.equal(event.completed, true);
  await f.finish(chat);
  assert.equal(assistant(await f.snapshot(), "Legacy public answer").anchorId, event.anchorId);
});

test("older journal replies derive metadata from their durable event rather than load time", async t => {
  const f = fixture(t), chat = await f.start();
  await f.finish(chat);
  f.store.append(f.id, "agent.evidence", { type: "text", id: "old-reply", text: "Older saved answer" });
  const source = f.store.events(f.id).find(e => e.payload.id === "old-reply");
  const row = assistant(await f.restart(), "Older saved answer");
  assert.equal(row.timestamp, source.sourceTimestamp || source.timestamp);
  assert.equal(row.anchorId, source.eventId);
  assert.equal(row.completed, true);
});

test("imported history without a source timestamp or anchor keeps those values unavailable", async t => {
  const f = fixture(t), chat = await f.start();
  await f.finish(chat);
  const record = f.store.get(f.id);
  record.nativeDisplayHistory = [{ kind: "assistant", id: "imported", text: "Imported answer" }];
  f.store.save(record);
  const row = assistant(await f.restart(), "Imported answer");
  assert.ok(row);
  assert.equal(row.timestamp, undefined);
  assert.equal(row.anchorId, undefined);
});
