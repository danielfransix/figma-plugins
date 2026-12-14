import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost, tick } from "./fakes.ts";

async function setup(opts?: { storage?: Record<string, unknown>; selectionTimeoutMs?: number }) {
  FakeWebSocket.reset();
  const push = FakeWebSocket.instances.push.bind(FakeWebSocket.instances);
  FakeWebSocket.instances.push = (...ws: FakeWebSocket[]) => {
    for (const w of ws) w.autoReply = standardHost("good");
    return push(...ws);
  };
  const bridge = fakeBridge(opts && opts.storage);
  const store = createChatStore({
    bridge,
    selectionTimeoutMs: opts?.selectionTimeoutMs ?? 100,
    storageTimeoutMs: 50,
    createClient: () =>
      new HostClient({
        WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor,
        reconnectBaseMs: 5,
        reconnectMaxMs: 20,
        requestTimeoutMs: 100,
        helloTimeoutMs: 100,
      }),
  });
  return { store, bridge, ws: () => FakeWebSocket.last() };
}

async function ready(opts?: Parameters<typeof setup>[0]) {
  const ctx = await setup(opts);
  const { store } = ctx;
  await store.actions.start();
  store.actions.setSetting("token", "good");
  store.actions.setSetting("folder", "C:/proj");
  assert.equal(await store.actions.connect(), true);
  return ctx;
}

test("connect ok fills host info; bad token gives auth-failed", async () => {
  const { store } = await setup();
  await store.actions.start();
  assert.equal(await store.actions.connect(undefined, "wrong"), false);
  assert.equal(store.getState().connection, "auth-failed");
  assert.equal(store.getState().connectionError, "bad token");
  assert.equal(await store.actions.connect(undefined, "good"), true);
  const s = store.getState();
  assert.equal(s.connection, "connected");
  assert.equal(s.agents?.claude.installed, true);
  assert.deepEqual(s.folders, ["C:/a"]);
  store.actions.disconnect();
});

test("settings persist through plugin storage and load on start", async () => {
  const a = await setup();
  await a.store.actions.start();
  a.store.actions.setSetting("agent", "codex");
  a.store.actions.setModel("codex", "gpt-x");
  a.store.actions.setSetting("permissionMode", "acceptEdits");
  const saved = a.bridge.storage["settings"] as any;
  assert.equal(saved.agent, "codex");
  assert.equal(saved.model.codex, "gpt-x");
  assert.equal(a.bridge.posted.filter((m) => m.type === "chat/storage-set").length, 3);

  const b = await setup({ storage: { settings: saved } });
  await b.store.actions.start();
  const s = b.store.getState();
  assert.equal(s.settingsLoaded, true);
  assert.equal(s.settings.agent, "codex");
  assert.equal(s.settings.model.codex, "gpt-x");
  assert.equal(s.settings.model.claude, "sonnet");
  assert.equal(s.settings.permissionMode, "acceptEdits");
});

test("checkFolder stores sessions and remembers the folder; listModels fills models", async () => {
  const { store } = await ready();
  const r = await store.actions.checkFolder("C:/other");
  assert.equal(r?.ok, true);
  assert.equal(store.getState().settings.folder, "C:/other");
  assert.equal(store.getState().folderCheck?.sessions.claude[0].id, "s1");
  const bad = await store.actions.checkFolder("bad");
  assert.equal(bad?.ok, false);
  assert.equal(store.getState().settings.folder, "C:/other");
  assert.equal(store.getState().folderCheck?.error, "not a folder");
  const models = await store.actions.listModels("codex");
  assert.equal(models[0].id, "m");
  store.actions.disconnect();
});

test("startChat sends settings and records session; resume passes sessionId", async () => {
  const { store, ws } = await ready();
  store.actions.setSetting("transport", "mcp");
  assert.equal(await store.actions.startChat({ sessionId: null }), true);
  let c = store.getState().activeChat!;
  assert.equal(c.starting, false);
  assert.equal(c.sessionId, "sess-1");
  assert.equal(c.title, "Hello");
  const start = ws().sentOfType("chat.start")[0];
  assert.equal(start.folder, "C:/proj");
  assert.equal(start.transport, "mcp");
  assert.equal(start.agent, "claude");
  assert.equal(start.model, "sonnet");
  assert.equal(start.sessionId, null);
  await store.actions.startChat({ sessionId: "old" });
  assert.equal(ws().sentOfType("chat.close").length, 0);
  assert.equal(ws().sentOfType("chat.detach").length, 0);
  assert.equal(ws().sentOfType("chat.start")[1].sessionId, "old");
  c = store.getState().activeChat!;
  assert.equal(c.sessionId, "old");
  store.actions.disconnect();
});

test("startChat failure leaves no active chat and sets lastError", async () => {
  const { store, ws } = await ready();
  ws().autoReply = (m, w) => {
    if (m.type === "chat.start") w.receive({ type: "chat.error", chatId: m.chatId, message: "no claude" });
  };
  assert.equal(await store.actions.startChat(), false);
  assert.equal(store.getState().activeChat, null);
  assert.equal(store.getState().lastError, "Could not start the chat: no claude");
  store.actions.disconnect();
});

test("a streamed turn becomes messages; tool_use then tool_result updates one row", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat();
  const chatId = store.getState().activeChat!.chatId;
  const ev = (event: any) => ws().receive({ type: "chat.event", chatId, event });
  ws().receive({ type: "chat.state", chatId, state: "busy", queued: 1 });
  assert.equal(store.getState().activeChat!.state, "busy");
  assert.equal(store.getState().activeChat!.queued, 1);
  ev({ type: "init", sessionId: "sess-1" });
  ev({ type: "thinking", text: "hmm " });
  ev({ type: "thinking", text: "ok" });
  ev({ type: "text", id: "t1", text: "Looking" });
  ev({ type: "text", id: "t1", text: "Looking at it" });
  ev({ type: "tool_use", toolUseId: "u1", name: "Read", input: { f: 1 } });
  let m = store.getState().activeChat!.messages;
  assert.deepEqual(m.map((x) => x.kind), ["thinking", "assistant", "tool"]);
  assert.equal((m[0] as any).text, "hmm ok");
  assert.equal((m[1] as any).text, "Looking at it");
  assert.equal((m[2] as any).status, "running");
  ev({ type: "tool_result", toolUseId: "u1", isError: false, content: "file text" });
  ev({ type: "usage", inputTokens: 10, outputTokens: 5, costUsd: 0.5 });
  ev({ type: "done", sessionId: "sess-1", isError: false });
  ws().receive({ type: "chat.state", chatId, state: "idle", queued: 0 });
  const c = store.getState().activeChat!;
  m = c.messages;
  assert.equal(m.length, 3);
  assert.equal((m[2] as any).status, "ok");
  assert.equal((m[2] as any).result, "file text");
  assert.equal((m[2] as any).name, "Read");
  assert.equal(c.usage.outputTokens, 5);
  ev({ type: "tool_use", toolUseId: "u2", name: "Bash", input: {} });
  ev({ type: "tool_result", toolUseId: "u2", isError: true, content: "fail" });
  ev({ type: "error", message: "bad things" });
  const last = store.getState().activeChat!.messages;
  assert.equal((last[3] as any).status, "error");
  assert.equal(last[4].kind, "error");
  store.actions.disconnect();
});

test("events for other chats are ignored", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat();
  ws().receive({ type: "chat.event", chatId: "other", event: { type: "text", id: "x", text: "no" } });
  assert.equal(store.getState().activeChat!.messages.length, 0);
  store.actions.disconnect();
});

test("permission round trip", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat();
  const chatId = store.getState().activeChat!.chatId;
  ws().receive({ type: "permission.request", chatId, requestId: "p1", tool: "Edit", input: { a: 1 }, description: "edit it" });
  assert.equal(store.getState().permissionRequests.length, 1);
  assert.equal(store.getState().permissionRequests[0].tool, "Edit");
  store.actions.respondPermission("p1", false, "nope");
  assert.equal(store.getState().permissionRequests.length, 0);
  assert.deepEqual(ws().sentOfType("permission.respond")[0], { type: "permission.respond", requestId: "p1", allow: false, message: "nope" });
  store.actions.disconnect();
});

test("question round trip", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat();
  const chatId = store.getState().activeChat!.chatId;
  const questions = [{ question: "Pick?", options: [{ label: "A" }, { label: "B" }] }];
  ws().receive({ type: "question.request", chatId, requestId: "q1", questions });
  assert.equal(store.getState().questionRequests[0].questions[0].question, "Pick?");
  store.actions.respondQuestion("q1", { "Pick?": "my own" });
  assert.equal(store.getState().questionRequests.length, 0);
  const sent = ws().sentOfType("question.respond")[0];
  assert.deepEqual(sent.answers, { "Pick?": "my own" });
  assert.equal(sent.requestId, "q1");
  store.actions.disconnect();
});

function selectCard(bridge: ReturnType<typeof fakeBridge>, count = 1) {
  const nodes = Array.from({ length: count }, (_, i) => ({ id: `1:${i + 2}`, name: i === 0 ? "Card" : `Layer ${i}`, type: "FRAME", width: 10, height: 20, parent: "Page" }));
  bridge.emit({ type: "chat/selection", editorType: "figma", nodes });
  bridge.onPost = (m) => {
    if (m.type === "chat/export-selection") {
      queueMicrotask(() => bridge.emit({ type: "chat/selection-image", requestId: m.requestId, images: m.nodeIds!.map(id => ({ mime: "image/png", data: "QUJD", width: 10, height: 20, nodeIds: [id] })) }));
    }
  };
}

test("send does not attach the selection by itself", async () => {
  const { store, ws, bridge } = await ready();
  selectCard(bridge);
  assert.equal(await store.actions.send("make it blue"), true);
  assert.deepEqual(ws().sentOfType("chat.send")[0].attachments, []);
  assert.equal(bridge.posted.some((m) => m.type === "chat/export-selection"), false);
  store.actions.disconnect();
});

test("attachSelection adds one chip per layer plus a screenshot; send includes them and clears the drafts", async () => {
  const { store, ws, bridge } = await ready();
  selectCard(bridge);
  assert.equal(await store.actions.attachSelection(), true);
  let d = store.getState().draftAttachments;
  assert.deepEqual(d.map((x) => x.kind), ["node", "image"]);
  // pressing it again replaces instead of duplicating
  await store.actions.attachSelection();
  assert.deepEqual(store.getState().draftAttachments.map((x) => x.kind), ["node", "image"]);
  assert.equal(await store.actions.send("  make it blue "), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.equal(sent.text, "make it blue");
  assert.deepEqual(sent.attachments.map((a: any) => a.kind), ["node", "image"]);
  assert.equal(sent.attachments[0].id, "1:2");
  assert.equal(sent.attachments[1].data, "QUJD");
  assert.deepEqual(sent.attachments[1].nodeIds, ["1:2"]);
  const row = store.getState().activeChat!.messages[0] as any;
  assert.deepEqual(row.attachments, { nodes: 1, names: ["Card"], image: false });
  assert.deepEqual(row.extras.map((extra: any) => extra.kind), ["node", "image"]);
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("sent attachments retain composer offsets, adjacent chip order and image names", async (t) => {
  const { store, ws } = await ready(); t.after(() => store.actions.disconnect());
  store.setState({ draftAttachments: [
    { id: "node-draft", kind: "node", name: "Reference card", nodeId: "1:2", nodeType: "FRAME", status: "ready" },
    { id: "image-draft", kind: "image", name: "Board.png", mime: "image/png", data: "QUJD", size: 3, status: "ready" },
  ] });
  assert.equal(await store.actions.send("Read this", { attachmentPositions: [
    { id: "image-draft", offset: 5 },
    { id: "node-draft", offset: 5 },
  ] }), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.deepEqual(sent.attachments.map((attachment: any) => [attachment.kind, attachment.name, attachment.inlineOffset]), [
    ["image", "Board.png", 5], ["node", "Reference card", 5],
  ]);
  const row = store.getState().activeChat!.messages.find(message => message.kind === "user");
  assert.ok(row && row.kind === "user");
  assert.deepEqual(row.extras?.map(attachment => [attachment.kind, attachment.name, attachment.inlineOffset]), [
    ["image", "Board.png", 5], ["node", "Reference card", 5],
  ]);
});

test("restored sent attachment references retain inline placement without eagerly loading images", async (t) => {
  const { store, ws } = await ready(); t.after(() => store.actions.disconnect());
  await store.actions.startChat();
  ws().receive({ type: "chat.user_message", chatId: store.getState().activeChat!.chatId, messageId: "saved-inline", text: "Read this", attachments: [
    { kind: "image", name: "Board.png", mime: "image/png", artifactId: "saved-board", path: "/saved/board.png", inlineOffset: 5 },
    { kind: "node", id: "1:2", name: "Reference card", type: "FRAME", inlineOffset: 5 },
  ] });
  const row = store.getState().activeChat!.messages.find(message => message.id === "u:saved-inline");
  assert.ok(row && row.kind === "user");
  assert.deepEqual(row.extras, [
    { kind: "image", name: "Board.png", mime: "image/png", data: undefined, artifactId: "saved-board", inlineOffset: 5 },
    { kind: "node", name: "Reference card", nodeId: "1:2", nodeType: "FRAME", inlineOffset: 5 },
  ]);
  assert.equal(ws().sentOfType("chat.attachment_preview").length, 0);
});

test("sent and restored layout keeps edge whitespace and offsets beyond the trimmed prompt", async (t) => {
  const { store, ws } = await ready(); t.after(() => store.actions.disconnect());
  const displayText = "\nRead this\n\n";
  store.setState({ draftAttachments: [
    { id: "node-draft", kind: "node", name: "Reference card", nodeId: "1:2", nodeType: "FRAME", status: "ready" },
  ] });
  assert.equal(await store.actions.send("Read this", { displayText, attachmentPositions: [{ id: "node-draft", offset: 11 }] }), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.equal(sent.text, "Read this", "the provider prompt stays trimmed");
  assert.equal(sent.displayText, displayText);
  assert.equal(sent.attachments[0].inlineOffset, 11);
  const local = store.getState().activeChat!.messages.find(message => message.kind === "user");
  assert.ok(local?.kind === "user");
  assert.equal(local.text, displayText);
  assert.equal(local.extras?.[0].inlineOffset, 11);
  ws().receive({ type: "chat.user_message", chatId: store.getState().activeChat!.chatId, messageId: "restored-layout", text: sent.text, displayText, attachments: sent.attachments });
  const restored = store.getState().activeChat!.messages.find(message => message.id === "u:restored-layout");
  assert.ok(restored?.kind === "user");
  assert.equal(restored.text, displayText);
  assert.equal(restored.extras?.[0].inlineOffset, 11);
});

test("attachment previews deduplicate requests and cache only within their owning conversation", async (t) => {
  const { store, ws } = await ready(); t.after(() => store.actions.disconnect());
  await store.actions.startChat();
  const firstScope = store.getState().activeChat!.chatId;
  const base = ws().autoReply!;
  ws().autoReply = (message, socket) => {
    if (message.type === "chat.attachment_preview") socket.receive({ ...message, mime: "image/png", data: "QUJD" });
    else base(message, socket);
  };
  const first = store.actions.loadAttachmentPreview("same-artifact", firstScope);
  const concurrent = store.actions.loadAttachmentPreview("same-artifact", firstScope);
  assert.deepEqual(await Promise.all([first, concurrent]), [{ mime: "image/png", data: "QUJD" }, { mime: "image/png", data: "QUJD" }]);
  assert.equal(ws().sentOfType("chat.attachment_preview").length, 1);
  assert.deepEqual(await store.actions.loadAttachmentPreview("same-artifact", firstScope), { mime: "image/png", data: "QUJD" });
  assert.equal(ws().sentOfType("chat.attachment_preview").length, 1);
  await store.actions.newChat();
  await assert.rejects(store.actions.loadAttachmentPreview("same-artifact", firstScope), /Open this conversation/);
  assert.equal(ws().sentOfType("chat.attachment_preview").length, 1);
  await store.actions.loadAttachmentPreview("same-artifact", store.getState().activeChat!.chatId);
  assert.equal(ws().sentOfType("chat.attachment_preview").length, 2);
});

test("a failed attachment preview can be retried without keeping a rejected cache entry", async (t) => {
  const { store, ws } = await ready(); t.after(() => store.actions.disconnect());
  await store.actions.startChat();
  const base = ws().autoReply!;
  let attempts = 0;
  ws().autoReply = (message, socket) => {
    if (message.type !== "chat.attachment_preview") return base(message, socket);
    if (++attempts === 1) socket.receive({ type: "error", reqId: message.reqId, code: "ATTACHMENT_PREVIEW_UNAVAILABLE", message: "Image unavailable" });
    else socket.receive({ ...message, mime: "image/png", data: "QUJD" });
  };
  await assert.rejects(store.actions.loadAttachmentPreview("saved-board"), /Image unavailable/);
  assert.deepEqual(await store.actions.loadAttachmentPreview("saved-board"), { mime: "image/png", data: "QUJD" });
  assert.equal(attempts, 2);
});

test("a canonical queue update retains just-sent image bytes for preview without another host request", async (t) => {
  const { store, ws } = await ready(); t.after(() => store.actions.disconnect());
  const base = ws().autoReply!;
  ws().autoReply = (message, socket) => {
    if (message.type !== "chat.send") return base(message, socket);
    const attachments = message.attachments.map((item: any) => item.kind === "image" ? { ...item, data: undefined, artifactId: "saved-original", path: "/saved/original.png" } : item);
    socket.receive({ type: "chat.accepted", reqId: message.reqId, chatId: message.chatId, messageId: message.messageId, queued: false });
    socket.receive({ type: "chat.queue", chatId: message.chatId, items: [{ messageId: message.messageId, text: message.text, attachmentDetails: attachments }] });
    socket.receive({ type: "chat.user_message", chatId: message.chatId, messageId: message.messageId, text: message.text, attachments });
  };
  store.setState({ draftAttachments: [{ id: "image-draft", kind: "image", name: "Reference.png", mime: "image/png", data: "QUJD", size: 3, status: "ready" }] });
  assert.equal(await store.actions.send("Use this reference"), true);
  const chat = store.getState().activeChat!;
  store.setState({ connection: "disconnected" });
  assert.deepEqual(await store.actions.loadAttachmentPreview("saved-original", chat.conversationId || chat.chatId), { mime: "image/png", data: "QUJD" });
  assert.equal(ws().sentOfType("chat.attachment_preview").length, 0);
});

test("selection with too many pairs is rejected visibly, while 15 layers send with all 15 screenshots", async () => {
  const { store, ws, bridge } = await ready();
  selectCard(bridge, 23);
  assert.equal(await store.actions.attachSelection(), false);
  assert.match(store.getState().attachError!, /fewer layers/);
  assert.equal(store.getState().draftAttachments.length, 0);
  selectCard(bridge, 15);
  assert.equal(await store.actions.attachSelection(), true);
  const d = store.getState().draftAttachments;
  assert.equal(d.filter((x) => x.kind === "node").length, 15);
  assert.equal(d.filter((x) => x.kind === "image").length, 15);
  assert.equal(await store.actions.send(""), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.equal(sent.attachments.filter((a: any) => a.kind === "node").length, 15);
  assert.equal(sent.attachments.filter((a: any) => a.kind === "image").length, 15);
  assert.equal(sent.attachments.length, 30);
  store.actions.disconnect();
});

test("attachSelection with nothing selected shows a notice; screenshot timeout keeps the layers", async () => {
  const { store, bridge } = await ready({ selectionTimeoutMs: 30 });
  assert.equal(await store.actions.attachSelection(), false);
  assert.match(store.getState().attachError ?? "", /Select a layer/);
  assert.equal(store.getState().draftAttachments.length, 0);
  bridge.emit({ type: "chat/selection", nodes: [{ id: "1:2", name: "Card", type: "FRAME" }] });
  assert.equal(await store.actions.attachSelection(), true);
  assert.deepEqual(store.getState().draftAttachments.map((x) => x.kind), ["node"]);
  store.actions.disconnect();
});

test("configureChat saves defaults and configures non-model options on an active chat", async () => {
  const { store, ws, bridge } = await ready();
  store.actions.configureChat({ permissionMode: "plan" });
  assert.equal(store.getState().settings.permissionMode, "plan");
  assert.equal((bridge.storage["settings"] as any).permissionMode, "plan");
  assert.equal(ws().sentOfType("chat.configure").length, 0);
  await store.actions.startChat();
  const chatId = store.getState().activeChat!.chatId;
  assert.equal(ws().sentOfType("chat.start")[0].permissionMode, "plan");
  store.actions.configureChat({ transport: "mcp", permissionMode: "auto" });
  await tick();
  const configuration = ws().sentOfType("chat.configure")[0];
  assert.equal(configuration.chatId, chatId);
  assert.equal(configuration.transport, "mcp");
  assert.equal(configuration.permissionMode, "auto");
  assert.ok(configuration.reqId);
  assert.equal("model" in configuration, false);
  assert.equal(store.getState().settings.transport, "mcp");
  assert.equal(store.getState().activeChat!.transport, "mcp");
  assert.equal(store.getState().activeChat!.permissionMode, "auto");
  store.actions.disconnect();
});

test("native model replacement clears effort unsupported by its target model", async () => {
  const { store, ws } = await ready();
  await store.actions.listModels("claude"); // [{id:"m", efforts:["low"]}]
  store.actions.configureChat({ model: "m", effort: "low" });
  assert.equal(store.getState().settings.effort.claude, "low");
  await store.actions.startChat();
  const original = store.getState().activeChat!.chatId;
  assert.equal(await store.actions.requestModelChange("claude", "other"), true);
  assert.notEqual(store.getState().activeChat!.chatId, original);
  assert.equal(store.getState().activeChat!.model, "other");
  assert.equal(store.getState().activeChat!.effort, "");
  const replacement = ws().sentOfType("chat.start")[1];
  assert.equal(replacement.model, "other");
  assert.equal(replacement.effort, undefined);
  assert.equal(ws().sentOfType("chat.configure").length, 0);
  assert.equal(ws().sentOfType("chat.close").length, 0);
  assert.equal(ws().sentOfType("chat.detach").length, 0);
  store.actions.disconnect();
});

test("setAgent without a chat only saves; with a chat it restarts on the new agent", async () => {
  const { store, ws } = await ready();
  assert.equal(await store.actions.setAgent("codex"), true);
  assert.equal(store.getState().settings.agent, "codex");
  assert.equal(store.getState().settings.model.codex, "m"); // first listed model adopted
  assert.equal(ws().sentOfType("chat.start").length, 0);
  await store.actions.startChat();
  const first = store.getState().activeChat!.chatId;
  assert.equal(ws().sentOfType("chat.start")[0].agent, "codex");
  assert.equal(await store.actions.setAgent("claude"), true);
  assert.equal(ws().sentOfType("chat.close").length, 0);
  assert.equal(ws().sentOfType("chat.detach").length, 0);
  assert.equal(ws().sentOfType("chat.start")[1].agent, "claude");
  assert.equal(ws().sentOfType("chat.start")[1].model, "sonnet");
  assert.equal(store.getState().activeChat!.messages.length, 0);
  store.actions.disconnect();
});

test("resizeWindow clamps and posts chat/resize", async () => {
  const { store, bridge } = await ready();
  assert.deepEqual(store.actions.resizeWindow(100, 9999), { width: 320, height: 1400 });
  assert.deepEqual(bridge.posted.filter((m) => m.type === "chat/resize").pop(), { type: "chat/resize", width: 320, height: 1400 });
  assert.deepEqual(store.actions.resizeWindow(700.4, 650), { width: 700, height: 650 });
  store.actions.disconnect();
});

test("send without selection is text only and does not ask for an export", async () => {
  const { store, ws, bridge } = await ready();
  assert.equal(await store.actions.send("hello"), true); // auto-starts the chat
  assert.deepEqual(ws().sentOfType("chat.send")[0].attachments, []);
  assert.equal(bridge.posted.some((m) => m.type === "chat/export-selection"), false);
  store.actions.abort();
  assert.equal(ws().sentOfType("chat.abort").length, 1);
  store.actions.disconnect();
});

test("changing the folder clears the visible chat without closing its durable record", async () => {
  const { store, ws } = await ready();
  await store.actions.checkFolder("C:/proj");
  await store.actions.startChat();
  const chatId = store.getState().activeChat!.chatId;
  assert.equal(store.getState().folderCheck?.sessions.claude.length, 1);
  store.actions.setSetting("folder", "C:/elsewhere");
  assert.equal(store.getState().activeChat, null);
  assert.equal(store.getState().folderCheck, null);
  assert.deepEqual(ws().sentOfType("chat.close"), []);
  assert.ok(chatId);
  // same folder again does nothing
  await store.actions.startChat();
  store.actions.setSetting("folder", "C:/elsewhere");
  assert.notEqual(store.getState().activeChat, null);
  store.actions.disconnect();
});

test("newChat leaves the old chat running in the background and starts a fresh one", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat();
  const first = store.getState().activeChat!.chatId;
  assert.equal(await store.actions.newChat(), true);
  assert.notEqual(store.getState().activeChat!.chatId, first);
  assert.equal(ws().sentOfType("chat.close").length, 0);
  assert.equal(ws().sentOfType("chat.detach").length, 0);
  store.actions.disconnect();
});

test("reconnect resumes the chat with its session id", async () => {
  const { store } = await ready();
  await store.actions.startChat();
  const chatId = store.getState().activeChat!.chatId;
  FakeWebSocket.last().drop();
  assert.equal(store.getState().connection, "disconnected");
  await tick(60);
  assert.equal(store.getState().connection, "connected");
  const second = FakeWebSocket.last();
  const start = second.sentOfType("chat.start")[0];
  assert.equal(start.chatId, chatId);
  assert.equal(start.sessionId, "sess-1");
  const kinds = store.getState().activeChat!.messages.map((m) => m.kind);
  assert.deepEqual(kinds, ["notice", "notice"]);
  store.actions.disconnect();
});

test("pickFiles adds file attachments with real paths; send includes and clears them", async () => {
  const { store, ws } = await ready();
  assert.equal(await store.actions.pickFiles(), 2);
  const d = store.getState().draftAttachments;
  assert.deepEqual(d.map((x) => x.kind === "file" && [x.name, x.path]), [
    ["design.png", "C:/proj/design.png"],
    ["brief.pdf", "D:/docs/brief.pdf"],
  ]);
  // same path is not added twice
  assert.equal(await store.actions.pickFiles(), 0);
  assert.equal(store.getState().draftAttachments.length, 2);
  // attachments alone are enough to send
  assert.equal(await store.actions.send(""), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.equal(sent.text, "");
  assert.deepEqual(
    sent.attachments.map((a: any) => [a.kind, a.path]),
    [["file", "C:/proj/design.png"], ["file", "D:/docs/brief.pdf"]],
  );
  const msg = store.getState().activeChat!.messages.find((m) => m.kind === "user");
  assert.equal(msg && msg.kind === "user" && msg.extras?.length, 2);
  assert.deepEqual(msg && msg.kind === "user" && msg.attachments, { nodes: 0, names: [], image: false });
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("pickFiles reports cancel and host errors", async () => {
  const { store, ws } = await ready();
  const base = ws().autoReply!;
  ws().autoReply = (m, w) => {
    if (m.type === "file.pick") w.receive({ type: "file.picked", paths: [], error: "no dialog available", reqId: m.reqId });
    else base(m, w);
  };
  assert.equal(await store.actions.pickFiles(), 0);
  assert.equal(store.getState().attachError, "no dialog available");
  ws().autoReply = (m, w) => {
    if (m.type === "file.pick") w.receive({ type: "file.picked", paths: [], cancelled: true, reqId: m.reqId });
    else base(m, w);
  };
  assert.equal(await store.actions.pickFiles(), 0);
  assert.equal(store.getState().attachError, null);
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("attachPastedFile: small image inline, other file uploaded, send includes both", async () => {
  const { store, ws } = await ready();
  const png = new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
  assert.equal(await store.actions.attachPastedFile(png), true);
  const pdf = new File(["hello"], "notes.txt", { type: "text/plain" });
  assert.equal(await store.actions.attachPastedFile(pdf), true);
  const d = store.getState().draftAttachments;
  assert.equal(d.length, 2);
  assert.equal(d[0].kind === "image" && d[0].data, "AQID");
  assert.equal(d[1].kind === "file" && d[1].status, "ready");
  assert.equal(d[1].kind === "file" && d[1].path, "C:/state/uploads/x1/notes.txt");
  const up = ws().sentOfType("file.upload")[0];
  assert.equal(up.name, "notes.txt");
  assert.equal(up.data, Buffer.from("hello").toString("base64"));
  assert.equal(ws().sentOfType("file.upload").length, 1);

  assert.equal(await store.actions.send("look"), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.deepEqual(sent.attachments.map((a: any) => a.kind), ["image", "file"]);
  assert.equal(sent.attachments[0].mime, "image/png");
  assert.equal(sent.attachments[1].path, "C:/state/uploads/x1/notes.txt");
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("attachPastedFile: big image uploads, over 25 MB rejected, failed upload removed", async () => {
  const { store, ws } = await ready();
  const bigImage = new File([new Uint8Array(6 * 1024 * 1024)], "big.png", { type: "image/png" });
  assert.equal(await store.actions.attachPastedFile(bigImage), true);
  assert.equal(store.getState().draftAttachments[0].kind, "file");
  assert.equal(ws().sentOfType("file.upload").length, 1);

  const huge = new File([new Uint8Array(26 * 1024 * 1024)], "huge.zip", { type: "application/zip" });
  assert.equal(await store.actions.attachPastedFile(huge), false);
  assert.match(store.getState().attachError!, /25 MB/);
  assert.equal(ws().sentOfType("file.upload").length, 1);

  const bad = new File(["x"], "boom.bin");
  assert.equal(await store.actions.attachPastedFile(bad), false);
  assert.match(store.getState().attachError!, /disk full/);
  assert.equal(store.getState().draftAttachments.length, 1);
  store.actions.disconnect();
});

test("removeAttachment drops a draft; send waits for uploads and ignores empty input", async () => {
  const { store, ws } = await ready();
  assert.equal(await store.actions.send(""), false);
  await store.actions.attachPastedFile(new File([new Uint8Array([9])], "a.png", { type: "image/png" }));
  const id = store.getState().draftAttachments[0].id;
  store.actions.removeAttachment(id);
  assert.equal(store.getState().draftAttachments.length, 0);

  store.setState({ draftAttachments: [{ id: "u1", kind: "file", name: "slow.bin", status: "uploading" }] });
  assert.equal(await store.actions.send("hi"), false);
  assert.match(store.getState().attachError!, /uploads/);
  assert.equal(ws().sentOfType("chat.send").length, 0);
  store.actions.disconnect();
});

test("quotes: add, dedupe, remove, send with the next message and clear", async () => {
  const { store, ws } = await ready();
  store.actions.addQuote("agent", "  line one \n line two ");
  store.actions.addQuote("agent", "line one\nline two");
  store.actions.addQuote("user", "   ");
  store.actions.addQuote("user", "my words");
  const quotes = store.getState().draftAttachments;
  assert.deepEqual(quotes.map((q) => q.kind), ["quote", "quote"]);
  store.actions.removeAttachment(quotes[1].id);
  assert.equal(store.getState().draftAttachments.length, 1);
  store.actions.addQuote("user", "my words");
  assert.equal(await store.actions.send(""), true); // a quote alone is enough to send
  const sent = ws().sentOfType("chat.send")[0];
  assert.deepEqual(sent.attachments.map((a: any) => [a.kind, a.speaker, a.text]), [
    ["quote", "agent", "line one\nline two"],
    ["quote", "user", "my words"],
  ]);
  assert.equal(store.getState().draftAttachments.length, 0);
  store.actions.disconnect();
});

test("quotes record the source message and its user turn, and drop the turn when history is truncated", async () => {
  const { store, ws } = await ready();
  assert.equal(await store.actions.startChat({ sessionId: null }), true);
  const user = (n: number) => ({ id: "u:m" + n, kind: "user" as const, text: "prompt " + n, attachments: { nodes: 0, names: [], image: false } });
  const reply = (n: number) => ({ id: "event-" + n, kind: "assistant" as const, text: "reply " + n });
  const withMessages = (messages: any[]) => store.setState({ activeChat: { ...store.getState().activeChat!, messages } });
  withMessages([user(1), reply(1), user(2), { id: "tool-1", kind: "tool", toolUseId: "t", name: "x", input: {}, status: "ok" }, reply(2)]);
  store.actions.addQuote("agent", "from the second reply", "event-2");
  store.actions.addQuote("agent", "from the first reply", "event-1");
  store.actions.addQuote("user", "my second prompt", "u:m2");
  store.actions.addQuote("agent", "from the first reply", "event-2"); // same text, different message: kept
  store.actions.addQuote("agent", "from the first reply", "event-1"); // exact duplicate: ignored
  const drafts = store.getState().draftAttachments as any[];
  assert.deepEqual(drafts.map((d) => [d.messageId, d.turn]), [["event-2", 2], ["event-1", 1], ["u:m2", 2], ["event-2", 2]]);
  assert.equal(await store.actions.send(""), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.deepEqual(sent.attachments.map((a: any) => [a.messageId, a.turn]), [["event-2", 2], ["event-1", 1], ["u:m2", 2], ["event-2", 2]]);
  withMessages([{ id: "h-truncated", kind: "notice", text: "Earlier messages not shown" }, user(5), reply(5)]);
  store.actions.addQuote("agent", "after truncation", "event-5");
  const [truncated] = store.getState().draftAttachments as any[];
  assert.equal(truncated.messageId, "event-5");
  assert.equal(truncated.turn, undefined);
  store.actions.disconnect();
});

test("figmaToken status follows the host and resets on disconnect", async () => {
  const { store } = await ready();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(store.getState().figmaToken, "present");
  store.actions.disconnect();
  assert.equal(store.getState().figmaToken, "unknown");
});

test("resuming an existing session loads history; new chat does not", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat({ sessionId: null });
  await tick(10);
  assert.equal(ws().sentOfType("chat.history").length, 0);
  await store.actions.startChat({ sessionId: "old" });
  await tick(10);
  const h = ws().sentOfType("chat.history");
  assert.equal(h.length, 1);
  assert.equal(h[0].sessionId, "old");
  assert.equal(h[0].folder, "C:/proj");
  const m = store.getState().activeChat!.messages;
  assert.deepEqual(m.map((x) => x.id), ["h-0", "h-1", "h-2"]);
  assert.deepEqual(m.map((x) => x.kind), ["user", "assistant", "tool"]);
  store.actions.disconnect();
});

test("history is not duplicated on reconnect", async () => {
  const { store } = await ready();
  await store.actions.startChat({ sessionId: "old" });
  await tick(10);
  assert.equal(store.getState().activeChat!.messages.length, 3);
  FakeWebSocket.last().drop();
  await tick(100);
  const msgs = store.getState().activeChat!.messages;
  assert.equal(msgs.filter((x) => x.id === "h-0").length, 1);
  assert.equal(FakeWebSocket.last().sentOfType("chat.history").length, 0);
  store.actions.disconnect();
});

test("history reply is ignored when the chat switched, live rows keep order", async () => {
  const { store, ws } = await ready();
  const base = ws().autoReply!;
  const held: any[] = [];
  ws().autoReply = (msg, w) => (msg.type === "chat.history" ? held.push([msg, w]) : base(msg, w));
  await store.actions.startChat({ sessionId: "old" });
  await tick(10);
  await store.actions.startChat({ sessionId: null });
  const chatId = store.getState().activeChat!.chatId;
  const [msg, w] = held[0];
  w.receive({ type: "chat.history", reqId: msg.reqId, items: [{ kind: "user", text: "x" }] });
  await tick(10);
  assert.equal(store.getState().activeChat!.chatId, chatId);
  assert.equal(store.getState().activeChat!.messages.length, 0);
  store.actions.disconnect();
});

test("history goes before live rows that arrive while loading; truncated adds notice", async () => {
  const { store, ws } = await ready();
  const base = ws().autoReply!;
  const held: any[] = [];
  ws().autoReply = (msg, w) => (msg.type === "chat.history" ? held.push([msg, w]) : base(msg, w));
  await store.actions.startChat({ sessionId: "old" });
  const chatId = store.getState().activeChat!.chatId;
  ws().receive({ type: "chat.event", chatId, event: { type: "text", id: "n1", text: "live" } });
  const [msg, w] = held[0];
  w.receive({ type: "chat.history", reqId: msg.reqId, truncated: true, items: [{ kind: "user", text: "old" }] });
  await tick(10);
  const m = store.getState().activeChat!.messages;
  assert.deepEqual(m.map((x) => x.id), ["h-truncated", "h-0", "a:n1"]);
  assert.equal((m[0] as any).text, "Earlier messages not shown");
  store.actions.disconnect();
});

test("history error does not break the chat", async () => {
  const { store, ws } = await ready();
  const base = ws().autoReply!;
  ws().autoReply = (msg, w) =>
    msg.type === "chat.history" ? w.receive({ type: "error", reqId: msg.reqId, message: "nope" }) : base(msg, w);
  assert.equal(await store.actions.startChat({ sessionId: "old" }), true);
  await tick(10);
  const c = store.getState().activeChat!;
  assert.equal(c.starting, false);
  assert.equal(c.messages.length, 0);
  store.actions.disconnect();
});

// ---------- queued messages and steer ----------

async function readyQueue() {
  const ctx = await ready();
  const host = standardHost("good", { queue: true });
  ctx.ws().autoReply = host;
  await ctx.store.actions.startChat();
  const chatId = ctx.store.getState().activeChat!.chatId;
  return { ...ctx, host, chatId };
}

const users = (store: any) => store.getState().activeChat!.messages.filter((m: any) => m.kind === "user").map((m: any) => m.text);

test("idle send is immediate and unchanged: in the transcript at once, no queue, no steer", async () => {
  const { store, ws } = await readyQueue();
  assert.equal(await store.actions.send("first", { steer: true }), true);
  const sent = ws().sentOfType("chat.send")[0];
  assert.equal(typeof sent.messageId, "string");
  assert.ok(sent.messageId.length > 0 && sent.messageId.length <= 64);
  assert.equal("steer" in sent, false);
  assert.deepEqual(users(store), ["first"]);
  assert.deepEqual(store.getState().activeChat!.queue, []);
  store.actions.disconnect();
});

test("send while busy queues: emitted without steer, listed in the queue, not yet in the transcript", async () => {
  const { store, ws } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  assert.equal(store.getState().activeChat!.state, "busy");
  assert.equal(await store.actions.send("second"), true);
  const sent = ws().sentOfType("chat.send")[1];
  assert.equal(sent.text, "second");
  assert.equal("steer" in sent, false);
  await tick(5);
  const q = store.getState().activeChat!.queue;
  assert.deepEqual(q.map((i) => i.text), ["second"]);
  assert.equal(q[0].messageId, sent.messageId);
  assert.deepEqual(users(store), ["first"]);
  store.actions.disconnect();
});

test("send with steer while busy emits steer:true and the message moves into the transcript", async () => {
  const { store, ws } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  await store.actions.send("now!", { steer: true });
  assert.equal(ws().sentOfType("chat.send")[1].steer, true);
  await tick(5);
  assert.deepEqual(users(store), ["first", "now!"]);
  assert.deepEqual(store.getState().activeChat!.queue, []);
  store.actions.disconnect();
});

test("steerQueued sends chat.steer; the steered message joins the transcript first, in host order", async () => {
  const { store, ws } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  await store.actions.send("second");
  await store.actions.send("third");
  await tick(5);
  const [a, b] = store.getState().activeChat!.queue;
  assert.deepEqual([a.text, b.text], ["second", "third"]);
  assert.equal(await store.actions.steerQueued(b.messageId), true);
  const steer = ws().sentOfType("chat.steer")[0];
  assert.equal(steer.messageId, b.messageId);
  assert.ok(steer.reqId);
  await tick(5);
  assert.deepEqual(users(store), ["first", "third"]);
  assert.deepEqual(store.getState().activeChat!.queue.map((i) => i.text), ["second"]);
  assert.equal(await store.actions.steerQueued("nope"), false);
  store.actions.disconnect();
});

test("cancelQueued sends chat.cancel_queued and removes the row; it never reaches the transcript", async () => {
  const { store, ws, host, chatId } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  await store.actions.send("second");
  await tick(5);
  const id = store.getState().activeChat!.queue[0].messageId;
  assert.equal(await store.actions.cancelQueued(id), true);
  assert.equal(ws().sentOfType("chat.cancel_queued")[0].messageId, id);
  assert.deepEqual(store.getState().activeChat!.queue, []);
  await tick(5);
  host.finishTurn(ws(), chatId);
  assert.deepEqual(users(store), ["first"]);
  store.actions.disconnect();
});

test("an error reply to steer or cancel shows a brief notice; chat.queue stays the source of truth", async () => {
  const { store, ws, chatId } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  await store.actions.send("second");
  await tick(5);
  ws().receive({ type: "chat.queue", chatId, items: [{ messageId: "ghost", text: "x" }] });
  assert.equal(await store.actions.steerQueued("ghost"), false);
  await tick(5);
  assert.equal(store.getState().activeChat!.queueNotice, "That message is no longer queued");
  // Unrelated snapshots must not erase an actionable mutation error.
  ws().receive({ type: "chat.queue", chatId, items: [] });
  assert.equal(store.getState().activeChat!.queueNotice, "That message is no longer queued");
  store.actions.disconnect();
});

test("chat.queue replaces the local queue; chat.user_message moves pending messages in send order", async () => {
  const { store, ws, host, chatId } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  await store.actions.send("second");
  await store.actions.send("third");
  await tick(5);
  assert.deepEqual(store.getState().activeChat!.queue.map((i) => i.text), ["second", "third"]);
  ws().receive({ type: "chat.queue", chatId, items: [{ messageId: "other", text: "from elsewhere", attachments: 2 }] });
  assert.deepEqual(store.getState().activeChat!.queue, [{ messageId: "other", text: "from elsewhere", attachments: 2 }]);
  // The authoritative queue provides text even without a local pending send.
  ws().receive({ type: "chat.user_message", chatId, messageId: "other" });
  assert.deepEqual(users(store), ["first", "from elsewhere"]);
  store.actions.disconnect();
  void host;
});

test("queued messages enter the transcript only when the host starts them, with their chips", async () => {
  const { store, ws, host, chatId, bridge } = await readyQueue();
  bridge.emit({ type: "chat/selection", nodes: [{ id: "1:2", name: "Card", type: "FRAME" }] });
  await store.actions.send("first");
  await tick(5);
  await store.actions.attachSelection();
  await store.actions.send("second");
  await store.actions.send("third");
  await tick(5);
  assert.deepEqual(users(store), ["first"]);
  host.finishTurn(ws(), chatId);
  assert.deepEqual(users(store), ["first", "second"]);
  const row = store.getState().activeChat!.messages.filter((m: any) => m.kind === "user")[1] as any;
  assert.equal(row.attachments.nodes, 1);
  assert.deepEqual(store.getState().activeChat!.queue.map((i) => i.text), ["third"]);
  host.finishTurn(ws(), chatId);
  assert.deepEqual(users(store), ["first", "second", "third"]);
  assert.equal(store.getState().activeChat!.state, "busy"); // third is now running
  host.finishTurn(ws(), chatId);
  assert.equal(store.getState().activeChat!.state, "idle");
  store.actions.disconnect();
});

test("a new chat has its own queue and disconnect retains the current authoritative queue", async () => {
  const { store, ws } = await readyQueue();
  await store.actions.send("first");
  await tick(5);
  await store.actions.send("second");
  await tick(5);
  assert.equal(store.getState().activeChat!.queue.length, 1);
  await store.actions.startChat();
  assert.deepEqual(store.getState().activeChat!.queue, []);
  const next = store.getState().activeChat!.chatId;
  ws().autoReply = standardHost("good", { queue: true });
  await store.actions.send("a");
  await tick(5);
  await store.actions.send("b");
  await tick(5);
  assert.equal(store.getState().activeChat!.queue.length, 1);
  ws().drop();
  await tick(2);
  assert.deepEqual(store.getState().activeChat!.queue.map((item) => item.text), ["b"]);
  assert.equal(store.getState().activeChat!.chatId, next);
  store.actions.disconnect();
});

test("a chat in the background keeps reporting running and waiting", async () => {
  const { store, ws } = await ready();
  await store.actions.startChat();
  const first = store.getState().activeChat!;
  const conversationId = "conv-bg";
  assert.equal(await store.actions.newChat(), true);
  ws().receive({ type: "chat.state", chatId: first.chatId, conversationId, state: "busy", queued: 0 });
  assert.equal(store.getState().chatActivity[conversationId]?.running, true);
  ws().receive({ type: "permission.request", chatId: first.chatId, requestId: "r1", tool: "Bash", input: {} });
  assert.equal(store.getState().chatActivity[conversationId]?.waiting, true);
  ws().receive({ type: "chat.state", chatId: first.chatId, conversationId, state: "idle", queued: 0 });
  assert.deepEqual(store.getState().chatActivity[conversationId], { running: false, waiting: false });
  store.actions.disconnect();
});
