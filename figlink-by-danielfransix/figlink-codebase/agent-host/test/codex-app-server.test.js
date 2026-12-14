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
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 1)); }
  assert.fail("app-server fixture did not reach expected state");
}
function fixture(t, options = {}, behavior = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-codex-app-test-"));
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
  return { chat, directory, requests, responses, spawns, events, evidence, sessions, send,
    get child() { return child; },
    async start(message = { text: "inspect" }) { const pending = chat.send(message); await until(() => requests.some((request) => request.method === "turn/start")); await tick(); return { pending }; },
    item(item, completed = true, turnId = "turn-1") { send({ method: completed ? "item/completed" : "item/started", params: { threadId: "thread-fixture", turnId, item } }); },
    finish(status = "completed", turnId = "turn-1") { send({ method: "turn/completed", params: { threadId: "thread-fixture", turn: { id: turnId, status } } }); },
  };
}

test("native handshake starts the requested sandbox, preserves gated environment and sends composed input", async (t) => {
  const f = fixture(t, { model: "chosen-model", effort: "high", transport: "mcp" });
  f.chat.updateOptions({ env: { FIGLINK_URL: "ws://127.0.0.1:4567/capability" }, mcpUrl: "http://127.0.0.1:4567/mcp/capability" });
  const { pending } = await f.start();
  assert.equal(f.spawns[0].command, "codex-fixture");
  assert.deepEqual(f.spawns[0].args.slice(0, 3), ["app-server", "--listen", "stdio://"]);
  assert.equal(f.spawns[0].opts.env.FIGLINK_URL, "ws://127.0.0.1:4567/capability");
  assert.ok(f.spawns[0].args.includes('shell_environment_policy.set.FIGLINK_URL="ws://127.0.0.1:4567/capability"'));
  assert.deepEqual(f.requests.map((r) => r.method), ["initialize", "initialized", "config/read", "thread/start", "turn/start"]);
  const thread = f.requests.find((r) => r.method === "thread/start").params;
  assert.deepEqual(thread.config["mcp_servers.figlink"], { url: "http://127.0.0.1:4567/mcp/capability", enabled: true, required: true });
  assert.equal(thread.sandbox, "read-only"); assert.equal(thread.approvalPolicy, "never"); assert.equal(thread.model, "chosen-model");
  const turn = f.requests.find((r) => r.method === "turn/start").params;
  assert.deepEqual(turn.input, [{ type: "text", text: "composed: inspect" }]); assert.equal(turn.effort, "high");
  assert.equal(f.events.find((e) => e.type === "init").model, "resolved-model");
  assert.equal(f.sessions[0].sessionId, "thread-fixture");
  f.finish(); await pending;
  assert.equal(f.events.at(-1).isError, false);
});

test("native resume keeps provider-owned thread identity and never starts a replacement thread", async (t) => {
  const f = fixture(t, { sessionId: "thread-fixture", permissionMode: "acceptEdits" }, { servers: { figlink: { command: "saved-direct-server" }, unrelated: { url: "https://example.test/mcp" } } });
  const { pending } = await f.start();
  assert.ok(!f.requests.some((r) => r.method === "thread/start"));
  const resume = f.requests.find((r) => r.method === "thread/resume").params;
  assert.equal(resume.threadId, "thread-fixture"); assert.equal(resume.excludeTurns, true); assert.equal(resume.sandbox, "workspace-write");
  assert.equal(resume.config["mcp_servers.figlink.enabled"], false, "CLI must disable a globally configured direct FigLink MCP endpoint");
  assert.ok(!Object.keys(resume.config).some((key) => key.includes("unrelated")), "unrelated configured MCP tools are preserved");
  f.finish(); await pending;
});

for (const transport of ["cli", "mcp"]) for (const resumed of [false, true]) {
  test(`native Codex delivers and measures current instructions once for ${transport}, resumed=${resumed}`, async (t) => {
    const promptDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-system-prompt-"));
    t.after(() => fs.rmSync(promptDirectory, { recursive: true, force: true }));
    const systemPromptPath = path.join(promptDirectory, "system.md");
    fs.writeFileSync(systemPromptPath, "Use OpenCode Browse for browser tasks.");
    const f = fixture(t, { transport, systemPromptPath, mcpUrl: "http://localhost/gated",
      ...(resumed ? { sessionId: "thread-fixture" } : {}) }, { servers: { browse: { command: "browse", args: ["mcp"] } } });
    const initialMeasurement = await f.chat.measureContextRequest({ text: "inspect" });
    const { pending } = await f.start();
    const first = f.requests.find(request => request.method === "turn/start").params.input[0].text;
    assert.match(first, /<figlink_instructions>\nUse OpenCode Browse for browser tasks\./);
    assert.equal(initialMeasurement.inputTokens, Buffer.byteLength(first));
    const nativeThread = f.requests.find(request => request.method === (resumed ? "thread/resume" : "thread/start"));
    assert.ok(nativeThread);
    assert.ok(!Object.keys(nativeThread.params.config).some(key => key.includes("browse")), "global Browse configuration stays intact");
    f.finish(); await pending;
    const afterMeasurement = await f.chat.measureContextRequest({ text: "next" });
    assert.equal(afterMeasurement.inputTokens, Buffer.byteLength("composed: next"));
    const next = f.chat.send({ text: "next" });
    await until(() => f.requests.filter(request => request.method === "turn/start").length === 2);
    const second = f.requests.filter(request => request.method === "turn/start")[1].params.input[0].text;
    assert.equal(second, "composed: next");
    f.finish("completed", "turn-2"); await next;
  });
}

test("interrupt RPC acknowledgement does not release the turn; buffered tool results survive until terminal event", async (t) => {
  const f = fixture(t); const { pending } = await f.start();
  let settled = false; pending.then(() => { settled = true; });
  const tool = { type: "mcpToolCall", id: "tool-1", server: "figlink", tool: "figma_execute", arguments: { script: "fixture" }, status: "inProgress" };
  f.item(tool, false); f.chat.abort(); await tick();
  assert.equal(f.requests.filter((r) => r.method === "turn/interrupt").length, 1);
  assert.deepEqual(f.requests.find((r) => r.method === "turn/interrupt").params, { threadId: "thread-fixture", turnId: "turn-1" });
  assert.equal(settled, false); assert.equal(f.child.killCount, 0);
  f.item({ ...tool, status: "completed", result: { content: [{ type: "text", text: "mutation committed" }] } });
  f.finish("interrupted"); await pending;
  assert.equal(f.evidence.filter((e) => e.type === "tool_result").length, 1);
  assert.equal(f.evidence.find((e) => e.type === "tool_result").content, "mutation committed");
  assert.equal(f.events.at(-1).result, "aborted"); assert.equal(f.child.killCount, 0);
});

test("preparation cancellation never spawns an app-server or starts a native turn", async (t) => {
  const f = fixture(t);
  const image = path.join(f.directory, "image.png"); fs.writeFileSync(image, "fixture-image");
  const pending = f.chat.send({ text: "cancel", attachments: [{ kind: "image", path: image }] });
  const aborted = f.chat.abort(); await pending; await aborted;
  assert.equal(f.spawns.length, 0); assert.ok(!f.requests.some((r) => r.method === "turn/start"));
  assert.equal(f.events.at(-1).result, "aborted");
});

test("cancellation during initialization prevents turn/start even after handshake completes", async (t) => {
  const f = fixture(t, {}, { manual: true });
  const pending = f.chat.send({ text: "cancel during startup" });
  await until(() => f.requests.length === 1); f.chat.abort();
  f.send({ id: f.requests[0].id, result: {} }); await tick();
  const config = f.requests.find((r) => r.method === "config/read");
  f.send({ id: config.id, result: { config: {} } }); await tick();
  const start = f.requests.find((r) => r.method === "thread/start");
  f.send({ id: start.id, result: { thread: { id: "thread-fixture" } } }); await pending;
  assert.ok(!f.requests.some((r) => r.method === "turn/start"));
  assert.equal(f.events.at(-1).result, "aborted");
});

test("public evidence has canonical complete results and excludes private reasoning and other turns", async (t) => {
  const f = fixture(t); const { pending } = await f.start();
  f.item({ type: "reasoning", id: "private", summary: ["hidden"], content: ["secret reasoning"] });
  f.item({ type: "agentMessage", id: "hidden-message", phase: "analysis", text: "hidden" });
  f.item({ type: "agentMessage", id: "wrong-turn", phase: "final", text: "wrong" }, true, "old-turn");
  const body = "完整🧩\n".repeat(2000);
  f.item({ type: "commandExecution", id: "cmd", command: "fixture", status: "completed", exitCode: 0, aggregatedOutput: body });
  f.item({ type: "commandExecution", id: "cmd", command: "fixture", status: "completed", exitCode: 0, aggregatedOutput: body });
  f.item({ type: "agentMessage", id: "answer", phase: "final", text: "Done" });
  f.finish(); await pending;
  assert.ok(!JSON.stringify(f.evidence).includes("hidden")); assert.ok(!JSON.stringify(f.evidence).includes("wrong"));
  assert.equal(f.evidence.filter((e) => e.type === "tool_use").length, 1);
  assert.equal(f.evidence.filter((e) => e.type === "tool_result").length, 1);
  assert.equal(f.evidence.find((e) => e.type === "tool_result").content, body);
  assert.equal(f.events.find((e) => e.type === "tool_result").content.length, 4000);
  assert.equal(f.evidence.find((e) => e.type === "text").text, "Done");
});

test("native failures are explicit and never fall back to codex exec", async (t) => {
  const f = fixture(t, {}, { error: "initialize" });
  await f.chat.send({ text: "inspect" });
  assert.equal(f.spawns.length, 1); assert.equal(f.spawns[0].args[0], "app-server");
  assert.match(f.events.find((e) => e.type === "error").message, /Unsupported native method/);
  assert.equal(f.events.at(-1).isError, true);
});

test("unexpected permission requests fail closed without expanding the existing read-only permission contract", async (t) => {
  const f = fixture(t); const { pending } = await f.start();
  f.send({ id: "approval", method: "item/commandExecution/requestApproval", params: { threadId: "thread-fixture", turnId: "turn-1", command: "write" } });
  assert.deepEqual(f.responses.at(-1), { id: "approval", result: { decision: "decline" } });
  f.finish(); await pending;
});

test("unexpected app-server exit is an unknown failure, not a successful cancellation", async (t) => {
  const f = fixture(t); const { pending } = await f.start(); const aborted = f.chat.abort();
  const rejected = assert.rejects(aborted, /exited/); await tick();
  f.child.emit("close", 1); await pending; await rejected;
  assert.equal(f.events.at(-1).isError, true);
  assert.match(f.events.at(-1).result, /exited/);
});

test("native interruption errors reject abort so the host cannot mistake a failed cancellation for completion", async (t) => {
  const f = fixture(t, {}, { error: "turn/interrupt" }); const { pending } = await f.start();
  const interrupted = f.chat.abort();
  await assert.rejects(interrupted, /Unsupported native method/); await pending;
  assert.equal(f.events.at(-1).isError, true);
});

test("native interruption timeout rejects abort and records an unconfirmed outcome", async (t) => {
  const f = fixture(t, { interruptTimeoutMs: 10 }); const { pending } = await f.start();
  const interrupted = f.chat.abort();
  await assert.rejects(interrupted, /did not confirm interruption/); await pending;
  assert.equal(f.events.at(-1).isError, true); assert.equal(f.child.killCount, 1);
});

test("MCP transport disables a saved direct server and uses a distinct gated server without altering unrelated servers", async (t) => {
  const f = fixture(t, { transport: "mcp", mcpUrl: "http://127.0.0.1:4567/gate" }, {
    servers: { figlink: { command: "saved-direct-server" }, figlink_turn: { url: "https://example.test/unrelated" } },
  });
  const { pending } = await f.start();
  const config = f.requests.find((r) => r.method === "thread/start").params.config;
  assert.equal(config["mcp_servers.figlink.enabled"], false);
  assert.equal(config["mcp_servers.figlink.required"], false);
  assert.deepEqual(config["mcp_servers.figlink_turn_2"], { url: "http://127.0.0.1:4567/gate", enabled: true, required: true });
  assert.equal(config["mcp_servers.figlink_turn"], undefined);
  f.finish(); await pending;
});

test("one native process supports a later turn after a confirmed interrupted turn", async (t) => {
  const f = fixture(t); const first = await f.start(); f.chat.abort(); await tick(); f.finish("interrupted"); await first.pending;
  const next = f.chat.send({ text: "new direction" }); await until(() => f.requests.filter((r) => r.method === "turn/start").length === 2);
  await tick(); f.item({ type: "agentMessage", id: "new-answer", phase: "final", text: "New instruction applied" }, true, "turn-2");
  f.finish("completed", "turn-2"); await next;
  assert.equal(f.spawns.length, 1); assert.equal(f.events.at(-1).isError, false);
});

test("public agent-message deltas update one UI row and completed text is authoritative canonical evidence", async (t) => {
  const f = fixture(t); const { pending } = await f.start();
  f.item({ type: "agentMessage", id: "stream", phase: "commentary", text: "" }, false);
  for (const delta of ["Inspecting ", "the frame"]) f.send({ method: "item/agentMessage/delta", params: { threadId: "thread-fixture", turnId: "turn-1", itemId: "stream", delta } });
  assert.deepEqual(f.events.filter((e) => e.type === "text").map((e) => [e.id, e.text]), [["stream", "Inspecting "], ["stream", "Inspecting the frame"]]);
  assert.equal(f.evidence.filter((e) => e.type === "text").length, 0, "partial snapshots are not durable canonical text");
  f.item({ type: "agentMessage", id: "stream", phase: "commentary", text: "Inspecting the frame now." });
  f.item({ type: "agentMessage", id: "stream", phase: "commentary", text: "Inspecting the frame now." });
  f.finish(); await pending;
  assert.equal(f.events.filter((e) => e.type === "text").length, 3, "completion replaces the snapshot and duplicate completion is ignored");
  assert.deepEqual(f.evidence.filter((e) => e.type === "text"), [{ type: "text", id: "stream", text: "Inspecting the frame now." }]);
});

test("streaming requires public item metadata and an unchanged final snapshot is not duplicated", async (t) => {
  const f = fixture(t); const { pending } = await f.start();
  const delta = (itemId, text) => f.send({ method: "item/agentMessage/delta", params: { threadId: "thread-fixture", turnId: "turn-1", itemId, delta: text } });
  delta("unknown", "unclassified content");
  f.item({ type: "agentMessage", id: "private-stream", phase: "analysis", text: "" }, false);
  delta("private-stream", "hidden reasoning");
  f.item({ type: "agentMessage", id: "private-stream", text: "hidden reasoning" });
  f.item({ type: "agentMessage", id: "public-stream", phase: "final", text: "" }, false);
  delta("public-stream", "Public answer");
  f.item({ type: "agentMessage", id: "public-stream", phase: "final", text: "Public answer" });
  delta("public-stream", "late delta must be ignored");
  f.finish(); await pending;
  assert.deepEqual(f.events.filter((e) => e.type === "text"), [{ type: "text", id: "public-stream", text: "Public answer" }]);
  assert.deepEqual(f.evidence.filter((e) => e.type === "text"), [{ type: "text", id: "public-stream", text: "Public answer" }]);
});

test("a new native thread gets the user's title and later provider name updates preserve its identity", async (t) => {
  const f = fixture(t, {}, { threadName: null });
  const { pending } = await f.start({ text: "<figlink_instructions>Internal context</figlink_instructions>\n\nInspect   the selected frame" });
  assert.equal(f.sessions[0].title, "Inspect the selected frame");
  f.finish(); await pending;
  f.send({ method: "thread/name/updated", params: { threadId: "thread-fixture", threadName: "Provider's session title" } });
  assert.deepEqual(f.sessions.at(-1), { sessionId: "thread-fixture", title: "Provider's session title" });
});
