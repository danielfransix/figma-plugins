import { test } from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { FakeWebSocket, standardHost, tick } from "./fakes.ts";

function make(token = "good") {
  FakeWebSocket.reset();
  const client = new HostClient({
    WebSocketCtor: FakeWebSocket as unknown as WebSocketCtor,
    reconnectBaseMs: 5,
    reconnectMaxMs: 20,
    requestTimeoutMs: 50,
    helloTimeoutMs: 100,
  });
  const auto = standardHost(token);
  return { client, auto };
}

function hookAuto(auto: (m: any, ws: FakeWebSocket) => void) {
  // attach the auto-reply to each socket as soon as it is created
  const push = FakeWebSocket.instances.push.bind(FakeWebSocket.instances);
  FakeWebSocket.instances.push = (...ws: FakeWebSocket[]) => {
    for (const w of ws) w.autoReply = auto;
    return push(...ws);
  };
}

test("handshake ok sends hello and exposes host info", async () => {
  const { client, auto } = make();
  hookAuto(auto);
  const statuses: string[] = [];
  client.onStatus((s) => statuses.push(s));
  const info = await client.connect("ws://x", "good");
  assert.equal(info.hostVersion, "1.0.0");
  assert.equal(client.status, "connected");
  assert.deepEqual(statuses, ["connecting", "connected"]);
  const hello = FakeWebSocket.last().sent[0];
  assert.equal(hello.type, "hello");
  assert.equal(hello.token, "good");
  assert.equal(hello.client, "plugin");
  client.close();
});

test("hello.error reports auth-failed and does not reconnect", async () => {
  const { client, auto } = make();
  hookAuto(auto);
  await assert.rejects(client.connect("ws://x", "nope"), /bad token/);
  assert.equal(client.status, "auth-failed");
  await tick(60);
  assert.equal(FakeWebSocket.instances.length, 1);
});

test("request resolves by reqId, rejects on error and on timeout", async () => {
  const { client, auto } = make();
  hookAuto(auto);
  await client.connect("ws://x", "good");
  const r = await client.request({ type: "models.list", agent: "claude" });
  assert.equal(r.type, "models");
  const ws = FakeWebSocket.last();
  ws.autoReply = (m, w) => w.receive({ type: "error", reqId: m.reqId, message: "boom" });
  await assert.rejects(client.request({ type: "folders.list" }), /boom/);
  ws.autoReply = null;
  await assert.rejects(client.request({ type: "folders.list" }), /timed out/);
  client.close();
});

test("subscribers receive host messages", async () => {
  const { client, auto } = make();
  hookAuto(auto);
  await client.connect("ws://x", "good");
  const seen: string[] = [];
  const off = client.onMessage((m) => seen.push(m.type));
  FakeWebSocket.last().receive({ type: "chat.state", chatId: "c", state: "busy", queued: 0 });
  off();
  FakeWebSocket.last().receive({ type: "chat.state", chatId: "c", state: "idle", queued: 0 });
  assert.deepEqual(seen, ["chat.state"]);
  client.close();
});

test("reconnects with backoff after a drop and reports reconnected", async () => {
  const { client, auto } = make();
  hookAuto(auto);
  await client.connect("ws://x", "good");
  const infos: Array<{ s: string; re?: boolean }> = [];
  client.onStatus((s, i) => infos.push({ s, re: i && i.reconnected }));
  FakeWebSocket.last().drop();
  assert.equal(client.status, "disconnected");
  await tick(40);
  assert.equal(FakeWebSocket.instances.length, 2);
  assert.equal(client.status, "connected");
  assert.deepEqual(infos[infos.length - 1], { s: "connected", re: true });
  client.close();
});

test("close is clean: no reconnect, pending rejected", async () => {
  const { client, auto } = make();
  hookAuto(auto);
  await client.connect("ws://x", "good");
  FakeWebSocket.last().autoReply = null;
  const p = client.request({ type: "folders.list" });
  client.close();
  await assert.rejects(p, /closed/);
  assert.equal(client.status, "disconnected");
  await tick(40);
  assert.equal(FakeWebSocket.instances.length, 1);
});
