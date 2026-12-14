"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

async function until(predicate, label) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail("Timed out waiting for " + label);
    await new Promise(resolve => setTimeout(resolve, 2));
  }
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-image-handoff-"));
  const dataDir = path.join(root, "data");
  const folder = path.join(root, "workspace"); fs.mkdirSync(folder);
  const store = createStore({ dataDir });
  const calls = [], messages = [];
  let sequence = 0, nativeSequence = 0;
  class Chat extends EventEmitter {
    constructor(engine, options) {
      super(); this.engine = engine; this.options = options;
      this.sessionId = options.sessionId || `native-${engine}-${++nativeSequence}`;
      this.emitsEvidence = true;
      this.contextCapabilities = Object.freeze({ canReadLocalFiles: true });
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    async getContextBudgetCapabilities() {
      // This fixture tests image preservation, not unknown-budget recovery.
      // Give its synthetic model an explicit destination limit and counter.
      return { contextWindowTokens: 200000, maxOutputTokens: 16384, hiddenOverheadTokens: 8192,
        existingInputTokens: 0, existingContextKnown: true, requestMaxBytes: 32 * 1024 * 1024,
        confidence: "reported", source: "image-handoff-fixture" };
    }
    async measureContextRequest(job) {
      const images = (job.attachments || []).filter(item => item.kind === "image");
      const textBytes = Buffer.byteLength(job.text || "");
      return { inputTokens: textBytes + images.length * 4096,
        requestBytes: textBytes + Buffer.byteLength(JSON.stringify(job.attachments || [])) +
          images.reduce((total, item) => total + Math.ceil((item.size || 0) * 4 / 3), 0),
        confidence: "reported", source: "image-handoff-fixture-counter", imageTokensUnknown: false };
    }
    send(job) {
      calls.push({ engine: this.engine, options: { ...this.options }, job, chat: this });
      this.publish({ type: "init", sessionId: this.sessionId });
      this.emit("session", { sessionId: this.sessionId });
      return new Promise(resolve => { this.resolve = resolve; });
    }
    finish() { this.publish({ type: "done", sessionId: this.sessionId, isError: false }); this.resolve?.(); }
    updateOptions(patch) { Object.assign(this.options, patch); }
    close() { this.resolve?.(); }
  }
  const service = createConversationService({ store, dataDir,
    getAdapter: engine => ({ createChat: options => new Chat(engine, options) }) });
  t.after(() => {
    service.close(); store.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-image-handoff-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: "view", ...message, reqId }, value => messages.push(value));
    return messages.find(value => value.reqId === reqId);
  }
  async function send(text, attachments = []) {
    const before = calls.length;
    const reply = await request({ type: "chat.send", text, attachments, messageId: `message-${++sequence}` });
    assert.equal(reply.type, "chat.accepted", reply.message);
    await until(() => calls.length > before || messages.some(value => value.type === "chat.error"), "image dispatch");
    assert.equal(calls.length, before + 1, JSON.stringify(messages.filter(value => value.type === "chat.error")));
    return calls.at(-1);
  }
  async function finish(call, conversationId) {
    call.chat.finish();
    await until(() => !store.get(conversationId).inFlight, "durable completion");
  }
  return { store, folder, request, send, finish, calls };
}

function image(index, large = false) {
  const bytes = large ? Buffer.alloc(13 * 1024 * 1024, index) : Buffer.from(`original image ${index}`);
  return { kind: "image", name: `original-${index}.png`, mime: "image/png", data: bytes.toString("base64") };
}

for (const [firstEngine, receivingEngine] of [["claude", "codex"], ["codex", "claude"]]) {
  test(`${firstEngine} to ${receivingEngine}: large image history stays retrievable while current image is delivered immediately`, async t => {
    const f = fixture(t);
    const started = await f.request({ type: "chat.start", folder: f.folder, mode: "managed", agent: firstEngine, model: "first-model" });
    assert.equal(started.type, "chat.started", started.message);
    const conversationId = started.conversationId;
    const historical = [];
    for (let index = 0; index < 31; index++) {
      const call = await f.send(`Historical image ${index}`, [image(index, index < 2)]);
      historical.push(call.job.attachments[0]);
      await f.finish(call, conversationId);
    }
    const switched = await f.request({ type: "chat.switch", operationId: "handoff", expectedRevision: f.store.get(conversationId).revision, agent: receivingEngine, model: "receiving-model" });
    assert.equal(switched.type, "chat.switch_pending", switched.message);
    assert.equal(f.store.get(conversationId).agent, receivingEngine);
    const current = image(99);
    const handoff = await f.send("Use this new current image and inspect earlier originals as needed", [current]);
    assert.equal(handoff.engine, receivingEngine);
    assert.equal(handoff.job.attachments.length, 1, "historical images must not be eagerly attached");
    const attached = handoff.job.attachments[0];
    assert.equal(attached.name, current.name);
    assert.deepEqual(fs.readFileSync(attached.path), Buffer.from(current.data, "base64"));
    assert.match(handoff.job.text, /Historical image 0/);
    assert.match(handoff.job.text, /Historical image 30/);
    const evidenceFile = handoff.job.text.match(/Absolute local file: ([^\r\n]+)/)?.[1];
    const source = handoff.job.text + (evidenceFile ? fs.readFileSync(evidenceFile, "utf8") : "");
    assert.match(source, /historical-image/);
    for (let index = 0; index < historical.length; index++) {
      const original = historical[index];
      assert.ok(source.includes(original.artifactId), "each original has a discoverable manifest hash");
      assert.ok(source.includes(JSON.stringify(original.path).slice(1, -1)), "each original has a discoverable absolute path");
      assert.deepEqual(fs.readFileSync(original.path), Buffer.from(image(index, index < 2).data, "base64"));
    }
    await f.finish(handoff, conversationId);
    const nativeId = f.store.get(conversationId).sessionId;
    const continuation = await f.send("Continue normally");
    assert.equal(continuation.options.sessionId, nativeId, "ordinary continuation resumes the receiving native session");
    assert.equal(continuation.job.text, "Continue normally", "ordinary continuation does not resend the handoff");
    assert.deepEqual(continuation.job.attachments, []);
    await f.finish(continuation, conversationId);
  });
}
