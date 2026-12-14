"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");

function fixtureHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-adapter-evidence-"));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(home)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(home).startsWith("figlink-adapter-evidence-"));
    fs.rmSync(home, { recursive: true, force: true });
  });
  return home;
}

// Only process transport is fake. Run the actual normalization and argument code
// against isolated fixture files; never launch agents or inspect user history.
function loadAdapter(name, home, options = {}) {
  const filename = path.resolve(__dirname, "../adapters", name + ".js");
  const adapterRequire = createRequire(filename);
  const spawns = [];
  const fakeSpawn = (command, args, spawnOptions) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    child.written = [];
    child.stdin.write = (value) => { child.written.push(String(value)); return true; };
    child.stdin.end = (value) => { if (value !== undefined) child.written.push(String(value)); child.stdin.writableEnded = true; };
    child.kill = () => { child.exitCode = -1; child.emit("close", -1); };
    // No pid: even an accidental cleanup request cannot address a real process.
    child.exitCode = null;
    spawns.push({ command, args, options: spawnOptions, child });
    return child;
  };
  const childProcess = { spawn: fakeSpawn, execFile: () => { throw new Error("Real CLI execution is forbidden in adapter fixtures"); } };
  const promiseFs = options.noImageCopy
    ? { ...fs.promises, mkdtemp: async () => { throw new Error("A durable image must not be copied to a temporary directory"); } }
    : fs.promises;
  const context = {
    module: { exports: {} },
    require(id) {
      if (id === "child_process" || id === "node:child_process") return childProcess;
      if (id === "os" || id === "node:os") return { ...os, homedir: () => home };
      if (id === "node:fs/promises") return promiseFs;
      return adapterRequire(id);
    },
    process: { env: { PATH: "" }, platform: process.platform },
    Buffer, console, setTimeout, clearTimeout,
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context, { filename });
  return { adapter: context.module.exports, spawns };
}

function eventsOf(chat) {
  const evidence = [];
  const ui = [];
  const order = [];
  chat.on("evidence", (event) => { evidence.push(event); order.push("evidence:" + event.type); });
  chat.on("event", (event) => { ui.push(event); order.push("ui:" + event.type); });
  return { evidence, ui, order };
}

async function turn(harness, chat, records, message = { text: "Inspect the frame" }) {
  const index = harness.spawns.length;
  const pending = chat.send(message);
  const deadline = Date.now() + 1000;
  while (harness.spawns.length === index && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(harness.spawns.length, index + 1, "the fake CLI should be created");
  const spawn = harness.spawns[index];
  spawn.child.stdout.emit("data", records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  spawn.child.exitCode = 0;
  spawn.child.emit("close", 0);
  await pending;
  return spawn;
}

function claudeText(id, text, extra = {}) {
  return { type: "assistant", message: { id, content: [{ type: "text", text }], ...extra } };
}

test("Claude evidence retains complete Unicode tool output while UI stays capped", (t) => {
  const home = fixtureHome(t);
  const { adapter } = loadAdapter("claude", home);
  const chat = adapter.createChat({ folder: home });
  const rec = eventsOf(chat);
  const body = "完整 résultat 🧩\n".repeat(900);
  const input = { file_path: "C:/équipe de design/页面.txt", content: body };
  chat.handleMessage({ type: "assistant", message: { id: "message-1", content: [{ type: "tool_use", id: "tool-1", name: "Write", input }] } });
  chat.handleMessage({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tool-1", is_error: true, content: body }] } });
  assert.equal(chat.emitsEvidence, true);
  assert.equal(rec.evidence.find((event) => event.type === "tool_use").input.content, body);
  assert.equal(rec.evidence.find((event) => event.type === "tool_result").content, body);
  assert.equal(rec.evidence.find((event) => event.type === "tool_result").isError, true);
  assert.equal(rec.ui.find((event) => event.type === "tool_result").content, body.slice(0, 4000));
  assert.ok(rec.order.indexOf("evidence:tool_result") < rec.order.indexOf("ui:tool_result"));
});

test("Claude canonical text is not duplicated by repeated snapshots or the final result", (t) => {
  const home = fixtureHome(t);
  const { adapter } = loadAdapter("claude", home);
  const chat = adapter.createChat({ folder: home });
  const rec = eventsOf(chat);
  const body = "A complete public reply\n".repeat(500);
  chat.handleMessage(claudeText("stable-message", body));
  chat.handleMessage(claudeText("stable-message", body));
  chat.handleMessage({ type: "result", session_id: "session-1", result: body });
  assert.equal(rec.evidence.filter((event) => event.type === "text").length, 1);
  assert.equal(rec.evidence.find((event) => event.type === "text").text, body);
  assert.equal(rec.evidence.find((event) => event.type === "done").result, undefined);
  assert.equal(rec.ui.filter((event) => event.type === "text").length, 2, "UI payload behavior is unchanged");
  assert.equal(rec.ui.find((event) => event.type === "done").result, body);
});

test("Claude keeps a distinct final body when only an earlier public snapshot arrived", (t) => {
  const home = fixtureHome(t);
  const { adapter } = loadAdapter("claude", home);
  const chat = adapter.createChat({ folder: home });
  const rec = eventsOf(chat);
  chat.handleMessage(claudeText("progress-message", "I will inspect the selected layers."));
  chat.handleMessage({ type: "result", session_id: "session-1", result: "The selected layers are ready." });
  chat.handleMessage({ type: "result", session_id: "session-1", result: "The selected layers are ready." });
  assert.deepEqual(rec.evidence.filter((event) => event.type === "text").map((event) => event.text), ["I will inspect the selected layers.", "The selected layers are ready."]);
});

test("Claude evidence excludes thinking, private channels and raw control envelopes", (t) => {
  const home = fixtureHome(t);
  const { adapter } = loadAdapter("claude", home);
  const chat = adapter.createChat({ folder: home });
  const rec = eventsOf(chat);
  chat.handleMessage({ type: "assistant", message: { id: "thinking", content: [{ type: "thinking", thinking: "PRIVATE_REASONING" }] } });
  chat.handleMessage(claudeText("analysis-message", "PRIVATE_ANALYSIS", { channel: "analysis" }));
  chat.handleMessage({ type: "control_request", request_id: "control", request: { subtype: "can_use_tool", tool_name: "Read", input: { path: "RAW_CONTROL_PATH" } } });
  chat.handleMessage({ type: "unrecognized_transport", credentials: "RAW_TRANSPORT_CREDENTIAL" });
  chat.handleMessage(claudeText("public", "Public reply"));
  const encoded = JSON.stringify(rec.evidence);
  assert.ok(!/PRIVATE_REASONING|PRIVATE_ANALYSIS|RAW_CONTROL_PATH|RAW_TRANSPORT_CREDENTIAL/.test(encoded));
  assert.equal(rec.evidence.filter((event) => event.type === "text").length, 1);
});

test("Claude dedupe IDs reset for each send and durable image paths are preserved", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("claude", home);
  const dir = path.join(home, "équipe 页面 images");
  fs.mkdirSync(dir);
  const image = path.join(dir, "draft aperçu.png");
  const bytes = Buffer.from("fixture image bytes");
  fs.writeFileSync(image, bytes);
  const chat = harness.adapter.createChat({ folder: home, model: "sonnet" });
  const rec = eventsOf(chat);
  const records = [claudeText("reused-message", "Hello"), { type: "result", session_id: "session-1", result: "Hello" }];
  const first = await turn(harness, chat, records, { text: "Read this image", attachments: [{ kind: "image", path: image, mime: "image/png" }] });
  await turn(harness, chat, records);
  const sent = JSON.parse(first.child.written[0]);
  assert.equal(sent.message.content[0].source.data, bytes.toString("base64"));
  assert.equal(rec.evidence.filter((event) => event.type === "text").length, 2);
  assert.deepEqual(fs.readFileSync(image), bytes);
  assert.ok(harness.spawns[1].args.includes("--resume"));
});

test("Claude missing durable image fails before spawning a child", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("claude", home);
  const chat = harness.adapter.createChat({ folder: home });
  const rec = eventsOf(chat);
  await chat.send({ text: "Read this image", attachments: [{ kind: "image", path: path.join(home, "missing.png") }] });
  assert.equal(harness.spawns.length, 0);
  assert.match(rec.evidence[0].message, /Could not read an attached image/);
});

test("Codex legacy exec evidence captures canonical completed output before UI truncation", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("codex", home);
  const chat = harness.adapter._createExecChat({ folder: home, model: "requested-model", transport: "cli" });
  const rec = eventsOf(chat);
  const body = "完整 public output 🧩\n".repeat(900);
  await turn(harness, chat, [
    { type: "thread.started", thread_id: "native-thread" },
    { type: "item.updated", item: { id: "answer", type: "agent_message", text: "Partial reply" } },
    { type: "item.completed", item: { id: "hidden", type: "reasoning", text: "PRIVATE_REASONING" } },
    { type: "item.completed", item: { id: "private", type: "agent_message", channel: "analysis", text: "PRIVATE_ANALYSIS" } },
    { type: "item.completed", item: { id: "answer", type: "agent_message", channel: "final", text: body } },
    { type: "item.completed", item: { id: "answer", type: "agent_message", channel: "final", text: body } },
    { type: "item.started", item: { id: "tool-1", type: "command_execution", command: body } },
    { type: "item.completed", item: { id: "tool-1", type: "command_execution", command: body, status: "failed", exit_code: 2, aggregated_output: body } },
    { type: "item.completed", item: { id: "tool-1", type: "command_execution", command: body, status: "failed", exit_code: 2, aggregated_output: body } },
    { type: "unknown_transport", secret: "RAW_TRANSPORT_CREDENTIAL" },
    { type: "turn.completed", usage: { input_tokens: 12, output_tokens: 45 } },
  ]);
  assert.equal(chat.emitsEvidence, true);
  assert.equal(rec.evidence.filter((event) => event.type === "text").length, 1);
  assert.equal(rec.evidence.find((event) => event.type === "text").text, body);
  assert.equal(rec.evidence.find((event) => event.type === "tool_use").input.command, body);
  assert.equal(rec.evidence.filter((event) => event.type === "tool_result").length, 1);
  assert.equal(rec.evidence.find((event) => event.type === "tool_result").content, body);
  assert.equal(rec.ui.find((event) => event.type === "tool_result").content, body.slice(0, 4000));
  assert.ok(!/PRIVATE_REASONING|PRIVATE_ANALYSIS|RAW_TRANSPORT_CREDENTIAL|Partial reply/.test(JSON.stringify(rec.evidence)));
  assert.ok(rec.order.indexOf("evidence:tool_result") < rec.order.indexOf("ui:tool_result"));
});

test("Codex legacy exec reuses durable Unicode image paths without copying or deleting them", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("codex", home, { noImageCopy: true });
  const dir = path.join(home, "équipe 页面 images");
  fs.mkdirSync(dir);
  const image = path.join(dir, "draft aperçu.png");
  const bytes = Buffer.from("saved artifact bytes");
  fs.writeFileSync(image, bytes);
  const chat = harness.adapter._createExecChat({ folder: home, transport: "mcp", mcpUrl: "http://localhost:9003/mcp" });
  const spawn = await turn(harness, chat, [{ type: "turn.completed" }], { text: "Read image", attachments: [{ kind: "image", path: image, mime: "image/png" }] });
  assert.equal(spawn.args[spawn.args.indexOf("-i") + 1], image);
  assert.deepEqual(fs.readFileSync(image), bytes);
});

test("Codex legacy exec per-turn dedupe resets while native resume ID is retained", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("codex", home);
  const chat = harness.adapter._createExecChat({ folder: home, transport: "cli" });
  const rec = eventsOf(chat);
  const records = [{ type: "thread.started", thread_id: "native-thread" }, { type: "item.completed", item: { id: "reused-item", type: "agent_message", text: "Hello" } }, { type: "turn.completed" }];
  await turn(harness, chat, records);
  const second = await turn(harness, chat, records);
  assert.equal(rec.evidence.filter((event) => event.type === "text").length, 2);
  assert.equal(second.args[1], "resume");
  assert.ok(second.args.includes("native-thread"));
});

for (const transport of ["cli", "mcp"]) for (const resumed of [false, true]) {
  test(`Codex exec delivers current instructions once for ${transport}, resumed=${resumed}`, async (t) => {
    const home = fixtureHome(t);
    const systemPromptPath = path.join(home, "system.md");
    fs.writeFileSync(systemPromptPath, "Use OpenCode Browse for browser tasks.");
    const harness = loadAdapter("codex", home);
    const chat = harness.adapter._createExecChat({ folder: home, transport, systemPromptPath,
      mcpUrl: "http://localhost/gated", ...(resumed ? { sessionId: "native-thread" } : {}) });
    const records = [{ type: "thread.started", thread_id: "native-thread" }, { type: "turn.completed" }];
    const first = await turn(harness, chat, records, { text: "Inspect the frame" });
    const prompt = first.child.written.join("");
    assert.match(prompt, /<figlink_instructions>\nUse OpenCode Browse for browser tasks\./);
    assert.match(prompt, /Inspect the frame/);
    assert.ok(!first.args.some(argument => /mcp_servers\.(browse|.*\.enabled)/.test(argument)), "no other MCP server is disabled");
    if (resumed) assert.ok(first.args.includes("native-thread"));
    const second = await turn(harness, chat, records, { text: "Continue" });
    assert.doesNotMatch(second.child.written.join(""), /figlink_instructions|OpenCode Browse/);
    assert.match(second.child.written.join(""), /Continue/);
  });
}

test("Codex exec refuses to send without a configured instruction file", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("codex", home);
  const chat = harness.adapter._createExecChat({ folder: home, transport: "mcp", systemPromptPath: path.join(home, "missing.md") });
  await assert.rejects(chat.send({ text: "inspect" }), /Could not load FigLink instructions/);
  assert.equal(harness.spawns.length, 0);
});

test("Claude native history excludes private prose and retains actual tool evidence", async (t) => {
  const home = fixtureHome(t);
  const { adapter } = loadAdapter("claude", home);
  const sessionId = "11111111-2222-4333-8444-555555555555";
  const dir = path.join(home, ".claude", "projects", path.resolve(home).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const records = [
    claudeText("legacy", "Public legacy reply"),
    claudeText("final", "Public final reply", { channel: "final" }),
    claudeText("private", "HIDDEN_CHANNEL", { channel: "analysis" }),
    { ...claudeText("private-envelope", "HIDDEN_ENVELOPE"), phase: "reasoning" },
    { type: "assistant", message: { channel: "analysis", content: "HIDDEN_STRING" } },
    { type: "assistant", message: { content: [{ type: "thinking", thinking: "HIDDEN_BLOCK" }, { type: "tool_use", id: "read-1", name: "Read", input: { path: "saved.txt" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "read-1", content: "Public tool result" }] } },
  ];
  fs.writeFileSync(path.join(dir, sessionId + ".jsonl"), records.map(JSON.stringify).join("\n") + "\n");
  const history = await adapter.readHistory(home, sessionId);
  assert.deepEqual(Array.from(history.items, (item) => item.kind), ["assistant", "assistant", "tool"]);
  assert.equal(history.items[2].result, "Public tool result");
  assert.ok(!/HIDDEN/.test(JSON.stringify(history)));
});

test("Codex native history accepts public channels and excludes hidden blocks", async (t) => {
  const home = fixtureHome(t);
  const { adapter } = loadAdapter("codex", home);
  const sessionId = "11111111-2222-4333-8444-555555555555";
  const dir = path.join(home, ".codex", "sessions", "2026", "12", "09");
  fs.mkdirSync(dir, { recursive: true });
  const records = [
    { type: "session_meta", payload: { id: sessionId, cwd: home } },
    ...[undefined, "final", "commentary", "final_answer", "analysis", "reasoning", "unknown"].map((channel, index) => ({ type: "response_item", payload: { type: "message", role: "assistant", ...(channel ? { channel } : {}), content: [{ type: "output_text", text: `${index}:${channel || "legacy"}` }, { type: "reasoning_text", text: "HIDDEN_BLOCK" }] } })),
    { type: "response_item", payload: { type: "message", role: "assistant", phase: "analysis", content: [{ type: "output_text", text: "HIDDEN_PHASE" }] } },
  ];
  fs.writeFileSync(path.join(dir, `rollout-fixture-${sessionId}.jsonl`), records.map(JSON.stringify).join("\n") + "\n");
  const history = await adapter.readHistory(home, sessionId);
  assert.deepEqual(Array.from(history.items, (item) => item.text), ["0:legacy", "1:final", "2:commentary", "3:final_answer"]);
  assert.ok(!/HIDDEN|analysis|reasoning|unknown/.test(JSON.stringify(history)));
});

test("Native adapters declare local-read capability across supported modes/transports", (t) => {
  const home = fixtureHome(t);
  for (const name of ["claude", "codex"]) {
    const { adapter } = loadAdapter(name, home);
    for (const transport of ["cli", "mcp"]) for (const permissionMode of ["manual", "plan", "acceptEdits", "auto", "bypassPermissions"]) {
      const chat = adapter.createChat({ folder: home, transport, permissionMode });
      assert.equal(chat.contextCapabilities.canReadLocalFiles, true);
      assert.equal(Object.isFrozen(chat.contextCapabilities), true);
    }
  }
});

test("Codex legacy exec marks a stream-retry notice transient and a real failure not transient", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("codex", home);
  const chat = harness.adapter._createExecChat({ folder: home, transport: "cli" });
  const rec = eventsOf(chat);
  await turn(harness, chat, [
    { type: "thread.started", thread_id: "native-thread" },
    { type: "error", message: "Reconnecting... 2/5 (stream disconnected before completion: os error 10054)" },
    { type: "turn.completed" },
  ]);
  const retry = rec.ui.find((event) => event.type === "error");
  assert.equal(retry.transient, true);
  assert.equal(rec.ui.find((event) => event.type === "done").isError, false);
  const second = harness.adapter._createExecChat({ folder: home, transport: "cli" });
  const secondEvents = eventsOf(second);
  await turn(harness, second, [{ type: "error", message: "unexpected EOF" }, { type: "turn.failed", error: { message: "Codex turn failed" } }]);
  assert.ok(secondEvents.ui.filter((event) => event.type === "error").every((event) => !event.transient));
  assert.equal(secondEvents.ui.find((event) => event.type === "done").isError, true);
});

test("Codex legacy exec records a web search with its query once the query is known", async (t) => {
  const home = fixtureHome(t);
  const harness = loadAdapter("codex", home);
  const chat = harness.adapter._createExecChat({ folder: home, transport: "cli" });
  const rec = eventsOf(chat);
  await turn(harness, chat, [
    { type: "item.started", item: { id: "search-1", type: "web_search", query: "" } },
    { type: "item.completed", item: { id: "search-1", type: "web_search", query: "figma plugin api spec block" } },
    { type: "turn.completed" },
  ]);
  const uses = rec.evidence.filter((event) => event.type === "tool_use");
  assert.equal(uses.length, 1);
  assert.equal(uses[0].input.query, "figma plugin api spec block");
  assert.equal(rec.evidence.filter((event) => event.type === "tool_result").length, 1);
});
