import { test } from "node:test";
import assert from "node:assert/strict";
import { openChatFromSetup } from "./setup-navigation.ts";
import { HostClient } from "../../host/client.ts";
import type { WebSocketCtor } from "../../host/client.ts";
import { createChatStore } from "../../host/store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "../../host/fakes.ts";

test("setup remains visible until start or resume is confirmed", async () => {
  let finish!: (started: boolean) => void;
  let setupOpen = true;
  let calls = 0;
  const pending = openChatFromSetup(() => {
    calls++;
    return new Promise<boolean>((resolve) => { finish = resolve; });
  }, () => { setupOpen = false; });
  assert.equal(setupOpen, true);
  assert.equal(calls, 1);
  finish(true);
  assert.equal(await pending, true);
  assert.equal(setupOpen, false);
});

test("failed or rejected starts keep setup visible", async () => {
  let closed = 0;
  assert.equal(await openChatFromSetup(async () => false, () => { closed++; }), false);
  await assert.rejects(openChatFromSetup(async () => { throw new Error("offline"); }, () => { closed++; }), /offline/);
  assert.equal(closed, 0);
});

async function activeConversation() {
  FakeWebSocket.reset();
  const fallback = standardHost();
  let failAttach = false;
  const snapshot = (chatId: string) => ({
    chatId, conversationId: "conversation-current", mode: "managed", agent: "claude", model: "sonnet",
    revision: 1, sessionId: "native-current", title: "Current chat", state: "idle", queue: [], history: [],
    options: { effort: "", permissionMode: "manual", transport: "cli" },
  });
  const store = createChatStore({
    bridge: fakeBridge(), storageTimeoutMs: 20,
    createClient: () => {
      const client = new HostClient({ WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor, requestTimeoutMs: 100, autoReconnect: false });
      const connect = client.connect.bind(client);
      client.connect = (...args) => {
        const pending = connect(...args);
        FakeWebSocket.last().autoReply = (message, ws) => {
          if (message.type === "chat.start") ws.receive({ ...snapshot(message.chatId), type: "chat.started", reqId: message.reqId });
          else if (message.type === "chat.attach") ws.receive(failAttach
            ? { type: "error", message: "Cannot attach", reqId: message.reqId }
            : { ...snapshot(message.chatId), type: "chat.snapshot", reqId: message.reqId });
          else fallback(message, ws);
        };
        return pending;
      };
      return client;
    },
  });
  await store.actions.start();
  store.actions.setSetting("folder", "C:/project");
  store.actions.setSetting("token", "good");
  assert.equal(await store.actions.connect(), true);
  assert.equal(await store.actions.startChat({ mode: "managed" }), true);
  return { store, ws: FakeWebSocket.last(), failNextAttach: () => { failAttach = true; } };
}

test("resuming the current conversation closes setup without replacing its identity or draft", async (t) => {
  const { store, ws } = await activeConversation();
  t.after(() => store.actions.disconnect());
  store.actions.addQuote("user", "Keep my draft");
  const original = store.getState().activeChat!;
  const drafts = store.getState().draftAttachments;
  let setupOpen = true;
  assert.equal(await openChatFromSetup(
    () => store.actions.startChat({ conversationId: original.conversationId }),
    () => { setupOpen = false; },
  ), true);
  assert.equal(setupOpen, false);
  assert.equal(store.getState().activeChat!.chatId, original.chatId);
  assert.equal(store.getState().activeChat!.conversationId, original.conversationId);
  assert.deepEqual(store.getState().draftAttachments, drafts);
  assert.equal(ws.sentOfType("chat.start").length, 1);
  assert.equal(ws.sentOfType("chat.attach").length, 1);
  assert.equal(ws.sentOfType("chat.close").length, 0);
  assert.equal(ws.sentOfType("chat.send").length, 0);
});

test("failed current-conversation resume keeps setup and the existing draft", async (t) => {
  const { store, ws, failNextAttach } = await activeConversation();
  t.after(() => store.actions.disconnect());
  store.actions.addQuote("user", "Keep this too");
  const original = store.getState().activeChat!;
  const drafts = store.getState().draftAttachments;
  failNextAttach();
  let setupOpen = true;
  assert.equal(await openChatFromSetup(
    () => store.actions.startChat({ conversationId: original.conversationId }),
    () => { setupOpen = false; },
  ), false);
  assert.equal(setupOpen, true);
  assert.equal(store.getState().activeChat!.chatId, original.chatId);
  assert.deepEqual(store.getState().draftAttachments, drafts);
  assert.match(store.getState().activeChat!.resumeError || "", /Cannot attach/);
  assert.equal(ws.sentOfType("chat.start").length, 1);
  assert.equal(ws.sentOfType("chat.send").length, 0);
});
