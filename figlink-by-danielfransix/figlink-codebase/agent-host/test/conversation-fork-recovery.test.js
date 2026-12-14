"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");
const { persistAttachments } = require("../lib/conversation-artifacts");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-fork-recovery-"));
  const dataDir = path.join(directory, "data"), folder = path.join(directory, "work");
  fs.mkdirSync(folder);
  let store, service, requestSequence = 0, providerConstructions = 0;
  function boot() {
    store = createStore({ dataDir });
    service = createConversationService({ store, dataDir, getAdapter: () => ({
      createChat() { providerConstructions++; throw new Error("Fork recovery must never start a provider"); },
    }) });
  }
  boot();
  t.after(() => {
    service.close(); store.close();
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith("figlink-fork-recovery-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  async function request(message) {
    const inbox = [], reqId = "request-" + ++requestSequence;
    await service.handle({ ...message, reqId }, reply => inbox.push(reply));
    return inbox.find(reply => reply.reqId === reqId);
  }
  function seed({ running = true } = {}) {
    let source = store.createConversation({ mode: "managed", folder, agent: "claude", model: "sonnet" });
    const bindingId = source.activeBindingId;
    const original = path.join(directory, "source-notes.txt"); fs.writeFileSync(original, "Preserve this research");
    const attachments = persistAttachments([{ kind: "file", path: original, name: "source-notes.txt" }], { dataDir });
    const add = (type, payload) => store.append(source.id, type, payload, { bindingId });
    add("user.message", { messageId: "first", text: "Research the layout", attachments, context: { page: "Research" } });
    add("agent.evidence", { type: "subagent", agentId: "runtime:researcher", name: "Researcher", status: running ? "running" : "unknown", task: "Find useful references", report: "Saved screenshots in the research folder" });
    add("agent.evidence", { type: "text", id: "child-public", agentId: "runtime:researcher", text: "Two reference captures are saved" });
    add("agent.evidence", { type: "tool_use", toolUseId: "capture", agentId: "runtime:researcher", name: "capture", input: { route: "/contact" } });
    add("agent.evidence", { type: "tool_result", toolUseId: "capture", agentId: "runtime:researcher", isError: false, content: "Captured contact page" });
    const sequence = add("agent.evidence", { type: "text", id: "root-summary", anchorId: "anchor-research-summary", completed: true, text: "References are ready for review" });
    // These later effects must remain exclusive to the original conversation.
    add("user.message", { messageId: "later", text: "Later instruction", attachments: [] });
    source = store.get(source.id);
    source.recoveryRequired = true; source.recoveryMessage = "The provider crashed; do not replay uncertain work";
    source.inFlight = { messageId: "later", status: "unknown", bindingId, text: "Later instruction", attachments: [] };
    source.queue = [{ messageId: "unsent", text: "Queued mutation", attachments: [], bindingId, options: {}, status: "queued" }];
    source.activeSubagents = { "runtime:researcher": { agentId: "runtime:researcher", name: "Researcher", status: running ? "running" : "unknown", report: "Saved screenshots in the research folder" } };
    store.save(source);
    return { sourceId: source.id, anchorId: "anchor-research-summary", sequence, attachments, original };
  }
  return { seed, request, dataDir, folder,
    get store() { return store; },
    get providerConstructions() { return providerConstructions; },
    restart() { service.close(); store.close(); boot(); },
  };
}

test("forking a crashed conversation preserves child work without copying live ownership or replaying work", async t => {
  const f = fixture(t), source = f.seed();
  const reply = await f.request({ type: "chat.fork", conversationId: source.sourceId, anchorId: source.anchorId, operationId: "fork-crashed" });
  assert.equal(reply.type, "chat.forked", reply.message);
  assert.notEqual(reply.conversationId, source.sourceId);
  const fork = f.store.get(reply.conversationId);
  assert.equal(fork.mode, "managed");
  assert.equal(fork.sessionId, null);
  assert.ok(fork.bindings.every(binding => !binding.nativeSessionId));
  assert.equal(fork.inFlight ?? null, null);
  assert.equal(fork.queue.length, 0);
  assert.ok(!Object.values(fork.activeSubagents || {}).some(agent => agent.status === "running"));
  const snapshot = await f.request({ type: "chat.attach", chatId: "fork-view", conversationId: fork.id });
  assert.ok(snapshot.history.some(row => row.kind === "assistant" && row.text === "Two reference captures are saved"));
  assert.ok(snapshot.history.some(row => row.kind === "tool" && row.result === "Captured contact page"));
  const child = snapshot.history.find(row => row.kind === "subagent");
  assert.ok(child); assert.equal(child.status, "unknown");
  assert.match(child.report, /Saved screenshots/);
  assert.ok(!snapshot.history.some(row => row.text === "Later instruction"));
  assert.equal(f.providerConstructions, 0);
  assert.equal(f.store.get(source.sourceId).inFlight.status, "unknown");
  assert.equal(f.store.get(source.sourceId).queue[0].messageId, "unsent");
});

test("fork attachments and provenance survive reopening independently of original files", async t => {
  const f = fixture(t), source = f.seed({ running: false });
  const reply = await f.request({ type: "chat.fork", conversationId: source.sourceId, anchorId: source.anchorId, operationId: "fork-durable" });
  assert.equal(reply.type, "chat.forked", reply.message);
  fs.unlinkSync(source.original);
  f.restart();
  const fork = f.store.get(reply.conversationId);
  assert.equal(fork.forkOf.conversationId, source.sourceId);
  assert.equal(fork.forkOf.anchorId, source.anchorId);
  assert.equal(fork.forkOf.sequence, source.sequence);
  assert.ok(Number.isFinite(Date.parse(fork.forkOf.timestamp)));
  const snapshot = await f.request({ type: "chat.attach", chatId: "reopened-fork", conversationId: fork.id });
  const user = snapshot.history.find(row => row.kind === "user" && row.text === "Research the layout");
  assert.equal(user.attachments.length, 1);
  assert.equal(user.attachments[0].artifactId, source.attachments[0].artifactId);
  assert.equal(fs.readFileSync(user.attachments[0].path, "utf8"), "Preserve this research");
  assert.equal(f.providerConstructions, 0);
});

test("fork receipts return one destination after retry and reject a conflicting operation", async t => {
  const f = fixture(t), source = f.seed({ running: false });
  const command = { type: "chat.fork", conversationId: source.sourceId, anchorId: source.anchorId, operationId: "fork-once" };
  const first = await f.request(command);
  assert.equal(first.type, "chat.forked", first.message);
  const count = f.store.list().length;
  const replay = await f.request(command);
  assert.equal(replay.type, "chat.forked", replay.message);
  assert.equal(replay.conversationId, first.conversationId);
  assert.equal(f.store.list().length, count);
  const other = f.seed({ running: false });
  const changed = await f.request({ ...command, conversationId: other.sourceId });
  assert.equal(changed.code, "ID_CONFLICT");
  f.restart();
  const reopenedReplay = await f.request(command);
  assert.equal(reopenedReplay.type, "chat.forked", reopenedReplay.message);
  assert.equal(reopenedReplay.conversationId, first.conversationId);
  assert.equal(f.providerConstructions, 0);
});
