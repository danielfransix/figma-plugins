import { test } from "node:test";
import assert from "node:assert/strict";
import { createChatStore } from "./store.ts";
import { fakeBridge, tick } from "./fakes.ts";

const nodes = [
  { id: "1:1", name: "Header", type: "FRAME" },
  { id: "1:2", name: "Navigation", type: "FRAME" },
];

test("deselect requests one canvas node and waits for authoritative selection", async (t) => {
  const bridge = fakeBridge();
  const store = createChatStore({ bridge, selectionTimeoutMs: 100 });
  await store.actions.start();
  t.after(() => store.actions.stop());
  bridge.emit({ type: "chat/selection", nodes });
  const result = store.actions.deselectNode("1:1");
  assert.deepEqual(bridge.posted.at(-1), { type: "chat/deselect-node", nodeId: "1:1" });
  assert.deepEqual(store.getState().selection.nodes, nodes, "no optimistic chip-only removal");
  bridge.emit({ type: "chat/selection", nodes: [nodes[1]] });
  bridge.emit({ type: "chat/deselect-node-result", nodeId: "1:1", ok: true });
  assert.equal(await result, null);
  assert.deepEqual(store.getState().selection.nodes, [nodes[1]]);
});

test("concurrent chip removal acknowledgments are matched to their own node", async (t) => {
  const bridge = fakeBridge();
  const store = createChatStore({ bridge, selectionTimeoutMs: 100 });
  await store.actions.start();
  t.after(() => store.actions.stop());
  let firstResolved = false;
  const first = store.actions.deselectNode("1:1").then((result) => { firstResolved = true; return result; });
  const second = store.actions.deselectNode("1:2");
  bridge.emit({ type: "chat/deselect-node-result", nodeId: "1:2", ok: true });
  assert.equal(await second, null);
  await tick();
  assert.equal(firstResolved, false);
  bridge.emit({ type: "chat/deselect-node-result", nodeId: "1:1", ok: false, error: "Selection is unavailable." });
  assert.equal(await first, "Selection is unavailable.");
});

test("failed or unanswered canvas removal keeps the live selection", async (t) => {
  const bridge = fakeBridge();
  const store = createChatStore({ bridge, selectionTimeoutMs: 15 });
  await store.actions.start();
  t.after(() => store.actions.stop());
  bridge.emit({ type: "chat/selection", nodes });
  assert.match((await store.actions.deselectNode("1:1"))!, /did not confirm/);
  assert.deepEqual(store.getState().selection.nodes, nodes);
  assert.match((await store.actions.deselectNode(""))!, /Choose/);
});
