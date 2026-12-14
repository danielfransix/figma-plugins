"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");
const { createServer } = require("../server");
const claude = require("../adapters/claude");
const codex = require("../adapters/codex");

const MODES = ["manual", "acceptEdits", "auto", "bypassPermissions", "plan"];

test("claude args for all five modes", () => {
  for (const mode of MODES) {
    const a = claude._buildArgs({ permissionMode: mode, model: "opus", effort: "high", transport: "cli", systemPromptPath: "sp.md" }, "sess");
    assert.strictEqual(a[a.indexOf("--permission-mode") + 1], mode);
    assert.strictEqual(a[a.indexOf("--model") + 1], "opus");
    assert.strictEqual(a[a.indexOf("--effort") + 1], "high");
    assert.strictEqual(a[a.indexOf("--resume") + 1], "sess");
    assert.ok(a.includes("--append-system-prompt-file") && !a.includes("--mcp-config"));
  }
  const m = claude._buildArgs({ transport: "mcp", mcpUrl: "http://x/" }, null);
  assert.ok(m.includes("--mcp-config") && !m.includes("--append-system-prompt-file") && !m.includes("--resume"));
});

test("Claude retains FigLink instructions alongside its gated MCP server", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-claude-prompt-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const systemPromptPath = path.join(directory, "system.md");
  const instructions = "Use OpenCode Browse for browser tasks.\n".repeat(25);
  fs.writeFileSync(systemPromptPath, instructions);
  for (const transport of ["cli", "mcp"]) {
    const chat = claude.createChat({ folder: directory, transport, systemPromptPath, mcpUrl: "http://localhost/gated", env: { FIGLINK_URL: "ws://localhost/gated" } });
    const args = chat.buildArgs();
    assert.strictEqual(args[args.indexOf("--append-system-prompt-file") + 1], systemPromptPath);
    assert.strictEqual(args.includes("--mcp-config"), transport === "mcp");
    assert.ok(!args.includes("--strict-mcp-config"), "user-level Browse and other MCP servers stay available");
    const baseline = claude.createChat({ folder: directory, transport, mcpUrl: "http://localhost/gated" });
    const withInstructions = await chat.measureContextRequest({ text: "inspect" });
    const withoutInstructions = await baseline.measureContextRequest({ text: "inspect" });
    assert.ok(withInstructions.inputTokens > withoutInstructions.inputTokens);
    chat.close(); baseline.close();
  }
});

test("claude chat updateOptions changes next args", () => {
  const chat = claude.createChat({ folder: ".", mcpUrl: "http://x/", permissionMode: "manual", model: "sonnet", transport: "cli", systemPromptPath: "sp.md" });
  chat.updateOptions({ permissionMode: "plan", model: "haiku", transport: "mcp" });
  const a = chat.buildArgs();
  assert.strictEqual(a[a.indexOf("--permission-mode") + 1], "plan");
  assert.strictEqual(a[a.indexOf("--model") + 1], "haiku");
  assert.ok(a.includes("--mcp-config"));
});

test("claude models have descriptions", async () => {
  for (const m of await claude.listModels()) assert.ok(m.description, m.id);
});

test("codex args for all five modes", () => {
  const expect = { manual: "read-only", plan: "read-only", acceptEdits: "workspace-write", auto: "workspace-write" };
  for (const mode of MODES) {
    const a = codex._buildExecArgs({ folder: "F", permissionMode: mode, model: "m", effort: "low", transport: "cli" }, null, []);
    if (mode === "bypassPermissions") {
      assert.ok(a.includes("--dangerously-bypass-approvals-and-sandbox"));
      assert.ok(!a.some((x) => /sandbox_mode/.test(x)));
    } else {
      assert.ok(a.includes(`sandbox_mode="${expect[mode]}"`), mode);
      assert.ok(!a.includes("--dangerously-bypass-approvals-and-sandbox"));
    }
  }
  const r = codex._buildExecArgs({ folder: "F", permissionMode: "auto", transport: "mcp", mcpUrl: "http://x/" }, "tid", []);
  assert.strictEqual(r[1], "resume");
  assert.ok(!r.includes("-C") && r.includes("tid") && r.some((x) => /mcp_servers\.figlink\.url/.test(x)));
});

test("chat.configure over websocket", async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-cfg-state-"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-cfg-work-"));
  const host = await createServer({ port: 0, stateDir, enableFake: true, quiet: true });
  t.after(async () => { await host.close(); fs.rmSync(stateDir, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); });
  const ws = new WebSocket("ws://127.0.0.1:" + host.port, { headers: { Origin: "http://localhost:3000" } });
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    inbox.push(m);
    for (const w of waiters.slice()) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const send = (m) => ws.send(JSON.stringify(m));
  const wait = (pred, ms = 3000) => {
    const hit = inbox.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout waiting")), ms);
      waiters.push({ pred, resolve: (m) => { clearTimeout(timer); resolve(m); } });
    });
  };
  await new Promise((r) => ws.once("open", r));
  send({ type: "hello", token: host.token, client: "plugin", version: "1" });
  await wait((m) => m.type === "hello.ok");
  send({ type: "chat.start", chatId: "k1", folder: work, agent: "fake", sessionId: null, model: "fake-fast", permissionMode: "manual", transport: "cli" });
  await wait((m) => m.type === "chat.started");

  const modelLine = (re) => (m) => m.type === "chat.event" && m.event.type === "text" && re.test(m.event.text);

  await t.test("valid configure replies with effective values, unknown fields ignored", async () => {
    send({ type: "chat.configure", reqId: 1, chatId: "k1", permissionMode: "plan", bogus: 1 });
    const r = await wait((m) => m.type === "chat.configured" && m.reqId === 1);
    assert.deepStrictEqual({ chatId: r.chatId, model: r.model, effort: r.effort, permissionMode: r.permissionMode, transport: r.transport },
      { chatId: "k1", model: "fake-fast", effort: "", permissionMode: "plan", transport: "cli" });
  });

  await t.test("invalid values are rejected and change nothing", async () => {
    send({ type: "chat.configure", reqId: 2, chatId: "k1", permissionMode: "yolo" });
    const e = await wait((m) => m.type === "error" && m.reqId === 2);
    assert.match(e.message, /permission mode/i);
    send({ type: "chat.configure", reqId: 3, chatId: "k1", transport: "ws" });
    await wait((m) => m.type === "error" && m.reqId === 3);
    send({ type: "chat.configure", reqId: 4, chatId: "k1", model: 5 });
    await wait((m) => m.type === "error" && m.reqId === 4);
    send({ type: "chat.configure", reqId: 5, chatId: "nope", model: "x" });
    await wait((m) => m.type === "error" && m.reqId === 5);
    send({ type: "chat.configure", reqId: 6, chatId: "k1" });
    const r = await wait((m) => m.type === "chat.configured" && m.reqId === 6);
    assert.strictEqual(r.permissionMode, "plan");
  });

  await t.test("busy configuration is rejected, accepted queue options stay fixed, and native models stay locked", async () => {
    inbox.length = 0;
    send({ type: "chat.send", chatId: "k1", text: "one", attachments: [] });
    send({ type: "chat.send", chatId: "k1", text: "two", attachments: [] });
    const first = await wait(modelLine(/Using model=fake-fast mode=plan/));
    assert.ok(first);
    const p1 = await wait((m) => m.type === "permission.request");
    send({ type: "chat.configure", reqId: 7, chatId: "k1", model: "fake-deep", effort: "high", permissionMode: "bypassPermissions", transport: "mcp" });
    const busy = await wait((m) => m.type === "error" && m.reqId === 7);
    assert.strictEqual(busy.code, "BUSY");
    send({ type: "permission.respond", requestId: p1.requestId, allow: true });
    await wait((m) => m.type === "chat.event" && m.event.type === "done");
    const second = await wait(modelLine(/Using model=fake-fast mode=plan/));
    assert.ok(second);
    assert.strictEqual(inbox.filter(modelLine(/fake-deep/)).length, 0);
    const p2 = await wait((m) => m.type === "permission.request" && m.requestId !== p1.requestId);
    send({ type: "permission.respond", requestId: p2.requestId, allow: true });
    await wait((m) => m.type === "chat.state" && m.state === "idle" && m.queued === 0);
    send({ type: "chat.configure", reqId: 8, chatId: "k1", model: "fake-deep" });
    const locked = await wait((m) => m.type === "error" && m.reqId === 8);
    assert.strictEqual(locked.code, "NATIVE_LOCKED");
    send({ type: "chat.close", chatId: "k1" });
  });

  ws.close();
});
