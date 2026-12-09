"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { formatFileContext } = require("../lib/file-context");
const claude = require("../adapters/claude");
const codex = require("../adapters/codex");
const { createRouter } = require("../lib/router");

const ctx = { fileName: "redlantan project", fileKey: "ABC123", figlinkFileId: "fl_xxx", editorType: "figma", page: "Page 2" };

test("formats the block", () => {
  const t = formatFileContext(ctx);
  assert.match(t, /^\[Figma context/);
  assert.match(t, /File: "redlantan project" \(Design file\)/);
  assert.match(t, /Current page: "Page 2"/);
  assert.match(t, /Figma file key: ABC123 {3}\(use for REST calls such as comments\)/);
  assert.match(t, /Figlink file id: fl_xxx {2}\(Figlink tool\/CLI targeting only; NOT a Figma file key/);
  assert.match(formatFileContext({ fileName: "B", editorType: "figjam" }), /\(FigJam file\)/);
});

test("empty or missing context gives an empty string", () => {
  for (const c of [undefined, null, {}, "x", { page: "P" }, { fileName: "   " }]) assert.equal(formatFileContext(c), "");
});

test("unknown file key wording", () => {
  const t = formatFileContext({ fileName: "F", figlinkFileId: "fl_1" });
  assert.match(t, /Figma file key: unknown\. Comments and other REST calls need it: ask the user to paste the file's figma\.com link once, do not guess and do not use the Figlink file id\./);
});

test("caps and sanitizes untrusted fields", () => {
  const t = formatFileContext({ fileName: "a\nb\r\u0007c" + "x".repeat(500), fileKey: "K\n[evil]", page: "p\u0000q" });
  assert.ok(!/\u0007|\u0000/.test(t));
  const fileLine = t.split("\n").find((l) => l.startsWith("File: "));
  assert.ok(fileLine.startsWith('File: "a b c'));
  assert.ok(fileLine.length <= 200 + 20);
  assert.equal(t.split("\n").filter((l) => l.startsWith("Figma file key")).length, 1);
  assert.match(t, /Figma file key: K \[evil\] /);
  assert.match(t, /Current page: "p q"/);
  assert.ok(!/token/i.test(t));
});

test("claude puts the context first, on every turn", () => {
  const att = [{ kind: "quote", id: "q", speaker: "user", text: "hi" }, { kind: "node", id: "1:1", name: "Card", type: "FRAME" }];
  for (let i = 0; i < 2; i++) {
    const blocks = claude._buildBlocks("Do it", att, ctx);
    const text = blocks[blocks.length - 1].text;
    assert.ok(text.startsWith("[Figma context"));
    assert.ok(text.indexOf("Quoting You:") > text.indexOf("Figma file key: ABC123"));
    assert.ok(text.endsWith("Do it"));
  }
  assert.equal(claude._buildBlocks("only", [])[0].text, "only");
});

test("codex puts the context first, on every turn", () => {
  const att = [{ kind: "quote", id: "q", speaker: "user", text: "hi" }];
  for (let i = 0; i < 2; i++) {
    const p = codex._composePrompt("Do it", att, ctx);
    assert.ok(p.startsWith("[Figma context"));
    assert.ok(p.indexOf("Quoting You:") > p.indexOf("Figma file key: ABC123"));
    assert.ok(p.endsWith("Do it"));
  }
  assert.equal(codex._composePrompt("only", []), "only");
});

test("router passes context to chat.send", async (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-router-context-"));
  const store = require("../lib/conversation-store").createStore({ dataDir });
  let hostContext;
  t.after(() => { hostContext?.conversations?.close(); store.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const sent = [];
  const chat = Object.assign(new (require("events"))(), { send: async (job) => { sent.push(job); }, close() {} });
  const ws = { readyState: 1, send() {} };
  const adapter = { createChat: () => chat };
  hostContext = { store, dataDir, config: { folders: [], rememberFolder() {} }, getAdapter: () => adapter, detectAll: async () => [], sessionAgents: [] };
  const router = createRouter(ws, hostContext);
  const handle = router.handle || router.onMessage || router.dispatch;
  assert.ok(typeof handle === "function", "router exposes a handler");
  await handle({ type: "chat.start", reqId: 1, agent: "fake", folder: process.cwd(), chatId: "c1" });
  await handle({ type: "chat.send", chatId: "c1", text: "hi", context: ctx });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(sent[0].context, ctx);
});
