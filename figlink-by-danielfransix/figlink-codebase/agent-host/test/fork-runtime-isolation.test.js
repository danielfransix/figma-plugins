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
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, label || "Expected lifecycle transition");
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-fork-runtime-"));
  const folder = path.join(root, "work"); fs.mkdirSync(folder);
  const dataDir = path.join(root, "data"), store = createStore({ dataDir });
  const instances = [], calls = [], gates = [], messages = [];
  let sequence = 0;
  class Chat extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.emitsEvidence = true;
      this.persistentRuntime = true; this.runtimeAlive = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      this.nativeSessionId = options.sessionId || `session-${instances.length}`;
      this.closeCount = 0; this.abortCount = 0; instances.push(this);
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push({ chat: this, job, options: { ...this.options } });
      this.publish({ type: "init", sessionId: this.nativeSessionId });
      this.emit("session", { sessionId: this.nativeSessionId });
      return new Promise(resolve => { this.resolve = resolve; });
    }
    finish() { this.publish({ type: "done", isError: false }); this.resolve?.(); }
    abort() { this.abortCount++; this.finish(); return Promise.resolve(); }
    close() { this.closeCount++; this.runtimeAlive = false; this.resolve?.(); }
    updateOptions(options) { Object.assign(this.options, options); }
  }
  function createExecutionGate() {
    const gate = {
      url: `ws://127.0.0.1:1/fork-gate-${gates.length}`,
      mcpUrl: `http://127.0.0.1:1/fork-gate-${gates.length}`,
      activeCount: 0, pauseCount: 0, closeCount: 0,
      pause() { this.pauseCount++; return Promise.resolve(); },
      resume() {},
      close() { this.closeCount++; return Promise.resolve(); },
    };
    gates.push(gate); return Promise.resolve(gate);
  }
  const adapter = { usesExecutionGate: true, createChat: options => new Chat(options) };
  const service = createConversationService({ store, dataDir, createExecutionGate, getAdapter: () => adapter });
  async function request(message) {
    const reqId = `request-${++sequence}`;
    await service.handle({ chatId: "source", ...message, reqId }, message => messages.push(message));
    return messages.find(message => message.reqId === reqId);
  }
  async function sendTurn(chatId, text) {
    const count = calls.length;
    const reply = await request({ type: "chat.send", chatId, text, messageId: `message-${sequence}` });
    assert.equal(reply.type, "chat.accepted", reply.message);
    await until(() => calls.length > count, "Provider dispatch");
    return calls.at(-1).chat;
  }
  t.after(async () => {
    service.close(); await new Promise(resolve => setImmediate(resolve)); store.close();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("figlink-fork-runtime-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { folder, store, calls, instances, gates, messages, request, sendTurn };
}

for (const agent of ["codex", "claude"]) test(`forking a busy ${agent} source isolates its live descendants, session and execution gate`, async t => {
  const f = fixture(t);
  const started = await f.request({ type: "chat.start", folder: f.folder, agent, mode: "managed", model: "model-a" });
  const sourceId = started.conversationId;
  const source = await f.sendTurn("source", "Work with a child");
  source.publish({ type: "subagent", agentId: "worker", name: "Researcher", status: "running" });
  source.publish({ type: "tool_use", agentId: "worker", toolUseId: "child-tool", name: "Read", input: {} });
  f.gates[0].activeCount = 1;
  source.publish({ type: "text", id: "anchor", text: "A completed public progress reply" });
  const sourceSnapshot = await f.request({ type: "chat.snapshot" });
  const anchor = sourceSnapshot.history.find(row => row.kind === "assistant" && row.text === "A completed public progress reply");
  assert.ok(anchor?.anchorId, "The fork uses an authoritative reply anchor");
  assert.equal(sourceSnapshot.state, "busy");
  const before = f.store.get(sourceId);
  const sourceEvents = f.store.events(sourceId);
  const forked = await f.request({ type: "chat.fork", anchorId: anchor.anchorId, operationId: `fork-${agent}-busy` });
  assert.equal(forked.type, "chat.forked", forked.message);
  const branch = f.store.get(forked.conversationId);
  assert.notEqual(branch.id, sourceId);
  assert.equal(branch.sessionId, null);
  assert.ok(branch.bindings.every(binding => !binding.nativeSessionId));
  assert.ok(!branch.inFlight);
  assert.deepEqual(branch.queue, []);
  assert.deepEqual(f.store.get(sourceId), before, "fork creation does not mutate the source record");
  assert.deepEqual(f.store.events(sourceId), sourceEvents, "fork creation does not append source lifecycle events");
  assert.equal(f.instances.length, 1, "forking saved history does not construct another provider");
  assert.equal(f.calls.length, 1, "forking does not execute or replay provider work");
  assert.equal(f.gates.length, 1);
  assert.equal(source.abortCount, 0);
  assert.equal(source.closeCount, 0);
  assert.equal(f.gates[0].pauseCount, 0);
  assert.equal(f.gates[0].closeCount, 0);

  await f.request({ type: "chat.attach", chatId: "branch", conversationId: branch.id });
  assert.equal(f.instances.length, 1, "attaching the fork still defers provider construction until send");
  const branchChat = await f.sendTurn("branch", "Continue independently");
  assert.notEqual(branchChat, source);
  assert.notEqual(branchChat.nativeSessionId, source.nativeSessionId);
  assert.ok(!f.calls[1].options.sessionId, "the branch does not resume its source provider session");
  assert.notEqual(f.calls[1].options.env.FIGLINK_URL, f.calls[0].options.env.FIGLINK_URL);
  assert.notEqual(f.calls[1].options.mcpUrl, f.calls[0].options.mcpUrl);
  assert.equal(f.gates[0].pauseCount, 0);
  assert.equal(f.gates[0].closeCount, 0);

  f.gates[0].activeCount = 0;
  source.publish({ type: "tool_result", agentId: "worker", toolUseId: "child-tool", content: "Source child finished", isError: false });
  source.publish({ type: "subagent", agentId: "worker", status: "completed", report: "Source research complete" });
  source.finish();
  await until(() => !f.store.get(sourceId).inFlight, "Source completion after fork");
  const completed = await f.request({ type: "chat.snapshot", chatId: "source" });
  assert.equal(completed.state, "idle");
  assert.ok(completed.history.some(row => row.kind === "subagent" && row.status === "completed"));
  assert.ok(f.messages.some(message => message.chatId === "source" && message.event?.report === "Source research complete"), "the source subscription remains attached");
  assert.ok(f.store.get(branch.id).inFlight, "source completion does not settle the independent branch");
  branchChat.finish();
  await until(() => !f.store.get(branch.id).inFlight, "Branch completion");
});
