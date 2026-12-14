"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");

function harness(options = {}) {
  const filename = path.resolve(__dirname, "../adapters/claude.js");
  const nativeRequire = createRequire(filename);
  const children = [], events = [], evidence = [], logs = [];
  const spawn = (binary, args, opts) => {
    assert.equal(binary, "claude");
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter(); proc.stdin = new EventEmitter();
    proc.stdout.setEncoding = proc.stderr.setEncoding = () => {};
    proc.stdin.write = (line) => { proc.lines.push(JSON.parse(line)); return true; };
    proc.stdin.end = () => { proc.stdin.writableEnded = true; };
    proc.kill = () => { proc.killed = true; };
    proc.lines = []; proc.args = args; proc.options = opts;
    proc.output = (message) => proc.stdout.emit("data", JSON.stringify(message) + "\n");
    children.push(proc);
    return proc;
  };
  const context = { module: { exports: {} }, require(id) {
    if (id === "child_process") return { spawn };
    return nativeRequire(id);
  }, process: { env: { FIGLINK_QA_INHERITED: "present" } }, Buffer, console, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  const chat = context.module.exports.createChat({ folder: __dirname, transport: "cli", log: (line) => logs.push(line), ...options });
  chat.on("event", (event) => events.push(event));
  chat.on("evidence", (event) => evidence.push(event));
  return { chat, children, events, evidence, logs };
}
const tick = () => new Promise(setImmediate);
const terminal = { type: "result", subtype: "error_during_execution", is_error: true, session_id: "fixture-session", errors: ["Interrupted"] };

test("Claude interrupt uses native control, drains tool evidence and waits for terminal process close", async () => {
  const h = harness({ env: { FIGLINK_URL: "ws://127.0.0.1:1234/turn-capability" } });
  let finished = false;
  const sending = h.chat.send({ text: "change a frame" }).then(() => { finished = true; });
  const child = h.children[0];
  assert.equal(child.options.env.FIGLINK_QA_INHERITED, "present");
  assert.equal(child.options.env.FIGLINK_URL, "ws://127.0.0.1:1234/turn-capability");
  child.output({ type: "system", subtype: "init", session_id: "fixture-session" });
  child.output({ type: "assistant", message: { id: "message", content: [{ type: "tool_use", id: "tool", name: "figma_execute", input: {} }] } });
  let interrupted = false;
  const aborting = h.chat.abort().then(() => { interrupted = true; });
  const request = child.lines.at(-1);
  assert.equal(request.type, "control_request");
  assert.equal(request.request.subtype, "interrupt");
  assert.equal(child.killed, undefined);
  assert.equal(h.chat.abort(), h.chat.abort(), "repeated requests reuse one interruption");
  child.output({ type: "control_response", response: { subtype: "success", request_id: request.request_id, response: {} } });
  await tick();
  assert.equal(interrupted, false, "an acknowledgement does not prove turn completion");
  child.output({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tool", content: "frame changed", is_error: false }] } });
  child.output(terminal);
  await tick();
  assert.equal(finished, false); assert.equal(interrupted, false);
  assert.equal(child.stdin.writableEnded, true);
  child.emit("close", 1);
  await Promise.all([sending, aborting]);
  assert.equal(h.evidence.filter((event) => event.type === "tool_result" && event.content === "frame changed").length, 1);
  assert.equal(h.chat.sessionId, "fixture-session");
  const next = h.chat.send({ text: "new direction" });
  const second = h.children[1];
  assert.equal(second.args[second.args.indexOf("--resume") + 1], "fixture-session");
  assert.equal(second.lines[0].message.content.at(-1).text, "new direction");
  second.output({ type: "result", is_error: false, session_id: "fixture-session" }); second.emit("close", 0); await next;
});

test("Claude rejected interruption is reported and never force-kills the running process", async () => {
  const h = harness(); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  const aborting = h.chat.abort(); const request = child.lines.at(-1);
  child.output({ type: "control_response", response: { subtype: "error", request_id: request.request_id, error: "Unsupported control" } });
  await assert.rejects(aborting, /rejected interruption/);
  assert.equal(child.killed, undefined);
  assert.ok(h.events.some((event) => event.type === "error" && /Unsupported control/.test(event.message)));
  child.output(terminal); child.emit("close", 1); await sending;
});

test("Claude acknowledgement without terminal result remains an unknown outcome", async () => {
  const h = harness(); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  const aborting = h.chat.abort(); const request = child.lines.at(-1);
  child.output({ type: "control_response", response: { subtype: "success", request_id: request.request_id, response: {} } });
  child.emit("close", 0);
  await assert.rejects(aborting, /exited before confirming/); await sending;
});

test("Claude native interrupt timeout rejects without starting another operation or killing the process", async () => {
  const h = harness({ interruptTimeoutMs: 10 }); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  const aborting = h.chat.abort();
  const keepAlive = setTimeout(() => {}, 100);
  await assert.rejects(aborting, /did not confirm interruption/); clearTimeout(keepAlive);
  assert.equal(child.killed, undefined); assert.equal(h.children.length, 1);
  child.output(terminal); child.emit("close", 1); await sending;
});

test("Claude terminal result wins the interruption race without writing to closed stdin", async () => {
  const h = harness(); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  child.output({ type: "result", is_error: false, session_id: "fixture-session" });
  const aborting = h.chat.abort();
  assert.equal(child.lines.length, 1, "no extra interrupt after terminal result");
  child.emit("close", 0); await Promise.all([sending, aborting]);
});

test("Claude close is an explicit shutdown fallback and gated MCP configuration is not logged", async () => {
  const h = harness({ transport: "mcp", mcpUrl: "http://127.0.0.1:1234/private-capability" });
  const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  assert.ok(!h.logs.some((line) => line.includes("private-capability")));
  h.chat.close(); assert.equal(child.killed, true); child.emit("close", -1); await sending;
  await assert.rejects(h.chat.send({ text: "must not start" }), /chat closed/);
  assert.equal(h.children.length, 1);
});

test("Claude uses the fresh execution gate supplied immediately before a turn", async () => {
  const h = harness({ transport: "mcp", mcpUrl: "http://127.0.0.1:1234/old" });
  h.chat.updateOptions({ env: { FIGLINK_URL: "ws://127.0.0.1:5678/new" }, mcpUrl: "http://127.0.0.1:5678/new" });
  const sending = h.chat.send({ text: "new direction" }); const child = h.children[0];
  const config = JSON.parse(child.args[child.args.indexOf("--mcp-config") + 1]);
  assert.equal(config.mcpServers.figlink.url, "http://127.0.0.1:5678/new");
  assert.equal(child.options.env.FIGLINK_URL, "ws://127.0.0.1:5678/new");
  child.output({ type: "result", is_error: false, session_id: "fixture-session" }); child.emit("close", 0); await sending;
});

test("hosted CLI transport disables only the inherited named FigLink MCP route", async () => {
  for (const [options, blocked] of [
    [{ transport: "cli", env: { FIGLINK_URL: "ws://127.0.0.1:5678/gate" } }, true],
    [{ transport: "cli" }, false],
    [{ transport: "mcp", env: { FIGLINK_URL: "ws://127.0.0.1:5678/gate" }, mcpUrl: "http://127.0.0.1:5678/gate" }, false],
  ]) {
    const h = harness(options); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
    const index = child.args.indexOf("--disallowedTools");
    assert.equal(index >= 0, blocked);
    if (blocked) assert.equal(child.args[index + 1], "mcp__figlink");
    assert.ok(!child.args.includes("--strict-mcp-config"));
    assert.ok(!child.args.includes("mcp__*"));
    child.output({ type: "result", is_error: false }); child.emit("close", 0); await sending;
  }
});

for (const result of [
  { subtype: "success", is_error: true, result: "API Error: authentication failed" },
  { subtype: "error_max_turns", is_error: true, errors: ["Maximum turns reached"] },
  { subtype: "error_during_execution", is_error: true, api_error_status: 429, errors: ["Rate limited"] },
]) test(`native interrupt acknowledgement does not conceal provider failure (${result.subtype}/${result.api_error_status ?? "no-status"})`, async () => {
  const h = harness(); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  const aborting = h.chat.abort(); const request = child.lines.at(-1);
  child.output({ type: "control_response", response: { subtype: "success", request_id: request.request_id, response: {} } });
  child.output({ type: "result", session_id: "fixture-session", ...result }); child.emit("close", 1);
  await assert.rejects(aborting, /interrupted turn failed/); await sending;
  assert.ok(h.events.some((event) => event.type === "error" && /interrupted turn failed/.test(event.message)));
});

test("error-shaped interrupt completion needs the native interrupt acknowledgement", async () => {
  const h = harness(); const sending = h.chat.send({ text: "work" }); const child = h.children[0];
  const aborting = h.chat.abort(); child.output(terminal); child.emit("close", 1);
  await assert.rejects(aborting, /before confirming/); await sending;
});
