import test from "node:test";
import assert from "node:assert/strict";
import type { ComposerValue } from "@ds/ui/composer";
import { canClearSubmittedComposer } from "./submittedDraft.ts";
import { reconcileSelectionTokens } from "./selectionTokens.ts";
import { reconcileImageTokens } from "./imageTokens.ts";
import { createChatStore } from "../../host/store.ts";
import { HostClient } from "../../host/client.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "../../host/fakes.ts";

const text = (value: string): ComposerValue => [{ type: "text", text: value }];

test("delayed send acceptance retains a new zero-text selection and its reconciled attachment", () => {
  const submitted = text("Review this layout");
  const draft = { id: "new-layer", name: "Card" };
  const known = new Set<string>();
  const current = reconcileSelectionTokens(submitted, [draft], known, 7).value;
  assert.equal(canClearSubmittedComposer(current, submitted), false);
  // Exercise the cleanup decision and actual reconciliation: clearing this
  // value used to request removal of the unsent layer despite identical text.
  const afterAcceptance = canClearSubmittedComposer(current, submitted) ? [] : current;
  assert.deepEqual(reconcileSelectionTokens(afterAcceptance, [draft], known, 7).remove, []);
});

test("a newly added image token cannot be mistaken for an unchanged submitted draft", () => {
  const submitted = text("Review this layout");
  const current = reconcileImageTokens(submitted, [{ id: "new-image", name: "Screenshot" }], new Set()).value;
  assert.equal(canClearSubmittedComposer(current, submitted), false);
});

test("acceptance can clear the sent text after its original attachment tokens were stripped", () => {
  const known = new Set<string>();
  const submitted = reconcileSelectionTokens(text("Review this layout"), [{ id: "sent-layer", name: "Card" }], known, 7).value;
  assert.equal(canClearSubmittedComposer(submitted, submitted), true);
  const current = reconcileSelectionTokens(submitted, [], known, 7).value;
  assert.equal(canClearSubmittedComposer(current, submitted), true);
  const newer = reconcileSelectionTokens(current, [{ id: "new-layer", name: "Footer" }], known, 7).value;
  assert.equal(canClearSubmittedComposer(newer, submitted), false);
});

test("saved background drafts retain new tokens, replaced token identity and text edits", () => {
  const submitted = reconcileSelectionTokens(text("Review this layout"), [{ id: "sent-layer", name: "Card" }], new Set(), 7).value;
  const replacement = reconcileSelectionTokens(text("Review this layout"), [{ id: "different-layer", name: "Card" }], new Set(), 7).value;
  assert.equal(canClearSubmittedComposer(replacement, submitted), false);
  assert.equal(canClearSubmittedComposer(text("Review another layout"), submitted), false);
  // Token metadata is also part of the draft; identical text is insufficient.
  const edited = submitted.map(part => part.type === "text" ? part : { ...part, label: "Renamed card" });
  assert.equal(canClearSubmittedComposer(edited, submitted), false);
});

test("text normalization ignores empty nodes and adjacent DOM text segmentation only", () => {
  assert.equal(canClearSubmittedComposer([{ type: "text", text: "Review " }, { type: "text", text: "" }, { type: "text", text: "this layout" }], text("Review this layout")), true);
  assert.equal(canClearSubmittedComposer(text("Review this layout\n"), text("Review this layout")), false);
});

test("real store delayed acceptance keeps a newly captured layer through composer cleanup", async () => {
  FakeWebSocket.reset();
  const bridge = fakeBridge();
  const host = standardHost("good");
  const store = createChatStore({
    bridge, storageTimeoutMs: 20, selectionTimeoutMs: 1000,
    createClient: () => {
      const client = new HostClient({ WebSocketCtor: FakeWebSocket, requestTimeoutMs: 1000, helloTimeoutMs: 1000 });
      // The fake socket is created synchronously by connect, then opens in a
      // microtask; install its host reply hook before that open callback.
      const connect = client.connect.bind(client);
      client.connect = (...args) => {
        const result = connect(...args);
        FakeWebSocket.last().autoReply = host;
        return result;
      };
      return client;
    },
  });
  try {
    await store.actions.start();
    store.actions.setSetting("token", "good");
    store.actions.setSetting("folder", "C:/proj");
    assert.equal(await store.actions.connect(), true);
    assert.equal(await store.actions.startChat({ sessionId: null }), true);
    bridge.emit({ type: "chat/selection", nodes: [{ id: "10:20", name: "New layer", type: "FRAME" }], editorType: "figma" });
    const socket = FakeWebSocket.last();
    let pending: any;
    socket.autoReply = (message, ws) => {
      if (message.type === "chat.send") pending = message;
      else host(message, ws);
    };
    const submitted = text("Review this layout");
    const sending = store.actions.send("Review this layout", { displayText: "Review this layout", attachmentPositions: [] });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(pending, "the initial send is awaiting acknowledgment");
    const capturing = store.actions.attachSelection();
    const drafts = store.getState().draftAttachments.filter(draft => draft.kind === "node");
    assert.equal(drafts.length, 1);
    const known = new Set<string>();
    const current = reconcileSelectionTokens(submitted, drafts, known, 7).value;
    socket.receive({ type: "chat.accepted", reqId: pending.reqId, chatId: pending.chatId, messageId: pending.messageId });
    assert.equal(await sending, true);
    assert.equal(pending.attachments.length, 0);
    const preserved = store.getState().draftAttachments.filter(draft => draft.kind === "node");
    assert.equal(preserved[0]?.id, drafts[0].id);
    const afterAcceptance = canClearSubmittedComposer(current, submitted) ? [] : current;
    const after = reconcileSelectionTokens(afterAcceptance, preserved, known, 7);
    for (const id of after.remove) store.actions.removeAttachment(id);
    assert.equal(store.getState().draftAttachments.some(draft => draft.id === drafts[0].id), true);
    const exportRequest = bridge.posted.find(request => request.type === "chat/export-selection");
    assert.ok(exportRequest && exportRequest.type === "chat/export-selection");
    bridge.emit({ type: "chat/selection-image", requestId: exportRequest.requestId, data: "QUJD", nodeIds: exportRequest.nodeIds });
    await capturing;
  } finally {
    store.actions.stop();
  }
});
