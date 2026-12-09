"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");
const { createServer } = require("../server");
const claude = require("../adapters/claude");
const { formatCommentBlocks } = require("../lib/comment-prompt");

const comment = {
  kind: "comment", id: "c1", fileKey: "K", author: "ana", message: "Make this blue", resolved: false, nodeId: "1:2",
  replies: [{ author: "bo", message: "Agreed" }],
};

test("formatCommentBlocks formats open, resolved, node and replies", () => {
  const out = formatCommentBlocks([comment, { kind: "comment", author: { handle: "cy" }, message: "Done", resolved: true, replies: [] }, { kind: "file", path: "x" }]);
  assert.strictEqual(out, 'Figma comment by ana (open) on node 1:2: "Make this blue"\n  Reply by bo: "Agreed"\n\nFigma comment by cy (resolved): "Done"');
  assert.strictEqual(formatCommentBlocks([{ kind: "file", path: "x" }]), "");
  assert.strictEqual(formatCommentBlocks(undefined), "");
});

test("claude puts comment blocks before the message and after nothing else", () => {
  const blocks = claude._buildBlocks("Fix it", [comment]);
  assert.match(blocks[blocks.length - 1].text, /^Figma comment by ana \(open\) on node 1:2: "Make this blue"\n {2}Reply by bo: "Agreed"\n\nFix it$/);
});

async function connect(t, comments, getFigmaToken) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-cm-"));
  const host = await createServer({ port: 0, stateDir, enableFake: true, quiet: true, comments, getFigmaToken });
  t.after(async () => { await host.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });
  const ws = new WebSocket("ws://127.0.0.1:" + host.port, { headers: { Origin: "http://localhost:3000" } });
  const inbox = [];
  ws.on("message", (raw) => inbox.push(JSON.parse(raw.toString())));
  const send = (m) => ws.send(JSON.stringify(m));
  const wait = async (pred) => {
    for (let i = 0; i < 100; i++) { const h = inbox.find(pred); if (h) return h; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error("timeout");
  };
  await new Promise((r) => ws.once("open", r));
  send({ type: "hello", token: host.token, client: "plugin", version: "1" });
  await wait((m) => m.type === "hello.ok");
  t.after(() => ws.close());
  return { send, wait };
}

test("comments.list and comments.reply use the injected client", async (t) => {
  const calls = [];
  const { send, wait } = await connect(t, {
    listComments: async (k) => { calls.push(["list", k]); return [{ id: "c1", replies: [] }]; },
    addComment: async (k, o) => { calls.push(["add", k, o]); return { id: "c2" }; },
  });
  send({ type: "comments.list", reqId: "a", fileKey: "K" });
  const r = await wait((m) => m.reqId === "a");
  assert.deepStrictEqual(r, { type: "comments.listed", reqId: "a", comments: [{ id: "c1", replies: [] }] });
  send({ type: "comments.reply", reqId: "b", fileKey: "K", parentId: "c1", message: "hi" });
  const p = await wait((m) => m.reqId === "b");
  assert.strictEqual(p.type, "comments.replied");
  assert.deepStrictEqual(calls[1], ["add", "K", { message: "hi", parentId: "c1" }]);
});

test("auth failures come back as FIGMA_AUTH with the .env hint", async (t) => {
  const { send, wait } = await connect(t, {
    listComments: async () => { const e = new Error("No Figma token."); e.code = "FIGMA_AUTH"; throw e; },
  });
  send({ type: "comments.list", reqId: "a", fileKey: "K" });
  const e = await wait((m) => m.reqId === "a");
  assert.strictEqual(e.type, "error");
  assert.strictEqual(e.code, "FIGMA_AUTH");
  assert.match(e.message, /FIGMA_TOKEN in figlink-codebase\/\.env/);
  send({ type: "comments.list", reqId: "b" });
  const b = await wait((m) => m.reqId === "b");
  assert.strictEqual(b.code, "BAD_REQUEST");
});

test("figma.token.status reports whether a token is present, without sending it", async (t) => {
  let tok = "";
  const { send, wait } = await connect(t, null, () => tok);
  send({ type: "figma.token.status", reqId: "a" });
  assert.deepStrictEqual(await wait((m) => m.reqId === "a"), { type: "figma.token", reqId: "a", present: false });
  tok = "secret-token";
  send({ type: "figma.token.status", reqId: "b" });
  const r = await wait((m) => m.reqId === "b");
  assert.deepStrictEqual(r, { type: "figma.token", reqId: "b", present: true });
  assert.ok(!JSON.stringify(r).includes("secret-token"));
});
