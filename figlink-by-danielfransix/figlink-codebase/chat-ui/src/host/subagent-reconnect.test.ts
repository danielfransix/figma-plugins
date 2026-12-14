import test from "node:test";
import assert from "node:assert/strict";
import { HostClient, type WebSocketCtor } from "./client.ts";
import { createChatStore, type ChatMessage } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";
import { agentMessages, agentPath } from "./subagent-navigation.ts";
import type { HistoryItem } from "./protocol.ts";

async function setup() {
  FakeWebSocket.reset();
  class Socket extends FakeWebSocket {
    constructor(url: string) { super(url); this.autoReply = standardHost("good"); }
  }
  const store = createChatStore({
    bridge: fakeBridge(), storageTimeoutMs: 20,
    createClient: () => new HostClient({ WebSocketCtor: Socket as unknown as WebSocketCtor, autoReconnect: false }),
  });
  await store.actions.start();
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/project");
  await store.actions.connect();
  await store.actions.startChat();
  const ws = FakeWebSocket.last();
  const chatId = store.getState().activeChat!.chatId;
  const conversationId = "saved-subagents";
  const snapshot = (history: HistoryItem[], revision: number) => ws.receive({
    type: "chat.snapshot", chatId, conversationId, mode: "managed", agent: "codex",
    sessionId: "parent-session", revision, state: "idle", queue: [], history,
  });
  snapshot([], 1);
  return {
    store, ws, chatId, conversationId, snapshot,
    push: (event: unknown) => ws.receive({ type: "chat.event", chatId, conversationId, event }),
    messages: () => store.getState().activeChat!.messages,
  };
}

test("parent completion leaves children running and accepts their later completion while idle", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.ws.receive({ type: "chat.state", chatId: f.chatId, conversationId: f.conversationId, state: "busy", queued: 0 });
  f.push({ type: "subagent", agentId: "worker", name: "Screenshot worker", task: "Capture pricing", status: "running" });
  f.push({ type: "done", sessionId: "parent-session", isError: false });
  f.ws.receive({ type: "chat.state", chatId: f.chatId, conversationId: f.conversationId, state: "idle", queued: 0 });
  assert.equal(f.store.getState().activeChat!.state, "idle");
  assert.equal(agentPath(f.messages(), "worker")[0].status, "running");
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, true);

  f.push({ type: "text", agentId: "worker", id: "worker-reply", text: "Captured the pricing page" });
  f.push({ type: "subagent", agentId: "worker", name: undefined, task: undefined, status: "completed", report: "Screenshot saved" });
  const worker = agentPath(f.messages(), "worker")[0];
  assert.equal(worker.name, "Screenshot worker");
  assert.equal(worker.task, "Capture pricing");
  assert.equal(worker.status, "completed");
  assert.equal(worker.report, "Screenshot saved");
  assert.equal(agentMessages(f.messages()).some(message => message.kind === "assistant"), false);
  assert.equal(agentMessages(f.messages(), "worker").length, 1);
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, false);
  assert.equal(f.ws.sentOfType("chat.send").length, 0);
});

test("reconnect snapshot restores running ancestry and partial lifecycle updates keep names and reports", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  const history: HistoryItem[] = [
    { kind: "subagent", agentId: "lead", name: "Research lead", task: "Review sources", status: "running" },
    { kind: "subagent", agentId: "capture", parentAgentId: "lead", name: "Capture worker", task: "Capture source", status: "running", report: "Source opened" },
    { kind: "assistant", id: "capture-reply", agentId: "capture", parentAgentId: "lead", text: "Capturing now" },
  ];
  f.snapshot(history, 2);
  assert.deepEqual(agentPath(f.messages(), "capture").map(agent => agent.name), ["Research lead", "Capture worker"]);
  assert.deepEqual(agentMessages(f.messages()).filter(message => message.kind === "subagent").map(agent => agent.agentId), ["lead"]);
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, true);
  f.push({ type: "subagent", agentId: "capture", status: "completed" });
  const capture = agentPath(f.messages(), "capture")[1];
  assert.equal(capture.parentAgentId, "lead");
  assert.equal(capture.name, "Capture worker");
  assert.equal(capture.report, "Source opened");
  assert.equal(capture.status, "completed");
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, true, "lead remains active");
  f.push({ type: "subagent", agentId: "lead", status: "completed" });
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, false);
});

test("authoritative restart snapshot replaces stale running children with unknown outcomes without replay", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.push({ type: "subagent", agentId: "stale", name: "Old worker", status: "running" });
  f.snapshot([
    { kind: "subagent", agentId: "saved", name: "Saved worker", task: "Capture source", status: "unknown", report: "Runtime ended before completion was confirmed" },
  ], 3);
  assert.equal(agentPath(f.messages(), "stale").length, 0);
  const saved = agentPath(f.messages(), "saved")[0];
  assert.equal(saved.status, "unknown");
  assert.equal(saved.report, "Runtime ended before completion was confirmed");
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, false);
  assert.equal(f.ws.sentOfType("chat.send").length, 0);
  assert.equal(f.ws.sentOfType("chat.steer").length, 0);
});

test("repeated child lifecycle events update a single navigation row", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  const event = { type: "subagent", agentId: "worker", name: "Reviewer", task: "Review capture", status: "running" };
  f.push(event); f.push(event);
  f.push({ ...event, status: "completed", report: "Reviewed" });
  assert.equal(f.messages().filter(message => message.kind === "subagent" && message.agentId === "worker").length, 1);
  assert.equal(agentPath(f.messages(), "worker")[0].report, "Reviewed");
});

test("child completion cannot clear a busy parent's activity", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.ws.receive({ type: "chat.state", chatId: f.chatId, conversationId: f.conversationId, state: "busy", queued: 0 });
  f.push({ type: "subagent", agentId: "worker", status: "running" });
  f.push({ type: "subagent", agentId: "worker", status: "completed" });
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, true);
  f.ws.receive({ type: "chat.state", chatId: f.chatId, conversationId: f.conversationId, state: "idle", queued: 0 });
  assert.equal(f.store.getState().chatActivity[f.conversationId]?.running, false);
});

test("orphaned ancestry remains reachable and latest duplicate metadata wins", () => {
  const messages: ChatMessage[] = [
    { id: "old", kind: "subagent", agentId: "orphan", parentAgentId: "missing", name: "Old name", status: "running" },
    { id: "new", kind: "subagent", agentId: "orphan", parentAgentId: "missing", name: "Restored worker", status: "unknown" },
    { id: "self", kind: "subagent", agentId: "self", parentAgentId: "self", name: "Self parent", status: "unknown" },
    { id: "reply", kind: "assistant", agentId: "orphan", text: "Public child result" },
  ];
  const roots = agentMessages(messages);
  assert.deepEqual(roots.map(message => message.id), ["new", "self"]);
  assert.equal(agentPath(messages, "orphan")[0].name, "Restored worker");
  assert.equal(agentPath(messages, "self").length, 1);
  assert.deepEqual(agentMessages(messages, "orphan").map(message => message.id), ["reply"]);
});
