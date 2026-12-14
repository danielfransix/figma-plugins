"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { codexCapabilities, claudeCapabilities, measureVisibleRequest } = require("../lib/context-capabilities");
const { createChat } = require("../adapters/codex-app-server");

const catalogue = async () => JSON.stringify({ models: [{ slug: "fixture-model", context_window: 200000, max_context_window: 1000000, effective_context_window_percent: 95, model_instructions: "must never be returned" }] });

test("Codex prefers runtime limits, then effective config, and labels catalogue/fallback uncertainty", async () => {
  const base = { model: "fixture-model", readFile: catalogue };
  const catalog = await codexCapabilities(base);
  assert.equal(catalog.contextWindowTokens, 190000);
  assert.equal(catalog.confidence, "estimated");
  assert.ok(!JSON.stringify(catalog).includes("must never be returned"));
  const configured = await codexCapabilities({ ...base, config: { model_context_window: 100000 } });
  assert.equal(configured.contextWindowTokens, 95000);
  const runtime = await codexCapabilities({ ...base, config: { model_context_window: 100000 }, runtime: { contextWindowTokens: 80000, existingInputTokens: 5000 }, sessionExists: true });
  assert.equal(runtime.contextWindowTokens, 80000);
  assert.equal(runtime.existingInputTokens, 5000);
  assert.equal(runtime.confidence, "reported");
  const missing = await codexCapabilities({ model: "custom", readFile: async () => { throw new Error("missing"); }, sessionExists: true });
  assert.equal(missing.source, "conservative-fallback-unverified");
  assert.equal(missing.existingContextKnown, false);
  assert.equal(missing.existingInputTokens, undefined);
  const custom = await codexCapabilities({ ...base, config: { model_provider: "custom-endpoint" } });
  assert.equal(custom.confidence, "unknown", "a custom provider cannot inherit OpenAI's cached model limits");
});

test("Claude native model limits are distinct from an unverified first-turn fallback", () => {
  assert.equal(claudeCapabilities({ model: "sonnet" }).confidence, "unknown");
  const reported = claudeCapabilities({ model: "claude-fixture", runtime: { contextWindowTokens: 200000, maxOutputTokens: 32000, existingInputTokens: 12000 }, sessionExists: true });
  assert.equal(reported.source, "claude-native-model-usage");
  assert.equal(reported.maxOutputTokens, 32000);
  assert.equal(reported.existingInputTokens, 12000);
  assert.equal(reported.canCountTokens, false);
});

test("visible request counting uses UTF-8 bytes and exposes unknown native/image tokens", () => {
  const measured = measureVisibleRequest("Hello 🌍", { images: 1, requestBytes: 700 });
  assert.equal(measured.inputTokens, Buffer.byteLength("Hello 🌍"));
  assert.equal(measured.requestBytes, 700);
  assert.equal(measured.imageTokensUnknown, true);
  assert.equal(measured.includesNativeOverhead, false);
  assert.equal(measured.confidence, "estimated");
});

test("Claude context discovery uses native controls without sending a user/model turn or saving private breakdowns", async t => {
  const chat = require("../adapters/claude").createChat({ model: "sonnet" });
  const requests = [];
  chat.startProcess = () => { chat.proc = { kill() {} }; };
  chat.writeLine = message => {
    requests.push(message);
    queueMicrotask(() => chat.handleControlResponse({ type: "control_response", response: {
      subtype: "success", request_id: message.request_id,
      response: message.request.subtype === "get_context_usage"
        ? { totalTokens: 15000, maxTokens: 180000, rawMaxTokens: 200000, model: "resolved-claude", memoryFiles: [{ path: "private-path" }], categories: [{ text: "private-details" }] } : {},
    } }));
    return true;
  };
  t.after(() => chat.close());
  const caps = await chat.getContextBudgetCapabilities();
  assert.deepEqual(requests.map(item => item.request.subtype), ["initialize", "get_context_usage"]);
  assert.ok(requests.every(item => item.type === "control_request"));
  assert.equal(caps.contextWindowTokens, 180000);
  assert.equal(caps.existingInputTokens, 15000);
  assert.equal(caps.hiddenOverheadTokens, 0);
  assert.equal(caps.source, "claude-native-context-usage");
  assert.equal(caps.confidence, "reported");
  assert.ok(!JSON.stringify(caps).includes("private-"));
});

test("unsupported Claude context inspection remains unknown and closes pending requests", async t => {
  const chat = require("../adapters/claude").createChat({ model: "custom", sessionId: "resumed" });
  chat.startProcess = () => { chat.proc = { kill() {} }; };
  chat.writeLine = message => {
    queueMicrotask(() => chat.handleControlResponse({ type: "control_response", response: { subtype: "error", request_id: message.request_id, error: "unsupported" } }));
    return true;
  };
  t.after(() => chat.close());
  const caps = await chat.getContextBudgetCapabilities();
  assert.equal(caps.confidence, "unknown");
  assert.equal(caps.existingContextKnown, false);
  assert.equal(chat.controlRequests.size, 0);
});

function resumedCodex(t, { reportUsage }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-resume-capabilities-"));
  const requests = [];
  let child;
  const respond = message => child.stdout.emit("data", JSON.stringify(message) + "\n");
  const spawn = () => {
    child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    child.kill = child.stdin.end = () => {};
    child.stdin.write = raw => {
      const message = JSON.parse(raw); requests.push(message);
      if (message.id == null) return true;
      queueMicrotask(() => {
        const result = message.method === "config/read" ? { config: { mcp_servers: {}, model_context_window: 100000 } }
          : message.method === "thread/resume" ? { thread: { id: "resumed-thread" }, model: "fixture-model" } : {};
        respond({ id: message.id, result });
        if (message.method === "thread/resume" && reportUsage) {
          respond({ method: "thread/tokenUsage/updated", params: { threadId: "resumed-thread", tokenUsage: { modelContextWindow: 90000, last: { inputTokens: 40000, outputTokens: 500 } } } });
        }
      });
      return true;
    };
    return child;
  };
  const chat = createChat({ folder: directory, model: "fixture-model", sessionId: "resumed-thread", transport: "cli", contextUsageWaitMs: 50 }, { spawn, readFile: catalogue });
  t.after(() => { chat.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  return { chat, requests };
}

test("a resumed Codex thread reattaches once and reports its occupied context before any handoff budget", async t => {
  const { chat, requests } = resumedCodex(t, { reportUsage: true });
  const caps = await chat.getContextBudgetCapabilities();
  assert.equal(caps.existingInputTokens, 40500);
  assert.equal(caps.existingContextKnown, true);
  assert.equal(caps.contextWindowTokens, 90000);
  assert.deepEqual(requests.filter(item => item.method === "thread/resume").length, 1);
  assert.ok(!requests.some(item => item.method === "turn/start"), "discovery must not start a model turn");
  await chat.getContextBudgetCapabilities();
  assert.equal(requests.filter(item => item.method === "thread/resume").length, 1);
});

test("a resumed Codex thread that reports no usage stays explicitly unknown instead of assuming free capacity", async t => {
  const { chat } = resumedCodex(t, { reportUsage: false });
  const caps = await chat.getContextBudgetCapabilities();
  assert.equal(caps.existingContextKnown, false);
});

test("Codex preflight initializes only its control channel and preserves exactly one first-turn prefix", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-capabilities-"));
  const promptFile = path.join(directory, "instructions.txt");
  fs.writeFileSync(promptFile, "FigLink fixture instructions");
  const requests = [];
  let child;
  const respond = message => child.stdout.emit("data", JSON.stringify(message) + "\n");
  const spawn = () => {
    child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    child.kill = child.stdin.end = () => {};
    child.stdin.write = raw => {
      const message = JSON.parse(raw); requests.push(message);
      if (message.id == null) return true;
      queueMicrotask(() => {
        const result = message.method === "config/read" ? { config: { mcp_servers: {}, model_context_window: 100000 } }
          : message.method === "thread/start" ? { thread: { id: "fixture-thread" }, model: "fixture-model" }
          : message.method === "turn/start" ? { turn: { id: "turn-" + message.id } } : {};
        respond({ id: message.id, result });
        if (message.method === "turn/start") {
          respond({ method: "thread/tokenUsage/updated", params: { threadId: "fixture-thread", tokenUsage: { modelContextWindow: 90000, last: { inputTokens: 3000, outputTokens: 100 } } } });
          respond({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: result.turn.id, status: "completed" } } });
        }
      });
      return true;
    };
    return child;
  };
  const chat = createChat({ folder: directory, model: "fixture-model", transport: "cli", systemPromptPath: promptFile }, { spawn, readFile: catalogue, composePrompt: text => "composed: " + text });
  t.after(() => { chat.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const caps = await chat.getContextBudgetCapabilities();
  assert.equal(caps.contextWindowTokens, 95000);
  assert.deepEqual(requests.map(item => item.method), ["initialize", "initialized", "config/read"]);
  const measured = await chat.measureContextRequest({ text: "first" });
  assert.ok(measured.inputTokens > Buffer.byteLength("composed: first"));
  await chat.send({ text: "first" });
  await chat.send({ text: "second" });
  const turns = requests.filter(item => item.method === "turn/start");
  assert.match(turns[0].params.input[0].text, /FigLink fixture instructions/);
  assert.equal(turns[1].params.input[0].text, "composed: second");
  const updated = await chat.getContextBudgetCapabilities();
  assert.equal(updated.contextWindowTokens, 90000);
  assert.equal(updated.existingInputTokens, 3100);
});
