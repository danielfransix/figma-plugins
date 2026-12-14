"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");

// Exercise the real adapter parser with a controllable native stream. No model,
// Figma bridge, authentication or external process is used by these fixtures.
function fixture(t) {
  const filename = path.resolve(__dirname, "../adapters/claude.js");
  const nativeRequire = createRequire(filename);
  const children = [], events = [], evidence = [];
  function spawn() {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter(); proc.stdin = new EventEmitter();
    proc.stdout.setEncoding = proc.stderr.setEncoding = () => {};
    proc.lines = [];
    proc.stdin.write = line => { proc.lines.push(JSON.parse(line)); return true; };
    proc.stdin.end = () => { proc.stdin.writableEnded = true; };
    proc.kill = () => { proc.killed = true; };
    proc.output = message => proc.stdout.emit("data", JSON.stringify(message) + "\n");
    children.push(proc);
    return proc;
  }
  const sandbox = {
    module: { exports: {} },
    require(id) { return id === "child_process" ? { spawn } : nativeRequire(id); },
    process: { env: {} }, Buffer, console, setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), sandbox, { filename });
  const chat = sandbox.module.exports.createChat({ folder: __dirname, transport: "cli" });
  chat.on("event", event => events.push(event));
  chat.on("evidence", event => evidence.push(event));
  t.after(() => { chat.close(); for (const child of children) child.emit("close", 0); });
  return { chat, children, events, evidence };
}

function launch(proc, name = "Reviewer") {
  proc.output({ type: "assistant", message: { id: "launch", content: [
    { type: "tool_use", id: "spawn", name: "Agent", input: { name, description: "Inspect the layout", run_in_background: true } },
  ] } });
  proc.output({ type: "system", subtype: "task_started", task_id: "native-task", tool_use_id: "spawn", description: "Inspect the layout" });
}

test("Claude task aliases retain one child through progress and notification", async t => {
  const f = fixture(t), pending = f.chat.send({ text: "Delegate a layout review" }), proc = f.children[0];
  launch(proc);
  proc.output({ type: "system", subtype: "task_progress", task_id: "native-task", description: "Review in progress" });
  proc.output({ type: "system", subtype: "task_notification", task_id: "native-task", status: "completed", summary: "Layout reviewed" });
  const children = f.events.filter(event => event.type === "subagent");
  assert.equal(new Set(children.map(event => event.agentId)).size, 1);
  assert.equal(children.at(-1).status, "completed");
  assert.equal(children.at(-1).report, "Layout reviewed");
  assert.equal(f.events.filter(event => event.type === "done").length, 0, "child completion must not finish the parent");
  proc.output({ type: "result", session_id: "fixture", is_error: false });
  proc.emit("close", 0); await pending;
});

test("Claude failed child notification keeps its failure separate from the parent", async t => {
  const f = fixture(t), pending = f.chat.send({ text: "Delegate a review" }), proc = f.children[0];
  launch(proc);
  proc.output({ type: "system", subtype: "task_notification", task_id: "native-task", status: "failed", summary: "Review could not finish" });
  assert.equal(f.events.filter(event => event.type === "subagent").at(-1).status, "failed");
  assert.equal(f.events.filter(event => event.type === "done").length, 0);
  proc.output({ type: "result", session_id: "fixture", is_error: false }); proc.emit("close", 0); await pending;
  assert.equal(f.events.find(event => event.type === "done").isError, false);
});

test("Claude descendant private output is excluded from public evidence", async t => {
  const f = fixture(t), pending = f.chat.send({ text: "Delegate a review" }), proc = f.children[0];
  launch(proc);
  proc.output({ type: "assistant", agent_id: "native-task", parent_tool_use_id: "spawn", message: {
    id: "private", channel: "analysis", content: [{ type: "text", text: "PRIVATE_REASONING" }, { type: "thinking", thinking: "PRIVATE_REASONING" }],
  } });
  proc.output({ type: "assistant", agent_id: "native-task", parent_tool_use_id: "spawn", message: {
    id: "public", channel: "commentary", content: [{ type: "text", text: "Review progress" }],
  } });
  assert.ok(!f.evidence.some(event => /PRIVATE_REASONING/.test(JSON.stringify(event))));
  assert.ok(f.evidence.some(event => event.type === "text" && event.agentId && event.text === "Review progress"));
  proc.output({ type: "result", session_id: "fixture", is_error: false }); proc.emit("close", 0); await pending;
});

test("Claude keeps a background child and native process through consecutive parent turns", async t => {
  const f = fixture(t), first = f.chat.send({ text: "Start a background review" }), proc = f.children[0];
  launch(proc);
  proc.output({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "spawn", content: "Agent launched in background" }] } });
  proc.output({ type: "result", session_id: "fixture", is_error: false });
  await first;
  assert.equal(f.chat.persistentRuntime, true);
  assert.equal(f.chat.runtimeAlive, true);
  assert.ok(!proc.stdin.writableEnded, "a successful parent result must leave the native input stream open");
  assert.ok(!proc.killed);
  assert.equal(f.events.filter(event => event.type === "subagent").at(-1).status, "running");
  // Progress arriving with no active parent turn must remain attributable.
  proc.output({ type: "system", subtype: "task_progress", task_id: "native-task", description: "Still reviewing" });
  const second = f.chat.send({ text: "Report the review status" });
  assert.equal(f.children.length, 1, "the next send must reuse the process that owns the child");
  assert.equal(proc.lines.filter(message => message.type === "user").length, 2);
  proc.output({ type: "system", subtype: "task_notification", task_id: "native-task", status: "completed", summary: "Review ready" });
  proc.output({ type: "result", session_id: "fixture", is_error: false });
  await second;
  const childEvents = f.events.filter(event => event.type === "subagent");
  assert.equal(new Set(childEvents.map(event => event.agentId)).size, 1);
  assert.equal(childEvents.at(-1).status, "completed");
  assert.equal(f.events.filter(event => event.type === "done").length, 2);
});

test("Claude idle runtime loss marks unfinished children unknown without inventing parent completion", async t => {
  const f = fixture(t), sending = f.chat.send({ text: "Start a background review" }), proc = f.children[0];
  const closed = [];
  f.chat.on("runtimeClosed", event => closed.push(event));
  launch(proc);
  proc.output({ type: "result", session_id: "fixture", is_error: false }); await sending;
  const doneCount = f.events.filter(event => event.type === "done").length;
  proc.emit("close", 1);
  assert.equal(f.chat.runtimeAlive, false);
  assert.equal(closed.length, 1);
  const child = f.events.filter(event => event.type === "subagent").at(-1);
  assert.equal(child.status, "unknown");
  assert.match(child.report, /runtime ended/i);
  assert.equal(f.events.filter(event => event.type === "done").length, doneCount);
});

test("Claude cancelled task notification never claims successful child completion", async t => {
  const f = fixture(t), sending = f.chat.send({ text: "Delegate a review" }), proc = f.children[0];
  launch(proc);
  proc.output({ type: "system", subtype: "task_notification", task_id: "native-task", status: "stopped", summary: "Stopped before reporting" });
  assert.equal(f.events.filter(event => event.type === "subagent").at(-1).status, "unknown");
  proc.output({ type: "result", session_id: "fixture", is_error: false }); await sending;
});
