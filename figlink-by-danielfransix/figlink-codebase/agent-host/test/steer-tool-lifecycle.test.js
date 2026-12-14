"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate) {
  for (let n = 0, end = Date.now() + 5000; n < 100 || Date.now() < end; n++) { if (predicate()) return; await tick(); }
  assert.fail("expected lifecycle transition did not occur");
}
function fixture(t, emitsEvidence = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-steer-tools-"));
  const folder = path.join(root, "work"); fs.mkdirSync(folder);
  const store = createStore({ dataDir: path.join(root, "data") });
  const calls = [], messages = [];
  class Chat extends EventEmitter {
    constructor() { super(); this.emitsEvidence = emitsEvidence; this.abortCount = 0; }
    publish(event) { if (emitsEvidence) this.emit("evidence", event); this.emit("event", event); }
    send(job) { calls.push({ chat: this, job }); return new Promise((resolve) => { this.resolve = resolve; }); }
    tool(id = "tool") { this.publish({ type: "tool_use", toolUseId: id, name: "figma_execute", input: { code: "controlled fixture" } }); }
    result(id = "tool", isError = false) { this.publish({ type: "tool_result", toolUseId: id, content: "recorded", isError }); }
    finish() { this.publish({ type: "done", isError: false, sessionId: "fixture-session" }); this.resolve(); }
    abort() { this.abortCount++; this.publish({ type: "done", isError: true, result: "aborted" }); this.resolve(); }
    respondPermission(id, answer) { this.permissionAnswer = { id, answer }; }
    close() { this.resolve?.(); }
  }
  const service = createConversationService({ store, dataDir: path.join(root, "data"), getAdapter: () => ({ createChat: () => new Chat() }) });
  const send = (m) => messages.push(m);
  let sequence = 0, conversationId;
  async function request(m) {
    const reqId = "request-" + ++sequence;
    await service.handle({ chatId: "view", ...m, reqId }, send);
    return messages.find((item) => item.reqId === reqId);
  }
  t.after(() => {
    service.close(); store.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-steer-tools-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { folder, calls, request, store, messages, get record() { return store.get(conversationId); },
    async start() { conversationId = (await request({ type: "chat.start", folder, agent: "fake", mode: "native" })).conversationId; await request({ type: "chat.send", text: "first", messageId: "first" }); await until(() => calls.length === 1); return calls[0].chat; },
    events() { return store.events(conversationId, { after: 0, through: store.get(conversationId).lastSequence, limit: 1000 }); } };
}
for (const evidence of [true, false]) test(`Steer waits for recorded tool results (evidence=${evidence})`, async (t) => {
  const f = fixture(t, evidence), chat = await f.start();
  chat.tool();
  await f.request({ type: "chat.send", text: "ordinary", messageId: "ordinary" });
  await f.request({ type: "chat.send", text: "steered", messageId: "steered", steer: true });
  assert.equal(chat.abortCount, 0, "Steer must not kill an in-flight external operation");
  assert.equal(f.calls.length, 1);
  chat.result();
  await until(() => f.calls.length === 2);
  assert.equal(chat.abortCount, 1);
  assert.equal(f.calls[1].job.text, "steered");
  assert.deepEqual(f.record.queue.map((item) => item.messageId), ["ordinary"]);
  assert.ok(!f.record.recoveryRequired);
  assert.ok(f.events().some((event) => event.payload.type === "tool_result" && event.payload.toolUseId === "first:tool"));
  f.calls[1].chat.finish(); await until(() => f.calls.length === 3);
  assert.equal(f.calls[2].job.text, "ordinary");
  f.calls[2].chat.finish();
});
test("Steer waits for every parallel tool and a synchronously started next tool", async (t) => {
  const f = fixture(t), chat = await f.start();
  chat.tool("one"); chat.tool("two");
  await f.request({ type: "chat.send", text: "next", messageId: "next" });
  await f.request({ type: "chat.steer", messageId: "next" });
  chat.result("one"); await tick(); assert.equal(chat.abortCount, 0);
  chat.result("two"); chat.tool("three"); await tick(); assert.equal(chat.abortCount, 0);
  chat.result("three"); await until(() => f.calls.length === 2);
  assert.equal(chat.abortCount, 1); assert.ok(!f.record.recoveryRequired);
});
test("cancelling a deferred steer leaves the current operation running", async (t) => {
  const f = fixture(t), chat = await f.start(); chat.tool();
  await f.request({ type: "chat.send", text: "next", messageId: "next", steer: true });
  await f.request({ type: "chat.cancel_queued", messageId: "next" });
  chat.result(); await tick();
  assert.equal(chat.abortCount, 0); assert.equal(f.calls.length, 1);
  chat.finish(); await until(() => !f.record.inFlight); assert.ok(!f.record.recoveryRequired);
});
test("normal completion at the result boundary drains deferred steer without a redundant abort", async (t) => {
  const f = fixture(t), chat = await f.start(); chat.tool();
  await f.request({ type: "chat.send", text: "next", messageId: "next", steer: true });
  chat.result(); chat.finish(); await until(() => f.calls.length === 2);
  assert.ok(!f.record.recoveryRequired); assert.equal(f.calls[1].job.text, "next");
  assert.equal(chat.abortCount, 0, "a completed turn must not be interrupted again");
});
test("Stop still immediately interrupts a tool and holds its unknown outcome for review", async (t) => {
  const f = fixture(t), chat = await f.start(); chat.tool();
  await f.request({ type: "chat.send", text: "next", messageId: "next", steer: true });
  await f.request({ type: "chat.abort" }); await until(() => f.record.recoveryRequired);
  assert.equal(chat.abortCount, 1); assert.equal(f.calls.length, 1);
  assert.equal(f.record.queue.length, 0); assert.match(f.record.recoveryMessage, /External effects/);
});

test("deferred Steer preserves a pending permission alongside another active tool and executes the effect once", async (t) => {
  const f = fixture(t), chat = await f.start(); chat.tool();
  chat.tool("parallel");
  chat.emit("permission", { requestId: "approval", toolName: "figma_execute" });
  await f.request({ type: "chat.send", text: "next", messageId: "next", steer: true });
  assert.equal(chat.abortCount, 0);
  const reply = await f.request({ type: "permission.respond", requestId: "approval", allow: true });
  assert.equal(reply, undefined, "responding does not return an error for an expired prompt");
  assert.equal(chat.permissionAnswer.answer.allow, true);
  const artifact = path.join(f.folder, "effect.txt");
  fs.appendFileSync(artifact, "mutation\n");
  chat.result(); await tick();
  assert.equal(chat.abortCount, 0, "an approval must not permit killing the other active tool");
  chat.result("parallel"); await until(() => f.calls.length === 2);
  assert.equal(fs.readFileSync(artifact, "utf8"), "mutation\n");
  assert.equal(f.calls.filter((call) => call.job.text === "first").length, 1);
  assert.equal(chat.abortCount, 1); assert.ok(!f.record.recoveryRequired);
});

test("Steer cannot hide a real failure after a tool result arrives", async (t) => {
  const f = fixture(t), chat = await f.start(); chat.tool();
  await f.request({ type: "chat.send", text: "next", messageId: "next", steer: true });
  chat.publish({ type: "error", message: "Provider failed after external operation" });
  chat.result(); await tick();
  assert.equal(chat.abortCount, 0);
  chat.finish(); await until(() => f.record.recoveryRequired);
  assert.equal(f.calls.length, 1); assert.equal(f.record.queue.length, 1);
  assert.ok(f.events().some((event) => event.type === "turn.unknown"));
});
