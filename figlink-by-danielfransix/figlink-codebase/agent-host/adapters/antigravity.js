"use strict";
// Google Antigravity adapter via `agy acp` (Agent Client Protocol over JSON-RPC stdio).
// Mirrors codex-app-server.js: keeps a persistent per-session ACP worker alive across
// successful turns, propagates turn-scoped FIGLINK_URL and HTTP MCP execution gates,
// forwards interactive permission requests, and confirms interruption via session/cancel.
const { spawn: defaultSpawn, execFile: defaultExecFile } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { formatCommentBlocks } = require("../lib/comment-prompt");
const { withQuotes } = require("../lib/quotes");
const { withFileContext } = require("../lib/file-context");
const history = require("../lib/history");
const { antigravityCapabilities, measureVisibleRequest, positive } = require("../lib/context-capabilities");

const MODELS_TTL_MS = 60 * 1000;
const RPC_TIMEOUT = 25000;
const PROMPT_TIMEOUT = 0; // turns can run as long as needed
const INTERRUPT_TIMEOUT = 15000;
const USAGE_WAIT_MS = 1500;
const MAX_LINE = 32 * 1024 * 1024;
const RESULT_MAX = 4000;

const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const EFFORT_SUFFIX_RE = /^(.+?)-(none|minimal|low|medium|high|xhigh|max)$/i;
const LABEL_EFFORT_RE = /\s*\((None|Minimal|Low|Medium|High|XHigh|Extra|Max)\)\s*$/i;

let cachedBin = null;
let modelsCache = null; // { at, models, rawMap }

function clip(value, max = RESULT_MAX) {
  return String(value == null ? "" : value).slice(0, max);
}

function resolveBin() {
  if (process.env.FIGLINK_AGY_BIN) return process.env.FIGLINK_AGY_BIN;
  if (cachedBin) return cachedBin;
  const exe = process.platform === "win32" ? "agy.exe" : "agy";
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const candidate = path.join(d, exe);
    if (fs.existsSync(candidate)) return (cachedBin = candidate);
  }
  const fallbacks = process.platform === "win32"
    ? [
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "agy", "bin", "agy.exe") : "",
        path.join(os.homedir(), "AppData", "Local", "agy", "bin", "agy.exe"),
      ]
    : [
        path.join(os.homedir(), ".local", "bin", "agy"),
        "/usr/local/bin/agy",
        "/opt/homebrew/bin/agy",
      ];
  for (const candidate of fallbacks) {
    if (candidate && fs.existsSync(candidate)) return (cachedBin = candidate);
  }
  return "agy";
}

function runCapture(args, { cwd, timeoutMs = 20000, execFile = defaultExecFile } = {}) {
  return new Promise((resolve, reject) => {
    execFile(resolveBin(), args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        return reject(err);
      }
      resolve(String(stdout));
    });
  });
}

async function detect(dependencies = {}) {
  try {
    const out = (await runCapture(["--version"], { timeoutMs: 15000, execFile: dependencies.execFile })).trim();
    const m = out.match(/(\d+\.\d+\.\d+[^\s]*)/);
    return { installed: true, version: m ? m[1] : out };
  } catch {
    return { installed: false };
  }
}

function parseModelsOutput(stdout) {
  const entries = [];
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes("\t")) continue;
    const [id, ...rest] = line.split("\t");
    const modelId = (id || "").trim();
    const label = rest.join("\t").trim() || modelId;
    if (!modelId) continue;
    entries.push({ id: modelId, label });
  }
  return entries;
}

function groupModels(rawEntries) {
  const groups = new Map();
  const order = [];
  for (const entry of rawEntries || []) {
    if (!entry || !entry.id) continue;
    const m = EFFORT_SUFFIX_RE.exec(entry.id);
    if (m && LABEL_EFFORT_RE.test(entry.label || "")) {
      const baseId = m[1];
      const effort = m[2].toLowerCase();
      const baseLabel = (entry.label || "").replace(LABEL_EFFORT_RE, "").trim() || baseId;
      let group = groups.get(baseId);
      if (!group) {
        group = { id: baseId, label: baseLabel, efforts: [] };
        groups.set(baseId, group);
        order.push(group);
      }
      if (!group.efforts.includes(effort)) group.efforts.push(effort);
    } else if (!groups.has(entry.id)) {
      const item = { id: entry.id, label: entry.label || entry.id };
      groups.set(entry.id, item);
      order.push(item);
    }
  }
  return order.map((item) => {
    if (!item.efforts || !item.efforts.length) return { id: item.id, label: item.label };
    const sorted = item.efforts.slice().sort((a, b) => {
      const ia = EFFORT_ORDER.indexOf(a);
      const ib = EFFORT_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return { id: item.id, label: item.label, efforts: sorted };
  });
}

function splitModelAndEffort(modelId, effort) {
  const id = String(modelId || "").trim();
  const explicitEffort = String(effort || "").trim().toLowerCase();
  if (!id) return { baseModel: "", effort: explicitEffort };
  const m = EFFORT_SUFFIX_RE.exec(id);
  if (m && !explicitEffort) return { baseModel: m[1], effort: m[2].toLowerCase() };
  if (m) return { baseModel: m[1], effort: explicitEffort };
  return { baseModel: id, effort: explicitEffort };
}

async function listModels(dependencies = {}) {
  if (!dependencies.execFile && modelsCache && Date.now() - modelsCache.at < MODELS_TTL_MS) {
    return modelsCache.models.map((m) => (m.efforts ? { ...m, efforts: m.efforts.slice() } : { ...m }));
  }
  const out = await runCapture(["models"], { timeoutMs: 25000, execFile: dependencies.execFile });
  const grouped = groupModels(parseModelsOutput(out));
  if (!dependencies.execFile) modelsCache = { at: Date.now(), models: grouped };
  return grouped.map((m) => (m.efforts ? { ...m, efforts: m.efforts.slice() } : { ...m }));
}

function mapPermissionMode(mode) {
  if (mode === "acceptEdits") return "accept-edits";
  if (mode === "auto" || mode === "bypassPermissions") return "auto";
  if (mode === "plan") return "plan";
  return "default";
}

function extractOutputText(rawOutput) {
  if (rawOutput == null) return "";
  if (typeof rawOutput === "string") return rawOutput;
  if (typeof rawOutput.output === "string") return rawOutput.output;
  if (typeof rawOutput.text === "string") return rawOutput.text;
  if (typeof rawOutput.error === "string") return rawOutput.error;
  if (Array.isArray(rawOutput.content)) {
    return rawOutput.content
      .map((part) => (typeof part?.text === "string" ? part.text : JSON.stringify(part)))
      .join("\n");
  }
  return JSON.stringify(rawOutput);
}

function isToolError(update) {
  if (!update) return false;
  if (update.status === "failed" || update.status === "cancelled" || update.status === "error") return true;
  const out = update.rawOutput;
  if (out && typeof out === "object") {
    if (out.isError === true || out.is_error === true) return true;
    if (typeof out.exit_code === "number" && out.exit_code !== 0) return true;
    if (typeof out.exitCode === "number" && out.exitCode !== 0) return true;
  }
  return false;
}

function describePermission(toolCall) {
  if (!toolCall || typeof toolCall !== "object") return "Antigravity tool permission";
  if (typeof toolCall.title === "string" && toolCall.title.trim()) {
    const name = toolCall.name ? `${toolCall.name}: ` : "";
    return clip(`${name}${toolCall.title.trim()}`, 300);
  }
  const args = toolCall.args || toolCall.rawInput || {};
  const target = args.CommandLine || args.command || args.Path || args.file_path || args.path || args.url;
  if (target) return clip(`${toolCall.name || "tool"}: ${target}`, 300);
  return String(toolCall.name || "tool");
}

function buildAcpClient({ cwd, env, extraArgs = [], spawn = defaultSpawn, onNotification, onRequest, onClose, log = () => {} }) {
  const args = ["acp", ...extraArgs];
  log(`spawn agy ${args.join(" ")}`);
  const proc = spawn(resolveBin(), args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let seq = 0;
  let buf = "";
  let ended = false;
  const pending = new Map();

  function rejectAll(error) {
    for (const entry of pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  function write(msg) {
    if (!proc || !proc.stdin || proc.stdin.destroyed || proc.stdin.writableEnded) {
      throw new Error("Antigravity ACP control channel is closed");
    }
    proc.stdin.write(JSON.stringify(msg) + "\n");
  }

  function request(method, params = {}, timeoutMs = RPC_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            pending.delete(id);
            reject(new Error(`Antigravity ACP did not answer ${method}. Its outcome is not confirmed.`));
          }, timeoutMs)
        : null;
      pending.set(id, { resolve, reject, timer });
      try {
        write({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        if (timer) clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });
  }

  function notify(method, params = {}) {
    write({ jsonrpc: "2.0", method, params });
  }

  function respond(id, result) {
    write({ jsonrpc: "2.0", id, result });
  }

  function respondError(id, code, message) {
    write({ jsonrpc: "2.0", id, error: { code, message } });
  }

  proc.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    if (buf.length > MAX_LINE) {
      const err = new Error("Antigravity ACP emitted an oversized JSON-RPC line");
      rejectAll(err);
      close();
      return;
    }
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      log(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (!msg || typeof msg !== "object") continue;
      if (Object.hasOwn(msg, "id") && msg.method) {
        if (typeof onRequest === "function") onRequest(msg);
        else respondError(msg.id, -32601, `Unsupported client method: ${msg.method}`);
      } else if (Object.hasOwn(msg, "id") && !msg.method) {
        const entry = pending.get(msg.id);
        if (!entry) continue;
        pending.delete(msg.id);
        if (entry.timer) clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || "Antigravity ACP request failed"));
        else entry.resolve(msg.result);
      } else if (msg.method) {
        if (typeof onNotification === "function") onNotification(msg);
      }
    }
  });

  proc.stderr.on("data", (chunk) => {
    const text = chunk.toString("utf8").trim();
    if (text) log(`[stderr] ${text}`);
  });

  proc.on("error", (error) => {
    if (ended) return;
    ended = true;
    rejectAll(error);
    if (typeof onClose === "function") onClose(error);
  });

  proc.on("close", (code, signal) => {
    if (ended) return;
    ended = true;
    const err = new Error(`Antigravity ACP exited (${code ?? signal ?? "unknown"})`);
    rejectAll(err);
    if (typeof onClose === "function") onClose(err, code, signal);
  });

  function close() {
    if (ended) return;
    ended = true;
    rejectAll(new Error("Antigravity ACP closed"));
    try { proc.stdin.end(); } catch {}
    try { proc.kill(); } catch {}
  }

  return { proc, request, notify, respond, respondError, close, isEnded: () => ended };
}

// ---------- sessions & history ----------

function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? Math.round(value) : Math.round(value * 1000);
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

function normPath(p) {
  let s = String(p || "").trim();
  if (/^file:\/\//i.test(s)) {
    try { s = decodeURIComponent(s.replace(/^file:\/\//i, "")); } catch { s = s.replace(/^file:\/\//i, ""); }
    if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
  }
  return s
    .replace(/^\\\\\?\\/, "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function workspaceMatches(workspaceUris, wantNorm) {
  if (!workspaceUris || !wantNorm) return false;
  let list = [];
  const raw = String(workspaceUris).trim();
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {}
  } else {
    list = raw.split(/[\r\n,]+/).filter(Boolean);
  }
  return list.some((uri) => normPath(uri) === wantNorm);
}

function listSessionsFromDb(folder, dbPath) {
  const file = dbPath || path.join(os.homedir(), ".gemini", "antigravity-cli", "conversation_summaries.db");
  if (!fs.existsSync(file)) return [];
  const { DatabaseSync } = require("node:sqlite");
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare(
      "SELECT conversation_id, title, preview, last_modified_time, workspace_uris FROM conversation_summaries WHERE (parent_conversation_id = '' OR parent_conversation_id IS NULL) AND (non_top_level = 0 OR non_top_level IS NULL) ORDER BY last_modified_time DESC LIMIT 300"
    ).all();
    const want = normPath(path.resolve(folder));
    const wantRaw = normPath(folder);
    const out = [];
    for (const row of rows) {
      if (!row || !row.conversation_id) continue;
      if (!workspaceMatches(row.workspace_uris, want) && !workspaceMatches(row.workspace_uris, wantRaw)) continue;
      const title = String(row.title || row.preview || "Untitled").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled";
      out.push({
        id: String(row.conversation_id),
        title,
        updatedAt: parseTimestamp(row.last_modified_time),
      });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  } finally {
    if (db) try { db.close(); } catch {}
  }
}

async function listSessions(folder, dependencies = {}) {
  if (!dependencies.spawn) {
    return listSessionsFromDb(folder, dependencies.dbPath);
  }
  const client = buildAcpClient({ cwd: os.tmpdir(), spawn: dependencies.spawn });
  try {
    await client.request("initialize", { protocolVersion: 1, clientCapabilities: {} }, 15000);
    const res = await client.request("session/list", { cwd: folder }, 15000);
    const raw = Array.isArray(res?.sessions) ? res.sessions : [];
    return raw
      .filter((s) => s && typeof s.sessionId === "string" && s.sessionId)
      .map((s) => ({
        id: s.sessionId,
        title: String(s.title || s.summary || "Untitled").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled",
        updatedAt: parseTimestamp(s.updatedAt || s.updateTime || s.modifiedAt),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } finally {
    client.close();
  }
}

function capInput(input) {
  try {
    const j = JSON.stringify(input);
    if (j && j.length > history.MAX_TEXT) return history.capText(j);
  } catch {}
  return input;
}

async function readHistory(folder, sessionId, dependencies = {}) {
  if (!history.validSessionId(sessionId)) throw new Error("Invalid session id");
  const items = [];
  const tools = new Map();
  let lastUser = null;
  let lastAssistant = null;

  function pushUserText(text) {
    if (!text) return;
    if (lastUser && items[items.length - 1] === lastUser) {
      lastUser.text = history.capText(lastUser.text + text);
    } else {
      lastUser = { kind: "user", text: history.capText(text) };
      lastAssistant = null;
      items.push(lastUser);
    }
  }

  function pushAssistantText(text) {
    if (!text) return;
    if (lastAssistant && items[items.length - 1] === lastAssistant) {
      lastAssistant.text = history.capText(lastAssistant.text + text);
    } else {
      lastAssistant = { kind: "assistant", text: history.capText(text) };
      lastUser = null;
      items.push(lastAssistant);
    }
  }

  const client = buildAcpClient({
    cwd: os.tmpdir(),
    spawn: dependencies.spawn,
    onNotification(msg) {
      if (msg.method !== "session/update") return;
      const u = msg.params?.update;
      if (!u || typeof u !== "object") return;
      if (u.sessionUpdate === "user_message_chunk" && u.content?.type === "text") {
        const t = String(u.content.text || "");
        if (t && !t.startsWith("<")) pushUserText(t);
      } else if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") {
        pushAssistantText(String(u.content.text || ""));
      } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
        lastUser = null;
        lastAssistant = null;
        const id = u.toolCallId;
        let item = id ? tools.get(id) : null;
        if (!item) {
          item = {
            kind: "tool",
            name: String(u.name || "tool"),
            input: capInput(u.args ?? u.rawInput ?? {}),
          };
          items.push(item);
          if (id) tools.set(id, item);
        }
        if (u.status === "completed" || u.status === "failed" || u.status === "cancelled") {
          item.result = history.capText(extractOutputText(u.rawOutput));
          if (isToolError(u)) item.isError = true;
        }
      }
    },
  });

  try {
    await client.request("initialize", { protocolVersion: 1, clientCapabilities: {} }, 15000);
    await client.request("session/load", { sessionId, cwd: folder, mcpServers: [] }, 20000);
    return history.finish(items, false);
  } finally {
    client.close();
  }
}

// ---------- chat ----------

function createChat(options = {}, dependencies = {}) {
  const opts = { ...options };
  const spawn = dependencies.spawn || defaultSpawn;
  const chat = new EventEmitter();
  chat.emitsEvidence = true;
  chat.persistentRuntime = true;
  chat.contextCapabilities = Object.freeze({ canReadLocalFiles: true });

  let client = null;
  let ready = null;
  let sessionReady = null;
  let sessionId = opts.sessionId || null;
  let sessionExists = !!opts.sessionId;
  let supportsSystemPromptAppend = false;
  let systemPromptInjected = false;
  let resolvedModel = opts.model || "";
  const contextUsage = {};
  const usageWaiters = new Set();
  const pendingPermissions = new Map();
  let turn = null;
  let turnCounter = 0;
  let closed = false;
  let runtimeFailure = null;
  let lastSessionConfig = { model: null, effort: null, mode: null };

  const log = typeof opts.log === "function" ? opts.log : () => {};
  const emit = (event, full = event) => {
    if (full && full.type !== "thinking") chat.emit("evidence", full);
    chat.emit("event", event);
  };

  Object.defineProperty(chat, "runtimeAlive", {
    get: () => !!client && !client.isEnded() && !closed && !runtimeFailure,
  });

  function flushMessageEvidence(current) {
    if (!current || !current.activeMessageId) return;
    const text = current.messages.get(current.activeMessageId);
    if (text && !current.evidencedMessages.has(current.activeMessageId)) {
      current.evidencedMessages.add(current.activeMessageId);
      chat.emit("evidence", { type: "text", id: current.activeMessageId, text });
    }
  }

  function flushAllMessageEvidence(current) {
    if (!current) return;
    for (const [id, text] of current.messages.entries()) {
      if (text && !current.evidencedMessages.has(id)) {
        current.evidencedMessages.add(id);
        chat.emit("evidence", { type: "text", id, text });
      }
    }
  }

  function settleTurn(current, isError, result) {
    if (turn !== current || current.finished) return;
    current.finished = true;
    clearTimeout(current.interruptTimer);
    flushAllMessageEvidence(current);
    pendingPermissions.clear();
    if (current.started) {
      emit({ type: "done", sessionId: sessionId || "", isError, ...(result ? { result } : {}) });
    }
    turn = null;
    current.resolve();
  }

  function failRuntime(error) {
    const message = String(error?.message || error);
    if (runtimeFailure) return;
    runtimeFailure = message;
    pendingPermissions.clear();
    for (const w of usageWaiters) w();
    usageWaiters.clear();
    chat.emit("runtimeClosed", { message });
    const current = turn;
    if (current && !current.finished) {
      if (current.interruptReject) {
        const err = new Error(message);
        err.code = "INTERRUPT_UNCONFIRMED";
        current.interruptReject(err);
        current.interruptReject = null;
        current.interruptResolve = null;
      }
      emit({ type: "error", message });
      current.started = true;
      settleTurn(current, true, message);
    }
    const c = client;
    client = null;
    ready = null;
    sessionReady = null;
    if (c) c.close();
  }

  function handleRequest(msg) {
    if (msg.method === "session/request_permission") {
      const params = msg.params || {};
      const toolCall = params.toolCall || {};
      const optionsList = Array.isArray(params.options) ? params.options : [];
      if (opts.permissionMode === "bypassPermissions") {
        const allow = optionsList.find((o) => o.kind === "allow_once" || o.kind === "allow_always") || optionsList[0];
        if (allow) client?.respond(msg.id, { outcome: { outcome: "selected", optionId: allow.optionId } });
        else client?.respond(msg.id, { outcome: { outcome: "cancelled" } });
        return;
      }
      const requestId = "agy-perm-" + randomUUID();
      pendingPermissions.set(requestId, { rpcId: msg.id, options: optionsList });
      chat.emit("permission", {
        requestId,
        tool: String(toolCall.name || toolCall.kind || "tool"),
        input: toolCall.args ?? toolCall.rawInput ?? {},
        description: describePermission(toolCall),
      });
      return;
    }
    client?.respondError(msg.id, -32601, `Unsupported client method: ${msg.method}`);
  }

  function handleNotification(msg) {
    if (msg.method !== "session/update") return;
    const u = msg.params?.update;
    if (!u || typeof u !== "object") return;

    if (u.sessionUpdate === "usage_update") {
      if (positive(u.size)) contextUsage.contextWindowTokens = u.size;
      if (Number.isSafeInteger(u.used) && u.used >= 0) contextUsage.existingInputTokens = u.used;
      contextUsage.includesNativeOverhead = true;
      contextUsage.source = "antigravity-acp-usage-update";
      for (const w of usageWaiters) w();
      usageWaiters.clear();
      const tu = u._meta?.antigravity?.turnUsage;
      if (turn && tu && (positive(tu.inputTokens) || positive(tu.outputTokens))) {
        emit({
          type: "usage",
          inputTokens: Number(tu.inputTokens || 0),
          outputTokens: Number(tu.outputTokens || 0),
        });
      }
      return;
    }

    if (u.sessionUpdate === "session_info_update") {
      if (typeof u.title === "string" && u.title.trim() && sessionId) {
        chat.emit("session", { sessionId, title: u.title.trim() });
      }
      return;
    }

    if (!turn || turn.finished) return;
    const current = turn;

    if (u.sessionUpdate === "agent_message_chunk") {
      const chunk = u.content?.type === "text" ? String(u.content.text || "") : "";
      if (!chunk) return;
      const msgId = u.messageId ? `agy:${current.index}:${u.messageId}` : `agy:${current.index}:msg`;
      if (current.activeMessageId && current.activeMessageId !== msgId) {
        flushMessageEvidence(current);
      }
      current.activeMessageId = msgId;
      const nextText = (current.messages.get(msgId) || "") + chunk;
      current.messages.set(msgId, nextText);
      // Stream cumulative snapshots to the UI; durable evidence is emitted once per message.
      chat.emit("event", { type: "text", id: msgId, text: nextText });
      return;
    }

    if (u.sessionUpdate === "agent_thought_chunk") {
      const chunk = u.content?.type === "text" ? String(u.content.text || "") : "";
      if (chunk) chat.emit("event", { type: "thinking", text: chunk });
      return;
    }

    if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      flushMessageEvidence(current);
      const id = String(u.toolCallId || `tool:${current.index}:${current.tools.size + 1}`);
      if (!current.tools.has(id)) {
        current.tools.add(id);
        emit({
          type: "tool_use",
          toolUseId: id,
          name: String(u.name || u.kind || "tool"),
          input: u.args ?? u.rawInput ?? {},
        });
      }
      if ((u.status === "completed" || u.status === "failed" || u.status === "cancelled") && !current.results.has(id)) {
        current.results.add(id);
        const content = extractOutputText(u.rawOutput);
        const full = { type: "tool_result", toolUseId: id, isError: isToolError(u), content };
        emit({ ...full, content: clip(content) }, full);
      }
    }
  }

  async function ensureProcess() {
    if (closed) throw new Error("chat closed");
    if (runtimeFailure) throw new Error(runtimeFailure);
    if (ready) return ready;
    ready = (async () => {
      if (opts.transport === "mcp" && !opts.mcpUrl) {
        throw new Error("FigLink MCP transport requires its gated mcpUrl");
      }
      const extraArgs = ["--process-per-session"];
      if (opts.permissionMode === "bypassPermissions") {
        extraArgs.push("--dangerously-skip-permissions");
      }
      client = buildAcpClient({
        cwd: opts.folder,
        env: opts.env,
        extraArgs,
        spawn,
        log,
        onNotification: handleNotification,
        onRequest: handleRequest,
        onClose: (err) => {
          if (!closed) failRuntime(err);
        },
      });
      const init = await client.request("initialize", { protocolVersion: 1, clientCapabilities: {} }, opts.rpcTimeoutMs || RPC_TIMEOUT);
      supportsSystemPromptAppend = !!init?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append;
    })();
    return ready;
  }

  async function readSystemPrompt() {
    if (!opts.systemPromptPath) return "";
    try {
      return (await fsp.readFile(opts.systemPromptPath, "utf8")).trim();
    } catch {
      return "";
    }
  }

  function buildMcpServers() {
    if (opts.transport === "mcp" && opts.mcpUrl) {
      return [{ type: "http", name: "figlink", url: String(opts.mcpUrl), headers: [] }];
    }
    return [];
  }

  async function applySessionConfig(sessionResult) {
    const configOptions = Array.isArray(sessionResult?.configOptions) ? sessionResult.configOptions : [];
    const modelOpt = configOptions.find((o) => o && o.id === "model");
    const thoughtOpt = configOptions.find((o) => o && o.id === "thought_level");
    const modeOpt = configOptions.find((o) => o && o.id === "mode");

    const { baseModel, effort } = splitModelAndEffort(opts.model, opts.effort);
    if (baseModel && lastSessionConfig.model !== baseModel) {
      const allowedModels = Array.isArray(modelOpt?.options) ? modelOpt.options.map((o) => o.value) : null;
      if (!allowedModels || allowedModels.includes(baseModel)) {
        await client.request("session/set_config_option", { sessionId, configId: "model", value: baseModel });
        lastSessionConfig.model = baseModel;
        resolvedModel = baseModel;
      } else if (opts.model) {
        try {
          await client.request("session/set_model", { sessionId, modelId: opts.model });
          lastSessionConfig.model = opts.model;
          resolvedModel = opts.model;
        } catch {
          // Leave server default if model ID is unrecognized.
        }
      }
    }
    if (effort && lastSessionConfig.effort !== effort) {
      const allowedEfforts = Array.isArray(thoughtOpt?.options) ? thoughtOpt.options.map((o) => o.value) : null;
      if (!allowedEfforts || allowedEfforts.includes(effort)) {
        await client.request("session/set_config_option", { sessionId, configId: "thought_level", value: effort });
        lastSessionConfig.effort = effort;
      }
    }
    const desiredMode = mapPermissionMode(opts.permissionMode);
    if (desiredMode && lastSessionConfig.mode !== desiredMode) {
      const allowedModes = Array.isArray(modeOpt?.options) ? modeOpt.options.map((o) => o.value) : null;
      if (!allowedModes || allowedModes.includes(desiredMode)) {
        await client.request("session/set_config_option", { sessionId, configId: "mode", value: desiredMode });
        lastSessionConfig.mode = desiredMode;
      }
    }
  }

  async function ensureSession() {
    if (sessionReady) return sessionReady;
    sessionReady = (async () => {
      await ensureProcess();
      const systemText = await readSystemPrompt();
      const mcpServers = buildMcpServers();
      const meta = systemText && supportsSystemPromptAppend
        ? { antigravity: { systemPrompt: { append: systemText } } }
        : undefined;

      let res;
      if (sessionId) {
        try {
          res = await client.request("session/resume", {
            sessionId,
            cwd: opts.folder,
            mcpServers,
            ...(meta ? { _meta: meta } : {}),
          }, opts.rpcTimeoutMs || RPC_TIMEOUT);
        } catch {
          res = await client.request("session/load", {
            sessionId,
            cwd: opts.folder,
            mcpServers,
            ...(meta ? { _meta: meta } : {}),
          }, opts.rpcTimeoutMs || RPC_TIMEOUT);
        }
      } else {
        res = await client.request("session/new", {
          cwd: opts.folder,
          mcpServers,
          ...(meta ? { _meta: meta } : {}),
        }, opts.rpcTimeoutMs || RPC_TIMEOUT);
      }

      if (res?.sessionId) sessionId = res.sessionId;
      if (meta) systemPromptInjected = true;
      if (res?.models?.currentModelId && !resolvedModel) resolvedModel = res.models.currentModelId;
      await applySessionConfig(res);
      return res;
    })();
    return sessionReady;
  }

  async function buildPromptBlocks(text, attachments, context) {
    const blocks = [];
    const nodes = [];
    const files = [];
    for (const a of attachments || []) {
      if (!a) continue;
      if (a.kind === "image" && (a.data || a.path)) {
        const data = a.data || (await fsp.readFile(a.path)).toString("base64");
        blocks.push({ type: "image", mimeType: a.mime || "image/png", data });
      } else if (a.kind === "node") {
        nodes.push(`- ${a.name} (${a.type}, ${a.id})`);
      } else if (a.kind === "file" && a.path) {
        files.push(`- ${a.path}`);
      }
    }
    let body = text || "";
    if (files.length) body = `Attached files (read them with your file tools):\n${files.join("\n")}\n\n${body}`;
    if (nodes.length) body = `Selected layers:\n${nodes.join("\n")}\n\n${body}`;
    const commentText = formatCommentBlocks(attachments);
    if (commentText) body = `${commentText}\n\n${body}`;
    body = withQuotes(attachments, body);
    body = withFileContext(context, body);
    if (!systemPromptInjected && opts.systemPromptPath) {
      const systemText = await readSystemPrompt();
      if (systemText) {
        body = `<figlink_instructions>\n${systemText}\n</figlink_instructions>\n\n${body}`;
        systemPromptInjected = true;
      }
    }
    blocks.unshift({ type: "text", text: body });
    return blocks;
  }

  chat.getContextBudgetCapabilities = async function getContextBudgetCapabilities() {
    if (closed) throw new Error("chat closed");
    if (turn) throw new Error("Wait for Antigravity's active turn before inspecting its handoff budget");
    try {
      await ensureSession();
      if (!positive(contextUsage.contextWindowTokens)) {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            usageWaiters.delete(done);
            resolve();
          }, opts.usageWaitMs || USAGE_WAIT_MS);
          function done() {
            clearTimeout(timer);
            usageWaiters.delete(done);
            resolve();
          }
          usageWaiters.add(done);
        });
      }
    } catch {
      // Unsupported or failed probe remains explicitly unverified.
    }
    return antigravityCapabilities({
      model: resolvedModel || opts.model,
      runtime: contextUsage,
      sessionExists: sessionExists || !!sessionId,
    });
  };

  chat.measureContextRequest = async function measureContextRequest({ text, attachments, context } = {}) {
    const images = (attachments || []).filter((item) => item?.kind === "image" && (item.path || item.data));
    const textAttachments = (attachments || []).filter((item) => item?.kind !== "image");
    const blocks = await buildPromptBlocks(text, textAttachments, context);
    let prompt = blocks.map((b) => b.text || "").join("\n");
    if (opts.systemPromptPath && supportsSystemPromptAppend) {
      const sys = await readSystemPrompt();
      if (sys) prompt += "\n" + sys;
    }
    let imageBytes = 0;
    for (const image of images) {
      imageBytes += image.data ? image.data.length : 4 * Math.ceil((await fsp.stat(image.path)).size / 3);
      imageBytes += 256;
    }
    const envelope = { jsonrpc: "2.0", id: 0, method: "session/prompt", params: { sessionId: sessionId || "", prompt: blocks } };
    return measureVisibleRequest(prompt, {
      requestBytes: Buffer.byteLength(JSON.stringify(envelope) + "\n") + imageBytes,
      images: images.length,
    });
  };

  chat.send = function send({ text, attachments, context } = {}) {
    if (closed) return Promise.reject(new Error("chat closed"));
    if (turn) return Promise.reject(new Error("Antigravity is already running a turn"));
    return new Promise((resolve) => {
      const current = {
        index: ++turnCounter,
        resolve,
        started: false,
        finished: false,
        messages: new Map(),
        activeMessageId: null,
        evidencedMessages: new Set(),
        tools: new Set(),
        results: new Set(),
        interruptSent: false,
        interruptTimer: null,
        interruptResolve: null,
        interruptReject: null,
      };
      turn = current;

      (async () => {
        try {
          await ensureSession();
          if (current.interruptSent) {
            if (current.interruptResolve) {
              const accept = current.interruptResolve;
              current.interruptResolve = null;
              current.interruptReject = null;
              clearTimeout(current.interruptTimer);
              accept();
            }
            settleTurn(current, false, "aborted");
            return;
          }
          const blocks = await buildPromptBlocks(text, attachments, context);
          current.started = true;
          sessionExists = true;
          emit({ type: "init", sessionId: sessionId || "", model: resolvedModel || opts.model });
          if (sessionId) chat.emit("session", { sessionId });

          const res = await client.request("session/prompt", { sessionId, prompt: blocks }, PROMPT_TIMEOUT);
          if (res?.usage && (positive(res.usage.inputTokens) || positive(res.usage.outputTokens))) {
            emit({
              type: "usage",
              inputTokens: Number(res.usage.inputTokens || 0),
              outputTokens: Number(res.usage.outputTokens || 0),
            });
          }
          const cancelled = res?.stopReason === "cancelled";
          if (current.interruptResolve) {
            const accept = current.interruptResolve;
            current.interruptResolve = null;
            current.interruptReject = null;
            clearTimeout(current.interruptTimer);
            accept();
          }
          settleTurn(current, false, cancelled ? "aborted" : undefined);
        } catch (error) {
          const message = String(error?.message || error);
          if (current.interruptReject) {
            const reject = current.interruptReject;
            current.interruptResolve = null;
            current.interruptReject = null;
            clearTimeout(current.interruptTimer);
            const err = new Error(message);
            err.code = "INTERRUPT_UNCONFIRMED";
            reject(err);
          }
          if (!current.finished) {
            emit({ type: "error", message });
            current.started = true;
            settleTurn(current, true, message);
          }
        }
      })();
    });
  };

  chat.abort = function abort() {
    const current = turn;
    if (!current || current.finished) return Promise.resolve();
    if (current.interruptSent) return current.interruptPromise || Promise.resolve();
    current.interruptSent = true;
    pendingPermissions.clear();
    current.interruptPromise = new Promise((resolve, reject) => {
      current.interruptResolve = resolve;
      current.interruptReject = reject;
      current.interruptTimer = setTimeout(() => {
        if (turn !== current || current.finished) return;
        const err = new Error("Antigravity did not confirm interruption. Review unfinished operations before continuing.");
        err.code = "INTERRUPT_UNCONFIRMED";
        failRuntime(err);
      }, opts.interruptTimeoutMs || INTERRUPT_TIMEOUT);
      try {
        if (sessionId && client) client.notify("session/cancel", { sessionId });
      } catch (error) {
        failRuntime(error);
      }
    });
    return current.interruptPromise;
  };

  chat.respondPermission = function respondPermission(requestId, { allow } = {}) {
    const entry = pendingPermissions.get(requestId);
    if (!entry || !client) return;
    pendingPermissions.delete(requestId);
    const optionsList = entry.options || [];
    const match = allow
      ? optionsList.find((o) => o.kind === "allow_once" || o.kind === "allow_always") || optionsList[0]
      : optionsList.find((o) => o.kind === "reject_once" || o.kind === "reject_always") || optionsList[optionsList.length - 1];
    if (match) {
      client.respond(entry.rpcId, { outcome: { outcome: "selected", optionId: match.optionId } });
    } else {
      client.respond(entry.rpcId, { outcome: { outcome: "cancelled" } });
    }
  };

  chat.respondQuestion = function respondQuestion() {
    // Antigravity ACP does not currently surface interactive question prompts separately.
  };

  chat.updateOptions = function updateOptions(patch) {
    for (const key of ["model", "effort", "permissionMode", "transport", "env", "mcpUrl"]) {
      if (patch && patch[key] !== undefined) opts[key] = patch[key];
    }
  };

  chat.close = function close() {
    if (closed) return;
    closed = true;
    pendingPermissions.clear();
    for (const w of usageWaiters) w();
    usageWaiters.clear();
    const c = client;
    client = null;
    ready = null;
    sessionReady = null;
    if (c) {
      if (sessionId) {
        try { c.notify("session/close", { sessionId }); } catch {}
      }
      c.close();
    }
    if (turn && !turn.finished) {
      settleTurn(turn, true, "Chat closed");
    }
  };

  return chat;
}

module.exports = {
  id: "antigravity",
  usesExecutionGate: true,
  detect,
  listModels,
  listSessions,
  readHistory,
  createChat,
  resolveBin,
  parseModelsOutput,
  groupModels,
  splitModelAndEffort,
  mapPermissionMode,
};
