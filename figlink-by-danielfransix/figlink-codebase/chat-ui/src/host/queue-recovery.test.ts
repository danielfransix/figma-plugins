import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";

import type { QueueItem } from "./protocol.ts";

const conversationId = "durable-queue-conversation";
const remembered: QueueItem[] = [
  { messageId: "steered", text: "Change direction first 🧩 " + "x".repeat(700), attachments: 1 },
  { messageId: "ordinary", text: "Keep this next", attachments: 5, context: { fileName: "Saved design", page: "Original page" }, attachmentDetails: [
    { kind: "node", id: "layer-1", name: "Selected card", type: "FRAME" },
    { kind: "file", name: "reference.pdf", path: "/saved/reference.pdf" },
    { kind: "image", mime: "image/png", path: "/saved/screenshot.png", artifactId: "image-1" },
    { kind: "quote", id: "quote-1", speaker: "agent", text: "Keep the original spacing" },
    { kind: "comment", id: "comment-1", fileKey: "saved-file", author: "Reviewer", message: "Adjust the corner", resolved: false, replies: [{ author: "Designer", message: "Keep this reply too" }] },
  ] },
];
const original = { kind: "user", id: "u:in-flight", messageId: "in-flight", text: "Original instruction with an uncertain outcome" };
async function until(predicate: () => boolean) {
  for (let n = 0, end = Date.now() + 5000; n < 200 || Date.now() < end; n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 2)); }
  assert.fail("expected reconnect state");
}

async function setup() {
  FakeWebSocket.reset();
  const base = standardHost();
  let revision = 7;
  let queue = remembered.map(item => ({ ...item }));
  let dispatchOnRecovery = false;
  const snapshot = (chatId: string) => ({
    type: "chat.snapshot", chatId, conversationId, mode: "managed", agent: "claude", model: "sonnet",
    revision, sessionId: "native-session", title: "Remembered conversation", state: "unknown",
    recoveryRequired: true, recoveryMessage: "Review the previous operation", pendingSwitch: null,
    options: { effort: "high", permissionMode: "manual", transport: "cli" },
    queue: queue.map(item => ({ ...item })), history: [original],
  });
  const handler = (message: any, ws: FakeWebSocket) => {
    if (message.type === "chat.attach") ws.receive({ ...snapshot(message.chatId), reqId: message.reqId });
    else if (message.type === "chat.recover") {
      assert.equal(message.action, "resume_queued", "review must preserve and resume accepted unsent work");
      revision++;
      const acknowledged = { ...snapshot(message.chatId), state: "idle", recoveryRequired: false, recoveryMessage: null };
      ws.receive({ ...acknowledged, reqId: message.reqId });
      if (dispatchOnRecovery) {
        const first = queue.shift()!;
        revision++;
        ws.receive({ ...snapshot(message.chatId), state: "busy", recoveryRequired: false, recoveryMessage: null,
          history: [original, { kind: "user", id: "u:" + first.messageId, messageId: first.messageId, text: first.text }] });
      }
    } else base(message, ws);
  };
  class ConnectedSocket extends FakeWebSocket {
    constructor(url: string) { super(url); this.autoReply = handler; }
  }
  const store = createChatStore({ bridge: fakeBridge(), storageTimeoutMs: 20, createClient: () => new HostClient({
    WebSocketCtor: ConnectedSocket as unknown as WebSocketCtor,
    requestTimeoutMs: 100, reconnectBaseMs: 2, reconnectMaxMs: 5,
  }) });
  await store.actions.start();
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/project");
  assert.equal(await store.actions.connect(), true);
  assert.equal(await store.actions.startChat({ conversationId }), true);
  return { store, ws: FakeWebSocket.last(), snapshot,
    updateRememberedQueue() { revision++; queue = [{ messageId: "latest", text: "Saved by the host while this view was away", attachments: 1 }, ...queue]; },
    dispatchDuringRecovery() { dispatchOnRecovery = true; },
  };
}

test("a fresh plugin store attaches the remembered queue without resending the original instruction", async (t) => {
  const { store, ws } = await setup(); t.after(() => store.actions.disconnect());
  const active = store.getState().activeChat!;
  assert.equal(active.conversationId, conversationId);
  assert.deepEqual(active.queue, remembered);
  assert.equal(active.queued, 2);
  assert.equal(active.recoveryRequired, true);
  assert.equal(active.messages.length, 1);
  assert.equal(active.messages[0].id, "u:in-flight");
  assert.equal(ws.sentOfType("chat.start").length, 0, "restoration reattaches the existing conversation");
  assert.equal(ws.sentOfType("chat.send").length, 0);
  assert.equal(await store.actions.send("Do not run before review"), false);
  assert.equal(ws.sentOfType("chat.send").length, 0);
});

test("host reconnect replaces the local queue with its latest authoritative order and full text", async (t) => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.updateRememberedQueue();
  f.ws.drop();
  await until(() => FakeWebSocket.instances.length === 2 && f.store.getState().activeChat?.queue[0]?.messageId === "latest");
  const active = f.store.getState().activeChat!;
  assert.equal(active.revision, 8);
  assert.deepEqual(active.queue.slice(1), remembered);
  assert.equal(active.recoveryRequired, true);
  assert.equal(FakeWebSocket.last().sentOfType("chat.attach").length, 1);
  assert.equal(FakeWebSocket.instances.flatMap(ws => ws.sentOfType("chat.send")).length, 0);
});

test("resuming the saved queue cannot overwrite a newer busy dispatch with the older recovery acknowledgment", async (t) => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  f.dispatchDuringRecovery();
  assert.equal(await f.store.actions.recoverChat(), true);
  const request = f.ws.sentOfType("chat.recover");
  assert.equal(request.length, 1);
  assert.equal(request[0].action, "resume_queued");
  const active = f.store.getState().activeChat!;
  assert.equal(active.revision, 9);
  assert.equal(active.state, "busy");
  assert.equal(active.recoveryRequired, false);
  assert.deepEqual(active.queue, [remembered[1]]);
  assert.equal(active.queued, 1);
  assert.equal(active.messages.filter(message => message.id === "u:in-flight").length, 1, "the interrupted original remains history, never a new send");
  assert.equal(active.messages.filter(message => message.id === "u:steered").length, 1);
  assert.equal(f.store.getState().chatActivity[conversationId].running, true);
  assert.equal(f.ws.sentOfType("chat.send").length, 0, "the host resumes accepted work; the UI must not resubmit it");
});


test("restored queued additions survive promotion into the sent message", async (t) => {
  const f = await setup(); t.after(() => f.store.actions.disconnect());
  const saved = remembered[1];
  assert.deepEqual(f.store.getState().activeChat!.queue[1].attachmentDetails, saved.attachmentDetails);
  assert.deepEqual(f.store.getState().activeChat!.queue[1].context, saved.context);
  f.ws.receive({ type: "chat.user_message", chatId: f.store.getState().activeChat!.chatId, messageId: saved.messageId, text: saved.text, attachments: saved.attachmentDetails });
  const row = f.store.getState().activeChat!.messages.find(message => message.id === "u:" + saved.messageId);
  assert.equal(row?.kind, "user");
  if (!row || row.kind !== "user") throw new Error("missing restored message");
  assert.deepEqual(row.attachments.names, ["Selected card"]);
  assert.equal(row.attachments.nodes, 1);
  assert.ok(row.extras?.some(extra => extra.kind === "file" && extra.name === "reference.pdf"));
  assert.ok(row.extras?.some(extra => extra.kind === "image" && extra.artifactId === "image-1" && !extra.data));
  assert.ok(row.extras?.some(extra => extra.kind === "quote" && extra.text === "Keep the original spacing"));
  assert.ok(row.extras?.some(extra => extra.kind === "comment" && extra.text.includes("Keep this reply too")));
  assert.equal(f.ws.sentOfType("chat.send").length, 0, "restoring additions must not resubmit the message");
});
