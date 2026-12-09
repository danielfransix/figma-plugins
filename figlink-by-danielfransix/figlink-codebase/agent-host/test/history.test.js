"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const WebSocket = require("ws");
const { createServer } = require("../server");

function fixtureAdapter(name, home) {
  const filename = path.resolve(__dirname, "../adapters", name + ".js");
  const adapterRequire = createRequire(filename);
  const context = {
    module: { exports: {} },
    require: (id) => id === "os" || id === "node:os" ? { ...os, homedir: () => home } : adapterRequire(id),
    process: { env: {}, platform: process.platform },
    Buffer, console, setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  return context.module.exports;
}

function fixtureHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-history-fixtures-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function writeLines(file, records) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function claudeSetup(t) {
  const home = fixtureHome(t);
  const adapter = fixtureAdapter("claude", home);
  const folder = path.join(home, "project");
  const dir = path.join(home, ".claude", "projects", adapter._encodeFolder(folder));
  return { home, adapter, folder, dir };
}

test("Claude history pairs tools, skips noise", async (t) => {
  const { adapter, folder, dir } = claudeSetup(t);
  writeLines(path.join(dir, "s1.jsonl"), [
    { type: "user", message: { content: "<command-name>/clear</command-name>" } },
    { type: "user", isMeta: true, message: { content: "Caveat: meta" } },
    { type: "user", message: { content: "Make a button" } },
    { type: "assistant", message: { content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "Sure." }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "Read", input: { file_path: "a" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "contents" }], is_error: true }] } },
    { type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "sub agent" }] } },
    { type: "system", content: "x" },
    { type: "assistant", message: { content: [{ type: "text", text: "Done." }] } },
  ]);
  const r = await adapter.readHistory(folder, "s1");
  assert.equal(r.truncated, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(r.items)), [
    { kind: "user", text: "Make a button" },
    { kind: "assistant", text: "Sure." },
    { kind: "tool", name: "Read", input: { file_path: "a" }, result: "contents", isError: true },
    { kind: "assistant", text: "Done." },
  ]);
});

test("Claude history caps items at 200 and text at 8000", async (t) => {
  const { adapter, folder, dir } = claudeSetup(t);
  const recs = [{ type: "user", message: { content: "x".repeat(9000) } }];
  for (let i = 0; i < 250; i++) recs.push({ type: "assistant", message: { content: [{ type: "text", text: "m" + i }] } });
  writeLines(path.join(dir, "big.jsonl"), recs);
  const r = await adapter.readHistory(folder, "big");
  assert.equal(r.items.length, 200);
  assert.equal(r.truncated, true);
  assert.equal(r.items[199].text, "m249");
  writeLines(path.join(dir, "long.jsonl"), [recs[0]]);
  const r2 = await adapter.readHistory(folder, "long");
  assert.equal(r2.items[0].text.length, 8000);
  assert.equal(r2.truncated, undefined);
});

test("Claude history rejects traversal and unknown sessions", async (t) => {
  const { home, adapter, folder, dir } = claudeSetup(t);
  writeLines(path.join(dir, "ok.jsonl"), [{ type: "user", message: { content: "hi" } }]);
  writeLines(path.join(home, "secret.jsonl"), [{ type: "user", message: { content: "secret" } }]);
  for (const id of ["../../secret", "..\\..\\secret", "a/b", "", "..", "C:evil", null]) {
    await assert.rejects(adapter.readHistory(folder, id), /Invalid session id/);
  }
  await assert.rejects(adapter.readHistory(folder, "missing"), /not found/);
  await assert.rejects(adapter.readHistory(path.join(home, "other"), "ok"), /not found/);
});

test("Codex history maps messages and tool calls", async (t) => {
  const home = fixtureHome(t);
  const adapter = fixtureAdapter("codex", home);
  const folder = path.join(home, "project");
  const id = "11111111-2222-4333-8444-555555555555";
  const file = path.join(home, ".codex", "sessions", "2026", "12", "09", `rollout-2026-12-09T00-00-00-${id}.jsonl`);
  writeLines(file, [
    { type: "session_meta", payload: { id, cwd: folder } },
    { type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "sys" }] } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>x</environment_context>" }] } },
    { type: "event_msg", payload: { type: "user_message", message: "<figlink_instructions>i</figlink_instructions>\n\nBuild it" } },
    { type: "response_item", payload: { type: "reasoning", summary: [] } },
    { type: "response_item", payload: { type: "function_call", name: "shell", arguments: "{\"cmd\":\"ls\"}", call_id: "c1" } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: "{\"output\":\"a.txt\"}" } },
    { type: "event_msg", payload: { type: "agent_message", message: "dup" } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Built." }] } },
  ]);
  const r = await adapter.readHistory(folder, id);
  assert.deepEqual(JSON.parse(JSON.stringify(r.items)), [
    { kind: "user", text: "Build it" },
    { kind: "tool", name: "shell", input: { cmd: "ls" }, result: "a.txt" },
    { kind: "assistant", text: "Built." },
  ]);
  await assert.rejects(adapter.readHistory(folder, "../x"), /Invalid session id/);
  await assert.rejects(adapter.readHistory(folder, "nope"), /not found/);
});

test("chat.history round trip over websocket with fake adapter", async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-history-state-"));
  const host = await createServer({ port: 0, stateDir, enableFake: true, quiet: true });
  t.after(async () => { await host.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });
  const ws = new WebSocket("ws://127.0.0.1:" + host.port, { headers: { Origin: "http://localhost:3000" } });
  const inbox = [];
  ws.on("message", (raw) => inbox.push(JSON.parse(raw.toString())));
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  const wait = async (pred) => {
    for (let i = 0; i < 100; i++) { const h = inbox.find(pred); if (h) return h; await new Promise((r) => setTimeout(r, 30)); }
    throw new Error("timeout");
  };
  t.after(() => ws.close());
  ws.send(JSON.stringify({ type: "hello", token: host.token, client: "plugin", version: "1" }));
  await wait((m) => m.type === "hello.ok");
  ws.send(JSON.stringify({ type: "chat.history", reqId: 7, agent: "fake", folder: os.tmpdir(), sessionId: "fake-s1" }));
  const r = await wait((m) => m.type === "chat.history" && m.reqId === 7);
  assert.equal(r.items[0].kind, "user");
  assert.ok(r.items.some((i) => i.kind === "tool" && i.result));
  ws.send(JSON.stringify({ type: "chat.history", reqId: 8, agent: "fake", folder: os.tmpdir(), sessionId: "../x" }));
  const e = await wait((m) => m.type === "error" && m.reqId === 8);
  assert.match(e.message, /Invalid/);
  ws.send(JSON.stringify({ type: "chat.history", reqId: 9, agent: "nope", folder: os.tmpdir(), sessionId: "a" }));
  assert.equal((await wait((m) => m.type === "error" && m.reqId === 9)).type, "error");
});
