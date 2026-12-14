import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";

async function setup() {
  FakeWebSocket.reset();
  const bridge = fakeBridge();
  const fallback = standardHost();
  const snapshot = (chatId: string, conversationId: string) => ({
    chatId, conversationId, mode: "managed", agent: "claude", model: "sonnet", revision: 1,
    sessionId: `native-${conversationId}`, title: conversationId, state: "idle", queue: [], history: [],
    options: { effort: "", permissionMode: "manual", transport: "cli" },
  });
  const store = createChatStore({
    bridge, storageTimeoutMs: 20, selectionTimeoutMs: 1000,
    createClient: () => {
      const client = new HostClient({ WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor, requestTimeoutMs: 100, autoReconnect: false });
      const connect = client.connect.bind(client);
      client.connect = (...args) => {
        const pending = connect(...args);
        FakeWebSocket.last().autoReply = (message, ws) => {
          if (message.type === "chat.start") ws.receive({ ...snapshot(message.chatId, "source"), type: "chat.started", reqId: message.reqId });
          else if (message.type === "chat.attach") ws.receive({ ...snapshot(message.chatId, message.conversationId), type: "chat.snapshot", reqId: message.reqId });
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
  bridge.emit({ type: "chat/file-info", fileName: "Source file", fileKey: "SOURCE", figlinkFileId: "source-file", editorType: "figma" });
  bridge.emit({ type: "chat/selection", nodes: [{ id: "A", name: "Frame A", type: "FRAME" }] });
  const reply = () => {
    const request = bridge.posted.filter(message => message.type === "chat/export-selection").at(-1)!;
    bridge.emit({ type: "chat/selection-image", requestId: request.requestId, images: [{ mime: "image/png", data: "QUJD", nodeIds: ["A"] }] });
  };
  return { store, bridge, reply };
}

test("a screenshot finishing in another chat updates only its source draft and clears its capture guard", async (t) => {
  const { store, reply } = await setup();
  t.after(() => { store.actions.disconnect(); store.actions.stop(); });
  store.actions.addQuote("user", "Source draft");
  const capture = store.actions.attachSelection();
  assert.equal(store.getState().draftAttachments.find(draft => draft.kind === "node")?.capturing, true);
  assert.equal(await store.actions.startChat({ conversationId: "other" }), true);
  store.actions.addQuote("user", "Other draft");
  const otherDraft = store.getState().draftAttachments;
  reply();
  assert.equal(await capture, true);
  assert.deepEqual(store.getState().draftAttachments, otherDraft);
  assert.equal(store.getState().activeChat!.conversationId, "other");
  assert.equal(await store.actions.startChat({ conversationId: "source" }), true);
  const drafts = store.getState().draftAttachments;
  const node = drafts.find(draft => draft.kind === "node")!;
  assert.equal(node.kind, "node");
  assert.equal(node.capturing, false);
  assert.equal(node.nodeId, "A");
  assert.equal(node.figlinkFileId, "source-file");
  const images = drafts.filter(draft => draft.kind === "image");
  assert.equal(images.length, 1);
  assert.equal(images[0].sourceNodeAttachmentId, node.id);
  assert.equal(drafts.filter(draft => draft.kind === "quote").length, 1);
});

test("removing the source before switching chats prevents its late screenshot from restoring it", async (t) => {
  const { store, reply } = await setup();
  t.after(() => { store.actions.disconnect(); store.actions.stop(); });
  const capture = store.actions.attachSelection();
  const node = store.getState().draftAttachments.find(draft => draft.kind === "node")!;
  store.actions.removeAttachment(node.id);
  assert.equal(await store.actions.startChat({ conversationId: "other" }), true);
  reply();
  assert.equal(await capture, true);
  assert.equal(store.getState().draftAttachments.length, 0);
  assert.equal(await store.actions.startChat({ conversationId: "source" }), true);
  assert.equal(store.getState().draftAttachments.length, 0);
});
