import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore, effectiveFileKey } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";

async function ready(initialSettings?: Record<string, unknown>) {
  FakeWebSocket.reset();
  const push = FakeWebSocket.instances.push.bind(FakeWebSocket.instances);
  FakeWebSocket.instances.push = (...ws: FakeWebSocket[]) => {
    const std = standardHost("good");
    for (const w of ws) w.autoReply = (m, s) => std(m, s);
    return push(...ws);
  };
  const bridge = fakeBridge(initialSettings ? { settings: initialSettings } : undefined);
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

const info = (over: Record<string, unknown> = {}) => ({
  type: "chat/file-info" as const, fileName: "redlantan project", figlinkFileId: "fl_aaa", editorType: "figma" as const, page: "Home", ...over,
});
const sentContext = () => FakeWebSocket.last().sentOfType("chat.send").at(-1)!.context;

test("every chat.send carries the file context", async () => {
  const { store, bridge } = await ready();
  bridge.emit(info());
  bridge.emit({ type: "chat/selection", editorType: "figma", nodes: [{ id: "1:1", name: "A", type: "FRAME" }, { id: "1:2", name: "B", type: "FRAME" }] });
  assert.equal(await store.actions.send("hi"), true);
  assert.deepEqual(sentContext(), { fileName: "redlantan project", figlinkFileId: "fl_aaa", editorType: "figma", page: "Home", selectionCount: 2 });
  await store.actions.send("again");
  assert.equal(FakeWebSocket.last().sentOfType("chat.send").length, 2);
  assert.equal(sentContext().fileName, "redlantan project");
});

test("send still carries what exists when file info has not arrived", async () => {
  const { store } = await ready();
  await store.actions.send("hi");
  assert.deepEqual(sentContext(), { fileName: "Unknown file", selectionCount: 0 });
});

test("a key reported by the plugin wins and is part of the context", async () => {
  const { store, bridge } = await ready();
  bridge.emit(info());
  store.actions.setCommentFile("https://www.figma.com/design/PastedKey01/x");
  assert.equal(effectiveFileKey(store.getState()), "PastedKey01");
  bridge.emit(info({ fileKey: "PluginKey01" }));
  assert.equal(effectiveFileKey(store.getState()), "PluginKey01");
  await store.actions.send("hi");
  assert.equal(sentContext().fileKey, "PluginKey01");
});

test("pasted keys are stored per Figlink file id and switching file changes the key", async () => {
  const { store, bridge } = await ready();
  bridge.emit(info());
  assert.equal(store.actions.setCommentFile("https://www.figma.com/design/KeyForAaa01/x"), true);
  assert.deepEqual(store.getState().settings.fileKeys, { fl_aaa: "KeyForAaa01" });
  assert.equal(store.getState().settings.fileKey, "");
  assert.deepEqual((bridge.storage.settings as any).fileKeys, { fl_aaa: "KeyForAaa01" });

  bridge.emit(info({ figlinkFileId: "fl_bbb", fileName: "other" }));
  assert.equal(effectiveFileKey(store.getState()), "", "the other file has no key");
  store.actions.setCommentFile("figma.com/design/KeyForBbb01/y");
  assert.equal(effectiveFileKey(store.getState()), "KeyForBbb01");

  bridge.emit(info());
  assert.equal(effectiveFileKey(store.getState()), "KeyForAaa01");
  await store.actions.send("hi");
  assert.equal(sentContext().fileKey, "KeyForAaa01");
});

test("the plugin key of a previous file is dropped when another file reports in", async () => {
  const { store, bridge } = await ready();
  bridge.emit(info({ fileKey: "PluginKey01" }));
  bridge.emit({ type: "chat/file-key", fileKey: "PluginKey01" });
  bridge.emit(info({ figlinkFileId: "fl_bbb" }));
  assert.equal(effectiveFileKey(store.getState()), "");
});

test("the old global fileKey migrates onto the first file only", async () => {
  const { store, bridge } = await ready({ fileKey: "LegacyKey01" });
  assert.equal(effectiveFileKey(store.getState()), "LegacyKey01", "fallback before the file is known");
  bridge.emit(info());
  assert.equal(effectiveFileKey(store.getState()), "LegacyKey01");
  assert.deepEqual(store.getState().settings.fileKeys, { fl_aaa: "LegacyKey01" });
  assert.equal(store.getState().settings.fileKey, "");
  bridge.emit(info({ figlinkFileId: "fl_bbb" }));
  assert.equal(effectiveFileKey(store.getState()), "", "a second file does not inherit it");
});
