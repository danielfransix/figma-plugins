"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");
const { createServer } = require("../server");

function client(port) {
  const ws = new WebSocket("ws://127.0.0.1:" + port, { headers: { Origin: "http://localhost:3000" } });
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    inbox.push(m);
    for (const w of waiters.slice()) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  return {
    ws, inbox,
    open: () => new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); }),
    send: (m) => ws.send(JSON.stringify(m)),
    wait(pred, ms = 3000) {
      const hit = inbox.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout waiting")), ms);
        waiters.push({ pred, resolve: (m) => { clearTimeout(t); resolve(m); } });
      });
    },
  };
}

test("message queue, steer and cancel", async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-q-state-"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-q-work-"));
  const host = await createServer({ port: 0, stateDir, enableFake: true, quiet: true });
  const c = client(host.port);
  t.after(async () => { c.ws.close(); await host.close(); fs.rmSync(stateDir, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); });
  await c.open();
  c.send({ type: "hello", token: host.token, client: "plugin", version: "1" });
  await c.wait((m) => m.type === "hello.ok");

  let n = 0;
  async function startChat() {
    const chatId = "q" + ++n;
    c.send({ type: "chat.start", chatId, folder: work, agent: "fake", sessionId: null, permissionMode: "manual", transport: "cli" });
    await c.wait((m) => m.type === "chat.started" && m.chatId === chatId);
    return chatId;
  }
  const userMsgs = (chatId) => c.inbox.filter((m) => m.type === "chat.user_message" && m.chatId === chatId).map((m) => m.messageId);
  const lastQueue = (chatId) => c.inbox.filter((m) => m.type === "chat.queue" && m.chatId === chatId).pop();
  const ids = (chatId) => lastQueue(chatId).items.map((i) => i.messageId);
  const permFor = (chatId, after = 0) => c.wait((m) => m.type === "permission.request" && m.chatId === chatId && c.inbox.indexOf(m) >= after);
  const idle = (chatId) => c.wait((m) => m.type === "chat.state" && m.chatId === chatId && m.state === "idle" && m.queued === 0 && c.inbox.filter((x) => x.type === "chat.user_message" && x.chatId === chatId).length > 0);

  await t.test("initial empty queue, queue ids, user_message echo", async () => {
    const id = await startChat();
    assert.deepStrictEqual((await c.wait((m) => m.type === "chat.queue" && m.chatId === id)).items, []);
    c.send({ type: "chat.send", chatId: id, text: "one", messageId: "a" });
    const p = await permFor(id);
    c.send({ type: "chat.send", chatId: id, text: "x".repeat(600), messageId: "b", attachments: [{ kind: "quote" }] });
    c.send({ type: "chat.send", chatId: id, text: "three" }); // generated id
    await c.wait((m) => m.type === "chat.queue" && m.chatId === id && m.items.length === 2);
    const q = lastQueue(id);
    assert.strictEqual(q.items[0].messageId, "b");
    assert.strictEqual(q.items[0].text.length, 600);
    assert.strictEqual(q.items[0].attachments, 1);
    assert.ok(q.items[1].messageId && q.items[1].messageId !== "b");
    assert.deepStrictEqual(userMsgs(id), ["a"]);
    c.send({ type: "permission.respond", requestId: p.requestId, allow: true });
    c.send({ type: "chat.close", chatId: id });
    await c.wait((m) => m.type === "chat.queue" && m.chatId === id && m.items.length === 0 && c.inbox.indexOf(m) > c.inbox.findIndex((x) => x.type === "chat.user_message" && x.messageId === "b"));
  });

  await t.test("cancel_queued removes one; unknown id errors", async () => {
    const id = await startChat();
    c.send({ type: "chat.send", chatId: id, text: "one", messageId: "a" });
    await permFor(id);
    c.send({ type: "chat.send", chatId: id, text: "two", messageId: "b" });
    c.send({ type: "chat.send", chatId: id, text: "three", messageId: "c" });
    await c.wait((m) => m.type === "chat.queue" && m.chatId === id && m.items.length === 2);
    c.send({ type: "chat.cancel_queued", chatId: id, messageId: "b", reqId: "r1" });
    const r = await c.wait((m) => m.type === "chat.queue" && m.reqId === "r1");
    assert.deepStrictEqual(r.items.map((i) => i.messageId), ["c"]);
    c.send({ type: "chat.cancel_queued", chatId: id, messageId: "b", reqId: "r2" });
    const e = await c.wait((m) => m.type === "error" && m.reqId === "r2");
    assert.match(e.message, /That message is no longer queued/);
    c.send({ type: "chat.steer", chatId: id, messageId: "nope", reqId: "r3" });
    assert.match((await c.wait((m) => m.type === "error" && m.reqId === "r3")).message, /That message is no longer queued/);
    c.send({ type: "chat.close", chatId: id });
  });

  await t.test("steer reorders, interrupts, sends steered first, keeps rest in order, clears prompt", async () => {
    const id = await startChat();
    c.send({ type: "chat.send", chatId: id, text: "one", messageId: "a" });
    const p = await permFor(id);
    for (const k of ["b", "c", "d"]) c.send({ type: "chat.send", chatId: id, text: k, messageId: k });
    await c.wait((m) => m.type === "chat.queue" && m.chatId === id && m.items.length === 3);
    const mark = c.inbox.length;
    c.send({ type: "chat.steer", chatId: id, messageId: "c", reqId: "s1" });
    c.send({ type: "chat.steer", chatId: id, messageId: "c", reqId: "s2" }); // double steer: no double interrupt
    await c.wait((m) => m.type === "chat.user_message" && m.messageId === "c");
    const seq = c.inbox.slice(mark).filter((m) => m.chatId === id || m.reqId);
    const kinds = seq.map((m) => m.type === "chat.event" ? "event:" + m.event.type + (m.event.isError ? ":err" : "") : m.type === "chat.queue" ? "queue:" + m.items.map((i) => i.messageId).join("") : m.type === "chat.state" ? "state:" + m.state + m.queued : m.type === "chat.user_message" ? "user:" + m.messageId : m.type);
    const doneIdx = kinds.indexOf("event:done");
    assert.ok(doneIdx >= 0, kinds.join(","));
    assert.ok(!kinds.includes("event:done:err"));
    assert.strictEqual(kinds.filter((k) => k === "event:done").length, 1);
    assert.ok(kinds.indexOf("queue:cbd") >= 0 && kinds.indexOf("queue:cbd") < doneIdx);
    assert.ok(kinds.indexOf("user:c") > doneIdx);
    assert.strictEqual(seq[doneIdx].event.result, "Interrupted to send your message");
    assert.deepStrictEqual(ids(id), ["b", "d"]);
    // the old prompt no longer routes
    c.send({ type: "permission.respond", requestId: p.requestId, allow: true, reqId: "pr" });
    await c.wait((m) => m.type === "error" && m.reqId === "pr");
    // steered message now has its own prompt; finish all and check order
    let from = c.inbox.findIndex((m) => m.type === "chat.user_message" && m.messageId === "c");
    for (let i = 0; i < 3; i++) {
      const pr = await c.wait((m) => m.type === "permission.request" && m.chatId === id && c.inbox.indexOf(m) >= from);
      from = c.inbox.indexOf(pr) + 1;
      c.send({ type: "permission.respond", requestId: pr.requestId, allow: true });
      await c.wait((m) => m.type === "chat.event" && m.chatId === id && m.event.type === "done" && c.inbox.indexOf(m) > from);
    }
    await c.wait((m) => m.type === "chat.state" && m.chatId === id && m.state === "idle");
    assert.deepStrictEqual(userMsgs(id), ["a", "c", "b", "d"]);
    c.send({ type: "chat.close", chatId: id });
  });

  await t.test("send with steer:true when busy goes first and interrupts", async () => {
    const id = await startChat();
    c.send({ type: "chat.send", chatId: id, text: "one", messageId: "a" });
    await permFor(id);
    c.send({ type: "chat.send", chatId: id, text: "later", messageId: "b" });
    c.send({ type: "chat.send", chatId: id, text: "now", messageId: "s", steer: true });
    await c.wait((m) => m.type === "chat.user_message" && m.messageId === "s");
    assert.deepStrictEqual(ids(id), ["b"]);
    assert.ok(c.inbox.some((m) => m.type === "chat.event" && m.chatId === id && m.event.result === "Interrupted to send your message"));
    c.send({ type: "chat.close", chatId: id });
  });

  await t.test("steer when idle is harmless; steer with send idle just sends", async () => {
    const id = await startChat();
    c.send({ type: "chat.send", chatId: id, text: "idle", messageId: "a", steer: true });
    const p = await permFor(id);
    assert.deepStrictEqual(userMsgs(id), ["a"]);
    assert.ok(!c.inbox.some((m) => m.chatId === id && m.type === "chat.event" && m.event.result === "Interrupted to send your message"));
    c.send({ type: "permission.respond", requestId: p.requestId, allow: true });
    await c.wait((m) => m.type === "chat.state" && m.chatId === id && m.state === "idle");
    c.send({ type: "chat.steer", chatId: id, messageId: "a", reqId: "i1" });
    await c.wait((m) => m.type === "error" && m.reqId === "i1");
    c.send({ type: "chat.close", chatId: id });
  });

  await t.test("abort still clears the queue", async () => {
    const id = await startChat();
    c.send({ type: "chat.send", chatId: id, text: "one", messageId: "a" });
    await permFor(id);
    c.send({ type: "chat.send", chatId: id, text: "two", messageId: "b" });
    await c.wait((m) => m.type === "chat.queue" && m.chatId === id && m.items.length === 1);
    c.send({ type: "chat.abort", chatId: id });
    await c.wait((m) => m.type === "chat.event" && m.chatId === id && m.event.result === "Stopped by you");
    await c.wait((m) => m.type === "chat.queue" && m.chatId === id && m.items.length === 0);
    c.send({ type: "chat.close", chatId: id });
  });
});
