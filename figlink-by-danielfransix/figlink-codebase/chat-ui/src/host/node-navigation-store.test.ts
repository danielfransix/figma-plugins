import test from "node:test";
import assert from "node:assert/strict";
import { HostClient, type WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost, tick } from "./fakes.ts";
import type { HistoryItem, QueueItem } from "./protocol.ts";

async function setup(history: HistoryItem[] = [], queue: QueueItem[] = []) {
  const bridge = fakeBridge();
  const host = standardHost("good");
  let socket: FakeWebSocket;
  const snapshot = (chatId: string) => ({
    chatId, conversationId: "saved-chat", mode: "managed", agent: "claude", model: "sonnet",
    revision: 1, sessionId: null, state: "idle", title: "Saved layers", queue, history,
  });
  class Socket extends FakeWebSocket {
    constructor(url: string) {
      super(url); socket = this;
      this.autoReply = (message, ws) => {
        if (message.type === "chat.start") ws.receive({ ...snapshot(message.chatId), type: "chat.started", reqId: message.reqId });
        else host(message, ws);
      };
    }
  }
  const store = createChatStore({
    bridge, storageTimeoutMs: 20, selectionTimeoutMs: 40,
    createClient: () => new HostClient({ WebSocketCtor: Socket as unknown as WebSocketCtor, autoReconnect: false, requestTimeoutMs: 100 }),
  });
  await store.actions.start();
  bridge.emit({ type: "chat/file-info", fileName: "Current file", fileKey: "Current123", figlinkFileId: "fl_current", pageId: "0:1", editorType: "figma" });
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/project");
  await store.actions.connect();
  await store.actions.startChat({ mode: "managed" });
  const chatId = store.getState().activeChat!.chatId;
  socket!.receive({ ...snapshot(chatId), type: "chat.snapshot" });
  return { store, bridge, ws: socket!, chatId };
}

test("same-file navigation carries a correlated node ID and expected file identity", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  const navigating = f.store.actions.navigateToNode({ nodeId: "10:20", fileKey: "Current123", figlinkFileId: "fl_current", pageId: "0:1" });
  const request = f.bridge.posted.filter(message => message.type === "chat/select-node").at(-1);
  assert.equal(request?.type, "chat/select-node");
  if (request?.type !== "chat/select-node") throw new Error("Missing select request");
  assert.ok(request.requestId);
  assert.equal(request.nodeId, "10:20");
  assert.equal(request.fileKey, "Current123");
  assert.equal(request.figlinkFileId, "fl_current");
  f.bridge.emit({ type: "chat/select-node-result", requestId: request.requestId, nodeId: request.nodeId, ok: false, error: "That layer no longer exists in this file." });
  assert.equal(await navigating, "That layer no longer exists in this file.");
});

test("concurrent clicks cannot consume another node's response", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  let firstSettled = false;
  let secondSettled = false;
  const first = f.store.actions.navigateToNode({ nodeId: "10:20", fileKey: "Current123" }).then(result => { firstSettled = true; return result; });
  const second = f.store.actions.navigateToNode({ nodeId: "30:40", fileKey: "Current123" }).then(result => { secondSettled = true; return result; });
  const requests = f.bridge.posted.filter(message => message.type === "chat/select-node");
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0].requestId, requests[1].requestId);
  f.bridge.emit({ type: "chat/select-node-result", requestId: requests[0].requestId, nodeId: "30:40", ok: true });
  await tick();
  assert.equal(firstSettled, false);
  assert.equal(secondSettled, false);
  f.bridge.emit({ type: "chat/select-node-result", requestId: requests[1].requestId, nodeId: "30:40", ok: true });
  assert.equal(await second, null);
  assert.equal(firstSettled, false);
  f.bridge.emit({ type: "chat/select-node-result", requestId: requests[0].requestId, nodeId: "10:20", ok: true });
  assert.equal(await first, null);
});

test("cross-file references open a correlated node URL without selecting a current-file node", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.bridge.onPost = request => {
    if (request.type === "chat/open-node-url") queueMicrotask(() => f.bridge.emit({ type: "chat/open-node-url-result", requestId: request.requestId, ok: true }));
  };
  assert.equal(await f.store.actions.navigateToNode({ nodeId: "10:20", fileKey: "Original456", editorType: "figjam" }), null);
  assert.equal(f.bridge.posted.filter(message => message.type === "chat/select-node").length, 0);
  const request = f.bridge.posted.filter(message => message.type === "chat/open-node-url").at(-1);
  assert.equal(request?.type, "chat/open-node-url");
  if (request?.type !== "chat/open-node-url") throw new Error("Missing external request");
  assert.ok(request.requestId);
  assert.equal(request.url, "https://www.figma.com/board/Original456/?node-id=10-20");
});

test("missing historical identity returns a recoverable error without posting a selection", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  const before = f.bridge.posted.length;
  assert.match(await f.store.actions.navigateToNode({ nodeId: "10:20" }) || "", /no saved file location/);
  assert.equal(f.bridge.posted.length, before);
});

test("restored nodes use their saved row context, preserve explicit identity, and never infer the live file", async t => {
  const node = { kind: "node" as const, id: "10:20", name: "Panel", type: "FRAME" };
  const f = await setup([
    { kind: "user", id: "legacy", text: "Legacy", attachments: [node], context: { fileName: "Original", fileKey: "Original456", figlinkFileId: "fl_original", pageId: "8:9", editorType: "figjam" } },
    { kind: "user", id: "explicit", text: "Explicit", attachments: [{ ...node, fileKey: "Explicit789", figlinkFileId: "fl_explicit", pageId: "4:5", editorType: "figma" }], context: { fileName: "Other", fileKey: "Wrong123", pageId: "6:7", editorType: "figjam" } },
    { kind: "user", id: "unknown", text: "Unknown", attachments: [node] },
  ]); t.after(() => f.store.actions.disconnect());
  const rows = f.store.getState().activeChat!.messages.filter(message => message.kind === "user");
  const refs = rows.map(row => row.kind === "user" ? row.extras?.find(extra => extra.kind === "node") : undefined);
  assert.equal(refs[0]?.kind === "node" && refs[0].fileKey, "Original456");
  assert.equal(refs[0]?.kind === "node" && refs[0].pageId, "8:9");
  assert.equal(refs[0]?.kind === "node" && refs[0].editorType, "figjam");
  assert.equal(refs[1]?.kind === "node" && refs[1].fileKey, "Explicit789");
  assert.equal(refs[1]?.kind === "node" && refs[1].pageId, "4:5");
  assert.equal(refs[1]?.kind === "node" && refs[1].editorType, "figma");
  assert.equal(refs[2]?.kind === "node" && refs[2].fileKey, undefined);
  assert.equal(refs[2]?.kind === "node" && refs[2].figlinkFileId, undefined);
});

test("queued and live canonical node references retain their own source context", async t => {
  const node = { kind: "node" as const, id: "10:20", name: "Panel", type: "FRAME" };
  const f = await setup([], [{ messageId: "queued-1", text: "Queued", attachmentDetails: [node], attachments: 1, context: { fileName: "Queue source", fileKey: "Queue456", pageId: "2:3" } }]);
  t.after(() => f.store.actions.disconnect());
  f.ws.receive({ type: "chat.user_message", chatId: f.chatId, messageId: "queued-1" });
  f.ws.receive({ type: "chat.user_message", chatId: f.chatId, messageId: "live-1", text: "Live", attachments: [node], context: { fileName: "Live source", fileKey: "Live789", figlinkFileId: "fl_live" } });
  const rows = f.store.getState().activeChat!.messages.filter(message => message.kind === "user");
  const nodes = rows.flatMap(row => row.kind === "user" ? row.extras?.filter(extra => extra.kind === "node") || [] : []);
  assert.deepEqual(nodes.map(extra => [extra.fileKey, extra.pageId]), [["Queue456", "2:3"], ["Live789", undefined]]);
});

test("send persists captured node identity even after the active Figma file changes", async t => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.store.setState({ draftAttachments: [{ id: "draft-1", kind: "node", nodeId: "10:20", nodeType: "FRAME", name: "Original panel", status: "ready", fileKey: "Captured456", figlinkFileId: "fl_captured", pageId: "8:9", editorType: "figjam" }] });
  assert.equal(await f.store.actions.send("Review this panel"), true);
  const request = f.ws.sentOfType("chat.send").at(-1);
  const node = request.attachments.find((attachment: { kind: string }) => attachment.kind === "node");
  assert.deepEqual([node.fileKey, node.figlinkFileId, node.pageId, node.editorType], ["Captured456", "fl_captured", "8:9", "figjam"]);
  const row = f.store.getState().activeChat!.messages.find(message => message.kind === "user");
  const rendered = row?.kind === "user" ? row.extras?.find(extra => extra.kind === "node") : undefined;
  assert.equal(rendered?.kind === "node" && rendered.fileKey, "Captured456");
});
