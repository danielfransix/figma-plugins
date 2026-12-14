import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";

async function setup(mode: "native" | "managed" = "managed") {
  FakeWebSocket.reset();
  const base = standardHost();
  let revision = 1;
  let binding = { agent: "claude", model: "sonnet" };
  let conversationId = "conversation-1";
  let pendingSwitch: any = null;
  let dropAcceptance = false;
  const receipts = new Set<string>();
  const snapshot = (chatId: string) => ({ type: "chat.snapshot", chatId, conversationId, mode, ...binding, revision, sessionId: "session-1", title: "Project", options: { ...binding, effort: "", permissionMode: "manual", transport: "cli" }, state: "idle", queue: [], history: [], pendingSwitch });
  const handler = (msg: any, ws: FakeWebSocket) => {
    const reply = (value: any) => ws.receive({ ...value, reqId: msg.reqId });
    if (msg.type === "chat.start") {
      if (ws.sentOfType("chat.start").length > 1) conversationId = "conversation-2";
      binding = { agent: msg.agent, model: msg.model };
      reply({ ...snapshot(msg.chatId), type: "chat.started" });
    } else if (msg.type === "chat.attach") {
      conversationId = msg.conversationId;
      reply(snapshot(msg.chatId));
    } else if (msg.type === "chat.switch") {
      assert.equal(msg.expectedRevision, revision);
      pendingSwitch = { operationId: msg.operationId, agent: msg.agent, model: msg.model, status: "pending" };
      reply({ ...snapshot(msg.chatId), type: "chat.switch_pending", operationId: msg.operationId });
    } else if (msg.type === "chat.cancel_switch") {
      assert.equal(msg.targetOperationId, pendingSwitch.operationId);
      pendingSwitch = null;
      reply({ ...snapshot(msg.chatId), type: "chat.switch_cancelled", operationId: msg.operationId });
    } else if (msg.type === "chat.send") {
      receipts.add(msg.messageId);
      if (!dropAcceptance) reply({ ...snapshot(msg.chatId), type: "chat.accepted", messageId: msg.messageId });
    } else base(msg, ws);
  };
  const store = createChatStore({ bridge: fakeBridge(), storageTimeoutMs: 20, createClient: () => {
    const client = new HostClient({ WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor, requestTimeoutMs: 25, autoReconnect: false });
    const connect = client.connect.bind(client);
    client.connect = (...args) => { const result = connect(...args); FakeWebSocket.last().autoReply = handler; return result; };
    return client;
  } });
  await store.actions.start();
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/project");
  store.actions.setSetting("mode", mode);
  assert.equal(await store.actions.connect(), true);
  assert.equal(await store.actions.startChat({ mode }), true);
  return { store, ws: FakeWebSocket.last(), receipts, snapshot, setDrop: (value: boolean) => { dropAcceptance = value; } };
}

test("managed switch keeps active binding and timeline until authoritative commit; cancel unlocks send", async () => {
  const { store, ws, snapshot } = await setup();
  const chatId = store.getState().activeChat!.chatId;
  ws.receive({ type: "chat.event", chatId, event: { type: "text", id: "one", text: "Keep timeline" } });
  assert.equal(await store.actions.requestModelChange("codex", "gpt"), true);
  assert.equal(store.getState().activeChat!.agent, "claude");
  assert.equal(store.getState().activeChat!.messages[0].kind, "assistant");
  assert.equal(store.getState().activeChat!.pendingSwitch!.model, "gpt");
  assert.equal(await store.actions.send("held draft"), false);
  assert.equal(ws.sentOfType("chat.send").length, 0);
  assert.equal(await store.actions.cancelSwitch(), true);
  assert.equal(store.getState().activeChat!.pendingSwitch, null);
  assert.equal(await store.actions.requestModelChange("codex", "gpt"), true);
  ws.receive({ ...snapshot(chatId), type: "chat.switched", operationId: "committed", agent: "codex", model: "gpt", revision: 2 });
  assert.equal(store.getState().activeChat!.agent, "codex");
  assert.equal(store.getState().activeChat!.model, "gpt");
  assert.equal(store.getState().activeChat!.chatId, chatId);
  assert.equal(ws.sentOfType("chat.start").length, 1);
  store.actions.disconnect();
});

test("native model change creates new conversation and leaves the original running rather than closing it", async () => {
  const { store, ws } = await setup("native");
  const original = store.getState().activeChat!;
  assert.equal(await store.actions.requestModelChange("codex", "gpt"), true);
  assert.notEqual(store.getState().activeChat!.chatId, original.chatId);
  assert.equal(store.getState().activeChat!.mode, "native");
  assert.equal(ws.sentOfType("chat.switch").length, 0);
  assert.equal(ws.sentOfType("chat.configure").length, 0);
  assert.equal(ws.sentOfType("chat.close").length, 0);
  assert.equal(ws.sentOfType("chat.detach").length, 0);
  store.actions.disconnect();
});

test("native busy model change keeps original route and does not create chat", async () => {
  const { store, ws } = await setup("native");
  const original = store.getState().activeChat!;
  ws.receive({ type: "chat.state", chatId: original.chatId, state: "busy", queued: 0 });
  assert.equal(await store.actions.requestModelChange("codex", "gpt"), false);
  assert.equal(store.getState().activeChat!.chatId, original.chatId);
  assert.equal(ws.sentOfType("chat.start").length, 1);
  store.actions.disconnect();
});

test("unacknowledged send keeps attachments and retries same receipt across history aliases", async () => {
  const { store, ws, receipts, setDrop } = await setup();
  store.actions.addQuote("user", "Keep me");
  const draft = store.getState().draftAttachments[0];
  const firstConversation = store.getState().activeChat!.conversationId!;
  setDrop(true);
  assert.equal(await store.actions.send("retry me"), false);
  const first = ws.sentOfType("chat.send")[0];
  assert.equal(store.getState().draftAttachments[0].id, draft.id);
  assert.equal(store.getState().activeChat!.messages.length, 0);
  assert.equal(await store.actions.startChat({ conversationId: "conversation-other" }), true);
  assert.equal(store.getState().draftAttachments.length, 0);
  assert.equal(await store.actions.startChat({ conversationId: firstConversation }), true);
  assert.equal(store.getState().draftAttachments[0].id, draft.id);
  setDrop(false);
  assert.equal(await store.actions.send("retry me"), true);
  const second = ws.sentOfType("chat.send")[1];
  assert.equal(second.messageId, first.messageId);
  assert.notEqual(second.chatId, first.chatId);
  assert.deepEqual(second.context, first.context);
  assert.deepEqual(second.attachments, first.attachments);
  assert.equal(receipts.size, 1);
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("reattach snapshot restores pending prompts and stable streaming rows", async () => {
  const { store, ws, snapshot } = await setup();
  const chatId = store.getState().activeChat!.chatId;
  ws.receive({ ...snapshot(chatId), state: "busy", history: [{ kind: "assistant", id: "a:turn-1", text: "Partial" }], permissions: [{ requestId: "approval", tool: "Write", input: {} }], questions: [{ requestId: "question", questions: [{ question: "Choose", options: [] }] }] });
  ws.receive({ type: "chat.event", chatId, event: { type: "text", id: "turn-1", text: "Partial complete" } });
  assert.equal(store.getState().activeChat!.messages.length, 1);
  assert.equal((store.getState().activeChat!.messages[0] as any).text, "Partial complete");
  assert.equal(store.getState().permissionRequests[0].requestId, "approval");
  assert.equal(store.getState().questionRequests[0].requestId, "question");
  store.actions.disconnect();
});


test("durable acknowledgment precedes draft removal and dispatch promotion is exactly once", async () => {
  const { store, ws } = await setup();
  store.actions.addQuote("user", "Evidence");
  const original = ws.autoReply!;
  let send: any;
  ws.autoReply = (msg, socket) => { if (msg.type === "chat.send") send = msg; else original(msg, socket); };
  const result = store.actions.send("Wait for durability");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.getState().draftAttachments.length, 1);
  assert.equal(store.getState().activeChat!.messages.length, 0);
  ws.receive({ type: "chat.user_message", chatId: send.chatId, messageId: send.messageId, text: send.text });
  ws.receive({ type: "chat.accepted", chatId: send.chatId, messageId: send.messageId, reqId: send.reqId });
  assert.equal(await result, true);
  ws.receive({ type: "chat.user_message", chatId: send.chatId, messageId: send.messageId, text: send.text });
  assert.equal(store.getState().activeChat!.messages.length, 1);
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("coded host rejection retains draft and allows a fresh corrected receipt", async () => {
  const { store, ws } = await setup();
  store.actions.addQuote("user", "Retain");
  const original = ws.autoReply!;
  ws.autoReply = (msg, socket) => { if (msg.type === "chat.send") socket.receive({ type: "error", reqId: msg.reqId, code: "QUEUE_FULL", message: "Queue full" }); else original(msg, socket); };
  assert.equal(await store.actions.send("try"), false);
  assert.equal(store.getState().draftAttachments.length, 1);
  const rejectedId = ws.sentOfType("chat.send")[0].messageId;
  ws.autoReply = original;
  assert.equal(await store.actions.send("try"), true);
  assert.notEqual(ws.sentOfType("chat.send")[1].messageId, rejectedId);
  store.actions.disconnect();
});

test("older binding snapshots cannot undo a newer committed model", async () => {
  const { store, ws, snapshot } = await setup();
  const chatId = store.getState().activeChat!.chatId;
  ws.receive({ ...snapshot(chatId), revision: 4, agent: "codex", model: "new-model" });
  ws.receive({ ...snapshot(chatId), revision: 2, agent: "claude", model: "stale-model" });
  assert.equal(store.getState().activeChat!.model, "new-model");
  assert.equal(store.getState().activeChat!.revision, 4);
  store.actions.disconnect();
});

test("restart recovery preserves draft and new chat escapes an uncertain pending switch", async () => {
  const { store, ws, snapshot } = await setup();
  store.actions.addQuote("user", "Review first");
  const chatId = store.getState().activeChat!.chatId;
  ws.receive({ ...snapshot(chatId), state: "unknown", recoveryRequired: true, recoveryMessage: "Review the last action", pendingSwitch: { operationId: "uncertain", agent: "codex", model: "gpt", status: "pending" } });
  assert.equal(await store.actions.send("Do not replay"), false);
  assert.equal(ws.sentOfType("chat.send").length, 0);
  assert.equal(await store.actions.newChat(), true);
  assert.equal(store.getState().draftAttachments.length, 1);
  assert.equal(ws.sentOfType("chat.close").length, 0);
  assert.notEqual(store.getState().activeChat!.chatId, chatId);
  store.actions.disconnect();
});

test("each conversation keeps its own image attachments when switching back and forth", async () => {
  const { store } = await setup();
  const image = (name: string) => ({ name, type: "image/png", size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) as unknown as File;
  assert.equal(await store.actions.startChat(), true);
  const a = store.getState().activeChat!.conversationId!;
  await store.actions.attachPastedFile(image("a.png"));
  const aDraft = store.getState().draftAttachments[0];
  assert.equal(await store.actions.startChat({ conversationId: "conversation-b" }), true);
  assert.equal(store.getState().draftAttachments.length, 0, "B starts empty");
  await store.actions.attachPastedFile(image("b.png"));
  const bDraft = store.getState().draftAttachments[0];
  assert.equal(await store.actions.startChat({ conversationId: a }), true);
  assert.deepEqual(store.getState().draftAttachments.map((d) => d.id), [aDraft.id]);
  assert.equal(await store.actions.startChat({ conversationId: "conversation-b" }), true);
  assert.deepEqual(store.getState().draftAttachments.map((d) => d.id), [bDraft.id]);
  store.actions.disconnect();
});

test("a brand-new chat inherits the previous chat's unsent attachments (documented carry-over)", async () => {
  const { store } = await setup();
  store.actions.addQuote("user", "Carry me");
  const draft = store.getState().draftAttachments[0];
  assert.equal(await store.actions.newChat(), true);
  assert.equal(store.getState().draftAttachments[0]?.id, draft.id);
  store.actions.disconnect();
});
