import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";
import { filterThreads, parseFileKey, sortThreads, threadToAttachment } from "./comments.ts";
import type { CommentThread } from "./protocol.ts";

const thread = (id: string, over: Partial<CommentThread> = {}): CommentThread => ({
  id, parentId: null, author: { handle: "ana" }, message: "msg " + id, createdAt: "2026-01-0" + id + "T00:00:00Z",
  resolvedAt: null, nodeId: null, replies: [], ...over,
});

async function ready(hostExtra?: (msg: any, ws: FakeWebSocket) => void) {
  FakeWebSocket.reset();
  const push = FakeWebSocket.instances.push.bind(FakeWebSocket.instances);
  FakeWebSocket.instances.push = (...ws: FakeWebSocket[]) => {
    const std = standardHost("good");
    for (const w of ws) w.autoReply = (m, s) => { std(m, s); hostExtra?.(m, s); };
    return push(...ws);
  };
  const bridge = fakeBridge();
  const store = createChatStore({
    bridge, selectionTimeoutMs: 100, storageTimeoutMs: 50,
    createClient: () => new HostClient({ WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor, requestTimeoutMs: 200, helloTimeoutMs: 100 }),
  });
  await store.actions.start();
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/proj");
  assert.equal(await store.actions.connect(), true);
  return { store, bridge };
}

test("parseFileKey reads design, file, board and slides urls and bare keys", () => {
  assert.equal(parseFileKey("https://www.figma.com/design/AbC123xyz90/My-file?node-id=1-2"), "AbC123xyz90");
  assert.equal(parseFileKey("figma.com/file/AbC123xyz90/x"), "AbC123xyz90");
  assert.equal(parseFileKey("https://figma.com/board/AbC123xyz90/x"), "AbC123xyz90");
  assert.equal(parseFileKey("https://figma.com/slides/AbC123xyz90/x"), "AbC123xyz90");
  assert.equal(parseFileKey("AbC123xyz90"), "AbC123xyz90");
  assert.equal(parseFileKey("https://example.com/hello"), null);
  assert.equal(parseFileKey("nope"), null);
});

test("sort, filter and attachment shape", () => {
  const a = thread("1"), b = thread("2", { resolvedAt: "x" }), c = thread("3", { message: "Blue button", replies: [{ id: "r", author: { handle: "bo" }, message: "ok" }], nodeId: "1:2" });
  assert.deepEqual(sortThreads([b, a, c]).map((t) => t.id), ["3", "1", "2"]);
  assert.deepEqual(filterThreads([a, b, c], "BLUE").map((t) => t.id), ["3"]);
  assert.deepEqual(filterThreads([a, b, c], "bo").map((t) => t.id), ["3"]);
  assert.deepEqual(threadToAttachment(c, "K"), {
    kind: "comment", id: "3", fileKey: "K", author: "ana", message: "Blue button", resolved: false, nodeId: "1:2", replies: [{ author: "bo", message: "ok" }],
  });
});

test("loadComments needs a file key, then lists via the host", async () => {
  const { store } = await ready((m, ws) => {
    if (m.type === "comments.list") ws.receive({ type: "comments.listed", reqId: m.reqId, comments: [thread("1")] });
  });
  assert.equal(await store.actions.loadComments(), false);
  assert.match(store.getState().comments.error!, /Paste a link/);
  assert.equal(store.actions.setCommentFile("nonsense"), false);
  assert.equal(store.actions.setCommentFile("https://www.figma.com/design/AbC123xyz90/x"), true);
  assert.equal(store.getState().settings.fileKey, "AbC123xyz90");
  assert.equal(await store.actions.loadComments(), true);
  const sent = FakeWebSocket.last().sentOfType("comments.list")[0];
  assert.equal(sent.fileKey, "AbC123xyz90");
  assert.equal(store.getState().comments.status, "ready");
  assert.equal(store.getState().comments.threads.length, 1);
});

test("plugin file key wins and auth errors flag the token hint", async () => {
  const { store, bridge } = await ready((m, ws) => {
    if (m.type === "comments.list") ws.receive({ type: "error", reqId: m.reqId, code: "FIGMA_AUTH", message: "Set FIGMA_TOKEN in figlink-codebase/.env" });
  });
  bridge.emit({ type: "chat/file-key", fileKey: "PLUGINKEY00" });
  assert.equal(await store.actions.loadComments(), false);
  assert.equal(FakeWebSocket.last().sentOfType("comments.list")[0].fileKey, "PLUGINKEY00");
  const c = store.getState().comments;
  assert.equal(c.status, "error");
  assert.equal(c.needsToken, true);
  assert.match(c.error!, /\.env/);
});

test("attachComment adds a chip, removeAttachment removes it, send carries the comment", async () => {
  const { store } = await ready();
  store.actions.setCommentFile("AbC123xyz90");
  const t = thread("1", { nodeId: "4:5", replies: [{ id: "r", author: { handle: "bo" }, message: "yes" }] });
  assert.equal(store.actions.attachComment(t), true);
  assert.equal(store.actions.attachComment(t), true, "attaching twice keeps one chip");
  assert.equal(store.getState().draftAttachments.length, 1);
  assert.equal(await store.actions.send("fix it"), true);
  const msg = FakeWebSocket.last().sentOfType("chat.send")[0];
  assert.deepEqual(msg.attachments, [{
    kind: "comment", id: "1", fileKey: "AbC123xyz90", author: "ana", message: "msg 1", resolved: false, nodeId: "4:5", replies: [{ author: "bo", message: "yes" }],
  }]);
  store.actions.attachComment(t);
  store.actions.removeAttachment("comment-1");
  assert.equal(store.getState().draftAttachments.length, 0);
});

test("selectCommentLayer posts chat/select-node and reports the result", async () => {
  const { store, bridge } = await ready();
  bridge.onPost = (m) => {
    if (m.type === "chat/select-node") queueMicrotask(() => bridge.emit(m.nodeId === "1:1" ? { type: "chat/select-node-result", ok: true } : { type: "chat/select-node-result", ok: false, error: "gone" }));
  };
  assert.equal(await store.actions.selectCommentLayer("1:1"), null);
  assert.equal(await store.actions.selectCommentLayer("9:9"), "gone");
});
