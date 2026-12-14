"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");
const { subagentSummaryRows } = require("../lib/subagent-summaries");

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "expected completed parent turn");
    await tick();
  }
}

function fixture(t, agent, mode) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-child-summary-"));
  const folder = path.join(root, "work"); fs.mkdirSync(folder);
  let store, service, conversationId, sequence = 0;
  const instances = [], calls = [];
  class Chat extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.emitsEvidence = true;
      this.persistentRuntime = true; this.runtimeAlive = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      instances.push(this);
    }
    publish(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push(job);
      return new Promise(resolve => {
        this.resolve = resolve;
        this.publish({ type: "init", sessionId: "native-fixture" });
      });
    }
    finish() { this.publish({ type: "done", isError: false, sessionId: "native-fixture" }); this.resolve?.(); }
    close() { this.runtimeAlive = false; this.resolve?.(); }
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
    await service.handle({ chatId: "summary-view", ...message, reqId }, sender);
    const response = messages.find(value => value.reqId === reqId);
    assert.ok(response, "request must receive a response");
    assert.notEqual(response.type, "error", response.message);
    assert.notEqual(response.type, "chat.error", response.message);
    return response;
  }
  async function reconnect() {
    service.detach(sender);
    messages = [];
    sender = message => messages.push(message);
    return request({ type: "chat.attach", conversationId });
  }
  t.after(async () => {
    service.close(); await tick(); store.close();
    const target = path.resolve(root);
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
    assert.ok(path.basename(target).startsWith("figlink-child-summary-"));
    fs.rmSync(target, { recursive: true, force: true });
  });
  return {
    calls, instances, reconnect,
    async start() {
      const response = await request({ type: "chat.start", folder, agent, model: "fixture", mode });
      conversationId = response.conversationId;
      await request({ type: "chat.send", text: "Research and review", messageId: "launch" });
      await until(() => calls.length === 1);
      const chat = instances[0];
      chat.publish({ type: "subagent", agentId: "research", name: "Researcher", task: "Collect visual references", status: "running", report: "Six references captured so far." });
      chat.publish({ type: "text", id: "progress", agentId: "research", text: "Collected six live references; inspecting the seventh." });
      chat.publish({ type: "tool_use", toolUseId: "capture", agentId: "research", name: "capture_page", input: { route: "/pricing" } });
      chat.publish({ type: "subagent", agentId: "review", name: "Reviewer", task: "Review references", status: "running" });
      chat.publish({ type: "text", id: "review-result", agentId: "review", text: "Checked screenshots and recorded their sources." });
      chat.publish({ type: "tool_use", toolUseId: "review-tool", agentId: "review", name: "read_manifest", input: { file: "references.json" } });
      chat.publish({ type: "tool_result", toolUseId: "review-tool", agentId: "review", isError: false, content: "Eight references verified" });
      chat.publish({ type: "subagent", agentId: "review", status: "completed", report: "Eight distinct references verified with source URLs." });
      chat.finish();
      await until(() => !store.get(conversationId).inFlight);
      return chat;
    },
    floodParentHistory(chat, count = 4105) {
      // Exceed both journal (4000 events) and display (400 rows) windows.
      // One outer transaction keeps this a cheap deterministic storage fixture.
      store.transaction(() => {
        for (let index = 0; index < count; index++) {
          chat.publish({ type: "text", id: `later-${sequence}-${index}`, text: `Later parent update ${index}` });
        }
      });
    },
    async crashRestore() {
      const restored = path.join(root, "restored"); fs.mkdirSync(restored);
      store.exportTo(path.join(restored, "conversations.sqlite"));
      service.close(); await tick(); store.close();
      boot(restored);
      return reconnect();
    },
  };
}

function child(snapshot, name) {
  const row = snapshot.history.find(item => item.kind === "subagent" && item.name === name);
  assert.ok(row, `${name} must remain available to reopen`);
  return row;
}

function assertRememberedWork(snapshot, expectedStatus) {
  const researcher = child(snapshot, "Researcher");
  assert.equal(researcher.status, expectedStatus);
  assert.equal(researcher.task, "Collect visual references");
  assert.equal(researcher.report, "Six references captured so far.", "runtime loss must preserve the last actual work report");
  assert.ok(snapshot.history.some(row => row.kind === "assistant" && row.agentId === researcher.agentId && row.text.includes("Collected six live references")), "reopening the child retains its latest public progress");
  const pending = snapshot.history.find(row => row.kind === "tool" && row.agentId === researcher.agentId && row.name === "capture_page");
  assert.ok(pending, "reopening the child retains the latest tool activity");
  assert.equal(pending.status, expectedStatus === "running" ? "running" : "unknown");
  const reviewer = child(snapshot, "Reviewer");
  assert.equal(reviewer.status, "completed");
  assert.equal(reviewer.report, "Eight distinct references verified with source URLs.");
  assert.ok(snapshot.history.some(row => row.kind === "assistant" && row.agentId === reviewer.agentId && row.text.includes("Checked screenshots")), "completed child remains readable beyond the transcript window");
  assert.ok(snapshot.history.some(row => row.kind === "tool" && row.agentId === reviewer.agentId && row.result === "Eight references verified" && row.status === "ok"));
}

test("a new live runtime cannot revive unresolved tools saved under an old child", () => {
  const value = {
    subagentSummaries: {
      oldUnknown: { agentId: "old:unknown", status: "unknown", lastTools: [{ toolUseId: "old:tool", name: "capture_page", status: "running" }] },
      oldCompleted: { agentId: "old:completed", status: "completed", lastTools: [{ toolUseId: "old:unfinished", name: "read_manifest", status: "running" }, { toolUseId: "old:finished", name: "verify", status: "ok", result: "Verified" }] },
      current: { agentId: "new:current", status: "running", lastTools: [{ toolUseId: "new:tool", name: "capture_page", status: "running" }] },
    },
  };
  const rows = subagentSummaryRows(value, { runtimeAlive: true });
  assert.equal(rows.find(row => row.agentId === "old:unknown").lastTools[0].status, "unknown", "old unknown children must never regain running spinners because another runtime is alive");
  const completedTools = rows.find(row => row.agentId === "old:completed").lastTools;
  assert.equal(completedTools[0].status, "unknown");
  assert.equal(completedTools[1].status, "ok");
  assert.equal(completedTools[1].result, "Verified");
  assert.equal(rows.find(row => row.agentId === "new:current").lastTools[0].status, "running", "the current live child still shows its actual running tool");
  assert.equal(value.subagentSummaries.oldUnknown.lastTools[0].status, "running", "projection must not rewrite stored source evidence");
});

for (const agent of ["codex", "claude"]) for (const mode of ["native", "managed"]) {
  test(`${agent}/${mode}: remembered child work survives reconnect, history truncation and crash recovery`, async t => {
    const f = fixture(t, agent, mode), chat = await f.start();
    const before = await f.reconnect();
    assert.equal(before.state, "idle");
    assertRememberedWork(before, "running");
    f.floodParentHistory(chat, 405);
    const displayTruncated = await f.reconnect();
    assert.equal(displayTruncated.historyTruncated, true);
    assertRememberedWork(displayTruncated, "running");
    f.floodParentHistory(chat);
    const truncated = await f.reconnect();
    assert.equal(truncated.historyTruncated, true);
    assertRememberedWork(truncated, "running");
    assert.equal(chat.runtimeAlive, true);
    const restored = await f.crashRestore();
    assertRememberedWork(restored, "unknown");
    assert.equal(f.instances.length, 1, "restoration only reads saved work; it never relaunches the provider");
    assert.equal(f.calls.length, 1, "the saved parent or child work is never replayed");
  });
}
