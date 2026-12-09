"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");
const { createServer } = require("../server");

function client(port, origin) {
  const ws = new WebSocket("ws://127.0.0.1:" + port, origin === undefined ? {} : { headers: { Origin: origin } });
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    inbox.push(m);
    for (const w of waiters.slice()) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const c = {
    ws, inbox,
    open: () => new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); ws.once("unexpected-response", (q, r) => rej(Object.assign(new Error("status"), { status: r.statusCode }))); }),
    send: (m) => ws.send(JSON.stringify(m)),
    wait(pred, ms = 3000) {
      const hit = inbox.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout waiting")), ms);
        waiters.push({ pred, resolve: (m) => { clearTimeout(t); resolve(m); } });
      });
    },
    closed: () => new Promise((r) => (ws.readyState === 3 ? r() : ws.once("close", r))),
  };
  return c;
}

test("host smoke", async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-host-state-"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-host-work-"));
  const host = await createServer({ port: 0, stateDir, enableFake: true, quiet: true });
  t.after(async () => { await host.close(); fs.rmSync(stateDir, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); });

  await t.test("bad origin rejected with 403", async () => {
    const c = client(host.port, "https://evil.example");
    await assert.rejects(c.open(), (e) => e.status === 403);
  });

  await t.test("bad token rejected, closes after 3", async () => {
    const c = client(host.port);
    await c.open();
    c.send({ type: "hello", token: "nope", client: "plugin", version: "1" });
    const r = await c.wait((m) => m.type === "hello.error");
    assert.ok(r.reason);
    c.send({ type: "hello", token: "nope" });
    c.send({ type: "hello", token: "nope" });
    await c.closed();
  });

  await t.test("message before hello closes", async () => {
    const c = client(host.port);
    await c.open();
    c.send({ type: "folders.list" });
    await c.closed();
  });

  const c = client(host.port, "http://localhost:3000");
  await c.open();
  c.send({ type: "hello", token: host.token, client: "plugin", version: "1" });
  const ok = await c.wait((m) => m.type === "hello.ok");
  assert.ok(ok.agents && "claude" in ok.agents && "codex" in ok.agents);

  await t.test("folder.check", async () => {
    c.send({ type: "folder.check", reqId: 1, path: '  "' + work + '"  ' });
    const r = await c.wait((m) => m.type === "folder.result" && m.reqId === 1);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.path, path.resolve(work));
    assert.ok(Array.isArray(r.sessions.claude) && r.sessions.fake.length === 2);
    c.send({ type: "folder.check", reqId: 2, path: path.join(work, "missing") });
    const bad = await c.wait((m) => m.type === "folder.result" && m.reqId === 2);
    assert.strictEqual(bad.ok, false);
    c.send({ type: "folders.list", reqId: 3 });
    const l = await c.wait((m) => m.type === "folders" && m.reqId === 3);
    assert.deepStrictEqual(l.folders, [path.resolve(work)]);
  });

  await t.test("models.list", async () => {
    c.send({ type: "models.list", reqId: 4, agent: "fake" });
    const r = await c.wait((m) => m.type === "models" && m.reqId === 4);
    assert.strictEqual(r.models.length, 2);
  });

  await t.test("chat flow with queue, permission, question", async () => {
    c.send({ type: "chat.start", chatId: "c1", folder: work, agent: "fake", sessionId: null, model: "fake-fast", permissionMode: "manual", transport: "cli" });
    await c.wait((m) => m.type === "chat.started" && m.chatId === "c1");
    c.send({ type: "chat.send", chatId: "c1", text: "first", attachments: [] });
    c.send({ type: "chat.send", chatId: "c1", text: "ask me second", attachments: [] });
    const busy = await c.wait((m) => m.type === "chat.state" && m.chatId === "c1" && m.state === "busy" && m.queued === 1);
    assert.ok(busy);
    const p1 = await c.wait((m) => m.type === "permission.request");
    assert.strictEqual(p1.tool, "Bash");
    // second message must not have started yet
    assert.ok(!c.inbox.some((m) => m.type === "chat.event" && m.event.type === "text" && /Working on: ask me/.test(m.event.text)));
    c.send({ type: "permission.respond", requestId: p1.requestId, allow: true });
    await c.wait((m) => m.type === "chat.event" && m.event.type === "done");
    const p2 = await c.wait((m) => m.type === "permission.request" && m.requestId !== p1.requestId);
    assert.ok(c.inbox.some((m) => m.type === "chat.event" && /Working on: ask me/.test(m.event.text || "")));
    c.send({ type: "permission.respond", requestId: p2.requestId, allow: true });
    const q = await c.wait((m) => m.type === "question.request");
    assert.strictEqual(q.questions[0].options.length, 2);
    c.send({ type: "question.respond", requestId: q.requestId, answers: { "Which one?": "A" } });
    const chosen = await c.wait((m) => m.type === "chat.event" && /You chose/.test(m.event.text || ""));
    assert.match(chosen.event.text, /"A"/);
    await c.wait((m) => m.type === "chat.state" && m.state === "idle" && m.queued === 0);
  });

  await t.test("abort", async () => {
    c.inbox.length = 0;
    c.send({ type: "chat.send", chatId: "c1", text: "abort me", attachments: [] });
    await c.wait((m) => m.type === "permission.request");
    c.send({ type: "chat.abort", chatId: "c1" });
    const done = await c.wait((m) => m.type === "chat.event" && m.event.type === "done" && m.event.result === "Stopped by you");
    assert.ok(done);
    await c.wait((m) => m.type === "chat.state" && m.state === "idle");
    c.send({ type: "chat.close", chatId: "c1" });
  });

  c.ws.close();
});
