"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const antigravity = require("../adapters/antigravity");

function createFakeAcpProcess(handler) {
  const proc = new EventEmitter();
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  proc.kill = () => {
    if (proc.killed) return;
    proc.killed = true;
    setImmediate(() => proc.emit("close", 0, null));
  };
  let buf = "";
  proc.stdin.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      handler(msg, (out) => proc.stdout.write(JSON.stringify(out) + "\n"), proc);
    }
  });
  return proc;
}

test("parseModelsOutput and groupModels group effort variants cleanly", () => {
  const raw = [
    "Fetching available models...",
    "gemini-4-neon-high\tGemini Neon (High)",
    "gemini-4-neon-xhigh\tGemini Neon (XHigh)",
    "gemini-4-neon-low\tGemini Neon (Low)",
    "gemini-4-neon-medium\tGemini Neon (Medium)",
    "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
    "claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)",
    "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
  ].join("\n");
  const parsed = antigravity.parseModelsOutput(raw);
  assert.equal(parsed.length, 7);
  const grouped = antigravity.groupModels(parsed);
  assert.deepEqual(grouped, [
    { id: "gemini-4-neon", label: "Gemini Neon", efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["medium", "high"] },
  ]);
});

test("splitModelAndEffort handles both grouped and suffixed IDs", () => {
  assert.deepEqual(antigravity.splitModelAndEffort("gemini-4-neon", "high"), { baseModel: "gemini-4-neon", effort: "high" });
  assert.deepEqual(antigravity.splitModelAndEffort("gemini-4-neon-xhigh", ""), { baseModel: "gemini-4-neon", effort: "xhigh" });
  assert.deepEqual(antigravity.splitModelAndEffort("gemini-pro-orchestrator-neon", ""), { baseModel: "gemini-pro-orchestrator-neon", effort: "" });
});

test("mapPermissionMode maps all five Figlink permission modes", () => {
  assert.equal(antigravity.mapPermissionMode("manual"), "default");
  assert.equal(antigravity.mapPermissionMode("acceptEdits"), "accept-edits");
  assert.equal(antigravity.mapPermissionMode("auto"), "auto");
  assert.equal(antigravity.mapPermissionMode("bypassPermissions"), "auto");
  assert.equal(antigravity.mapPermissionMode("plan"), "plan");
});

test("detect parses agy version and handles missing binary", async () => {
  const ok = await antigravity.detect({
    execFile: (_bin, _args, _opts, cb) => cb(null, "1.6.4\n", ""),
  });
  assert.deepEqual(ok, { installed: true, version: "1.6.4" });

  const missing = await antigravity.detect({
    execFile: (_bin, _args, _opts, cb) => cb(Object.assign(new Error("ENOENT"), { code: "ENOENT" }), "", ""),
  });
  assert.deepEqual(missing, { installed: false });
});

test("listSessions and readHistory use ACP session/list and session/load", async () => {
  const spawn = () => createFakeAcpProcess((msg, send) => {
    if (msg.method === "initialize") {
      return send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    }
    if (msg.method === "session/list") {
      return send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessions: [
            { sessionId: "s-old", title: "Older chat", updatedAt: "2026-12-20T10:00:00Z" },
            { sessionId: "s-new", title: "Newer chat", updatedAt: "2026-12-27T10:00:00Z" },
          ],
        },
      });
    }
    if (msg.method === "session/load") {
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-new", update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Hello" } } } });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-new", update: { sessionUpdate: "tool_call", toolCallId: "t1", name: "run_command", args: { CommandLine: "echo hi" }, status: "completed", rawOutput: { output: "hi", exit_code: 0 } } } });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-new", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done!" } } } });
      return send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s-new" } });
    }
  });

  const sessions = await antigravity.listSessions("/tmp/proj", { spawn });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].id, "s-new");
  assert.equal(sessions[1].id, "s-old");

  const hist = await antigravity.readHistory("/tmp/proj", "s-new", { spawn });
  assert.equal(hist.items.length, 3);
  assert.deepEqual(hist.items[0], { kind: "user", text: "Hello" });
  assert.equal(hist.items[1].kind, "tool");
  assert.equal(hist.items[1].name, "run_command");
  assert.equal(hist.items[1].result, "hi");
  assert.deepEqual(hist.items[2], { kind: "assistant", text: "Done!" });
});

test("createChat handles MCP gate, systemPrompt append, permissions, streaming, usage, and context budget", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-agy-test-"));
  const sysPath = path.join(tmpDir, "system.md");
  fs.writeFileSync(sysPath, "Use Figlink carefully.");
  const seen = { spawnArgs: null, sessionNew: null, configs: [], permResponse: null, promptBlocks: null };

  const spawn = (_bin, args) => {
    seen.spawnArgs = args;
    return createFakeAcpProcess((msg, send) => {
      if (msg.method === "initialize") {
        return send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true }, turnUsage: true } } },
          },
        });
      }
      if (msg.method === "session/new") {
        seen.sessionNew = msg.params;
        send({ jsonrpc: "2.0", id: msg.id, result: {
          sessionId: "sess-1",
          configOptions: [
            { id: "model", options: [{ value: "gemini-4-neon" }] },
            { id: "thought_level", options: [{ value: "medium" }] },
            { id: "mode", options: [{ value: "default" }] },
          ],
        } });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "usage_update", used: 0, size: 1048576 } } });
        return;
      }
      if (msg.method === "session/set_config_option") {
        seen.configs.push(msg.params);
        return send({ jsonrpc: "2.0", id: msg.id, result: {} });
      }
      if (msg.method === "session/prompt") {
        seen.promptBlocks = msg.params.prompt;
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking..." } } } });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "tool_call", toolCallId: "c1", name: "run_command", args: { CommandLine: "echo ok" }, status: "in_progress" } } });
        send({
          jsonrpc: "2.0",
          id: "srv-1",
          method: "session/request_permission",
          params: {
            sessionId: "sess-1",
            toolCall: { toolCallId: "c1", name: "run_command", title: "echo ok", args: { CommandLine: "echo ok" } },
            options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
          },
        });
        return;
      }
      if (msg.id === "srv-1" && msg.result) {
        seen.permResponse = msg.result;
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "tool_call_update", toolCallId: "c1", name: "run_command", status: "completed", rawOutput: { output: "ok", exit_code: 0 } } } });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "All " } } } });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "sess-1", update: { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "good." } } } });
        send({ jsonrpc: "2.0", id: 6, result: { stopReason: "end_turn", usage: { inputTokens: 120, outputTokens: 20 } } });
      }
    });
  };

  const chat = antigravity.createChat({
    folder: tmpDir,
    model: "gemini-4-neon",
    effort: "medium",
    permissionMode: "manual",
    transport: "mcp",
    mcpUrl: "http://127.0.0.1:45555/gate/mcp",
    systemPromptPath: sysPath,
  }, { spawn });

  const events = [];
  const evidence = [];
  chat.on("event", (e) => events.push(e));
  chat.on("evidence", (e) => evidence.push(e));
  chat.on("permission", (req) => chat.respondPermission(req.requestId, { allow: true }));

  const caps = await chat.getContextBudgetCapabilities();
  assert.equal(caps.confidence, "reported");
  assert.equal(caps.contextWindowTokens, 1048576);
  assert.equal(caps.existingInputTokens, 0);

  await chat.send({
    text: "Check layer",
    attachments: [{ kind: "image", mime: "image/png", data: "aGVsbG8=" }],
  });

  assert.deepEqual(seen.spawnArgs, ["acp", "--process-per-session"]);
  assert.equal(seen.sessionNew._meta.antigravity.systemPrompt.append, "Use Figlink carefully.");
  assert.equal(seen.sessionNew.mcpServers[0].url, "http://127.0.0.1:45555/gate/mcp");
  assert.equal(seen.configs.length, 3);
  assert.deepEqual(seen.permResponse, { outcome: { outcome: "selected", optionId: "allow" } });
  assert.equal(seen.promptBlocks.some((b) => b.type === "image" && b.data === "aGVsbG8="), true);

  // UI gets cumulative text chunks and thinking; evidence gets single final text and zero thinking.
  assert.equal(events.filter((e) => e.type === "thinking").length, 1);
  assert.equal(evidence.filter((e) => e.type === "thinking").length, 0);
  const textEvidence = evidence.filter((e) => e.type === "text");
  assert.equal(textEvidence.length, 1);
  assert.equal(textEvidence[0].text, "All good.");
  assert.equal(chat.runtimeAlive, true);

  chat.close();
  assert.equal(chat.runtimeAlive, false);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("createChat confirms abort via session/cancel before resolving", async () => {
  let promptReqId = null;
  let cancelSeen = false;
  const spawn = () => createFakeAcpProcess((msg, send) => {
    if (msg.method === "initialize") return send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    if (msg.method === "session/new") return send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-cancel" } });
    if (msg.method === "session/set_config_option") return send({ jsonrpc: "2.0", id: msg.id, result: {} });
    if (msg.method === "session/prompt") { promptReqId = msg.id; return; }
    if (msg.method === "session/cancel") {
      cancelSeen = true;
      setImmediate(() => send({ jsonrpc: "2.0", id: promptReqId, result: { stopReason: "cancelled" } }));
    }
  });

  const chat = antigravity.createChat({ folder: os.tmpdir(), permissionMode: "auto", transport: "cli" }, { spawn });
  const sendPromise = chat.send({ text: "Long task" });
  await new Promise((r) => setTimeout(r, 30));
  await chat.abort();
  await sendPromise;
  assert.equal(cancelSeen, true);
  chat.close();
});
