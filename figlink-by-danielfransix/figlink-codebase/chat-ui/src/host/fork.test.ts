import test from "node:test";
import assert from "node:assert/strict";
import { HostClient, type WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";

async function setup(initialStorage?: Record<string, unknown>) {
  FakeWebSocket.reset();
  const base = standardHost("good");
  let rejectFork = false;
  let holdFork = false;
  let rejectAttach = false;
  let storageFailure: "none" | "write" | "ack" = "none";
  let forkStorageWritten = false;
  const bridge = fakeBridge(initialStorage);
  const post = bridge.post.bind(bridge);
  bridge.post = message => {
    if ((message.type === "chat/storage-set" || message.type === "chat/storage-get") && message.key.startsWith("settings.fork.")) {
      if (message.type === "chat/storage-set") {
        forkStorageWritten = true;
        if (storageFailure === "write") return;
      }
      if (message.type === "chat/storage-get" && forkStorageWritten && storageFailure === "ack") return;
    }
    post(message);
  };
  const history = [
    { kind: "user", id: "user-row", text: "Review this" },
    { kind: "assistant", id: "reply", anchorId: "durable-reply", completed: true, timestamp: "2026-12-11T08:15:00.000Z", text: "Recorded reply" },
  ];
  const snapshot = (chatId: string, conversationId: string) => ({
    type: "chat.snapshot", chatId, conversationId, mode: "managed", agent: "codex", model: "model",
    revision: 1, sessionId: null, state: "idle", title: "Review", queue: [], history,
  });
  const handler = (msg: any, ws: FakeWebSocket) => {
    if (msg.type === "chat.start") ws.receive({ ...snapshot(msg.chatId, "source"), type: "chat.started", reqId: msg.reqId });
    else if (msg.type === "chat.attach") {
      if (rejectAttach) ws.receive({ type: "error", reqId: msg.reqId, message: "Branch snapshot unavailable" });
      else ws.receive({ ...snapshot(msg.chatId, msg.conversationId), reqId: msg.reqId });
    }
    else if (msg.type === "chat.fork") {
      const record = bridge.storage["settings.fork.source.durable-reply"] as { operationId?: string } | undefined;
      assert.equal(record?.operationId, msg.operationId, "operation identity is saved before host mutation");
      if (holdFork) return;
      if (rejectFork) ws.receive({ type: "error", reqId: msg.reqId, message: "Fork result could not be confirmed" });
      else ws.receive({ type: "chat.forked", reqId: msg.reqId, sourceConversationId: "source", anchorId: msg.anchorId,
        operationId: msg.operationId, conversationId: "branch", mode: "managed", agent: "codex", model: "model", revision: 1, sessionId: null, title: "Review (fork)", status: "active" });
    } else base(msg, ws);
  };
  class Socket extends FakeWebSocket { constructor(url: string) { super(url); this.autoReply = handler; } }
  const store = createChatStore({ bridge, storageTimeoutMs: 20,
    createClient: () => new HostClient({ WebSocketCtor: Socket as unknown as WebSocketCtor, autoReconnect: false, requestTimeoutMs: 40 }),
  });
  await store.actions.start();
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/project");
  store.actions.setSetting("mode", "managed");
  await store.actions.connect();
  await store.actions.startChat({ mode: "managed" });
  const ws = FakeWebSocket.last();
  const sourceChatId = store.getState().activeChat!.chatId;
  ws.receive(snapshot(sourceChatId, "source"));
  const replyId = store.getState().activeChat!.messages.find(row => row.kind === "assistant")!.id;
  return { store, ws, sourceChatId, replyId, bridge,
    reject: (value: boolean) => { rejectFork = value; }, hold: (value: boolean) => { holdFork = value; },
    rejectAttach: (value: boolean) => { rejectAttach = value; },
    failStorage: (value: "write" | "ack") => { storageFailure = value; } };
}

test("fork sends a durable reply anchor and opens the confirmed branch without closing or replaying the source", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  assert.equal(await f.store.actions.forkMessage(f.replyId), true);
  const fork = f.ws.sentOfType("chat.fork")[0];
  assert.equal(fork.chatId, f.sourceChatId);
  assert.equal(fork.conversationId, "source");
  assert.equal(fork.anchorId, "durable-reply");
  assert.ok(fork.operationId);
  const branch = f.store.getState().activeChat!;
  assert.equal(branch.conversationId, "branch");
  assert.notEqual(branch.chatId, f.sourceChatId);
  assert.equal(branch.mode, "managed");
  const reply = branch.messages.find(message => message.kind === "assistant");
  assert.equal(reply?.kind === "assistant" && reply.timestamp, "2026-12-11T08:15:00.000Z");
  assert.equal(f.ws.sentOfType("chat.send").length, 0);
  assert.equal(f.ws.sentOfType("chat.close").length, 0);
});

test("failed fork preserves the source and retries with the same operation identity", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.reject(true);
  assert.equal(await f.store.actions.forkMessage(f.replyId), false);
  assert.equal(f.store.getState().activeChat!.conversationId, "source");
  assert.equal(f.store.getState().activeChat!.chatId, f.sourceChatId);
  const first = f.ws.sentOfType("chat.fork")[0];
  f.reject(false);
  assert.equal(await f.store.actions.forkMessage(f.replyId), true);
  assert.equal(f.ws.sentOfType("chat.fork")[1].operationId, first.operationId);
});

test("concurrent fork clicks cannot create duplicate branch operations", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.hold(true);
  const pending = f.store.actions.forkMessage(f.replyId);
  assert.equal(await f.store.actions.forkMessage(f.replyId), false);
  await pending;
  assert.equal(f.ws.sentOfType("chat.fork").length, 1);
  assert.equal(f.store.getState().activeChat!.conversationId, "source");
});

test("fork acknowledgment alone cannot replace the source before its branch snapshot is available", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.rejectAttach(true);
  assert.equal(await f.store.actions.forkMessage(f.replyId), false);
  assert.equal(f.store.getState().activeChat!.conversationId, "source");
  assert.equal(f.store.getState().activeChat!.chatId, f.sourceChatId);
  const firstOperation = f.ws.sentOfType("chat.fork")[0].operationId;
  f.rejectAttach(false);
  assert.equal(await f.store.actions.forkMessage(f.replyId), true);
  assert.equal(f.ws.sentOfType("chat.fork")[1].operationId, firstOperation);
  assert.equal(f.store.getState().activeChat!.conversationId, "branch");
});

test("fork refuses missing and unfinished reply anchors without dispatch", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  assert.equal(await f.store.actions.forkMessage("missing"), false);
  f.ws.receive({ type: "chat.event", chatId: f.sourceChatId, event: { type: "text", id: "streaming", text: "Still writing", anchorId: "stream-anchor", completed: false } });
  const streaming = f.store.getState().activeChat!.messages.find(message => message.kind === "assistant" && message.text === "Still writing")!;
  assert.equal(await f.store.actions.forkMessage(streaming.id), false);
  assert.equal(f.ws.sentOfType("chat.fork").length, 0);
});

test("streamed updates retain the recorded reply time until authoritative completion", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  const push = (event: unknown) => f.ws.receive({ type: "chat.event", chatId: f.sourceChatId, event });
  push({ type: "text", id: "timed", text: "First", timestamp: "2026-12-11T08:16:00.000Z", completed: false });
  push({ type: "text", id: "timed", text: "First and second" });
  const reply = f.store.getState().activeChat!.messages.find(message => message.kind === "assistant" && message.text === "First and second");
  assert.equal(reply?.kind === "assistant" && reply.timestamp, "2026-12-11T08:16:00.000Z");
});

test("uncertain fork operation survives plugin reload and checks the same host receipt", async t => {
  const first = await setup(); t.after(() => first.store.actions.disconnect());
  first.hold(true);
  assert.equal(await first.store.actions.forkMessage(first.replyId), false);
  const originalOperation = first.ws.sentOfType("chat.fork")[0].operationId;
  const savedStorage = { ...first.bridge.storage };
  first.store.actions.disconnect();

  const reloaded = await setup(savedStorage); t.after(() => reloaded.store.actions.disconnect());
  assert.equal(await reloaded.store.actions.forkMessage(reloaded.replyId), true);
  assert.equal(reloaded.ws.sentOfType("chat.fork")[0].operationId, originalOperation);
  assert.equal(reloaded.store.getState().activeChat!.conversationId, "branch");
  assert.equal(reloaded.bridge.storage["settings.fork.source.durable-reply"], null);
});

test("a deliberate later fork of the same reply gets a new operation after confirmed success", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  assert.equal(await f.store.actions.forkMessage(f.replyId), true);
  const firstOperation = f.ws.sentOfType("chat.fork")[0].operationId;
  assert.equal(f.bridge.storage["settings.fork.source.durable-reply"], null);
  assert.equal(await f.store.actions.startChat({ conversationId: "source" }), true);
  const replyId = f.store.getState().activeChat!.messages.find(message => message.kind === "assistant")!.id;
  assert.equal(await f.store.actions.forkMessage(replyId), true);
  assert.notEqual(f.ws.sentOfType("chat.fork")[1].operationId, firstOperation);
});

test("unconfirmed storage writes prevent sending a fork mutation", async t => {
  for (const failure of ["write", "ack"] as const) {
    const f = await setup(); t.after(() => f.store.actions.disconnect());
    f.failStorage(failure);
    assert.equal(await f.store.actions.forkMessage(f.replyId), false);
    assert.equal(f.ws.sentOfType("chat.fork").length, 0);
    assert.equal(f.store.getState().activeChat!.conversationId, "source");
    assert.match(f.store.getState().activeChat!.forkError || "", /saved fork request/i);
    f.store.actions.disconnect();
  }
});
