"use strict";
// The host owns conversations. A WebSocket is only a subscription, never the
// owner of an agent turn, approval, queue, or native session.
const crypto = require("node:crypto");
const path = require("node:path");
const folders = require("./folders");
const { buildContext } = require("./context-transfer");
const { persistAttachments, validateAttachmentBatch } = require("./conversation-artifacts");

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
    try { rec.chat?.abort(); } catch { /* stop best effort after a journal failure */ }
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
  }
  // Managed turns can begin with a FigLink context packet, so an adapter would
  // derive the title from the packet's header. FigLink titles managed chats from
  // the user's own first message instead and ignores the adapter's title.
  const managedTitle = (rec) => rec.value.mode === "managed";
  const titleFrom = (text) => String(text || "").replace(/\s+/g, " ").trim().slice(0, 80);
  function scopedEvent(rec, event) {
    const turnId = rec.value.inFlight?.messageId || "session";
    return { ...event, turnId, ...(event.id ? { id: turnId + ":" + event.id } : {}),
      ...(event.toolUseId ? { toolUseId: turnId + ":" + event.toolUseId } : {}) };
  }
  function queue(rec) {
    return rec.value.queue.map((job) => ({ messageId: job.messageId, text: job.text, ...(job.attachments.length ? { attachments: job.attachments.length } : {}) }));
  }
  function emitQueue(rec, send, reqId) {
    const event = { type: "chat.queue", items: queue(rec), ...base(rec) };
    if (send) sendTo(send, rec, event, reqId); else broadcast(rec, event);
  }
  function emitState(rec) {
    broadcast(rec, { type: "chat.state", ...base(rec), state: rec.value.recoveryRequired ? "unknown" : rec.running || rec.preparing ? "busy" : "idle", queued: rec.value.queue.length });
  }
  function history(rec) {
    const result = [...(rec.value.nativeDisplayHistory || [])];
    const toolRows = new Map();
    const textRows = new Map();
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
      if (event.type === "user.message") result.push({ id: p.messageId || "event-" + event.sequence, messageId: p.messageId, kind: "user", text: p.text || "", attachments: p.attachments || [] });
      if (event.type !== "agent.event" && event.type !== "agent.evidence") continue;
      if (p.type === "text") {
        const key = String(event.bindingId) + ":" + (p.id || event.sequence);
        if (textRows.has(key)) textRows.get(key).text = p.text;
        else { const row = { id: p.id ? "a:" + p.id : "event-" + event.sequence, kind: "assistant", text: p.text || "" }; textRows.set(key, row); result.push(row); }
      } else if (p.type === "tool_use") {
        const row = { id: p.toolUseId ? "t:" + p.toolUseId : "event-" + event.sequence, toolUseId: p.toolUseId, kind: "tool", name: p.name, input: p.input, status: rec.running ? "running" : "unknown" };
        toolRows.set(String(event.bindingId) + ":" + p.toolUseId, row); result.push(row);
      } else if (p.type === "tool_result") {
        const row = toolRows.get(String(event.bindingId) + ":" + p.toolUseId);
        if (row) { row.result = p.content; row.isError = !!p.isError; row.status = p.isError ? "error" : "ok"; }
      } else if (p.type === "error") result.push({ id: "event-" + event.sequence, kind: "assistant", text: "Agent error: " + p.message });
    }
    let truncated = through > 4000 || !!rec.value.nativeDisplayHistoryTruncated || result.length > 400;
    const items = result.slice(-400).map((row) => {
      const next = { ...row };
      for (const key of ["text", "result"]) if (typeof next[key] === "string" && next[key].length > 8000) { next[key] = next[key].slice(0, 8000); truncated = true; }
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
    if (value.inFlight || value.queue?.length || value.pendingSwitch) {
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
      transport: rec.value.options.transport || "cli", mcpUrl: MCP_URL, systemPromptPath: path.join(ROOT, "prompts/system.md"), figlinkRoot: ROOT,
      log: (line) => ctx.log?.adapter(targetBinding.agent, line) });
    return chat;
  }
  function install(rec, chat) {
    const generation = ++rec.generation;
    rec.chat = chat;
    rec.completedAdapter = false;
    const valid = () => current(rec, generation, chat);
    chat.on("event", (rawEvent) => {
      if (!valid()) return;
      const event = scopedEvent(rec, rawEvent);
      try {
        if (!chat.emitsEvidence) saveEvent(rec, event);
        if (rec.interrupting) return;
        if (event.type === "done") rec.turnDone = event;
        // A transient notice (for example a stream retry) is shown but is not the turn's outcome.
        if (event.type === "error" && !event.transient) rec.turnError = event.message || "The agent reported an error.";
        if (event.type === "init" && (event.model || event.sessionId)) persist(rec, () => {
          if (event.model) binding(rec).resolvedModel = event.model;
          if (event.sessionId) { binding(rec).nativeSessionId = event.sessionId; rec.value.sessionId = event.sessionId; }
        }, false);
        broadcast(rec, { type: "chat.event", event });
      } catch (error) { storageFailed(rec, error); }
    });
    chat.on("evidence", (event) => { if (valid()) { try { saveEvent(rec, scopedEvent(rec, event), "agent.evidence"); } catch (error) { storageFailed(rec, error); } } });
    chat.on("session", (session) => {
      if (!valid()) return;
      try {
        persist(rec, () => { binding(rec).nativeSessionId = session.sessionId; rec.value.sessionId = session.sessionId; if (session.title && !managedTitle(rec)) rec.value.title = session.title; }, false);
        broadcast(rec, { type: "chat.session", ...base(rec) });
      } catch (error) { storageFailed(rec, error); }
    });
    for (const kind of ["permission", "question"]) chat.on(kind, (request) => {
      if (!valid() || rec.interrupting) {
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
    chat.on("error", (error) => { if (valid()) { rec.turnError = String(error.message || error); ctx.log?.error(rec.turnError); } });
  }
  function ensureAdapter(rec) {
    if (!rec.chat || rec.completedAdapter) {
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
      return { existing: { ...(rec.value.operationResults?.[m.operationId] || receipt.response), ...base(rec) }, fingerprint };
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
    if (!rec.value.pendingSwitch || rec.running || rec.preparing || rec.value.queue.length || rec.requests.size || rec.value.recoveryRequired) return;
    const pending = rec.value.pendingSwitch;
    if (pending.status !== "pending") return;
    const target = rec.value.bindings.find((item) => item.agent === pending.agent && (item.model || "") === pending.model) ||
      { id: id("binding"), agent: pending.agent, model: pending.model, nativeSessionId: null, deliveredThrough: 0, generation: 1 };
    let chat;
    try {
      chat = prepareAdapter(rec, target); // lazy construction must succeed before committing
      const previous = rec.chat;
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
  function interrupt(rec, reason = "steer") {
    if (!rec.running || rec.interrupting) return;
    rec.interrupting = true;
    rec.interruptReason = reason;
    rec.requests.clear();
    try { rec.chat.abort(); } catch (error) { rec.turnError = error.message; }
  }
  function mergeAttachments(a, b) {
    const seen = new Set();
    return [...a, ...b].filter((item) => {
      const key = JSON.stringify([item.kind, item.path || item.id || "", item.hash || item.contentHash || item.data || ""]);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }
  async function pump(rec) {
    if (closing || rec.running || rec.preparing || rec.storageError || rec.value.recoveryRequired || rec.value.status === "closed") return;
    let job = rec.value.queue[0];
    if (!job) { completeSwitch(rec); emitState(rec); return; }
    if (job.bindingId !== rec.value.activeBindingId) { storageFailed(rec, failure("Queued destination does not match the active binding. Work was not dispatched.")); return; }
    let packet = { text: "", through: 0, attachments: [] };
    let outgoingAttachments;
    rec.preparing = true;
    try {
      ensureAdapter(rec);
      flushText(rec);
      if (rec.value.mode === "managed" && (binding(rec).needsContext || !binding(rec).deliveredThrough || binding(rec).continuity === "unknown")) {
        packet = await buildContext({ store, conversation: rec.value, binding: { ...binding(rec), canReadLocalFiles: rec.chat.contextCapabilities?.canReadLocalFiles === true }, dataDir, through: rec.value.lastSequence || 0 });
      }
      if (closing || rec.storageError || rec.value.recoveryRequired) { rec.preparing = false; return; }
      if (rec.value.queue[0]?.messageId !== job.messageId) { rec.preparing = false; void pump(rec); return; }
      job = rec.value.queue[0]; // an accepted edit during preparation wins
      outgoingAttachments = validateAttachmentBatch(mergeAttachments(packet.attachments || [], job.attachments));
      persist(rec, () => {
        rec.value.queue.shift(); rec.value.inFlight = { ...job, status: "dispatching", through: packet.through };
        if (managedTitle(rec) && !rec.value.title) rec.value.title = titleFrom(job.text) || undefined;
        append(rec, "user.message", { messageId: job.messageId, text: job.text, attachments: job.attachments, context: job.context });
        append(rec, "turn.dispatching", { messageId: job.messageId, through: packet.through });
      });
    } catch (error) {
      rec.preparing = false;
      if (error.code && /CONTEXT|OVERFLOW|RETRIEVAL|IMAGE|HISTORY|CURSOR|ARTIFACT/.test(error.code)) {
        broadcast(rec, { type: "chat.error", code: error.code, message: error.message, ...base(rec) }); emitQueue(rec); return;
      }
      storageFailed(rec, error); return;
    }
    rec.preparing = false; rec.running = true; rec.turnDone = null; rec.turnError = null; rec.pendingTools = new Map();
    emitQueue(rec); emitState(rec);
    broadcast(rec, { type: "chat.user_message", messageId: job.messageId, text: job.text, attachments: job.attachments });
    let thrown = null;
    const sendingChat = rec.chat;
    const sendingGeneration = rec.generation;
    try {
      rec.chat.updateOptions?.({ ...job.options, model: binding(rec).model || "" });
      const caution = rec.value.continuityNotice ? "Continuity notice: " + rec.value.continuityNotice + "\n\n" : "";
      const text = caution + (packet.text ? packet.text + "\n\nCurrent user message (execute this task, do not replay historical tool calls):\n" + job.text : job.text);
      await rec.chat.send({ text, attachments: outgoingAttachments, context: job.context });
    } catch (error) { thrown = error; }
    if (closing || rec.storageError || rec.value.status === "closed" || rec.chat !== sendingChat || rec.generation !== sendingGeneration) { rec.running = false; return; }
    const interrupted = rec.interrupting;
    const unresolvedTools = interrupted ? [...(rec.pendingTools?.values() || [])] : [];
    const succeeded = !thrown && !interrupted && !rec.turnError && rec.turnDone && !rec.turnDone.isError;
    try {
      flushText(rec);
      persist(rec, () => {
        if (succeeded) { binding(rec).deliveredThrough = rec.value.lastSequence || 0; binding(rec).needsContext = false; binding(rec).continuity = "delivered"; rec.value.continuityNotice = null; }
        append(rec, succeeded ? "turn.completed" : interrupted && !unresolvedTools.length ? "turn.interrupted" : "turn.unknown", { messageId: job.messageId, through: packet.through, message: thrown?.message || rec.turnError || null, unresolvedTools });
        rec.value.inFlight = null;
        if ((!succeeded && !interrupted) || unresolvedTools.length) {
          rec.value.recoveryRequired = true;
          rec.value.recoveryMessage = unresolvedTools.length
            ? "A tool stopped before its result was recorded. External effects may already have happened. Review the actual files and Figma state before continuing. Queued messages are held and will not run automatically."
            : "The previous turn did not confirm completion. Review its outcome before continuing. It was not retried automatically.";
        }
      });
    } catch (error) { storageFailed(rec, error); rec.running = false; return; }
    rec.running = false; rec.interrupting = false; rec.completedAdapter = true; rec.requests.clear();
    if (interrupted) broadcast(rec, { type: "chat.event", event: { type: "done", sessionId: binding(rec).nativeSessionId || "", isError: false, result: rec.interruptReason === "stop" ? "Stopped by you" : "Interrupted to send your message" } });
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
    if (m.type === "chat.recover") {
      if (rec.value.nativeHistoryUnavailable) throw failure("Provider-native history is unavailable. Start a fresh chat or restore the matching native history first.", "NATIVE_HISTORY_UNAVAILABLE");
      if (rec.running || rec.preparing) throw failure("Wait for the active turn before recovering.", "BUSY");
      if (m.action !== "discard_pending") throw failure("Review the interrupted outcome, then explicitly discard unfinished queued work to continue.", "RECOVERY_REQUIRED");
      persist(rec, () => {
        rec.value.recoveryRequired = false; rec.value.recoveryMessage = null; rec.value.queue = []; rec.value.inFlight = null;
        cancelPending(rec, "Interrupted work reviewed and discarded");
        if (rec.value.mode === "managed") {
          const active = binding(rec);
          active.nativeSessionId = null; active.deliveredThrough = 0; active.needsContext = true; active.continuity = "unknown";
          rec.value.sessionId = null;
          rec.value.continuityNotice = "A previous turn was interrupted or its completion was not confirmed. The user reviewed the outcome. Verify actual artifacts before repeating any external side effects; queued work was discarded, not replayed.";
        }
        append(rec, "recovery.acknowledged", { action: m.action });
      });
      if (rec.value.mode === "managed") {
        rec.generation++; try { rec.chat?.close(); } catch { /* next adapter is created lazily with fresh context */ }
        rec.chat = null; rec.completedAdapter = false; rec.requests.clear();
      }
      snapshot(rec, send, m.reqId); snapshot(rec); return;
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
      if (!text.trim() && !rawAttachments.length) throw failure("Enter a message or attach something first.", "EMPTY_MESSAGE");
      const op = operation(rec, { operationId }, "send", { messageId, text, attachments: rawAttachments, context: m.context || null });
      if (op.existing) { sendTo(send, rec, op.existing, m.reqId); return; }
      const attachments = persistAttachments(rawAttachments, { dataDir, conversationId: rec.value.id });
      let response;
      persist(rec, () => {
        const job = { messageId, text, attachments, context: m.context && typeof m.context === "object" ? m.context : undefined, bindingId: rec.value.activeBindingId, options: clone(rec.value.options), status: "queued" };
        if (rec.running && m.steer === true) rec.value.queue.unshift(job); else rec.value.queue.push(job);
        append(rec, "message.accepted", job, { operationId });
        response = { type: "chat.accepted", messageId, queued: !!(rec.running || rec.preparing), ...base(rec), revision: rec.value.revision + 1 };
        saveReceipt(rec, { operationId }, op.fingerprint, response);
      });
      sendTo(send, rec, response, m.reqId); emitQueue(rec); emitState(rec);
      if (rec.running && m.steer === true) interrupt(rec); else void pump(rec);
      return;
    }
    if (["chat.edit_queued", "chat.cancel_queued", "chat.steer"].includes(m.type)) {
      const job = rec.value.queue.find((item) => item.messageId === m.messageId);
      if (!job) throw failure("That message is no longer queued. Your edit was not sent.", "NOT_QUEUED");
      if (m.type === "chat.edit_queued" && (typeof m.text !== "string" || typeof m.expectedText !== "string" || job.text !== m.expectedText || (!m.text.trim() && !job.attachments.length))) throw failure("That queued message changed or is empty. Review it before saving again.", "QUEUE_CONFLICT");
      persist(rec, () => {
        if (m.type === "chat.edit_queued") job.text = m.text;
        else { rec.value.queue.splice(rec.value.queue.indexOf(job), 1); if (m.type === "chat.steer") rec.value.queue.unshift(job); }
        append(rec, m.type, { messageId: job.messageId, ...(m.type === "chat.edit_queued" ? { text: job.text } : {}) });
      });
      emitQueue(rec, send, m.reqId); emitQueue(rec); emitState(rec);
      if (m.type === "chat.steer") { if (rec.running) interrupt(rec); else void pump(rec); }
      else if (!rec.value.queue.length) completeSwitch(rec);
      return;
    }
    if (m.type === "chat.configure") {
      if (rec.running || rec.preparing || rec.requests.size || rec.value.pendingSwitch) throw failure("Finish the active turn and queued requests before changing chat options. Already accepted messages keep their original options.", "BUSY");
      const patch = {};
      if (m.model !== undefined && m.model !== rec.value.model) {
        if (rec.value.mode === "native") throw failure("The model is fixed for this Native session. Start a new chat to change it.", "NATIVE_LOCKED");
        await handle({ ...m, type: "chat.switch", agent: rec.value.agent, operationId: m.operationId || String(m.reqId || id("switch")), expectedRevision: m.expectedRevision ?? rec.value.revision }, send); return;
      }
      if (m.permissionMode !== undefined) { if (!PERMISSIONS.includes(m.permissionMode)) throw failure("Invalid permission mode.", "BAD_REQUEST"); patch.permissionMode = m.permissionMode; }
      if (m.transport !== undefined) { if (!TRANSPORTS.includes(m.transport)) throw failure("Invalid transport.", "BAD_REQUEST"); patch.transport = m.transport; }
      if (m.effort !== undefined) { if (typeof m.effort !== "string") throw failure("Invalid reasoning effort.", "BAD_REQUEST"); patch.effort = m.effort; }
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
      interrupt(rec, "stop"); emitQueue(rec); emitState(rec); return;
    }
    if (m.type === "chat.close") {
      persist(rec, () => {
        rec.value.status = "closed"; rec.value.queue = []; rec.value.inFlight = null; cancelPending(rec, "Conversation archived");
        if (rec.running || rec.preparing) { rec.value.recoveryRequired = true; rec.value.recoveryMessage = "This chat was closed with unfinished work. Review its actual outcome before continuing."; }
        append(rec, "chat.closed", {});
      });
      rec.generation++; rec.requests.clear(); rec.running = false;
      try { rec.chat?.close(); } catch { /* persisted closed first */ }
      rec.chat = null; emitQueue(rec); emitState(rec); return;
    }
    throw failure("Unknown conversation operation: " + m.type, "BAD_REQUEST");
  }
  return {
    handles(type) { return ["conversation.list", "chat.start", "chat.attach", "chat.detach", "chat.snapshot", "chat.switch", "chat.cancel_switch", "chat.recover", "chat.send", "chat.steer", "chat.cancel_queued", "chat.edit_queued", "chat.configure", "chat.abort", "chat.close", "permission.respond", "question.respond"].includes(type); },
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
    close() {
      closing = true;
      for (const rec of records.values()) { try { flushText(rec); } catch { /* storage error retained */ } rec.generation++; try { rec.chat?.close(); } catch { /* next startup marks in-flight unknown */ } }
      subscriptions.clear();
    },
  };
}
module.exports = { createConversationService };
