"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");

function harness(name) {
  const filename = path.resolve(__dirname, "../adapters", name + ".js");
  const nativeRequire = createRequire(filename);
  const children = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    child.stdin.write = () => true; child.stdin.end = () => {};
    child.kill = () => { child.killed = true; }; // completion is controlled separately
    children.push(child);
    return child;
  };
  const context = { module: { exports: {} }, require(id) {
    if (id === "child_process" || id === "node:child_process") return { spawn, execFile() { throw new Error("Live process forbidden"); } };
    return nativeRequire(id);
  }, process: { env: { PATH: "" }, platform: process.platform }, Buffer, console, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  // These records exercise the retained exec parser; the app-server protocol has
  // its own controlled-process suite in codex-app-server.test.js.
  const createChat = name === "codex" ? context.module.exports._createExecChat : context.module.exports.createChat;
  const chat = createChat({ folder: __dirname, transport: "cli" });
  const evidence = []; chat.on("evidence", e => evidence.push(e));
  return { chat, children, evidence };
}

for (const action of ["abort", "close"]) test(`Codex legacy exec ${action} during turn preparation never starts a CLI operation`, async () => {
  const h = harness("codex");
  const pending = h.chat.send({ text: "change the selected frame" });
  h.chat[action]();
  await new Promise(setImmediate);
  for (const child of h.children) child.emit("close", -1);
  await pending;
  assert.equal(h.children.length, 0, "cancellation before spawn must prevent all CLI effects");
});

for (const name of ["claude", "codex"]) test(`${name} waits for process close and retains a buffered tool result after interruption`, async () => {
  const h = harness(name);
  let settled = false;
  const pending = h.chat.send({ text: "change a frame" }).then(() => { settled = true; });
  for (let i = 0; i < 10 && !h.children.length; i++) await new Promise(setImmediate);
  const child = h.children[0]; assert.ok(child);
  const emit = value => child.stdout.emit("data", JSON.stringify(value) + "\n");
  if (name === "claude") emit({ type: "assistant", message: { id: "message", content: [{ type: "tool_use", id: "tool", name: "figma_execute", input: {} }] } });
  else emit({ type: "item.started", item: { type: "mcp_tool_call", id: "tool", server: "figlink", tool: "figma_execute", arguments: {} } });
  h.chat.abort();
  await new Promise(setImmediate);
  assert.equal(settled, false, "an interrupt request is not process completion");
  if (name === "claude") emit({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tool", content: "mutation completed", is_error: false }] } });
  else emit({ type: "item.completed", item: { type: "mcp_tool_call", id: "tool", server: "figlink", tool: "figma_execute", status: "completed", result: { content: [{ type: "text", text: "mutation completed" }] } } });
  child.emit("close", -1);
  await pending;
  assert.equal(h.evidence.filter(e => e.type === "tool_use").length, 1);
  assert.equal(h.evidence.filter(e => e.type === "tool_result" && e.content === "mutation completed").length, 1);
});

test("Codex legacy exec accepts a new message after preparation was cancelled", async () => {
  const h = harness("codex");
  const cancelled = h.chat.send({ text: "old request" }); h.chat.abort(); await cancelled;
  const next = h.chat.send({ text: "new steer request" });
  for (let i = 0; i < 10 && !h.children.length; i++) await new Promise(setImmediate);
  assert.equal(h.children.length, 1);
  h.children[0].stdout.emit("data", JSON.stringify({ type: "turn.completed", usage: {} }) + "\n");
  h.children[0].emit("close", 0); await next;
  assert.equal(h.evidence.filter(e => e.type === "done" && !e.isError).length, 2);
});
