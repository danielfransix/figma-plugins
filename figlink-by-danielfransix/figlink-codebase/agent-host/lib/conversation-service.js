"use strict";
// The host owns conversations. A WebSocket is only a subscription, never the
// owner of an agent turn, approval, queue, or native session.
const crypto = require("node:crypto");
const path = require("node:path");
const folders = require("./folders");
const { buildContext, MAX_CONTEXT_BYTES } = require("./context-transfer");
const { prepareContextBudget, checkContextRequest, formatContextTurn } = require("./context-budget");
const { persistAttachments, validateAttachmentBatch } = require("./conversation-artifacts");
const { readAttachmentPreview } = require("./attachment-preview");
const { withAttachmentTags } = require("./attachment-tags");
const { createExecutionGate } = require("./execution-gate");
const { forkConversation } = require("./conversation-fork");
const { mergeSubagentSummary, subagentSummaryRows } = require("./subagent-summaries");
const { conversationBusyForReload } = require("./dev-reload");

const MODES = ["native", "managed"];
const PERMISSIONS = ["manual", "acceptEdits", "auto", "bypassPermissions", "plan"];
const TRANSPORTS = ["cli", "mcp"];
const ROOT = path.resolve(__dirname, "../..");
const MCP_URL = process.env.FIGLINK_MCP_URL || "http://localhost:39399/";
const clone = (value) => JSON.parse(JSON.stringify(value));
const failure = (message, code = "CONVERSATION_ERROR") => Object.assign(new Error(message), { code });
const id = (prefix) => prefix + "-" + crypto.randomUUID();

// Preserve useful tool evidence without copying recognized credentials into the
// journal. Storage adds its own credential filter, including user-authored text;
// local operational queue metadata remains sensitive and is not secret-free.
function redact(value, key = "") {
  if (/(?:^|_)(?:authorization|password|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|pairing[_-]?token)(?:$|_)/i.test(key)) return "[redacted credential]";
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  if (typeof value !== "string") return value;
  return value.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{12,}/gi, "Bearer [redacted]")
    .replace(/\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|figd_[A-Za-z0-9_-]{16,})\b/g, "[redacted credential]");
}

function createConversationService(ctx) {
  const store = ctx.store;
  if (!store) throw failure("Conversation storage is required.", "STORAGE_UNAVAILABLE");
  const dataDir = ctx.dataDir;
  const records = new Map();
  const aliases = new Map();
  const subscriptions = new Map(); // send -> Map<conversationId, visible chatId>
  let closing = false;

  function binding(rec) { return rec.value.bindings.find((item) => item.id === rec.value.activeBindingId); }
  function base(rec) {
    const c = rec.value;
    return { conversationId: c.id, mode: c.mode, agent: c.agent, model: c.model || "", revision: c.revision,
      sessionId: binding(rec)?.nativeSessionId || null, title: c.title, status: c.status, pendingSwitch: c.pendingSwitch || null };
  }
  function sendTo(send, rec, message, reqId) {
    const chatId = subscriptions.get(send)?.get(rec.value.id) || rec.value.id;
    send({ ...message, chatId, ...(reqId === undefined ? {} : { reqId }) });
  }
  function broadcast(rec, message) {
    for (const [send, map] of subscriptions) if (map.has(rec.value.id)) {
      try { sendTo(send, rec, message); } catch { /* a detached socket does not end the turn */ }
    }
  }
  function subscribe(rec, chatId, send) {
    if (typeof chatId !== "string" || !chatId || chatId.length > 200) throw failure("A valid chatId is required.", "BAD_REQUEST");
    const existing = aliases.get(chatId);
    if (existing && existing !== rec.value.id) throw failure("This chatId belongs to another conversation.", "ID_CONFLICT");
    aliases.set(chatId, rec.value.id);
    if (!subscriptions.has(send)) subscriptions.set(send, new Map());
    subscriptions.get(send).set(rec.value.id, chatId);
  }
  function append(rec, type, payload, options = {}) {
    const sequence = store.append(rec.value.id, type, payload, { bindingId: rec.value.activeBindingId, ...options });
    rec.value.lastSequence = sequence;
    return sequence;
  }
  function persist(rec, fn, bump = true) {
    if (rec.storageError) throw failure(rec.storageError, "STORAGE_UNAVAILABLE");
    const previous = clone(rec.value);
    try {
      return store.transaction(() => {
        const result = fn ? fn() : undefined;
        if (bump) rec.value.revision += 1;
        rec.value = store.save(rec.value);
        return result;
      });
    } catch (error) {
      rec.value = previous;
      storageFailed(rec, error);
      throw error;
    }
  }
  function storageFailed(rec, error) {
    rec.storageError = "Conversation could not be saved. Agent dispatch stopped. Free disk space or restore storage access, then restart the host: " + error.message;
    const stoppedChat = rec.chat;
    void rec.gate?.pause().catch(() => {});
    try {
      Promise.resolve(stoppedChat?.abort()).finally(() => {
        try { stoppedChat?.close(); } catch { /* journal is unavailable */ }
      }).catch(() => {
        try { stoppedChat?.close(); } catch { /* next startup retains unknown work */ }
      });
    } catch { try { stoppedChat?.close(); } catch { /* stop best effort after a journal failure */ } }
    broadcast(rec, { type: "chat.error", code: "STORAGE_UNAVAILABLE", message: rec.storageError, ...base(rec) });
  }
  function flushText(rec) {
    if (rec.textTimer) { clearTimeout(rec.textTimer); rec.textTimer = null; }
    if (!rec.pendingText?.size || rec.storageError) return;
    const pending = [...rec.pendingText.values()];
    persist(rec, () => { for (const item of pending) append(rec, item.type, redact(item.event)); }, false);
    rec.pendingText.clear();
  }
  function saveEvent(rec, event, type = "agent.event") {
    if (event.type === "thinking") return;
    mergeSubagentSummary(rec.value, redact(event));
    if (event.type === "subagent") {
      rec.subagents ||= new Map();
      rec.subagents.set(event.agentId, { ...rec.subagents.get(event.agentId), ...event });
      rec.value.activeSubagents ||= {};
      if (event.status === "running") rec.value.activeSubagents[event.agentId] = redact(rec.subagents.get(event.agentId));
      else delete rec.value.activeSubagents[event.agentId];
    }
    if (event.type === "tool_use") { rec.pendingTools ||= new Map(); rec.pendingTools.set(event.toolUseId, { toolUseId: event.toolUseId, name: event.name }); }
    if (event.type === "tool_result") rec.pendingTools?.delete(event.toolUseId);
    if (event.type === "text") {
      rec.pendingText ||= new Map();
      rec.pendingText.set(event.id || id("text"), { event, type });
      if (!rec.textTimer) rec.textTimer = setTimeout(() => {
        rec.textTimer = null;
        try { flushText(rec); } catch (error) { storageFailed(rec, error); }
      }, 100);
      return;
    }
    flushText(rec);
    persist(rec, () => append(rec, type, redact(event)), false);
    if (event.type === "tool_result" && !rec.running && rec.value.pendingSwitch) {
      queueMicrotask(() => { if (!rec.running && !rec.storageError) completeSwitch(rec); });
    }
    if (event.type === "tool_result" && rec.deferredSteer) {
      // Providers may emit another tool call synchronously after this result.
      // Recheck at the end of that batch before interrupting the agent.
      const generation = rec.generation;
      queueMicrotask(() => {
        if (rec.generation === generation && rec.deferredSteer && !rec.turnDone && !rec.turnError && !rec.pendingTools?.size) interrupt(rec, "steer", rec.deferredSteer);
      });
    }
  }
  // Managed turns can begin with a FigLink context packet, so an adapter would
  // derive the title from the packet's header. FigLink titles managed chats from
  // the user's own first message instead and ignores the adapter's title.
  const managedTitle = (rec) => rec.value.mode === "managed";
  const titleFrom = (text) => String(text || "").replace(/\s+/g, " ").trim().slice(0, 80);
  function scopedEvent(rec, event, authoritative = false) {
    const turnId = rec.value.inFlight?.messageId || "session";
    // Child work can finish after its parent turn. Keep tool/text identities stable
    // for the lifetime of the provider runtime, rather than the current message.
    const scopeId = event.agentId ? rec.runtimeId + ":" + event.agentId + ":" : turnId + ":";
    let replyMetadata = {};
    if (event.type === "text") {
      rec.replyMetadata ||= new Map();
      const key = scopeId + (event.id || "reply");
      const previous = rec.replyMetadata.get(key);
      replyMetadata = previous || { timestamp: new Date().toISOString(), anchorId: crypto.randomUUID(), completed: false };
      if (authoritative && !replyMetadata.completed) replyMetadata = { ...replyMetadata, completed: true };
      rec.replyMetadata.set(key, replyMetadata);
    }
    return { ...event, ...replyMetadata, turnId, ...(event.agentId ? { agentId: rec.runtimeId + ":" + event.agentId } : {}),
      ...(event.parentAgentId ? { parentAgentId: rec.runtimeId + ":" + event.parentAgentId } : {}), ...(event.id ? { id: scopeId + event.id } : {}),
      ...(event.toolUseId ? { toolUseId: scopeId + event.toolUseId } : {}) };
  }
  function queue(rec) {
    return rec.value.queue.map((job) => ({ messageId: job.messageId, text: job.text, ...(job.displayText !== undefined ? { displayText: job.displayText } : {}), ...(job.attachments.length ? { attachments: job.attachments.length, attachmentDetails: clone(job.attachments) } : {}), ...(job.context ? { context: clone(job.context) } : {}) }));
  }
  function emitQueue(rec, send, reqId) {
    const event = { type: "chat.queue", items: queue(rec), ...base(rec) };
    if (send) sendTo(send, rec, event, reqId); else broadcast(rec, event);
  }
  function emitState(rec) {
    broadcast(rec, { type: "chat.state", ...base(rec), state: rec.value.recoveryRequired ? "unknown" : rec.running || rec.preparing ? "busy" : "idle", queued: rec.value.queue.length });
  }
  function previewAttachment(rec, artifactId) {
    if (typeof artifactId !== "string" || !/^[a-f0-9]{64}$/.test(artifactId)) return null;
    const find = (attachments) => attachments?.find(item => item?.kind === "image" && item.artifactId === artifactId);
    for (const job of [...rec.value.queue, rec.value.inFlight].filter(Boolean)) {
      const attachment = find(job.attachments);
      if (attachment) return attachment;
    }
    const through = rec.value.lastSequence || 0;
    let after = 0;
    while (after < through) {
      const events = store.events(rec.value.id, { after, through, limit: 1000 });
      if (!events.length) break;
      for (const event of events) if (event.type === "user.message") {
        const attachment = find(event.payload?.attachments);
        if (attachment) return attachment;
      }
      after = events[events.length - 1].sequence;
    }
    return null;
  }
  function history(rec) {
    const result = [...(rec.value.nativeDisplayHistory || [])];
    const toolRows = new Map();
    const textRows = new Map();
    const agents = new Map();
    const through = rec.value.lastSequence || 0;
    let after = Math.max(0, through - 4000);
    const events = [];
    while (after < through) {
      const page = store.events(rec.value.id, { after, through, limit: 1000 });
      if (!page.length) break;
      events.push(...page); after = page[page.length - 1].sequence;
    }
    for (const event of events) {
      const p = event.payload || {};
      if (event.type === "user.message") result.push({ id: p.messageId || "event-" + event.sequence, messageId: p.messageId, kind: "user", text: p.text || "", ...(p.displayText !== undefined ? { displayText: p.displayText } : {}), attachments: p.attachments || [], context: p.context });
      if (event.type !== "agent.event" && event.type !== "agent.evidence") continue;
      const agentScope = p.agentId ? { agentId: p.agentId, ...(p.parentAgentId ? { parentAgentId: p.parentAgentId } : {}) } : {};
      if (p.type === "subagent") {
        if (agents.has(p.agentId)) Object.assign(agents.get(p.agentId), p, { kind: "subagent", id: "agent:" + p.agentId });
        else { const row = { ...p, kind: "subagent", id: "agent:" + p.agentId }; agents.set(p.agentId, row); result.push(row); }
      } else if (p.type === "text") {
        const key = String(event.bindingId) + ":" + (p.id || event.sequence);
        const metadata = { timestamp: p.timestamp || event.sourceTimestamp || event.timestamp, anchorId: p.anchorId || event.eventId, completed: p.completed !== false };
        if (textRows.has(key)) {
          const row = textRows.get(key);
          Object.assign(row, metadata, { text: p.text, timestamp: row.timestamp || metadata.timestamp });
        } else { const row = { id: p.id ? "a:" + p.id : "event-" + event.sequence, kind: "assistant", text: p.text || "", ...agentScope, ...metadata }; textRows.set(key, row); result.push(row); }
      } else if (p.type === "tool_use") {
        const row = { id: p.toolUseId ? "t:" + p.toolUseId : "event-" + event.sequence, toolUseId: p.toolUseId, kind: "tool", name: p.name, input: p.input, ...agentScope, status: !p.forkSource && (rec.running || p.agentId && rec.chat?.persistentRuntime && !rec.completedAdapter && rec.chat.runtimeAlive !== false) ? "running" : "unknown" };
        toolRows.set(String(event.bindingId) + ":" + p.toolUseId, row); result.push(row);
      } else if (p.type === "tool_result") {
        const row = toolRows.get(String(event.bindingId) + ":" + p.toolUseId);
        if (row) { row.result = p.content; row.isError = !!p.isError; row.status = p.isError ? "error" : "ok"; }
      } else if (p.type === "error") result.push({ id: "event-" + event.sequence, kind: "assistant", text: "Agent error: " + p.message, ...agentScope });
    }
    if (!rec.running && (!rec.chat?.persistentRuntime || rec.completedAdapter || rec.chat.runtimeAlive === false)) for (const agent of agents.values()) if (agent.status === "running") {
      agent.status = "unknown";
      agent.report ||= "The parent runtime ended before this subagent reported completion.";
    }
    const liveRuntime = rec.running || !!(rec.chat?.persistentRuntime && !rec.completedAdapter && rec.chat.runtimeAlive !== false);
    const rowsById = new Map(result.map(row => [row.id, row]));
    const pinned = new Map();
    for (const summary of subagentSummaryRows(rec.value, { runtimeAlive: liveRuntime })) {
      const row = agents.has(summary.agentId) ? Object.assign(agents.get(summary.agentId), summary) : summary;
      agents.set(summary.agentId, row);
      pinned.set(row.id, row);
      const scope = { agentId: summary.agentId, ...(summary.parentAgentId ? { parentAgentId: summary.parentAgentId } : {}) };
      const message = summary.lastMessage;
      if (message?.id) {
        const messageId = "a:" + message.id;
        pinned.set(messageId, rowsById.get(messageId) || { ...message, kind: "assistant", id: messageId, ...scope, savedPreview: true });
      }
      for (const tool of summary.lastTools || []) {
        const toolId = "t:" + tool.toolUseId;
        const existing = rowsById.get(toolId);
        pinned.set(toolId, { ...tool, ...existing, kind: "tool", id: toolId, ...scope, status: tool.status, ...(!existing ? { savedPreview: true } : {}) });
      }
    }
    // Compact child recovery records sit outside the transcript window. Keep
    // completed/unknown children and their recent saved work reachable too.
    for (const agent of rec.subagents?.values() || []) if (agent.status === "running" && !pinned.has("agent:" + agent.agentId)) {
      const row = { ...agent, kind: "subagent", id: "agent:" + agent.agentId };
      pinned.set(row.id, row);
    }
    let truncated = through > 4000 || !!rec.value.nativeDisplayHistoryTruncated || !!rec.value.subagentSummariesTruncated || result.length > 400;
    const recent = result.filter(row => !pinned.has(row.id)).slice(-400);
    const items = [...recent, ...pinned.values()].map((row) => {
      const next = { ...row };
      for (const key of ["text", "result", "displayText"]) if (typeof next[key] === "string" && next[key].length > 8000) { next[key] = next[key].slice(0, 8000); truncated = true; }
      if (next.input && JSON.stringify(next.input).length > 8000) { next.input = { preview: JSON.stringify(next.input).slice(0, 8000), note: "Display preview only; complete tool input remains in the journal." }; truncated = true; }
      return next;
    });
    return { items, truncated };
  }
  function snapshot(rec, send, reqId) {
    flushText(rec);
    const projection = history(rec);
    const event = { type: "chat.snapshot", ...base(rec), options: { ...rec.value.options, model: rec.value.model || "" },
      state: rec.value.recoveryRequired ? "unknown" : rec.running || rec.preparing ? "busy" : "idle", queue: queue(rec), history: projection.items,
      historyTruncated: projection.truncated,
      recoveryRequired: !!rec.value.recoveryRequired, recoveryMessage: rec.value.recoveryMessage || null,
      nativeHistoryUnavailable: !!rec.value.nativeHistoryUnavailable,
      contextPending: !!binding(rec)?.needsContext,
      continuity: binding(rec)?.continuity || "unknown",
      contextTransfer: binding(rec)?.lastContextTransfer || null,
      permissions: [...rec.requests.values()].filter((item) => item.type === "permission.request"),
      questions: [...rec.requests.values()].filter((item) => item.type === "question.request") };
    if (send) sendTo(send, rec, event, reqId); else broadcast(rec, event);
  }
  function load(conversationId) {
    if (records.has(conversationId)) return records.get(conversationId);
    const value = store.get(conversationId);
    if (!value) throw failure("Conversation not found. Choose an available conversation.", "NOT_FOUND");
    const rec = { value, chat: null, running: false, interrupting: false, requests: new Map(), generation: 0, storageError: null };
    records.set(conversationId, rec);
    // A host restart cannot preserve a provider process. New records retain the
    // active registry; migrate older journals once so a later send cannot make
    // orphaned children appear live again.
    rec.subagents = new Map(subagentSummaryRows(value, { runtimeAlive: true }).map(row => [row.agentId, { ...row, type: "subagent" }]));
    for (const [agentId, agent] of Object.entries(value.activeSubagents || {})) rec.subagents.set(agentId, { ...rec.subagents.get(agentId), ...agent });
    if (!value.activeSubagents) {
      let after = 0;
      while (after < (value.lastSequence || 0)) {
        const page = store.events(value.id, { after, through: value.lastSequence, limit: 1000 });
        if (!page.length) break;
        for (const event of page) if (["agent.event", "agent.evidence"].includes(event.type) && event.payload?.type === "subagent") {
          const agent = event.payload;
          rec.subagents.set(agent.agentId, { ...rec.subagents.get(agent.agentId), ...agent });
        }
        after = page[page.length - 1].sequence;
      }
    }
    const orphaned = [...rec.subagents.values()].some(agent => agent.status === "running");
    if (orphaned) markSubagentsUnknown(rec, "The host restarted before this subagent reported completion. Its outcome is unknown.");
    if (orphaned || value.inFlight || value.queue?.length || value.pendingSwitch) {
      persist(rec, () => {
        rec.value.recoveryRequired = true;
        rec.value.recoveryMessage = "The host stopped with unfinished work. Its outcome is unknown. Review the conversation and files before sending again; queued work was not rerun.";
        if (rec.value.inFlight) rec.value.inFlight.status = "unknown";
        if (rec.value.pendingSwitch) rec.value.pendingSwitch.status = "unknown";
        append(rec, "recovery.required", { message: rec.value.recoveryMessage });
      });
    }
    return rec;
  }
  function requireRec(m) {
    const conversationId = m.conversationId || aliases.get(m.chatId);
    if (!conversationId) throw failure("Unknown chat. Reattach the conversation first.", "NOT_FOUND");
    return load(conversationId);
  }
  function current(rec, generation, chat) { return !closing && !rec.storageError && rec.value.status !== "closed" && rec.generation === generation && rec.chat === chat; }
  function prepareAdapter(rec, targetBinding = binding(rec)) {
    const adapter = ctx.getAdapter(targetBinding.agent);
    if (!adapter) throw failure("Agent not available: " + targetBinding.agent, "AGENT_UNAVAILABLE");
    const chat = adapter.createChat({ folder: rec.value.folder, sessionId: targetBinding.nativeSessionId || null,
      model: targetBinding.model || "", effort: targetBinding.id === rec.value.activeBindingId ? rec.value.options.effort : "", permissionMode: rec.value.options.permissionMode || "manual",
      transport: rec.value.options.transport || "cli", mcpUrl: rec.gate?.mcpUrl || MCP_URL,
      ...(rec.gate ? { env: { FIGLINK_URL: rec.gate.url } } : {}), systemPromptPath: path.join(ROOT, "prompts/system.md"), figlinkRoot: ROOT,
      log: (line) => ctx.log?.adapter(targetBinding.agent, line) });
    return chat;
  }
  function install(rec, chat) {
    const generation = ++rec.generation;
    rec.chat = chat;
    rec.runtimeId = id("runtime");
    rec.replyMetadata = new Map();
    rec.completedAdapter = false;
    const valid = () => current(rec, generation, chat);
    chat.on("event", (rawEvent) => {
      if (!valid()) return;
      const event = scopedEvent(rec, rawEvent, !chat.emitsEvidence);
      try {
        if (!chat.emitsEvidence) saveEvent(rec, event);
        if (rec.interrupting) {
          if (event.type === "error" && !event.agentId && !event.transient) interruptionFailed(rec, new Error(event.message || "The agent failed while stopping."));
          return;
        }
        if (event.type === "done" && !event.agentId) rec.turnDone = event;
        // A transient notice (for example a stream retry) is shown but is not the turn's outcome.
        if (event.type === "error" && !event.agentId && !event.transient) rec.turnError = event.message || "The agent reported an error.";
        if (event.type === "init" && (event.model || event.sessionId)) persist(rec, () => {
          if (event.model) binding(rec).resolvedModel = event.model;
          if (event.sessionId) { binding(rec).nativeSessionId = event.sessionId; rec.value.sessionId = event.sessionId; }
        }, false);
        broadcast(rec, { type: "chat.event", event });
      } catch (error) { storageFailed(rec, error); }
    });
    chat.on("evidence", (event) => { if (valid()) { try {
      const scoped = scopedEvent(rec, event, true);
      saveEvent(rec, scoped, "agent.evidence");
      if (event.type === "text") {
        // Completed public replies are durable before advertising their fork
        // anchors. A provider may omit a duplicate final UI text notification.
        flushText(rec);
        broadcast(rec, { type: "chat.event", event: scoped });
      }
    } catch (error) { storageFailed(rec, error); } } });
    chat.on("session", (session) => {
      if (!valid()) return;
      try {
        persist(rec, () => { binding(rec).nativeSessionId = session.sessionId; rec.value.sessionId = session.sessionId; if (session.title && !managedTitle(rec)) rec.value.title = session.title; }, false);
        broadcast(rec, { type: "chat.session", ...base(rec) });
      } catch (error) { storageFailed(rec, error); }
    });
    for (const kind of ["permission", "question"]) chat.on(kind, (request) => {
      if (!valid() || rec.interrupting || rec.retiringRuntime) {
        try { kind === "permission" ? chat.respondPermission(request.requestId, { allow: false, message: "This request is no longer active." }) : chat.respondQuestion(request.requestId, {}); } catch { /* stale generation */ }
        return;
      }
      const event = { type: kind + ".request", ...request, generation };
      try {
        persist(rec, () => append(rec, "request.pending", redact(event)), false);
        rec.requests.set(request.requestId, event);
        broadcast(rec, event);
      } catch (error) { storageFailed(rec, error); }
    });
    chat.on("runtimeClosed", (details = {}) => {
      if (!valid() || rec.retiringRuntime) return;
      const message = details.message || "The provider runtime ended before its subagents reported completion.";
      const unfinished = [...(rec.subagents?.values() || [])].some(agent => agent.agentId.startsWith(rec.runtimeId + ":") && ["running", "unknown"].includes(agent.status)) || !!rec.pendingTools?.size;
      rec.completedAdapter = true;
      if (rec.running) rec.turnError ||= message;
      try {
        markSubagentsUnknown(rec, message);
        if (!rec.running && unfinished) {
          persist(rec, () => {
            rec.value.recoveryRequired = true;
            rec.value.recoveryMessage = message + " Review the outcome before continuing; work was not replayed.";
            append(rec, "recovery.required", { message: rec.value.recoveryMessage });
          });
        }
        const gate = rec.gate; rec.gate = null;
        void gate?.close().catch(error => { if (valid()) interruptionFailed(rec, error); });
        emitState(rec);
      } catch (error) { storageFailed(rec, error); }
    });
    chat.on("error", (error) => { if (valid()) { rec.turnError = String(error.message || error); ctx.log?.error(rec.turnError); } });
  }
  function markSubagentsUnknown(rec, message) {
    for (const agent of rec.subagents?.values() || []) if (agent.status === "running") {
      const event = { ...agent, status: "unknown", report: agent.report || message, lifecycleReason: message };
      saveEvent(rec, event, "agent.evidence");
      broadcast(rec, { type: "chat.event", event });
    }
  }
  async function retireRuntime(rec, message) {
    const chat = rec.chat;
    const gate = rec.gate;
    rec.gate = null;
    rec.completedAdapter = true;
    markSubagentsUnknown(rec, message);
    // Revoke admission synchronously and preserve admitted result channels.
    const paused = gate?.pause();
    rec.retiringRuntime = true;
    rec.requests.clear();
    let timer, drainError;
    try {
      if (paused) await Promise.race([
        paused,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Active operations did not confirm completion before shutdown.")), ctx.runtimeDrainTimeoutMs || 15000); timer.unref?.(); }),
      ]);
    } catch (error) { drainError = error; }
    finally { clearTimeout(timer); }
    if (!rec.running && (drainError || rec.pendingTools?.size || gate?.uncertain)) {
      persist(rec, () => {
        rec.value.recoveryRequired = true;
        rec.value.recoveryMessage = "The runtime stopped with an unconfirmed operation. Review actual results before continuing; work was not replayed.";
        append(rec, "recovery.required", { message: rec.value.recoveryMessage, unresolvedTools: [...(rec.pendingTools?.values() || [])] });
      });
    }
    // Admitted work can publish progress during the drain. Terminalize again
    // immediately before invalidating its emitter generation.
    markSubagentsUnknown(rec, message);
    rec.generation++;
    rec.requests.clear();
    rec.pendingTools = new Map();
    try { chat?.close(); } finally {
      try { await gate?.close(); } finally { rec.retiringRuntime = false; }
    }
    if (drainError && rec.running) throw drainError;
    if (!rec.running) void pump(rec);
  }
  function ensureAdapter(rec) {
    if (!rec.chat || rec.completedAdapter || rec.chat.runtimeAlive === false) {
      const previous = rec.chat;
      install(rec, prepareAdapter(rec)); rec.completedAdapter = false;
      try { previous?.close(); } catch { /* old emitter generation is ignored */ }
    }
  }
  function operation(rec, m, kind, payload) {
    if (typeof m.operationId !== "string" || m.operationId.length > 200 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(m.operationId)) throw failure("A stable operationId containing letters, numbers, dots, colons, underscores or hyphens is required.", "BAD_REQUEST");
    const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ conversationId: rec.value.id, kind, payload })).digest("hex");
    const receipt = store.receipt(m.operationId);
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) throw failure("This operationId was already used for a different request.", "ID_CONFLICT");
      return { existing: kind === "fork" ? receipt.response : { ...(rec.value.operationResults?.[m.operationId] || receipt.response), ...base(rec) }, fingerprint };
    }
    return { fingerprint };
  }
  function saveReceipt(rec, m, fingerprint, response) {
    if (response.type === "chat.switch_pending") {
      rec.value.operationResults ||= {};
      rec.value.operationResults[m.operationId] = response;
    }
    store.putReceipt(m.operationId, { fingerprint, response });
  }
  function rejectBlocked(rec) {
    if (rec.storageError) throw failure(rec.storageError, "STORAGE_UNAVAILABLE");
    if (rec.value.status === "closed") throw failure("This conversation was closed. Create a new chat.", "CLOSED");
    if (rec.value.recoveryRequired) throw failure(rec.value.recoveryMessage || "Unfinished work needs review before continuing.", "RECOVERY_REQUIRED");
  }
  function cancelPending(rec, reason) {
    const pending = rec.value.pendingSwitch;
    if (!pending) return null;
    rec.value.pendingSwitch = null;
    append(rec, "switch.cancelled", { operationId: pending.operationId, reason });
    rec.value.operationResults ||= {};
    const response = { type: "chat.switch_cancelled", ...base(rec), revision: rec.value.revision + 1, operationId: pending.operationId, cancelledOperationId: pending.operationId, reason };
    rec.value.operationResults[pending.operationId] = response;
    return response;
  }
  function completeSwitch(rec) {
    if (!rec.value.pendingSwitch || rec.running || rec.preparing || rec.retiringRuntime || rec.value.queue.length || rec.requests.size || rec.pendingTools?.size || rec.gate?.activeCount || rec.value.recoveryRequired) return;
    const pending = rec.value.pendingSwitch;
    if (pending.status !== "pending") return;
    const target = rec.value.bindings.find((item) => item.agent === pending.agent && (item.model || "") === pending.model) ||
      { id: id("binding"), agent: pending.agent, model: pending.model, nativeSessionId: null, deliveredThrough: 0, generation: 1 };
    let chat;
    try {
      const oldGate = rec.gate;
      rec.gate = null;
      try { chat = prepareAdapter(rec, target); } finally { rec.gate = oldGate; } // construction must succeed before committing
      const previous = rec.chat;
      markSubagentsUnknown(rec, "The provider was switched before this subagent reported completion.");
      const previousGate = rec.gate; rec.gate = null;
      void previousGate?.close().catch(error => ctx.log?.error(String(error.message || error)));
      flushText(rec);
      persist(rec, () => {
        if (!rec.value.bindings.some((item) => item.id === target.id)) rec.value.bindings.push(target);
        rec.value.activeBindingId = target.id;
        rec.value.agent = target.agent; rec.value.model = target.model; rec.value.sessionId = target.nativeSessionId;
        binding(rec).needsContext = true;
        binding(rec).continuity = "pending";
        rec.value.options.model = target.model; rec.value.options.effort = "";
        rec.value.pendingSwitch = null;
        append(rec, "switch.committed", { operationId: pending.operationId, bindingId: target.id });
        rec.value.operationResults[pending.operationId] = { type: "chat.switched", ...base(rec), revision: rec.value.revision + 1, operationId: pending.operationId };
      });
      install(rec, chat);
      rec.pendingTools = new Map();
      try { previous?.close(); } catch { /* obsolete generation is already ignored */ }
      broadcast(rec, rec.value.operationResults[pending.operationId]);
      snapshot(rec);
    } catch (error) {
      try { chat?.close(); } catch { /* best effort */ }
      if (rec.storageError) return;
      try {
        persist(rec, () => {
          rec.value.pendingSwitch = null;
          append(rec, "switch.failed", { operationId: pending.operationId, message: error.message });
          rec.value.operationResults[pending.operationId] = { type: "chat.error", code: error.code || "SWITCH_FAILED", message: "Agent switch failed. Your current chat is kept: " + error.message, ...base(rec), revision: rec.value.revision + 1, operationId: pending.operationId };
        });
        broadcast(rec, rec.value.operationResults[pending.operationId]); snapshot(rec);
      } catch (saveError) { storageFailed(rec, saveError); }
    }
  }
  function interruptionFailed(rec, error) {
    if (closing || rec.storageError || rec.value.status === "closed") return;
    if (rec.value.recoveryRequired && rec.interruptFailure === String(error.message || error)) return;
    rec.interruptFailure = String(error.message || error);
    rec.turnError = rec.interruptFailure;
    try {
      persist(rec, () => {
        rec.value.recoveryRequired = true;
        rec.value.recoveryMessage = "The previous operation could not be confirmed as stopped safely. Review the actual files and Figma state before continuing. Queued messages were not replayed. " + rec.interruptFailure;
        if (rec.value.inFlight) rec.value.inFlight.status = "unknown";
        append(rec, "recovery.required", { message: rec.value.recoveryMessage });
      });
      snapshot(rec);
    } catch (saveError) { storageFailed(rec, saveError); }
  }
  function cancelDeferredSteer(rec) {
    rec.deferredSteer = null;
    rec.gatePauseEpoch = (rec.gatePauseEpoch || 0) + 1;
    rec.gatePause = null; rec.gateDrained = false;
    if (!rec.interrupting) rec.gate?.resume?.();
  }
  function interrupt(rec, reason = "steer", messageId) {
    if (!rec.running) return;
    // A second explicit Stop is the force-close escape after an unconfirmed
    // native interrupt. Keep recovery required; termination is not rollback.
    if (reason === "stop" && (rec.interruptFailure || rec.value.recoveryRequired)) {
      rec.interrupting = true; rec.interruptReason = "stop";
      try { rec.chat.close(); } catch (error) { interruptionFailed(rec, error); }
      return;
    }
    if (rec.interrupting || rec.value.recoveryRequired) return;
    if (reason === "steer") {
      if (!rec.value.queue.some((job) => job.messageId === messageId)) { cancelDeferredSteer(rec); return; }
      rec.deferredSteer = messageId;
      // Close admission synchronously, before awaiting either the provider or
      // bridge. Calls already sent keep their result channel; later calls from
      // this turn are rejected rather than racing the next model instruction.
      if (rec.gate && !rec.gateDrained) {
        if (!rec.gatePause) {
          const epoch = rec.gatePauseEpoch = (rec.gatePauseEpoch || 0) + 1;
          const generation = rec.generation;
          rec.gatePause = rec.gate.pause();
          rec.gatePause.then(() => {
            if (closing || rec.generation !== generation || rec.gatePauseEpoch !== epoch) return;
            rec.gateDrained = true;
            if (rec.deferredSteer && !rec.turnDone) interrupt(rec, "steer", rec.deferredSteer);
          }, (error) => {
            if (rec.generation === generation && rec.gatePauseEpoch === epoch) interruptionFailed(rec, error);
          });
        }
        return;
      }
      // Provider evidence can cover shell/file operations outside FigLink's
      // gate. Preserve their results too; never claim they were rolled back.
      if (rec.pendingTools?.size || rec.turnError || rec.turnDone) return;
    } else if (rec.gate) {
      // Stop is immediate, but must also prevent later old bridge calls.
      rec.gate.pause().catch((error) => interruptionFailed(rec, error));
    }
    rec.deferredSteer = null;
    rec.interrupting = true;
    rec.interruptReason = reason;
    rec.requests.clear();
    const generation = rec.generation;
    try {
      rec.abortCompletion = Promise.resolve(rec.chat.abort()).catch((error) => {
        if (rec.generation === generation) interruptionFailed(rec, error);
      });
    } catch (error) { interruptionFailed(rec, error); }
  }
  // The text the provider sees: the user message with inline attachment tags.
  const promptText = (job) => withAttachmentTags(job.text, job.displayText, job.attachments);
  function mergeAttachments(a, b) {
    const seen = new Set();
    return [...a, ...b].filter((item) => {
      const key = JSON.stringify([item.kind, item.path || item.id || "", item.hash || item.contentHash || item.data || ""]);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  async function pump(rec) {
    if (closing || rec.running || rec.preparing || rec.retiringRuntime || rec.storageError || rec.value.recoveryRequired || rec.value.status === "closed") return;
    let job = rec.value.queue[0];
    if (!job) { completeSwitch(rec); emitState(rec); return; }
    if (job.bindingId !== rec.value.activeBindingId) { storageFailed(rec, failure("Queued destination does not match the active binding. Work was not dispatched.")); return; }
    let packet = { text: "", through: 0, attachments: [] };
    let outgoingAttachments;
    let transferBudget;
    let transferReport;
    let preparingContext = false;
    let preparingGeneration;
    let preparingChat;
    const preparationInput = JSON.stringify([job.text, job.attachments, job.context, job.options]);
    rec.preparing = true;
    try {
      if (rec.gate?.uncertain) {
        await retireRuntime(rec, "A background operation ended without a confirmed result.");
        interruptionFailed(rec, new Error("A background operation ended without a confirmed result."));
        rec.preparing = false; return;
      }
      if (!rec.gate && ctx.getAdapter(binding(rec).agent)?.usesExecutionGate) {
        rec.gate = await (ctx.createExecutionGate || createExecutionGate)({ upstreamMcpUrl: MCP_URL });
        if (closing || rec.value.status === "closed") { void rec.gate.close(); rec.gate = null; rec.preparing = false; return; }
      }
      ensureAdapter(rec);
      preparingGeneration = rec.generation;
      preparingChat = rec.chat;
      flushText(rec);
      // A native session already owns its history. Never re-transfer into it just
      // because no earlier turn was confirmed complete (for example after a stop or
      // steer); only an explicit context debt or unknown continuity requires it.
      const owned = binding(rec);
      const nativeOwnsHistory = !!owned.nativeSessionId && !owned.needsContext && owned.continuity !== "unknown";
      if (rec.value.mode === "managed" && !nativeOwnsHistory && (owned.needsContext || !owned.deliveredThrough || owned.continuity === "unknown")) {
        preparingContext = true;
        rec.chat.updateOptions?.({ ...job.options, model: binding(rec).model || "", ...(rec.gate ? { env: { FIGLINK_URL: rec.gate.url }, mcpUrl: rec.gate.mcpUrl } : {}) });
        const notice = rec.value.continuityNotice;
        transferBudget = await prepareContextBudget({ chat: rec.chat,
          request: { text: formatContextTurn("", promptText(job), notice), attachments: job.attachments, context: job.context },
          nativeSessionId: binding(rec).nativeSessionId, maxBytes: Math.min(binding(rec).contextMaxBytes || MAX_CONTEXT_BYTES, MAX_CONTEXT_BYTES) });
        const options = { store, conversation: rec.value,
          binding: { ...binding(rec), contextMaxBytes: transferBudget.packetMaxBytes, canReadLocalFiles: rec.chat.contextCapabilities?.canReadLocalFiles === true },
          dataDir, through: rec.value.lastSequence || 0, allowCheckpoint: true };
        packet = await buildContext(options);
        let checked;
        for (let attempt = 0; attempt < 4; attempt++) {
          checked = await checkContextRequest({ chat: rec.chat, budget: transferBudget,
            request: { text: formatContextTurn(packet.text, promptText(job), notice), attachments: mergeAttachments(packet.attachments || [], job.attachments), context: job.context } });
          if (checked.fits) break;
          if (attempt === 3) break;
          // JSON escaping and adapter-added envelopes can exceed the initial
          // byte allocation. Rebuild from source, then measure the full request.
          const tokenRatio = transferBudget.availableInputTokens / checked.measurement.inputTokens;
          const byteRatio = transferBudget.requestMaxBytes / checked.measurement.requestBytes;
          options.binding.contextMaxBytes = Math.floor(options.binding.contextMaxBytes * Math.min(tokenRatio, byteRatio, 0.8) * 0.9);
          if (options.binding.contextMaxBytes < 8192) break;
          packet = await buildContext({ ...options, forceCheckpoint: true });
        }
        if (!checked?.fits) throw failure("The complete destination request still exceeds its estimated input or transport budget after compaction. Narrow the current scope or use a larger supported destination. Queued work was not sent.", "CONTEXT_REQUEST_TOO_LARGE");
        transferReport = { ...checked.report, through: packet.through, compacted: !!packet.compacted, checkpoint: packet.checkpoint || null };
        preparingContext = false;
      }
      if (closing || rec.storageError || rec.value.recoveryRequired || rec.generation !== preparingGeneration || rec.chat !== preparingChat) {
        rec.preparing = false;
        if (!closing && !rec.storageError) { emitQueue(rec); emitState(rec); }
        return;
      }
      if (transferReport && (rec.chat.runtimeAlive === false || rec.completedAdapter)) throw failure("The destination runtime closed while context was being prepared. Reconnect and retry the unsent queue; no user turn was dispatched.", "CONTEXT_RUNTIME_CLOSED");
      const latestJob = rec.value.queue[0];
      if (latestJob?.messageId !== job.messageId || JSON.stringify([latestJob?.text, latestJob?.attachments, latestJob?.context, latestJob?.options]) !== preparationInput) { rec.preparing = false; void pump(rec); return; }
      job = rec.value.queue[0]; // an accepted edit during preparation wins
      outgoingAttachments = validateAttachmentBatch(mergeAttachments(packet.attachments || [], job.attachments));
      persist(rec, () => {
        rec.value.queue.shift(); rec.value.inFlight = { ...job, status: "dispatching", through: packet.through };
        if (transferReport) {
          binding(rec).lastContextTransfer = transferReport;
          append(rec, "context.prepared", transferReport);
        }
        if (managedTitle(rec) && !rec.value.title) rec.value.title = titleFrom(job.text) || undefined;
        append(rec, "user.message", { messageId: job.messageId, text: job.text, ...(job.displayText !== undefined ? { displayText: job.displayText } : {}), attachments: job.attachments, context: job.context });
        append(rec, "turn.dispatching", { messageId: job.messageId, through: packet.through });
      });
    } catch (error) {
      rec.preparing = false;
      if (error.code && /CONTEXT|OVERFLOW|RETRIEVAL|IMAGE|HISTORY|CURSOR|ARTIFACT/.test(error.code)) {
        broadcast(rec, { type: "chat.error", code: error.code, message: error.message, ...base(rec) }); emitQueue(rec); emitState(rec); return;
      }
      if (preparingContext) {
        broadcast(rec, { type: "chat.error", code: error.code || "CONTEXT_PREPARATION_FAILED", message: error.message, ...base(rec) }); emitQueue(rec); emitState(rec); return;
      }
      storageFailed(rec, error); return;
    }
    rec.preparing = false; rec.running = true; rec.deferredSteer = null; rec.gatePause = null; rec.gateDrained = false; rec.abortCompletion = null; rec.interruptFailure = null; rec.turnDone = null; rec.turnError = null; rec.pendingTools ||= new Map();
    emitQueue(rec); emitState(rec);
    broadcast(rec, { type: "chat.user_message", messageId: job.messageId, text: job.text, ...(job.displayText !== undefined ? { displayText: job.displayText } : {}), attachments: job.attachments, context: job.context });
    let thrown = null;
    const sendingChat = rec.chat;
    const sendingGeneration = rec.generation;
    const sendingGate = rec.gate;
    try {
      rec.chat.updateOptions?.({ ...job.options, model: binding(rec).model || "", ...(rec.gate ? { env: { FIGLINK_URL: rec.gate.url }, mcpUrl: rec.gate.mcpUrl } : {}) });
      const text = formatContextTurn(packet.text, promptText(job), rec.value.continuityNotice);
      await rec.chat.send({ text, attachments: outgoingAttachments, context: job.context });
      if (rec.generation === sendingGeneration && rec.abortCompletion) await rec.abortCompletion;
      // A successful persistent runtime may still own background children.
      // Its gate remains admitted unless steering, stop, failure or switch
      // requires retiring the runtime.
    } catch (error) { thrown = error; }
    if (closing || rec.storageError || rec.value.status === "closed" || rec.chat !== sendingChat || rec.generation !== sendingGeneration) return;
    const interrupted = rec.interrupting;
    const unresolvedTools = interrupted ? [...(rec.pendingTools?.values() || [])] : [];
    let succeeded = !thrown && !rec.interruptFailure && !interrupted && !rec.turnError && rec.turnDone && !rec.turnDone.isError;
    // A deferred steer has already revoked this runtime's inherited capability.
    // Retire it even if success beats the interrupt; reopening its shared gate
    // would also let superseded background children start new FigLink calls.
    const retainRuntime = !!(succeeded && !rec.deferredSteer && sendingChat.persistentRuntime === true && sendingChat.runtimeAlive !== false);
    if (!retainRuntime) {
      try { await retireRuntime(rec, "The provider runtime ended before this subagent reported completion."); }
      catch (error) { thrown ||= error; succeeded = false; }
    }
    try {
      flushText(rec);
      persist(rec, () => {
        if (succeeded) { binding(rec).deliveredThrough = rec.value.lastSequence || 0; binding(rec).needsContext = false; binding(rec).continuity = "delivered"; rec.value.continuityNotice = null; }
        append(rec, succeeded ? "turn.completed" : interrupted && !unresolvedTools.length && !rec.interruptFailure && !thrown ? "turn.interrupted" : "turn.unknown", { messageId: job.messageId, through: packet.through, message: thrown?.message || rec.turnError || null, unresolvedTools });
        rec.value.inFlight = null;
        if ((!succeeded && !interrupted) || unresolvedTools.length || rec.interruptFailure || thrown) {
          rec.value.recoveryRequired = true;
          rec.value.recoveryMessage = unresolvedTools.length
            ? "A tool stopped before its result was recorded. External effects may already have happened. Review the actual files and Figma state before continuing. Queued messages are held and will not run automatically."
            : "The previous turn did not confirm completion. Review its outcome before continuing. It was not retried automatically.";
        }
      });
    } catch (error) { storageFailed(rec, error); rec.running = false; return; }
    rec.running = false; rec.interrupting = false; rec.completedAdapter = !retainRuntime;
    if (!retainRuntime) { rec.requests.clear(); rec.pendingTools = new Map(); }
    if (interrupted) broadcast(rec, { type: "chat.event", event: { type: "done", sessionId: binding(rec).nativeSessionId || "", isError: !!(rec.interruptFailure || thrown || unresolvedTools.length), result: rec.interruptReason === "stop" ? "Stopped by you" : "Interrupted to send your message" } });
    if (thrown) broadcast(rec, { type: "chat.event", event: { type: "error", message: thrown.message } });
    emitState(rec);
    if (rec.value.recoveryRequired) { snapshot(rec); return; }
    void pump(rec);
  }

  async function handle(m, send) {
    if (closing) throw failure("The host is shutting down.", "HOST_CLOSING");
    if (m.type === "conversation.list") {
      const f = folders.check(m.folder);
      if (!f.ok) throw failure(f.error, "BAD_FOLDER");
      send({ type: "conversation.list", reqId: m.reqId, conversations: store.list(f.path).map((c) => ({ conversationId: c.id, folder: c.folder, mode: c.mode, agent: c.agent, model: c.model, sessionId: c.bindings.find((item) => item.id === c.activeBindingId)?.nativeSessionId || null, revision: c.revision, title: c.title, status: c.status, updatedAt: typeof c.updatedAt === "number" ? c.updatedAt : Date.parse(c.updatedAt) })) });
      return;
    }
    if (m.type === "chat.start") {
      if (m.conversationId) {
        const rec = load(m.conversationId);
        if (rec.value.status === "closed") persist(rec, () => { rec.value.status = "active"; append(rec, "chat.reopened", {}); });
        subscribe(rec, m.chatId, send); snapshot(rec, send, m.reqId); return;
      }
      if (typeof m.chatId !== "string" || !m.chatId || aliases.has(m.chatId)) throw failure("Invalid or duplicate chatId.", "BAD_REQUEST");
      const mode = m.mode === undefined ? "native" : m.mode;
      if (!MODES.includes(mode)) throw failure("Choose Native session or FigLink chat.", "BAD_MODE");
      if (mode === "managed" && m.sessionId) throw failure("Native session imports cannot become a managed conversation without importing their complete public history. Start a fresh FigLink chat instead.", "IMPORT_REQUIRED");
      if (!ctx.getAdapter(m.agent)) throw failure("Agent not available: " + m.agent, "AGENT_UNAVAILABLE");
      if (m.model !== undefined && typeof m.model !== "string") throw failure("Model must be a string.", "BAD_REQUEST");
      if (m.effort !== undefined && typeof m.effort !== "string") throw failure("Reasoning effort must be a string.", "BAD_REQUEST");
      const f = folders.check(m.folder); if (!f.ok) throw failure(f.error, "BAD_FOLDER");
      const options = { model: m.model || "", effort: m.effort || "", permissionMode: m.permissionMode || "manual", transport: m.transport || "cli" };
      if (!PERMISSIONS.includes(options.permissionMode) || !TRANSPORTS.includes(options.transport)) throw failure("Invalid chat options.", "BAD_REQUEST");
      const value = store.createConversation({ id: id("conversation"), mode, folder: f.path, agent: m.agent, model: m.model || "", sessionId: m.sessionId || null, options });
      const rec = { value, chat: null, running: false, interrupting: false, requests: new Map(), generation: 0, storageError: null };
      records.set(value.id, rec);
      subscribe(rec, m.chatId, send); // reserve this visible ID before asynchronous native history loading
      try { ensureAdapter(rec); } catch (error) { persist(rec, () => { rec.value.status = "closed"; }); throw error; }
      if (mode === "native" && m.sessionId) {
        try {
          const prior = await ctx.getAdapter(m.agent).readHistory?.(f.path, m.sessionId);
          if (prior) persist(rec, () => {
            rec.value.nativeDisplayHistory = (prior.items || []).slice(-200).map((item, index) => ({ ...item, id: "native-import-" + index }));
            rec.value.nativeDisplayHistoryTruncated = !!prior.truncated;
          }, false);
        } catch (error) {
          if (rec.storageError) throw error;
          persist(rec, () => { rec.value.nativeDisplayHistoryTruncated = true; }, false);
        }
      }
      sendTo(send, rec, { type: "chat.started", ...base(rec) }, m.reqId); emitQueue(rec); snapshot(rec); return;
    }
    const rec = requireRec(m);
    if (m.type === "chat.detach") {
      if (subscriptions.get(send)?.get(rec.value.id) === m.chatId) subscriptions.get(send).delete(rec.value.id);
      return;
    }
    subscribe(rec, m.chatId || subscriptions.get(send)?.get(rec.value.id) || rec.value.id, send);
    if (m.type === "chat.attach") {
      if (rec.value.status === "closed") persist(rec, () => { rec.value.status = "active"; append(rec, "chat.reopened", {}); });
      snapshot(rec, send, m.reqId); return;
    }
    if (m.type === "chat.snapshot") { snapshot(rec, send, m.reqId); return; }
    if (m.type === "chat.attachment_preview") {
      const attachment = previewAttachment(rec, m.artifactId);
      if (!attachment) throw failure("This image is not attached to this conversation.", "ATTACHMENT_PREVIEW_UNAVAILABLE");
      const preview = await readAttachmentPreview(attachment, { dataDir });
      sendTo(send, rec, { type: "chat.attachment_preview", artifactId: m.artifactId, ...preview }, m.reqId);
      return;
    }
    if (m.type === "chat.fork") {
      if (typeof m.anchorId !== "string" || !m.anchorId || m.anchorId.length > 200) throw failure("Choose a saved assistant reply to fork from.", "BAD_ANCHOR");
      flushText(rec);
      const op = operation(rec, m, "fork", { anchorId: m.anchorId });
      if (op.existing) { sendTo(send, rec, op.existing, m.reqId); return; }
      const response = store.transaction(() => {
        const fork = forkConversation({ store, sourceConversationId: rec.value.id, anchorId: m.anchorId });
        const created = fork.conversation;
        const target = created.bindings.find(item => item.id === created.activeBindingId);
        const result = { type: "chat.forked", sourceConversationId: rec.value.id, anchorId: m.anchorId,
          operationId: m.operationId, conversationId: created.id, mode: created.mode, agent: created.agent, model: created.model,
          revision: created.revision, sessionId: target?.nativeSessionId || null, title: created.title, status: created.status };
        store.putReceipt(m.operationId, { fingerprint: op.fingerprint, response: result });
        return result;
      });
      // Keep the original subscription and its active runtime untouched. The UI
      // explicitly attaches the newly created conversation after this response.
      sendTo(send, rec, response, m.reqId); return;
    }
    if (m.type === "chat.recover") {
      if (rec.value.nativeHistoryUnavailable) throw failure("Provider-native history is unavailable. Start a fresh chat or restore the matching native history first.", "NATIVE_HISTORY_UNAVAILABLE");
      if (rec.running || rec.preparing) throw failure("Wait for the active turn before recovering.", "BUSY");
      if (!["discard_pending", "resume_queued"].includes(m.action)) throw failure("Review the interrupted outcome, then choose whether to resume or discard the unsent queue.", "RECOVERY_REQUIRED");
      persist(rec, () => {
        rec.value.recoveryRequired = false; rec.value.recoveryMessage = null;
        if (m.action === "discard_pending") rec.value.queue = [];
        rec.value.inFlight = null;
        cancelPending(rec, "Interrupted work reviewed and discarded");
        if (rec.value.mode === "managed") {
          const active = binding(rec);
          active.nativeSessionId = null; active.deliveredThrough = 0; active.needsContext = true; active.continuity = "unknown";
          rec.value.sessionId = null;
          rec.value.continuityNotice = "A previous turn was interrupted or its completion was not confirmed. The user reviewed the outcome. Verify actual artifacts before repeating any external side effects; the interrupted message was not replayed. " + (m.action === "resume_queued" ? "Only previously unsent queued messages were retained for explicit resumption." : "Queued work was discarded.");
        }
        append(rec, "recovery.acknowledged", { action: m.action });
      });
      if (rec.value.mode === "managed") {
        rec.generation++; void rec.gate?.close().catch(() => {}); try { rec.chat?.close(); } catch { /* next adapter is created lazily with fresh context */ }
        rec.chat = null; rec.gate = null; rec.completedAdapter = false; rec.requests.clear(); rec.pendingTools = new Map();
      }
      snapshot(rec, send, m.reqId); snapshot(rec);
      if (m.action === "resume_queued") void pump(rec);
      return;
    }
    if (m.type !== "chat.close" && m.type !== "chat.abort") rejectBlocked(rec);
    if (m.type === "chat.switch") {
      if (rec.value.mode !== "managed") throw failure("Native sessions keep their agent and model fixed. Start a new chat to change them.", "NATIVE_LOCKED");
      if (typeof m.agent !== "string" || !ctx.getAdapter(m.agent) || typeof m.model !== "string" || !m.model.trim() || m.model !== m.model.trim()) throw failure("Choose an available agent and an explicit model.", "BAD_TARGET");
      const op = operation(rec, m, "switch", { agent: m.agent, model: m.model });
      if (op.existing) { sendTo(send, rec, op.existing, m.reqId); return; }
      if (m.expectedRevision !== rec.value.revision) throw failure("This conversation changed. Refresh it and try switching again.", "STALE_REVISION");
      if (rec.value.pendingSwitch) throw failure("Another switch is already waiting. Cancel it first.", "SWITCH_PENDING");
      let response;
      persist(rec, () => {
        rec.value.pendingSwitch = { operationId: m.operationId, agent: m.agent, model: m.model, status: "pending" };
        append(rec, "switch.requested", rec.value.pendingSwitch, { operationId: m.operationId });
        response = { type: "chat.switch_pending", ...base(rec), revision: rec.value.revision + 1, operationId: m.operationId };
        saveReceipt(rec, m, op.fingerprint, response);
      });
      broadcast(rec, response); sendTo(send, rec, response, m.reqId);
      completeSwitch(rec); return;
    }
    if (m.type === "chat.cancel_switch") {
      const target = m.targetOperationId || rec.value.pendingSwitch?.operationId;
      const op = operation(rec, m, "cancel_switch", { targetOperationId: m.targetOperationId || null });
      if (op.existing) { sendTo(send, rec, op.existing, m.reqId); return; }
      if (!rec.value.pendingSwitch || target !== rec.value.pendingSwitch.operationId) throw failure("That switch is no longer pending.", "NOT_PENDING");
      let response;
      persist(rec, () => {
        rec.value.pendingSwitch = null; append(rec, "switch.cancelled", { operationId: target });
        response = { type: "chat.switch_cancelled", ...base(rec), revision: rec.value.revision + 1, operationId: m.operationId, cancelledOperationId: target };
        saveReceipt(rec, m, op.fingerprint, response);
        rec.value.operationResults ||= {};
        rec.value.operationResults[target] = { ...response, operationId: target, cancellationOperationId: m.operationId };
      });
      broadcast(rec, response); sendTo(send, rec, response, m.reqId); return;
    }
    if (m.type === "chat.send") {
      if (rec.value.pendingSwitch) throw failure("An agent switch is waiting. Keep your message as a draft until it completes or is cancelled.", "SWITCH_PENDING");
      if (m.messageId !== undefined && (typeof m.messageId !== "string" || m.messageId.length > 64 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(m.messageId))) throw failure("Invalid messageId.", "BAD_REQUEST");
      const messageId = m.messageId || id("message");
      const operationId = m.operationId || rec.value.id + ":send:" + messageId;
      const rawAttachments = Array.isArray(m.attachments) ? m.attachments : [];
      const text = String(m.text || "");
      if (m.displayText !== undefined && (typeof m.displayText !== "string" || m.displayText.trim() !== text || m.displayText.length > text.length + 65536)) throw failure("Invalid message display text.", "BAD_REQUEST");
      const display = m.displayText !== undefined ? { displayText: m.displayText } : {};
      if (!text.trim() && !rawAttachments.length) throw failure("Enter a message or attach something first.", "EMPTY_MESSAGE");
      const op = operation(rec, { operationId }, "send", { messageId, text, ...display, attachments: rawAttachments, context: m.context || null });
      if (op.existing) { sendTo(send, rec, op.existing, m.reqId); return; }
      const attachments = persistAttachments(rawAttachments, { dataDir, conversationId: rec.value.id });
      let response;
      persist(rec, () => {
        const job = { messageId, text, ...display, attachments, context: m.context && typeof m.context === "object" ? m.context : undefined, bindingId: rec.value.activeBindingId, options: clone(rec.value.options), status: "queued" };
        if ((rec.running || rec.preparing) && m.steer === true) rec.value.queue.unshift(job); else rec.value.queue.push(job);
        append(rec, "message.accepted", job, { operationId });
        response = { type: "chat.accepted", messageId, queued: !!(rec.running || rec.preparing), ...base(rec), revision: rec.value.revision + 1 };
        saveReceipt(rec, { operationId }, op.fingerprint, response);
      });
      sendTo(send, rec, response, m.reqId); emitQueue(rec); emitState(rec);
      if (rec.running && m.steer === true) interrupt(rec, "steer", messageId); else void pump(rec);
      return;
    }
    if (["chat.edit_queued", "chat.cancel_queued", "chat.steer"].includes(m.type)) {
      const job = rec.value.queue.find((item) => item.messageId === m.messageId);
      if (!job) throw failure("That message is no longer queued. Your edit was not sent.", "NOT_QUEUED");
      if (m.type === "chat.edit_queued" && (typeof m.text !== "string" || typeof m.expectedText !== "string" || job.text !== m.expectedText || (!m.text.trim() && !job.attachments.length))) throw failure("That queued message changed or is empty. Review it before saving again.", "QUEUE_CONFLICT");
      persist(rec, () => {
        if (m.type === "chat.edit_queued") { job.text = m.text; delete job.displayText; }
        else { rec.value.queue.splice(rec.value.queue.indexOf(job), 1); if (m.type === "chat.steer") rec.value.queue.unshift(job); }
        append(rec, m.type, { messageId: job.messageId, ...(m.type === "chat.edit_queued" ? { text: job.text } : {}) });
      });
      emitQueue(rec, send, m.reqId); emitQueue(rec); emitState(rec);
      if (m.type === "chat.cancel_queued" && rec.deferredSteer === job.messageId) cancelDeferredSteer(rec);
      if (m.type === "chat.steer") { if (rec.running) interrupt(rec, "steer", job.messageId); else void pump(rec); }
      else if (!rec.value.queue.length) completeSwitch(rec);
      return;
    }
    if (m.type === "chat.configure") {
      if (rec.running || rec.preparing || rec.retiringRuntime || rec.requests.size || rec.value.pendingSwitch) throw failure("Finish the active turn and queued requests before changing chat options. Already accepted messages keep their original options.", "BUSY");
      const patch = {};
      if (m.model !== undefined && m.model !== rec.value.model) {
        if (rec.value.mode === "native") throw failure("The model is fixed for this Native session. Start a new chat to change it.", "NATIVE_LOCKED");
        await handle({ ...m, type: "chat.switch", agent: rec.value.agent, operationId: m.operationId || String(m.reqId || id("switch")), expectedRevision: m.expectedRevision ?? rec.value.revision }, send); return;
      }
      if (m.permissionMode !== undefined) { if (!PERMISSIONS.includes(m.permissionMode)) throw failure("Invalid permission mode.", "BAD_REQUEST"); patch.permissionMode = m.permissionMode; }
      if (m.transport !== undefined) { if (!TRANSPORTS.includes(m.transport)) throw failure("Invalid transport.", "BAD_REQUEST"); patch.transport = m.transport; }
      if (m.effort !== undefined) { if (typeof m.effort !== "string") throw failure("Invalid reasoning effort.", "BAD_REQUEST"); patch.effort = m.effort; }
      if (Object.keys(patch).some(key => patch[key] !== rec.value.options[key]) && rec.chat?.persistentRuntime && !rec.completedAdapter) {
        if ([...(rec.subagents?.values() || [])].some(agent => agent.status === "running")) throw failure("Finish or stop the active subagents before changing chat options.", "BUSY");
        await retireRuntime(rec, "Chat options changed before this subagent reported completion.");
      }
      persist(rec, () => { Object.assign(rec.value.options, patch); append(rec, "chat.configured", patch); });
      sendTo(send, rec, { type: "chat.configured", ...base(rec), ...rec.value.options, model: rec.value.model }, m.reqId); return;
    }
    if (m.type === "permission.respond" || m.type === "question.respond") {
      const request = rec.requests.get(m.requestId);
      if (!request || request.generation !== rec.generation) throw failure("This request is no longer active.", "REQUEST_EXPIRED");
      persist(rec, () => append(rec, m.type, redact({ requestId: m.requestId, allow: !!m.allow, message: m.message, answers: m.answers })), false);
      if (m.type === "permission.respond") rec.chat.respondPermission(m.requestId, { allow: !!m.allow, message: m.message });
      else rec.chat.respondQuestion(m.requestId, m.answers || {});
      rec.requests.delete(m.requestId); return;
    }
    if (m.type === "chat.abort") {
      let cancelled;
      persist(rec, () => { rec.value.queue = []; cancelled = cancelPending(rec, "Conversation stopped"); append(rec, "chat.aborted", {}); });
      if (cancelled) broadcast(rec, cancelled);
      if (rec.running) interrupt(rec, "stop");
      else if (rec.chat) { await retireRuntime(rec, "Stopped by you before this subagent reported completion."); snapshot(rec); }
      emitQueue(rec); emitState(rec); return;
    }
    if (m.type === "chat.close") {
      persist(rec, () => {
        rec.value.status = "closed"; rec.value.queue = []; rec.value.inFlight = null; cancelPending(rec, "Conversation archived");
        if (rec.running || rec.preparing || [...(rec.subagents?.values() || [])].some(agent => agent.status === "running")) { rec.value.recoveryRequired = true; rec.value.recoveryMessage = "This chat was closed with unfinished work. Review its actual outcome before continuing."; }
        append(rec, "chat.closed", {});
      });
      markSubagentsUnknown(rec, "The conversation was closed before this subagent reported completion.");
      rec.generation++; rec.requests.clear(); rec.running = false;
      try { rec.chat?.close(); } catch { /* persisted closed first */ }
      void rec.gate?.close().catch(() => {}); rec.gate = null;
      rec.chat = null; emitQueue(rec); emitState(rec); return;
    }
    throw failure("Unknown conversation operation: " + m.type, "BAD_REQUEST");
  }
  return {
    handles(type) { return ["conversation.list", "chat.start", "chat.attach", "chat.detach", "chat.snapshot", "chat.attachment_preview", "chat.fork", "chat.switch", "chat.cancel_switch", "chat.recover", "chat.send", "chat.steer", "chat.cancel_queued", "chat.edit_queued", "chat.configure", "chat.abort", "chat.close", "permission.respond", "question.respond"].includes(type); },
    async handle(m, send) {
      try {
        if ((m.type === "permission.respond" || m.type === "question.respond") && !m.chatId && !m.conversationId) {
          const rec = [...records.values()].find((item) => item.requests.has(m.requestId));
          if (rec) m = { ...m, conversationId: rec.value.id };
        }
        await handle(m, send);
      } catch (error) {
        const type = m.type === "chat.start" ? "chat.error" : "error";
        send({ type, chatId: m.chatId, conversationId: m.conversationId, reqId: m.reqId, operationId: m.operationId, code: error.code || "CONVERSATION_ERROR", message: error.message });
      }
    },
    detach(send) { subscriptions.delete(send); },
    prepareReload() {
      if (closing || [...records.values()].some(conversationBusyForReload)) return false;
      // Freeze admission in the same synchronous step as the idle check. A send
      // cannot slip between readiness and closing the sockets/store.
      closing = true;
      return true;
    },
    close() {
      closing = true;
      for (const rec of records.values()) { try { markSubagentsUnknown(rec, "The host stopped before this subagent reported completion."); flushText(rec); } catch { /* storage error retained */ } rec.generation++; void rec.gate?.close().catch(() => {}); try { rec.chat?.close(); } catch { /* next startup marks in-flight unknown */ } }
      subscriptions.clear();
    },
  };
}
module.exports = { createConversationService };
