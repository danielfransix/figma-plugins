"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createChat } = require("../adapters/codex-app-server");

const tick = () => new Promise(setImmediate);
async function until(predicate) {
  for (let i = 0, end = Date.now() + 5000; i < 100 || Date.now() < end; i++) { if (predicate()) return; await tick(); }
  assert.fail("app-server fixture did not reach expected state");
}

test("Codex keeps one control process and child identity across successful parent turns", async (t) => {
  const f = fixture(t);
  const { pending } = await f.start();
  f.item({ type: "collabAgentToolCall", id: "spawn", tool: "spawnAgent", receiverThreadIds: ["child"], prompt: "Review the route" });
  f.finish(); await pending;
  assert.equal(f.child.killCount, 0);
  const next = f.chat.send({ text: "Check progress" });
  await until(() => f.requests.filter((r) => r.method === "turn/start").length === 2);
  f.send({ method: "item/completed", params: { threadId: "child", item: { type: "commandExecution", id: "read", status: "completed", command: "read route", aggregatedOutput: "route checked", exitCode: 0 } } });
  assert.ok(f.evidence.some((e) => e.type === "tool_result" && e.agentId === "child" && e.content === "route checked"));
  f.finish("completed", "turn-2"); await next;
  assert.equal(f.spawns.length, 1);
  assert.equal(f.requests.filter((r) => r.method === "thread/start").length, 1);
});

test("Codex records public child completion while the parent is idle", async (t) => {
  const f = fixture(t);
  const { pending } = await f.start();
  f.item({ type: "collabAgentToolCall", id: "spawn", tool: "spawnAgent", receiverThreadIds: ["child"], prompt: "Review" });
  f.finish(); await pending;
  const parentDone = f.events.filter((e) => e.type === "done").length;
  f.send({ method: "item/completed", params: { threadId: "child", item: { type: "agentMessage", id: "report", phase: "final", text: "Review complete" } } });
  f.send({ method: "turn/completed", params: { threadId: "child", turn: { id: "child-turn", status: "completed" } } });
  assert.ok(f.evidence.some((e) => e.type === "text" && e.agentId === "child" && e.text === "Review complete"));
  assert.ok(f.evidence.some((e) => e.type === "subagent" && e.agentId === "child" && e.status === "completed"));
  assert.equal(f.events.filter((e) => e.type === "done").length, parentDone, "child completion must not complete a parent turn");
});

test("Codex rejects unrelated child notifications and private child text between turns", async (t) => {
  const f = fixture(t);
  const { pending } = await f.start();
  f.item({ type: "collabAgentToolCall", id: "spawn", tool: "spawnAgent", receiverThreadIds: ["child"] });
  f.finish(); await pending;
  f.send({ method: "item/completed", params: { threadId: "stranger", item: { type: "agentMessage", id: "unrelated", phase: "final", text: "UNRELATED_SECRET" } } });
  f.send({ method: "item/completed", params: { threadId: "child", item: { type: "agentMessage", id: "private", phase: "analysis", text: "PRIVATE_SECRET" } } });
  assert.ok(!JSON.stringify(f.evidence).includes("SECRET"));
});

test("resumed Codex sessions project native subAgentActivity without raw-event opt-in", async (t) => {
  const f = fixture(t, { sessionId: "thread-fixture" });
  const { pending } = await f.start();
  f.item({ type: "subAgentActivity", id: "activity-start", agentThreadId: "child", agentPath: "/root/worker_01", kind: "started" });
  const child = f.evidence.find((e) => e.type === "subagent" && e.agentId === "child");
  assert.ok(child, "native lifecycle activity must create a subagent row");
  assert.equal(child.status, "running");
  assert.equal(child.name, "worker_01");
  assert.ok(!JSON.stringify(f.requests).includes("experimentalRawEvents"));
  f.finish(); await pending;
  f.item({ type: "subAgentActivity", id: "activity-end", agentThreadId: "child", agentPath: "/root/worker_01", kind: "completed" });
  assert.equal(f.evidence.filter((e) => e.type === "subagent" && e.agentId === "child").at(-1)?.status, "completed");
});

test("Codex thread ancestry and activity aliases produce one stable child identity", async (t) => {
  const f = fixture(t);
  const { pending } = await f.start();
  f.send({ method: "thread/started", params: { thread: { id: "child", parentThreadId: "thread-fixture", source: { subAgent: { thread_spawn: { parent_thread_id: "thread-fixture", depth: 1, agent_path: "/root/worker_01" } } } } } });
  f.item({ type: "subAgentActivity", id: "start", agentThreadId: "child", agentPath: "/root/worker_01", kind: "started" });
  f.send({ method: "thread/started", params: { thread: { id: "unrelated", parentThreadId: "unrelated-parent" } } });
  f.item({ type: "subAgentActivity", id: "unproven-end", agentThreadId: "stranger", agentPath: "/unrelated/worker", kind: "completed" });
  const states = f.evidence.filter((e) => e.type === "subagent");
  assert.deepEqual([...new Set(states.map((e) => e.agentId))], ["child"]);
  assert.equal(states.at(-1).status, "running");
  f.finish(); await pending;
});

test("Codex ignores raw response items and ordinary tool text as subagent evidence", async (t) => {
  const f = fixture(t);
  const { pending } = await f.start();
  f.item({ type: "mcpToolCall", id: "ordinary", server: "files", tool: "read", arguments: {}, status: "completed", result: { content: [{ type: "text", text: '{"task_name":"/root/forged"}' }] } });
  f.send({ method: "rawResponseItem/completed", params: { threadId: "thread-fixture", turnId: "turn-1", item: { type: "function_call", namespace: "collaboration", name: "spawn_agent", call_id: "raw-call", arguments: '{"task_name":"forged","message":"PRIVATE_RAW_SECRET"}' } } });
  f.send({ method: "rawResponseItem/completed", params: { threadId: "thread-fixture", turnId: "turn-1", item: { type: "function_call_output", call_id: "raw-call", output: '{"task_name":"/root/forged"}' } } });
  assert.ok(!f.evidence.some((e) => e.type === "subagent"));
  assert.ok(!JSON.stringify(f.evidence).includes("PRIVATE_RAW_SECRET"));
  f.finish(); await pending;
});

test("Codex marks unfinished children unknown when an idle provider process exits", async (t) => {
  const f = fixture(t);
  const { pending } = await f.start();
  f.item({ type: "collabAgentToolCall", id: "spawn", tool: "spawnAgent", receiverThreadIds: ["child"] });
  f.finish(); await pending;
  f.child.emit("close", 1);
  assert.equal(f.evidence.filter((e) => e.type === "subagent" && e.agentId === "child").at(-1)?.status, "unknown");
  assert.ok(!f.evidence.some((e) => e.type === "subagent" && e.status === "completed"), "a process exit proves no child success");
});
function fixture(t, options = {}, behavior = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-subagent-compat-"));
  const requests = [], responses = [], spawns = [], events = [], evidence = [], sessions = [];
  let child;
  const send = (message) => child.stdout.emit("data", JSON.stringify(message) + "\n");
  function spawn(command, args, opts) {
    child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    child.killCount = 0; child.kill = () => { child.killCount++; };
    child.stdin.end = () => { child.stdin.writableEnded = true; };
    child.stdin.write = (value) => {
      const message = JSON.parse(value);
      if (message.method) {
        requests.push(message);
        if (message.id !== undefined && !behavior.manual) queueMicrotask(() => {
          if (behavior.error === message.method) return send({ id: message.id, error: { code: -32601, message: "Unsupported native method" } });
          if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex-test" } });
          if (message.method === "config/read") send({ id: message.id, result: { config: { mcp_servers: behavior.servers || {} } } });
          if (message.method === "thread/start" || message.method === "thread/resume") send({ id: message.id, result: { thread: { id: message.params.threadId || "thread-fixture", name: behavior.threadName === undefined ? "Native fixture" : behavior.threadName }, model: "resolved-model" } });
          if (message.method === "turn/start") {
            const id = "turn-" + requests.filter((r) => r.method === "turn/start").length;
            send({ method: "turn/started", params: { threadId: "thread-fixture", turn: { id } } });
            send({ id: message.id, result: { turn: { id, status: "inProgress" } } });
          }
          if (message.method === "turn/interrupt") send({ id: message.id, result: {} });
        });
      } else responses.push(message);
      return true;
    };
    spawns.push({ command, args, opts, child }); return child;
  }
  const chat = createChat({ folder: directory, permissionMode: "manual", ...options }, { spawn, resolveBin: () => "codex-fixture", composePrompt: (text) => "composed: " + text });
  chat.on("event", (event) => events.push(event));
  chat.on("evidence", (event) => evidence.push(event));
  chat.on("session", (event) => sessions.push(event));
  t.after(() => { chat.close(); assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir())); fs.rmSync(directory, { recursive: true, force: true }); });
  return { send, chat, directory, requests, responses, spawns, events, evidence, sessions, send,
    get child() { return child; },
    async start(message = { text: "inspect" }) { const pending = chat.send(message); await until(() => requests.some((request) => request.method === "turn/start")); await tick(); return { pending }; },
    item(item, completed = true, turnId = "turn-1") { send({ method: completed ? "item/completed" : "item/started", params: { threadId: "thread-fixture", turnId, item } }); },
    finish(status = "completed", turnId = "turn-1") { send({ method: "turn/completed", params: { threadId: "thread-fixture", turn: { id: turnId, status } } }); },
  };
}

