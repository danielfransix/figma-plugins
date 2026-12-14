"use strict";

// A fork is a new managed conversation containing inert, public history. It
// never resumes the source provider or dispatches the copied tool calls.
const crypto = require("node:crypto");
const { mergeSubagentSummary } = require("./subagent-summaries");

const PAGE_SIZE = 512;
const AGENT_EVENTS = new Set(["agent.event", "agent.evidence"]);
const PUBLIC_PHASES = new Set(["final", "commentary", "final_answer"]);
const clone = value => JSON.parse(JSON.stringify(value));
const fail = (code, message) => Object.assign(new Error(message), { code });
const publicPayload = payload => [payload?.phase, payload?.channel].every(value => value == null || value === "" || PUBLIC_PHASES.has(value));
const textKey = event => `${event.bindingId || ""}:${event.payload?.agentId || ""}:${event.payload?.id || event.payload?.anchorId || event.eventId}`;

function eachEvent(store, conversationId, through, visit) {
  let cursor = 0;
  while (cursor < through) {
    const page = store.events(conversationId, { after: cursor, through, limit: PAGE_SIZE });
    if (!Array.isArray(page) || !page.length) throw fail("FORK_HISTORY_INCOMPLETE", "The complete conversation journal is unavailable. No partial fork was created.");
    for (const event of page) {
      if (event?.conversationId !== conversationId || event.sequence !== cursor + 1 || event.sequence > through) throw fail("FORK_HISTORY_INVALID", "The conversation journal is not a complete ordered history.");
      cursor = event.sequence;
      visit(event);
    }
  }
}

function selected(payload, names) {
  const result = {};
  for (const name of names) if (payload[name] !== undefined) result[name] = clone(payload[name]);
  return result;
}

function publicCopy(event) {
  const p = event.payload;
  if (!p || typeof p !== "object" || !publicPayload(p)) return null;
  if (event.type === "user.message") {
    if (typeof p.text !== "string") throw fail("FORK_HISTORY_INVALID", "An original user message is missing its exact text.");
    return selected(p, ["messageId", "text", "attachments", "context"]);
  }
  if (!AGENT_EVENTS.has(event.type)) return null;
  const common = ["type", "agentId", "parentAgentId", "turnId", "timestamp"];
  switch (p.type) {
    case "text":
      if (p.completed === false) return null;
      if (typeof p.text !== "string") throw fail("FORK_HISTORY_INVALID", "An assistant reply is missing its exact text.");
      return selected(p, [...common, "id", "text", "completed"]);
    case "tool_use": return selected(p, [...common, "toolUseId", "name", "input"]);
    case "tool_result": return selected(p, [...common, "toolUseId", "content", "isError"]);
    case "subagent": return selected(p, [...common, "name", "task", "status", "report", "lifecycleReason"]);
    case "error": return selected(p, [...common, "message", "transient"]);
    default: return null;
  }
}

function forkConversation({ store, sourceConversationId, anchorId } = {}) {
  if (!store?.transaction || !store?.events) throw fail("STORAGE_UNAVAILABLE", "Conversation storage is required to fork a reply.");
  if (typeof anchorId !== "string" || !anchorId || anchorId.length > 200) throw fail("BAD_REQUEST", "Choose a saved assistant reply to fork.");
  return store.transaction(() => {
    const source = store.get(sourceConversationId);
    if (!source) throw fail("NOT_FOUND", "The source conversation was not found.");
    if (source.nativeDisplayHistory?.length || source.nativeDisplayHistoryTruncated || source.nativeHistoryUnavailable) throw fail("FORK_HISTORY_UNAVAILABLE", "This conversation contains imported history without a complete journal boundary. Continue it directly or choose a fully recorded conversation.");
    const through = source.lastSequence || 0;
    let anchor = null;
    let anchorConflict = false;
    const models = new Map();
    let anchorModel = "";
    eachEvent(store, source.id, through, event => {
      const p = event.payload || {};
      if (AGENT_EVENTS.has(event.type) && p.type === "init" && !p.agentId && publicPayload(p) && typeof p.model === "string") models.set(event.bindingId || "", p.model);
      if (!AGENT_EVENTS.has(event.type) || p.type !== "text" || !publicPayload(p)) return;
      const matches = p.anchorId === anchorId || event.eventId === anchorId;
      if (anchor && (matches || textKey(event) === textKey(anchor))) {
        // Retransmitting an identical final reply cannot move its fork boundary
        // past intervening messages. Changed content requires a new anchor.
        if (textKey(event) !== textKey(anchor) || p.text !== anchor.payload.text || p.completed === false) anchorConflict = true;
      } else if (matches && p.completed !== false) {
        anchor = event;
        anchorModel = models.get(event.bindingId || "") || "";
      }
    });
    if (!anchor || anchorConflict || anchor.payload.agentId || typeof anchor.payload.text !== "string") throw fail("FORK_ANCHOR_INVALID", "Choose a completed, saved assistant reply in the main conversation.");
    const sourceBinding = anchor.bindingId ? source.bindings?.find(item => item.id === anchor.bindingId) : null;
    if (anchor.bindingId && !sourceBinding) throw fail("FORK_HISTORY_INVALID", "The selected reply's original provider binding is unavailable.");
    const agent = sourceBinding?.agent || source.agent;
    const model = sourceBinding?.model || anchorModel || (!sourceBinding ? source.model : "") || "";
    let conversation = store.createConversation({
      id: "conversation-" + crypto.randomUUID(), mode: "managed", folder: source.folder, agent, model,
      options: { model, effort: "", permissionMode: "manual", transport: "cli" }, sessionId: null,
    });
    const provenance = { conversationId: source.id, anchorId, sequence: anchor.sequence, timestamp: anchor.payload.timestamp || anchor.sourceTimestamp || anchor.timestamp };
    conversation.forkOf = provenance;
    conversation.title = source.title ? `Fork: ${source.title}`.slice(0, 100) : "Forked conversation";
    conversation.activeSubagents = {};
    conversation.bindings[0].needsContext = true;
    conversation.bindings[0].continuity = "historical-context";
    store.append(conversation.id, "conversation.forked", provenance, { bindingId: conversation.activeBindingId });
    const anchors = new Map();
    const questions = new Map();
    eachEvent(store, source.id, anchor.sequence, event => {
      const p = event.payload || {};
      if (event.type === "request.pending" && p.type === "question.request" && publicPayload(p) && typeof p.requestId === "string" && Array.isArray(p.questions)) {
        questions.set(p.requestId, p.questions.map(question => ({ ...selected(question, ["question", "header", "multiSelect"]), ...(Array.isArray(question.options) ? { options: question.options.map(option => selected(option, ["label", "description"])) } : {}) })));
        return;
      }
      let eventType = event.type;
      let payload;
      if (event.type === "question.respond" && publicPayload(p)) {
        const originalQuestions = questions.get(p.requestId);
        if (!originalQuestions || p.answers === undefined) throw fail("FORK_HISTORY_INCOMPLETE", "An answered question is missing its original question or exact answer. No partial fork was created.");
        const answer = { questions: originalQuestions, answers: clone(p.answers) };
        payload = { messageId: "fork-answer-" + crypto.randomUUID(), text: "Historical question and answer (conversation context only):\n" + JSON.stringify(answer), attachments: [] };
        eventType = "user.message";
        questions.delete(p.requestId);
      } else payload = publicCopy(event);
      if (["turn.completed", "turn.interrupted", "turn.unknown", "chat.aborted", "chat.closed", "switch.committed", "recovery.required"].includes(event.type)) questions.clear();
      if (!payload) return;
      const timestamp = event.payload?.timestamp || event.sourceTimestamp || event.timestamp;
      payload.forkSource = { conversationId: source.id, eventId: event.eventId, sequence: event.sequence, timestamp, type: event.type };
      if (payload.type === "text") {
        const key = textKey(event);
        if (!anchors.has(key)) anchors.set(key, crypto.randomUUID());
        payload.anchorId = anchors.get(key);
        payload.completed = true;
      }
      if (payload.type === "subagent" && payload.status === "running") {
        payload.forkSource.status = "running";
        payload.status = "unknown";
        payload.lifecycleReason = "Historical subagent activity. No subagent is running in this fork.";
      }
      if (payload.type && payload.agentId) mergeSubagentSummary(conversation, { ...payload, timestamp: payload.timestamp || timestamp });
      store.append(conversation.id, eventType, payload, { bindingId: conversation.activeBindingId, sourceTimestamp: timestamp });
    });
    conversation = store.save(conversation);
    return { conversation, sourceConversationId: source.id, anchorId, anchorSequence: anchor.sequence };
  });
}

module.exports = { forkConversation };
