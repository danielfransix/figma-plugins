import test from "node:test";
import assert from "node:assert/strict";
import { createChatStore } from "./store.ts";
import { fakeBridge } from "./fakes.ts";

async function setup(timeout = 20) {
  const bridge = fakeBridge();
  const store = createChatStore({ bridge, storageTimeoutMs: 1, selectionTimeoutMs: timeout });
  await store.actions.start();
  const select = (id: string) => bridge.emit({ type: "chat/selection", editorType: "figma", nodes: [{ id, name: id, type: "FRAME" }] });
  const reply = (request: any, data = "QUJD") => bridge.emit({ type: "chat/selection-image", requestId: request.requestId, data, nodeIds: request.nodeIds });
  return { bridge, store, select, reply };
}
test("successive selections append unique layers and keep each screenshot plus other additions", async () => {
  const f = await setup();
  f.store.actions.addQuote("agent", "existing quote");
  f.bridge.onPost = request => { if (request.type === "chat/export-selection") queueMicrotask(() => f.reply(request)); };
  f.select("A"); await f.store.actions.attachSelection();
  f.select("B"); await f.store.actions.attachSelection();
  await f.store.actions.attachSelection();
  const drafts = f.store.getState().draftAttachments;
  assert.deepEqual(drafts.filter(d => d.kind === "node").map(d => d.nodeId), ["A", "B"]);
  assert.deepEqual(drafts.filter(d => d.kind === "image").map(d => d.nodeIds), [["A"], ["B"]]);
  assert.equal(drafts.filter(d => d.kind === "quote").length, 1);
});
test("out-of-order exports keep their original selection identity", async () => {
  const f = await setup(100);
  f.select("A"); const first = f.store.actions.attachSelection();
  f.select("B"); const second = f.store.actions.attachSelection();
  const requests = f.bridge.posted.filter(r => r.type === "chat/export-selection");
  f.reply(requests[1], "Qg=="); f.reply(requests[0], "QQ==");
  await Promise.all([first, second]);
  const images = f.store.getState().draftAttachments.filter(d => d.kind === "image");
  assert.deepEqual(images.map(d => [d.nodeIds?.[0], d.data]).sort(), [["A", "QQ=="], ["B", "Qg=="]]);
});
test("screenshot timeout or removed selection cannot erase earlier attachments or add stale images", async () => {
  const f = await setup(5);
  f.select("A"); await f.store.actions.attachSelection();
  assert.equal(f.store.getState().draftAttachments[0].kind, "node");
  f.select("B"); const attaching = f.store.actions.attachSelection();
  const node = f.store.getState().draftAttachments.find(d => d.kind === "node" && d.nodeId === "B")!;
  f.store.actions.removeAttachment(node.id);
  f.reply(f.bridge.posted.filter(r => r.type === "chat/export-selection").at(-1));
  await attaching;
  assert.equal(f.store.getState().draftAttachments.filter(d => d.kind === "image").length, 0);
  assert.deepEqual(f.store.getState().draftAttachments.filter(d => d.kind === "node").map(d => d.nodeId), ["A"]);
});


test("removed attachment shortcuts are discarded from saved settings", async () => {
  const bridge = fakeBridge({ settings: { attachShortcut: "Control+KeyK" } });
  const store = createChatStore({ bridge, storageTimeoutMs: 20 });
  await store.actions.start();
  assert.equal("attachShortcut" in store.getState().settings, false);
  store.actions.setSetting("folder", "/updated");
  assert.equal("attachShortcut" in (bridge.storage.settings as object), false);
  store.actions.stop();
});



test("removing a selected layer removes only its orphaned screenshot and reattachment adds one image", async () => {
  const f = await setup();
  f.bridge.onPost = request => { if (request.type === "chat/export-selection") queueMicrotask(() => f.reply(request)); };
  f.select("A"); await f.store.actions.attachSelection();
  f.select("B"); await f.store.actions.attachSelection();
  const first = f.store.getState().draftAttachments.find(draft => draft.kind === "node" && draft.nodeId === "A")!;
  f.store.actions.removeAttachment(first.id);
  assert.deepEqual(f.store.getState().draftAttachments.filter(draft => draft.kind === "node").map(draft => draft.nodeId), ["B"]);
  assert.deepEqual(f.store.getState().draftAttachments.filter(draft => draft.kind === "image").map(draft => draft.nodeIds), [["B"]]);
  f.select("A"); await f.store.actions.attachSelection();
  assert.deepEqual(f.store.getState().draftAttachments.filter(draft => draft.kind === "image").map(draft => draft.nodeIds).sort(), [["A"], ["B"]]);
});

test("four selected layers attach four independent screenshots and exact source identity", async () => {
  const f = await setup();
  f.bridge.emit({ type: "chat/file-info", fileName: "Source", fileKey: "SOURCEKEY", figlinkFileId: "source-doc", pageId: "page:1", editorType: "figma" });
  const nodes = ["A", "B", "C", "D"].map(id => ({ id, name: `Frame ${id}`, type: "FRAME" }));
  f.bridge.emit({ type: "chat/selection", nodes });
  f.bridge.onPost = request => { if (request.type === "chat/export-selection") queueMicrotask(() => f.bridge.emit({ type: "chat/selection-image", requestId: request.requestId,
    images: request.nodeIds!.map(id => ({ mime: "image/png", data: "QUJD", nodeIds: [id] })) })); };
  await f.store.actions.attachSelection();
  const drafts = f.store.getState().draftAttachments;
  assert.equal(drafts.length, 8);
  assert.deepEqual(drafts.filter(d => d.kind === "image").map(d => d.nodeIds), [["A"], ["B"], ["C"], ["D"]]);
  for (const node of drafts.filter(d => d.kind === "node")) { assert.equal(node.fileKey, "SOURCEKEY"); assert.equal(node.figlinkFileId, "source-doc"); assert.equal(node.capturing, false); }
  await f.store.actions.attachSelection();
  assert.equal(f.bridge.posted.filter(request => request.type === "chat/export-selection").length, 1);
  f.store.actions.stop();
});

test("partial screenshot failure keeps successful images and retries only missing sources", async () => {
  const f = await setup();
  f.bridge.emit({ type: "chat/selection", nodes: ["A", "B"].map(id => ({ id, name: id, type: "FRAME" })) });
  f.bridge.onPost = request => { if (request.type === "chat/export-selection") queueMicrotask(() => f.bridge.emit({ type: "chat/selection-image", requestId: request.requestId,
    images: [{ mime: "image/png", data: "QUJD", nodeIds: ["A"] }], errors: [{ nodeId: "B", error: "Cannot export this layer" }] })); };
  await f.store.actions.attachSelection();
  assert.equal(f.store.getState().draftAttachments.filter(d => d.kind === "node").length, 2);
  assert.match(f.store.getState().attachError!, /B: Cannot export/);
  f.bridge.onPost = request => { if (request.type === "chat/export-selection") queueMicrotask(() => f.bridge.emit({ type: "chat/selection-image", requestId: request.requestId,
    images: [{ mime: "image/png", data: "Qg==", nodeIds: ["B"] }] })); };
  await f.store.actions.attachSelection();
  assert.deepEqual(f.bridge.posted.filter(request => request.type === "chat/export-selection").at(-1)?.nodeIds, ["B"]);
  assert.deepEqual(f.store.getState().draftAttachments.filter(d => d.kind === "image").map(d => d.nodeIds), [["A"], ["B"]]);
  assert.equal(f.store.getState().attachError, null);
  f.store.actions.stop();
});

test("removing one captured source before a batch returns discards only that source's image", async () => {
  const f = await setup(100);
  f.bridge.emit({ type: "chat/selection", nodes: ["A", "B"].map(id => ({ id, name: id, type: "FRAME" })) });
  const operation = f.store.actions.attachSelection();
  const removed = f.store.getState().draftAttachments.find(d => d.kind === "node" && d.nodeId === "A")!;
  f.store.actions.removeAttachment(removed.id);
  const request = f.bridge.posted.filter(request => request.type === "chat/export-selection").at(-1)!;
  f.bridge.emit({ type: "chat/selection-image", requestId: request.requestId, images: ["A", "B"].map(id => ({ mime: "image/png", data: "QUJD", nodeIds: [id] })) });
  await operation;
  assert.deepEqual(f.store.getState().draftAttachments.filter(d => d.kind === "image").map(d => d.nodeIds), [["B"]]);
  f.store.actions.stop();
});

test("too many selected detail and screenshot pairs fail visibly without accepting an unsendable draft", async () => {
  const f = await setup();
  f.bridge.emit({ type: "chat/selection", nodes: Array.from({ length: 16 }, (_, i) => ({ id: `n${i}`, name: `n${i}`, type: "FRAME" })) });
  assert.equal(await f.store.actions.attachSelection(), false);
  assert.match(f.store.getState().attachError!, /30-attachment/);
  assert.equal(f.store.getState().draftAttachments.length, 0);
  f.store.actions.stop();
});
