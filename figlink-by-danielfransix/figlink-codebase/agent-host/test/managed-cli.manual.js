"use strict";
// Explicit, opt-in smoke check. Uses three small real model turns. Never runs
// under *.test.js, never edits a Figma file, never deletes provider sessions.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");
const adapters = require("../adapters");

async function main() {
  if (process.env.FIGLINK_LIVE_SMOKE !== "1") throw new Error("Set FIGLINK_LIVE_SMOKE=1 to authorize three real, synthetic model turns.");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-managed-live-"));
  const folder = path.join(scratch, "workspace");
  const dataDir = path.join(scratch, ".figlink-local");
  fs.mkdirSync(folder);
  const store = createStore({ dataDir });
  const service = createConversationService({ store, dataDir, getAdapter: adapters.getAdapter });
  const received = [];
  const send = (message) => {
    received.push(message);
    if (message.type === "permission.request") void service.handle({ type: "permission.respond", chatId: "live", requestId: message.requestId, allow: false, message: "This smoke check does not allow tools." }, send);
    if (message.type === "question.request") void service.handle({ type: "question.respond", chatId: "live", requestId: message.requestId, answers: {} }, send);
  };
  let conversationId;
  const claudeModel = process.env.FIGLINK_SMOKE_CLAUDE_MODEL || "haiku";
  const codexModel = process.env.FIGLINK_SMOKE_CODEX_MODEL || "gpt-6-luna";
  async function turn(messageId, text, expected) {
    const beginning = received.length;
    const startedAt = Date.now();
    await service.handle({ type: "chat.send", chatId: "live", messageId, text, attachments: [] }, send);
    while (true) {
      const messages = received.slice(beginning);
      const error = messages.find((message) => message.type === "error" || message.type === "chat.error" || (message.type === "chat.event" && message.event.type === "error"));
      if (error) throw new Error(error.message || error.event?.message || "Live turn failed.");
      const current = store.get(conversationId);
      if (current.recoveryRequired) throw new Error(current.recoveryMessage || "Live turn requires recovery.");
      if (messages.some((message) => message.type === "chat.event" && message.event.type === "done") && !current.inFlight && !current.queue.length) {
        const text = messages.filter((message) => message.type === "chat.event" && message.event.type === "text").map((message) => message.event.text).join("\n");
        assert.match(text, expected);
        console.log(JSON.stringify({ turn: messageId, agent: current.agent, passed: true, elapsedMs: Date.now() - startedAt, answer: text.slice(0, 160) }));
        return;
      }
      if (Date.now() - startedAt > 120000) throw new Error("Live turn timed out after two minutes.");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  async function change(agent, model, operationId) {
    const current = store.get(conversationId);
    await service.handle({ type: "chat.switch", chatId: "live", agent, model, operationId, expectedRevision: current.revision }, send);
    assert.equal(store.get(conversationId).agent, agent);
  }
  try {
    for (const agent of ["claude", "codex"]) assert.equal((await adapters.getAdapter(agent).detect()).installed, true, agent + " must be installed");
    await service.handle({ type: "chat.start", chatId: "live", folder, agent: "claude", mode: "managed", model: claudeModel, permissionMode: "manual", transport: "cli", sessionId: null }, send);
    conversationId = received.find((message) => message.type === "chat.started")?.conversationId;
    assert.ok(conversationId, "Managed conversation started");
    await turn("live-a", "Synthetic smoke check only. Do not use tools, read files, contact services or change anything. Remember the invented codeword LANTERN742. Reply only OK.", /OK/i);
    const originalClaudeSession = store.get(conversationId).bindings.find((binding) => binding.agent === "claude").nativeSessionId;
    await change("codex", codexModel, "live-switch-b");
    await turn("live-b", "Synthetic smoke check only. Do not use tools or change anything. What invented codeword did I ask the earlier agent to remember? Reply with that word, then remember a second invented codeword CEDAR913.", /LANTERN742/i);
    await change("claude", claudeModel, "live-switch-a");
    await turn("live-c", "Synthetic smoke check only. Do not use tools or change anything. Reply with both invented codewords from this conversation, including the one given while the other agent was active.", /(?=[\s\S]*LANTERN742)(?=[\s\S]*CEDAR913)/i);
    assert.equal(store.get(conversationId).bindings.find((binding) => binding.agent === "claude").nativeSessionId, originalClaudeSession, "Claude resumes its own native session");
    console.log(JSON.stringify({ passed: true, conversationId, bindings: store.get(conversationId).bindings.length, evidenceDirectory: scratch, providerSessionsRetained: true }));
  } finally { service.close(); store.close(); }
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { main };
