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
async function until(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "expected durable parent completion");
    await tick();
  }
}

function fixture(t, agent) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-child-restart-"));
  const folder = path.join(root, "work"); fs.mkdirSync(folder);
  const calls = [], instances = [];
  let service, store, conversationId, sequence = 0;
  class Chat extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.emitsEvidence = true;
      this.persistentRuntime = true; this.runtimeAlive = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      this.closeCount = 0; instances.push(this);
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push(job);
      return new Promise(resolve => {
        this.resolve = resolve;
        this.publish({ type: "init", sessionId: "native-session" });
      });
    }
    finish() { this.publish({ type: "done", isError: false, sessionId: "native-session" }); this.resolve?.(); }
    close() { this.closeCount++; this.runtimeAlive = false; this.resolve?.(); }
    abort() { this.close(); return Promise.resolve(); }
    updateOptions(options) { Object.assign(this.options, options); }
  }
  function boot(dataDir) {
    store = createStore({ dataDir });
    service = createConversationService({ store, dataDir, getAdapter: () => ({ createChat: options => new Chat(options) }) });
  }
  boot(path.join(root, "original"));
  let messages = [];
  let sender = message => messages.push(message);
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: "view", ...message, reqId }, sender);
    const reply = messages.find(value => value.reqId === reqId);
    assert.notEqual(reply?.type, "error", reply?.message);
    assert.notEqual(reply?.type, "chat.error", reply?.message);
    return reply;
  }
  t.after(async () => {
    service.close(); await tick(); store.close();
    const target = path.resolve(root);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
    assert.ok(path.basename(target).startsWith("figlink-child-restart-"));
    fs.rmSync(target, { recursive: true, force: true });
  });
  return {
    calls, instances, request,
    async start(mode) {
      const started = await request({ type: "chat.start", folder, agent, model: "fixture", mode });
      conversationId = started.conversationId;
      await request({ type: "chat.send", text: "Launch workers", messageId: "launch" });
      await until(() => instances.length === 1 && calls.length === 1);
      const chat = instances[0];
      chat.publish({ type: "subagent", agentId: "worker-live", name: "Researcher", task: "Find references", status: "running" });
      chat.publish({ type: "subagent", agentId: "worker-done", name: "Reviewer", status: "completed", report: "Review finished" });
      chat.finish();
      await until(() => !store.get(conversationId).inFlight);
      return chat;
    },
    async reconnect() {
      service.detach(sender);
      messages = [];
      sender = message => messages.push(message);
      return request({ type: "chat.attach", conversationId });
    },
    async restartFromLastDurableState() {
      // A consistent export captures the crash boundary before graceful shutdown
      // can append terminal status. Only this isolated fixture database is used.
      const restored = path.join(root, "restored"); fs.mkdirSync(restored);
      store.exportTo(path.join(restored, "conversations.sqlite"));
      service.close(); await tick(); store.close();
      boot(restored);
      messages = [];
      sender = message => messages.push(message);
      return request({ type: "chat.attach", conversationId });
    },
  };
}

for (const agent of ["codex", "claude"]) {
  test(`${agent}: reconnect preserves idle runtime child activity without starting another provider`, async t => {
    const f = fixture(t, agent), chat = await f.start("managed");
    const snapshot = await f.reconnect();
    assert.equal(snapshot.type, "chat.snapshot");
    assert.equal(snapshot.state, "idle");
    const child = snapshot.history.find(row => row.kind === "subagent" && row.name === "Researcher");
    assert.equal(child.status, "running");
    assert.equal(child.task, "Find references");
    assert.equal(chat.closeCount, 0, "detaching a plugin view must not terminate descendants");
    assert.equal(f.instances.length, 1);
    assert.equal(f.calls.length, 1);
    chat.publish({ type: "subagent", agentId: "worker-live", status: "completed", report: "Sources collected" });
    const next = await f.reconnect();
    assert.equal(next.history.find(row => row.kind === "subagent" && row.name === "Researcher").report, "Sources collected");
    assert.equal(f.calls.length, 1, "status recovery must not send or replay work");
  });

  test(`${agent}: crash restore changes saved running child to unknown and never relaunches it`, async t => {
    const f = fixture(t, agent); await f.start("native");
    const snapshot = await f.restartFromLastDurableState();
    assert.equal(snapshot.type, "chat.snapshot");
    const rows = snapshot.history.filter(row => row.kind === "subagent");
    const live = rows.find(row => row.name === "Researcher");
    assert.equal(live.status, "unknown");
    assert.match(live.report, /before.*completion|unknown|unconfirmed|runtime/i);
    const completed = rows.find(row => row.name === "Reviewer");
    assert.equal(completed.status, "completed");
    assert.equal(completed.report, "Review finished");
    await tick();
    assert.equal(f.instances.length, 1, "reattaching saved history must not recreate the provider");
    assert.equal(f.calls.length, 1, "uncertain children must never be replayed automatically");
    const again = await f.reconnect();
    assert.equal(again.history.find(row => row.kind === "subagent" && row.name === "Researcher").status, "unknown");
    assert.equal(f.calls.length, 1);
  });
}
