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
async function until(predicate, message) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 2)); }
  assert.fail(message || "expected queue transition");
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-queue-restart-"));
  const folder = path.join(root, "workspace"); fs.mkdirSync(folder);
  const dataDir = path.join(root, "data");
  const source = path.join(root, "attachment ü.txt");
  fs.writeFileSync(source, "original durable attachment\n");
  const calls = [];
  let store, service, conversationId, clientId = "first-view", messages = [], sequence = 0;
  class Chat extends EventEmitter {
    constructor(options) { super(); this.options = options; this.emitsEvidence = true; this.contextCapabilities = Object.freeze({ canReadLocalFiles: true }); }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push({ chat: this, job, options: { ...this.options } });
      return new Promise(resolve => { this.resolve = resolve; });
    }
    finish() { this.publish({ type: "done", isError: false, sessionId: "native-fixture" }); this.resolve?.(); }
    abort() { this.publish({ type: "done", isError: true, result: "aborted" }); this.resolve?.(); }
    close() { this.resolve?.(); }
    updateOptions(options) { Object.assign(this.options, options); }
  }
  function boot() {
    store = createStore({ dataDir });
    service = createConversationService({ store, dataDir, getAdapter: () => ({ createChat: options => new Chat(options) }) });
  }
  boot();
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: clientId, ...message, reqId }, value => messages.push(value));
    return messages.find(value => value.reqId === reqId);
  }
  t.after(async () => {
    service.close(); await tick(); store.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-queue-restart-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { calls, source, request, get record() { return store.get(conversationId); },
    async start(mode) {
      conversationId = (await request({ type: "chat.start", folder, agent: "fake", mode, model: "fixture-model", permissionMode: "acceptEdits", effort: "high" })).conversationId;
      await request({ type: "chat.send", text: "uncertain in-flight instruction", messageId: "in-flight" });
      await until(() => calls.length === 1);
      calls[0].chat.publish({ type: "tool_use", toolUseId: "running-tool", name: "figma_execute", input: {} });
      await request({ type: "chat.send", text: "remember every character 🧩 " + "x".repeat(700), messageId: "queued-file", attachments: [
        { kind: "file", name: "attachment ü.txt", path: source },
        { kind: "image", name: "image.png", mime: "image/png", width: 1440, height: 900, nodeIds: ["frame:original"], data: Buffer.from("saved image fixture").toString("base64") },
      ], context: { fileName: "Original design", fileKey: "fixture-file", figlinkFileId: "fixture-installation-file", pageId: "page:original", pageName: "Original page" } });
      await request({ type: "chat.send", text: "ordinary last", messageId: "queued-last" });
      await request({ type: "chat.send", text: "steered first", messageId: "queued-steer", steer: true, attachments: [
        { kind: "node", id: "frame:original", name: "Selected hero 🧩", type: "FRAME", width: 1440, height: 900, parent: "page:original" },
        { kind: "quote", speaker: "agent", text: "selected text\nincluding its exact additions" },
        { kind: "comment", id: "comment:original", fileKey: "fixture-file", author: "Reviewer", message: "Keep this attached comment", resolved: false, nodeId: "frame:original", replies: [
          { author: "Designer", message: "And this reply" },
          { author: "Reviewer", message: "One more detail 🧩" },
        ] },
      ], context: { fileName: "Original design", fileKey: "fixture-file", figlinkFileId: "fixture-installation-file", pageId: "page:original", pageName: "Original page" } });
      assert.deepEqual(store.get(conversationId).queue.map(job => job.messageId), ["queued-steer", "queued-file", "queued-last"]);
      return JSON.parse(JSON.stringify(store.get(conversationId).queue));
    },
    async restartAndReload() {
      service.close(); await tick(); store.close();
      clientId = "reloaded-view"; messages = [];
      boot();
      return request({ type: "chat.attach", conversationId });
    },
  };
}

for (const mode of ["native", "managed"]) {
  test(`${mode}: host restart and a fresh plugin view restore exact queue IDs, text, attachments and steer order without replay`, async (t) => {
    const f = fixture(t), accepted = await f.start(mode);
    fs.unlinkSync(f.source); // queued work must use the accepted durable copy
    const snapshot = await f.restartAndReload();
    assert.equal(snapshot.type, "chat.snapshot");
    assert.equal(snapshot.chatId, "reloaded-view");
    assert.equal(snapshot.recoveryRequired, true);
    assert.equal(snapshot.state, "unknown");
    assert.deepEqual(snapshot.queue.map(job => job.messageId), accepted.map(job => job.messageId));
    assert.deepEqual(snapshot.queue.map(job => job.text), accepted.map(job => job.text));
    assert.deepEqual(snapshot.queue.map(job => job.attachments || 0), [3, 2, 0]);
    assert.deepEqual(snapshot.queue.map(job => job.attachmentDetails || []), accepted.map(job => job.attachments), "the restored wire payload must include every attachment, not only the count");
    assert.deepEqual(snapshot.queue.map(job => job.context), accepted.map(job => job.context), "saved Figma context must be restored with the queued message");
    assert.deepEqual(snapshot.queue[0].attachmentDetails.map(item => item.kind), ["node", "quote", "comment"]);
    assert.equal(snapshot.queue[0].attachmentDetails[1].speaker, "agent");
    assert.equal(snapshot.queue[0].attachmentDetails[1].text, "selected text\nincluding its exact additions");
    assert.equal(snapshot.queue[0].attachmentDetails[2].replies[1].message, "One more detail 🧩");
    assert.equal(snapshot.queue[1].attachmentDetails[1].data, undefined, "restoration references the durable image rather than duplicating its base64 payload");
    assert.deepEqual(f.record.queue, accepted, "queue storage retains payload, options, context and ordering unchanged");
    assert.equal(f.record.inFlight.messageId, "in-flight");
    assert.equal(f.record.inFlight.status, "unknown");
    assert.equal(f.calls.length, 1, "reattachment must never replay unfinished or queued work automatically");
    assert.equal(fs.readFileSync(f.record.queue[1].attachments[0].path, "utf8"), "original durable attachment\n");
    assert.equal(fs.readFileSync(f.record.queue[1].attachments[1].path, "utf8"), "saved image fixture");
  });

  test(`${mode}: explicit resume_queued after review runs only remembered unsent messages in saved order`, async (t) => {
    const f = fixture(t), accepted = await f.start(mode);
    fs.unlinkSync(f.source);
    await f.restartAndReload();
    await f.request({ type: "chat.recover", action: "resume_queued" });
    await until(() => f.calls.length === 2, "explicit queue resume must dispatch the first remembered job");
    for (let index = 0; index < accepted.length; index++) {
      await until(() => f.calls.length === index + 2);
      const dispatched = f.calls[index + 1], expected = accepted[index];
      assert.ok(dispatched.job.text.endsWith(expected.text), "managed context may prefix the saved body but cannot replace it");
      assert.deepEqual(dispatched.job.attachments, expected.attachments);
      assert.deepEqual(dispatched.job.context, expected.context);
      assert.equal(dispatched.options.permissionMode, "acceptEdits");
      assert.equal(dispatched.options.effort, "high");
      dispatched.chat.finish();
    }
    await until(() => !f.record.inFlight && f.record.queue.length === 0);
    assert.equal(f.calls.length, 4, "only one original dispatch and three unsent jobs may execute");
    assert.equal(f.calls.filter(call => call.job.text.endsWith("uncertain in-flight instruction")).length, 1, "the uncertain original instruction must not be replayed");
    assert.ok(!f.record.recoveryRequired);
  });
}
