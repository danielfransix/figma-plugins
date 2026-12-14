"use strict";
// Claude Code adapter: keeps a native stream-json runtime alive across successful turns.
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createHash, randomUUID } = require("crypto");
const { formatCommentBlocks } = require("../lib/comment-prompt");
const { withQuotes } = require("../lib/quotes");
const { withFileContext } = require("../lib/file-context");
const history = require("../lib/history");
const { claudeCapabilities, measureVisibleRequest, positive } = require("../lib/context-capabilities");

const MODELS = [
  { id: "fable", label: "Fable (latest)", description: "Most capable", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "opus", label: "Opus (latest)", description: "Strong reasoning", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "sonnet", label: "Sonnet (latest)", description: "Balanced", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "haiku", label: "Haiku (latest)", description: "Fast and cheap" },
];
// The UI also offers a free-text field for a full model name (for example "claude-sonnet-5-5"); it is passed to --model as is.

const MAX_RESULT = 4000;
const HEAD_BYTES = 128 * 1024;
const TAIL_BYTES = 128 * 1024;
const EVIDENCE_TYPES = new Set(["init", "text", "tool_use", "tool_result", "usage", "done", "error", "subagent"]);
const PUBLIC_MESSAGE_CHANNELS = new Set(["final", "commentary", "final_answer"]);

function isPublicMessage(message) {
  return [message.channel, message.phase].every((value) => value == null || value === "" || PUBLIC_MESSAGE_CHANNELS.has(value));
}

function textDigest(text) {
  return createHash("sha256").update(String(text).replace(/\r\n/g, "\n").trim()).digest("hex");
}

function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    let p;
    try {
      p = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      return resolve({ ok: false, out: "" });
    }
    const t = setTimeout(() => { try { p.kill(); } catch (e) {} finish(false); }, timeoutMs || 15000);
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve({ ok, out });
    }
    p.stdout.on("data", (d) => { out += d; });
    p.on("error", () => finish(false));
    p.on("close", (code) => finish(code === 0));
  });
}

async function detect() {
  const r = await run("claude", ["--version"]);
  if (!r.ok) return { installed: false };
  const m = /(\d+\.\d+\.\d+\S*)/.exec(r.out);
  return { installed: true, version: m ? m[1] : r.out.trim() };
}

async function listModels() {
  return MODELS.map((m) => Object.assign({}, m));
}

// ---------- sessions ----------

function encodeFolder(folder) {
  return String(folder).replace(/[^A-Za-z0-9]/g, "-");
}

function projectDirs(folder) {
  const root = path.join(os.homedir(), ".claude", "projects");
  let names;
  try { names = fs.readdirSync(root); } catch (e) { return []; }
  const want = encodeFolder(path.resolve(folder)).toLowerCase();
  const want2 = encodeFolder(folder).toLowerCase();
  return names
    .filter((n) => { const l = n.toLowerCase(); return l === want || l === want2; })
    .map((n) => path.join(root, n));
}

function readSlice(fd, pos, len) {
  const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, pos);
  return buf.toString("utf8", 0, n);
}

function textOfUser(rec) {
  const c = rec && rec.message && rec.message.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    for (const b of c) if (b && b.type === "text" && typeof b.text === "string") return b.text;
  }
  return "";
}

function cleanTitle(s) {
  return String(s).replace(/\s+/g, " ").trim().slice(0, 80);
}

function scanLines(text, state, dropFirst, dropLast) {
  const lines = text.split("\n");
  if (dropFirst) lines.shift();
  if (dropLast) lines.pop();
  for (const line of lines) {
    if (!line || line[0] !== "{") continue;
    let rec;
    try { rec = JSON.parse(line); } catch (e) { continue; }
    if (rec.type === "ai-title" && rec.aiTitle) state.ai = rec.aiTitle;
    else if (rec.type === "custom-title" && rec.customTitle) state.custom = rec.customTitle;
    else if (!state.first && rec.type === "user" && !rec.isMeta && !rec.isSidechain) {
      const t = textOfUser(rec).trim();
      if (t && t[0] !== "<") state.first = t;
    }
  }
}

function readSessionFile(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  if (!st.isFile() || st.size === 0) return null;
  const state = { ai: "", custom: "", first: "" };
  let fd;
  try {
    fd = fs.openSync(file, "r");
    if (st.size <= HEAD_BYTES + TAIL_BYTES) {
      scanLines(readSlice(fd, 0, st.size), state, false, false);
    } else {
      scanLines(readSlice(fd, 0, HEAD_BYTES), state, false, true);
      const head = { ai: state.ai, custom: state.custom };
      scanLines(readSlice(fd, st.size - TAIL_BYTES, TAIL_BYTES), state, true, false);
      if (!state.ai && head.ai) state.ai = head.ai;
      if (!state.custom && head.custom) state.custom = head.custom;
    }
  } catch (e) {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (e) {}
  }
  const title = cleanTitle(state.ai || state.custom || state.first);
  if (!title && !state.first) return null; // no conversation content
  return { title: title || "(untitled)", updatedAt: st.mtimeMs };
}

async function listSessions(folder) {
  const byId = new Map();
  for (const dir of projectDirs(folder)) {
    let files;
    try { files = fs.readdirSync(dir); } catch (e) { continue; }
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const id = f.slice(0, -6);
      const info = readSessionFile(path.join(dir, f));
      if (!info) continue;
      const prev = byId.get(id);
      if (!prev || prev.updatedAt < info.updatedAt) byId.set(id, { id, title: info.title, updatedAt: info.updatedAt });
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

function sessionTitle(folder, sessionId) {
  for (const dir of projectDirs(folder)) {
    const info = readSessionFile(path.join(dir, sessionId + ".jsonl"));
    if (info) return info.title;
  }
  return undefined;
}

function capInput(input) {
  try {
    const j = JSON.stringify(input);
    if (j && j.length > history.MAX_TEXT) return history.capText(j);
  } catch {}
  return input;
}

function userBlocksText(c) {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
}

// Replays a saved session as HistoryItems (see PROTOCOL.md, chat.history).
async function readHistory(folder, sessionId) {
  if (!history.validSessionId(sessionId)) throw new Error("Invalid session id");
  let file = null;
  for (const dir of projectDirs(folder)) {
    const f = path.join(dir, sessionId + ".jsonl");
    if (path.dirname(path.resolve(f)) !== path.resolve(dir)) continue;
    if (fs.existsSync(f)) { file = f; break; }
  }
  if (!file) throw new Error("Session not found");
  const { records, truncated } = await history.readJsonl(file);
  const items = [];
  const tools = new Map();
  for (const rec of records) {
    if (!rec || rec.isSidechain || rec.isMeta) continue;
    const content = rec.message && rec.message.content;
    if (rec.type === "user") {
      const text = userBlocksText(content).trim();
      if (text && !text.startsWith("<")) items.push({ kind: "user", text: history.capText(text) });
      if (Array.isArray(content)) {
        for (const b of content) {
          if (!b || b.type !== "tool_result") continue;
          const t = tools.get(b.tool_use_id);
          if (!t) continue;
          t.result = history.capText(resultText(b.content));
          if (b.is_error) t.isError = true;
        }
      }
    } else if (rec.type === "assistant") {
      const publicText = isPublicMessage(rec) && isPublicMessage(rec.message || {});
      if (typeof content === "string") {
        if (publicText && content.trim()) items.push({ kind: "assistant", text: history.capText(content) });
        continue;
      }
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (!b) continue;
        if (publicText && b.type === "text" && typeof b.text === "string" && b.text.trim()) items.push({ kind: "assistant", text: history.capText(b.text) });
        else if (b.type === "tool_use") {
          const item = { kind: "tool", name: String(b.name || "tool"), input: capInput(b.input) };
          items.push(item);
          if (b.id) tools.set(b.id, item);
        }
      }
    }
  }
  return history.finish(items, truncated);
}

// ---------- chat ----------

function trunc(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n) : s;
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((b) => (b && typeof b.text === "string" ? b.text : b && b.type === "image" ? "[image]" : JSON.stringify(b))).join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

function describeRequest(r) {
  if (r.description) return String(r.description);
  if (r.title) return String(r.title);
  if (r.display_name) return String(r.display_name);
  const i = r.input || {};
  const target = i.file_path || i.path || i.command || i.url || i.pattern;
  return target ? `${r.tool_name}: ${trunc(target, 300)}` : String(r.tool_name || "");
}

// permissionMode is passed to --permission-mode unchanged. The installed CLI (checked with `claude --help`)
// lists acceptEdits, auto, bypassPermissions, manual, dontAsk, plan, so all five Figlink modes are valid.
function buildClaudeArgs(o, sessionId) {
  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--forward-subagent-text",
    "--permission-prompt-tool", "stdio",
    "--permission-mode", o.permissionMode || "manual",
  ];
  if (o.model) args.push("--model", o.model);
  if (o.effort) args.push("--effort", o.effort);
  if (sessionId) args.push("--resume", sessionId);
  if (o.transport === "mcp" && o.mcpUrl) {
    args.push("--mcp-config", JSON.stringify({ mcpServers: { figlink: { type: "http", url: o.mcpUrl } } }));
  }
  // Browser and design guidance applies to both FigLink transports. Native
  // Claude keeps this in system context rather than repeating it in user turns.
  if (o.systemPromptPath) {
    args.push("--append-system-prompt-file", o.systemPromptPath);
  }
  // Hosted CLI calls inherit the turn-scoped bridge URL. Do not leave a
  // globally configured FigLink MCP route available around that gate; other
  // MCP integrations keep their normal configuration.
  if (o.transport === "cli" && o.env?.FIGLINK_URL) args.push("--disallowedTools", "mcp__figlink");
  return args;
}

class ClaudeChat extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts || {};
    this.sessionId = this.opts.sessionId || null;
    this.proc = null;
    this.pending = new Map(); // requestId -> original input
    this.closed = false;
    this.started = !!this.sessionId; // a session exists on disk once a turn has run
    // The host journals this canonical channel instead of duplicating UI events.
    this.emitsEvidence = true;
    this.persistentRuntime = true;
    this.subagents = new Map();
    this.subagentBackground = new Set();
    // Both transport choices keep Claude's native Read toolset: MCP config
    // adds FigLink tools; no invocation flag disables local file tools. This
    // declares capability, not approval for a path or a bypass of Read prompts.
    this.contextCapabilities = Object.freeze({ canReadLocalFiles: true });
    this.evidenceIds = new Set();
    this.childEvidenceIds = new Set();
    this.childTextHashes = new Map();
    this.evidenceTextHashes = new Set();
    this.contextUsage = {};
    this.resolvedModel = this.opts.model;
    this.controlRequests = new Map();
    this.contextInitialization = null;
  }

  recordEvidence(event) {
    // Never persist thinking, raw CLI envelopes, stderr or control messages.
    // Credential redaction is applied centrally by the host journal writer.
    if (!event || !EVIDENCE_TYPES.has(event.type)) return;
    let full = event;
    if (event.type === "done" && !event.isError && event.result) {
      // result normally repeats the final assistant snapshot in stream-json.
      // Keep a distinct final body if its snapshot was absent, then retain a
      // body-free completion record instead of archiving the same reply twice.
      if (!this.evidenceTextHashes.has(textDigest(event.result)) && event.result !== "aborted") {
        this.recordEvidence({ type: "text", id: `result:${randomUUID()}`, text: event.result });
      }
      full = { ...event };
      delete full.result;
    }
    const id = full.type === "text" && full.id && !String(full.id).startsWith("msg:") ? full.id
      : (full.type === "tool_use" || full.type === "tool_result") && full.toolUseId ? full.toolUseId : null;
    if (id) {
      const ids = full.agentId ? this.childEvidenceIds : this.evidenceIds;
      const key = `${full.type}:${id}`;
      if (ids.has(key)) return;
      ids.add(key);
    }
    if (full.type === "text") this.textHashes(full.agentId).add(textDigest(full.text));
    this.emit("evidence", full);
  }

  textHashes(agentId) {
    if (!agentId) return this.evidenceTextHashes;
    if (!this.childTextHashes.has(agentId)) this.childTextHashes.set(agentId, new Set());
    return this.childTextHashes.get(agentId);
  }

  get runtimeAlive() { return !!this.proc && !this.closed; }

  emitEvent(event, full = event) {
    if (event?.type === "subagent") {
      const previous = this.subagents.get(event.agentId);
      event = { ...previous, ...event };
      if (previous && ["parentAgentId", "name", "task", "status", "report"].every(key => previous[key] === event[key])) return;
      this.subagents.set(event.agentId, event);
      full = event;
    }
    if (this.messageAgent && event.type !== "subagent") {
      event = { ...event, ...this.messageAgent, ...(event.id ? { id: this.messageAgent.agentId + ":" + event.id } : {}), ...(event.toolUseId ? { toolUseId: this.messageAgent.agentId + ":" + event.toolUseId } : {}) };
      if (full) full = { ...full, ...this.messageAgent, ...(full.id ? { id: this.messageAgent.agentId + ":" + full.id } : {}), ...(full.toolUseId ? { toolUseId: this.messageAgent.agentId + ":" + full.toolUseId } : {}) };
    }
    this.recordEvidence(full);
    this.emit("event", event);
  }

  log(line) {
    if (typeof this.opts.log === "function") {
      try { this.opts.log(line); } catch (e) {}
    }
  }

  // Startup options take effect when the host rotates this native runtime.
  updateOptions(patch) {
    for (const k of ["model", "effort", "permissionMode", "transport", "env", "mcpUrl"]) if (patch && patch[k] !== undefined) this.opts[k] = patch[k];
  }

  buildArgs() {
    return buildClaudeArgs(this.opts, this.sessionId);
  }

  async getContextBudgetCapabilities() {
    if (this.closed) throw new Error("chat closed");
    if (this._activeTurn) throw new Error("Wait for Claude's active turn before inspecting its handoff budget");
    try {
      if (!this.proc) this.startProcess();
      this.contextInitialization ||= this.requestControl({ subtype: "initialize", hooks: null }, 20000);
      await this.contextInitialization;
      const usage = await this.requestControl({ subtype: "get_context_usage" });
      // Keep scalar accounting only: categories, memory file names and tool
      // descriptions from native context inspection never enter our journal.
      const window = positive(usage.maxTokens) || positive(usage.rawMaxTokens);
      if (window && Number.isSafeInteger(usage.totalTokens) && usage.totalTokens >= 0) {
        this.contextUsage = { ...this.contextUsage, contextWindowTokens: window,
          existingInputTokens: usage.totalTokens, includesNativeOverhead: true, source: "claude-native-context-usage" };
        if (typeof usage.model === "string") this.resolvedModel = usage.model;
      }
    } catch { /* Unsupported native control remains explicitly unverified. */ }
    return claudeCapabilities({ model: this.resolvedModel || this.opts.model, runtime: this.contextUsage, sessionExists: this.started || !!this.sessionId });
  }

  requestControl(request, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const requestId = "context-" + randomUUID();
      const timer = setTimeout(() => {
        this.controlRequests.delete(requestId);
        reject(new Error("Claude context inspection timed out"));
      }, this.opts.contextControlTimeoutMs || timeoutMs);
      this.controlRequests.set(requestId, { resolve, reject, timer });
      if (!this.writeLine({ type: "control_request", request_id: requestId, request })) {
        clearTimeout(timer); this.controlRequests.delete(requestId);
        reject(new Error("Claude context inspection control channel is unavailable"));
      }
    });
  }

  handleControlResponse(message) {
    if (message.type !== "control_response") return false;
    const response = message.response || {};
    const pending = this.controlRequests.get(response.request_id);
    // A late timed-out context response can still contain private breakdowns.
    // Consume it without logging or turning it into a conversation event.
    if (!pending) return typeof response.request_id === "string" && response.request_id.startsWith("context-");
    clearTimeout(pending.timer); this.controlRequests.delete(response.request_id);
    if (response.subtype === "success") pending.resolve(response.response || {});
    else pending.reject(new Error("Claude context inspection is unsupported or unavailable"));
    return true;
  }

  rejectControlRequests() {
    for (const pending of this.controlRequests.values()) {
      clearTimeout(pending.timer); pending.reject(new Error("Claude context inspection control channel closed"));
    }
    this.controlRequests.clear();
    this.contextInitialization = null;
  }

  async measureContextRequest({ text, attachments, context } = {}) {
    const images = (attachments || []).filter(item => item?.kind === "image" && (item.path || item.data));
    const blocks = this.buildBlocks(text, (attachments || []).filter(item => item?.kind !== "image"), context);
    let prompt = blocks.map(block => block.text || "").join("\n");
    // The CLI loads this outside the user envelope; include it in visible token
    // accounting while retaining native authentication and system ownership.
    if (this.opts.systemPromptPath) prompt += "\n" + await fs.promises.readFile(this.opts.systemPromptPath, "utf8");
    let imageBytes = 0;
    for (const image of images) {
      imageBytes += image.data ? image.data.length : 4 * Math.ceil((await fs.promises.stat(image.path)).size / 3);
      imageBytes += 256; // base64 image envelope; image tokens remain unknown
    }
    const envelope = { type: "user", message: { role: "user", content: blocks } };
    return measureVisibleRequest(prompt, { requestBytes: Buffer.byteLength(JSON.stringify(envelope) + "\n") + imageBytes, images: images.length });
  }

  buildBlocks(text, attachments, context) {
    const blocks = [];
    const nodes = [];
    const files = [];
    for (const a of attachments || []) {
      if (!a) continue;
      if (a.kind === "image" && (a.data || a.path)) {
        const data = a.data || fs.readFileSync(a.path).toString("base64");
        blocks.push({ type: "image", source: { type: "base64", media_type: a.mime || "image/png", data } });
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
    blocks.push({ type: "text", text: body });
    return blocks;
  }

  send({ text, attachments, context } = {}) {
    if (this.closed) return Promise.reject(new Error("chat closed"));
    if (this._activeTurn) return Promise.reject(new Error("Claude is already running a turn"));
    let blocks;
    try { blocks = this.buildBlocks(text, attachments, context); }
    catch (error) {
      const message = `Could not read an attached image: ${error.message}`;
      this.emitEvent({ type: "error", message });
      this.emitEvent({ type: "done", sessionId: this.sessionId || "", isError: true, result: message });
      return Promise.resolve();
    }
    this.evidenceIds.clear();
    this.evidenceTextHashes.clear();
    return new Promise((resolve) => {
      const turn = { resolve, result: null, interruption: null };
      this._activeTurn = turn;
      if (!this.proc) this.startProcess();
      if (this._activeTurn === turn && !this.writeLine({ type: "user", message: { role: "user", content: blocks } })) {
        this.emitEvent({ type: "error", message: "Could not send the message to Claude. Its outcome is unknown." });
        this.finishTurn(turn);
      }
    });
  }

  finishTurn(turn, processClosed = false) {
    if (!turn || this._activeTurn !== turn) return;
    const interruption = turn.interruption;
    if (interruption && !interruption.settled) {
      const result = turn.result;
      const failed = result && (result.api_error_status != null ||
        (result.subtype && !["success", "error_during_execution"].includes(result.subtype)) ||
        (result.is_error && result.subtype !== "error_during_execution"));
      if (failed) this.failInterrupt(turn, "Claude's interrupted turn failed: " +
        ((Array.isArray(result.errors) ? result.errors.join("; ") : result.result) || result.subtype || "provider error"));
      else if (result && (!result.is_error || interruption.acknowledged)) {
        interruption.settled = true;
        clearTimeout(interruption.timer);
        interruption.accept();
      } else if (processClosed) this.failInterrupt(turn, "Claude exited before confirming the interrupted turn. Its outcome is unknown.");
      else return;
    }
    this._activeTurn = null;
    if (processClosed) this.pending.clear();
    turn.resolve();
  }

  failInterrupt(turn, message) {
    const interruption = turn.interruption;
    if (!interruption || interruption.settled) return;
    interruption.settled = true;
    clearTimeout(interruption.timer);
    const error = new Error(message);
    error.code = "INTERRUPT_UNCONFIRMED";
    this.emitEvent({ type: "error", message });
    interruption.reject(error);
  }

  startProcess() {
    const args = this.buildArgs();
    this.log(`spawn claude ${args.map((a, index) => args[index - 1] === "--mcp-config" ? "[local MCP configuration]" : (a.length > 60 ? a.slice(0, 60) + "..." : a)).join(" ")}`);
    let proc;
    try {
      proc = spawn("claude", args, { cwd: this.opts.folder, env: { ...process.env, ...this.opts.env }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      this.emitEvent({ type: "error", message: `Could not start claude: ${error.message}` });
      this.finishTurn(this._activeTurn, true);
      return;
    }
    this.proc = proc;
    let buf = "", finished = false;
    const finish = (code, error) => {
      if (finished) return;
      finished = true;
      if (this.proc === proc) this.proc = null;
      this.rejectControlRequests();
      this.contextUsage = {};
      const turn = this._activeTurn;
      this.messageAgent = null;
      if (error || (turn && !turn.result)) this.emitEvent({ type: "error", message: error ? `claude failed: ${error.message}` : `claude exited unexpectedly (code ${code})` });
      for (const agent of this.subagents.values()) if (agent.status === "running") {
        this.emitEvent({ type: "subagent", ...agent, status: "unknown", report: "Claude's runtime ended before this subagent reported completion." });
      }
      this.pending.clear();
      this.finishTurn(turn, true);
      this.emit("runtimeClosed", { message: error?.message || `Claude runtime closed (code ${code})` });
    };
    const onLine = (line) => {
      if (!line.trim()) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (this.handleControlResponse(message)) return;
      this.log(trunc(line, 300));
      const turn = this._activeTurn;
      const interruption = turn?.interruption;
      if (message.type === "control_response" && interruption && message.response?.request_id === interruption.requestId) {
        if (message.response.subtype === "error") this.failInterrupt(turn, "Claude rejected interruption: " + String(message.response.error || "Unknown control error"));
        else if (message.response.subtype === "success") interruption.acknowledged = true;
        return;
      }
      const terminal = this.handleMessage(message);
      this.messageAgent = null;
      if (terminal && turn) {
        turn.result = message;
        if (interruption || message.is_error) {
          // Interrupted/failed runtimes retire only after their native result
          // and process close. Successful turns keep stdin and children alive.
          try { proc.stdin.end(); } catch {}
        } else this.finishTurn(turn);
      }
    };
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (data) => {
      buf += data;
      if (buf.length > 32 * 1024 * 1024) {
        finish(-1, new Error("Claude output exceeded the supported message size. Its outcome is unknown."));
        try { proc.kill(); } catch {}
        return;
      }
      let index;
      while ((index = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, index); buf = buf.slice(index + 1); onLine(line);
      }
    });
    proc.stdout.on("end", () => { if (buf) { onLine(buf); buf = ""; } });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (data) => { for (const line of String(data).split("\n")) if (line.trim()) this.log("[stderr] " + trunc(line, 300)); });
    proc.stdin.on("error", (error) => {
      finish(-1, error);
      try { proc.kill(); } catch {}
    });
    proc.on("error", (error) => finish(-1, error));
    proc.on("close", (code) => finish(code));
  }

  // returns true when the turn is over
  handleMessage(m) {
    this.subagentTools ||= new Map();
    this.subagentParents ||= new Map();
    const parentTool = m.parent_tool_use_id;
    const agentId = (m.agent_id && this.subagentTools.get(m.agent_id)) || (parentTool && this.subagentTools.get(parentTool)) || m.agent_id || (parentTool ? "tool:" + parentTool : null);
    const parentAgentId = (m.parent_agent_id && (this.subagentTools.get(m.parent_agent_id) || m.parent_agent_id)) || this.subagentParents.get(agentId);
    this.messageAgent = agentId ? { agentId, ...(parentAgentId ? { parentAgentId } : {}) } : null;
    if (agentId && parentTool) this.subagentTools.set(parentTool, agentId);
    if (m.type === "system" && ["task_started", "task_progress", "task_notification"].includes(m.subtype) && m.task_id) {
      const id = (m.tool_use_id && this.subagentTools.get(m.tool_use_id)) || this.subagentTools.get(m.agent_id || m.task_id) || m.agent_id || m.task_id;
      for (const alias of [m.agent_id, m.task_id, m.tool_use_id]) if (alias) this.subagentTools.set(alias, id);
      this.messageAgent = null;
      const parentAgentId = (m.parent_agent_id && (this.subagentTools.get(m.parent_agent_id) || m.parent_agent_id)) || this.subagentParents.get(id);
      if (parentAgentId) this.subagentParents.set(id, parentAgentId);
      const status = ["failed", "error"].includes(m.status) ? "failed"
        : m.status === "completed" ? "completed"
        : ["stopped", "cancelled", "canceled"].includes(m.status) ? "unknown" : "running";
      this.emitEvent({ type: "subagent", agentId: id, ...(parentAgentId ? { parentAgentId } : {}),
        ...(!this.subagents.get(id)?.name ? { name: m.agent_type || m.description || "Subagent" } : {}),
        ...(m.description ? { task: m.description } : {}), status, ...(typeof m.summary === "string" && isPublicMessage(m) ? { report: m.summary } : {}) });
      return false;
    }
    if (agentId && m.type === "result") {
      this.emitEvent({ type: "subagent", agentId, status: m.is_error ? "failed" : "completed", ...(typeof m.result === "string" && isPublicMessage(m) && isPublicMessage(m.message || {}) ? { report: m.result } : {}) });
      return false;
    }
    if (agentId && m.type === "system") return false;
    switch (m.type) {
      case "system":
        if (m.subtype === "init") {
          if (typeof m.model === "string") this.resolvedModel = m.model;
          if (m.session_id) {
            this.sessionId = m.session_id;
            this.started = true;
            this.emit("session", { sessionId: m.session_id, title: sessionTitle(this.opts.folder, m.session_id) });
          }
          this.emitEvent({ type: "init", sessionId: m.session_id || this.sessionId || "", model: m.model });
        }
        return false;
      case "assistant": {
        if (!agentId && Number.isSafeInteger(m.message?.usage?.input_tokens) && m.message.usage.input_tokens >= 0) {
          const usage = m.message.usage;
          const input = [usage.input_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens]
            .reduce((total, value) => total + (positive(value) || 0), 0);
          this.contextUsage.existingInputTokens = input + (positive(usage.output_tokens) || 0);
        }
        const content = (m.message && m.message.content) || [];
        const mid = (m.message && m.message.id) || "msg";
        const publicText = isPublicMessage(m) && isPublicMessage(m.message || {});
        const texts = publicText ? content.filter((block) => block && block.type === "text" && typeof block.text === "string").map((block) => block.text) : [];
        if (texts.length) {
          this.textHashes(agentId).add(textDigest(texts.join("\n")));
          this.textHashes(agentId).add(textDigest(texts.join("")));
        }
        content.forEach((b, i) => {
          if (!b) return;
          if (b.type === "text" && b.text && (!agentId || publicText)) {
            const event = { type: "text", id: `${mid}:${i}`, text: b.text };
            this.emitEvent(event, publicText ? event : null);
          }
          else if (!agentId && b.type === "thinking" && b.thinking) this.emitEvent({ type: "thinking", text: b.thinking });
          else if (b.type === "tool_use") {
            if (["Agent", "Task"].includes(b.name)) {
              const child = this.subagentTools.get(b.id) || "tool:" + b.id;
              this.subagentTools.set(b.id, child);
              if (b.input?.run_in_background) this.subagentBackground.add(child);
              if (agentId) this.subagentParents.set(child, agentId);
              this.emitEvent({ type: "subagent", agentId: child, ...(agentId ? { parentAgentId: agentId } : {}), name: b.input?.name || b.input?.subagent_type || "Subagent", task: b.input?.description || b.input?.prompt, status: "running" });
            }
            this.emitEvent({ type: "tool_use", toolUseId: b.id, name: b.name, input: b.input });
          }
        });
        return false;
      }
      case "user": {
        const content = m.message && m.message.content;
        if (Array.isArray(content)) {
          for (const b of content) {
            if (b && b.type === "tool_result") {
              const full = { type: "tool_result", toolUseId: b.tool_use_id, isError: !!b.is_error, content: resultText(b.content) };
              this.emitEvent({ ...full, content: trunc(full.content, MAX_RESULT) }, full);
              const child = this.subagentTools.get(b.tool_use_id);
              if (child && (b.is_error || !this.subagentBackground.has(child))) {
                this.emitEvent({ type: "subagent", agentId: child, status: b.is_error ? "failed" : "completed", report: full.content });
              }
            }
          }
        }
        return false;
      }
      case "control_request": {
        const r = m.request || {};
        if (r.subtype !== "can_use_tool") return false;
        this.pending.set(m.request_id, r.input || {});
        if (r.tool_name === "AskUserQuestion") {
          const qs = ((r.input && r.input.questions) || []).map((q) => ({
            question: q.question,
            header: q.header,
            options: (q.options || []).map((o) => ({ label: o.label, description: o.description })),
            multiSelect: !!q.multiSelect,
          }));
          this.emit("question", { requestId: m.request_id, questions: qs });
        } else {
          this.emit("permission", { requestId: m.request_id, tool: r.tool_name, input: r.input, description: describeRequest(r) });
        }
        return false;
      }
      case "result": {
        const models = m.modelUsage && typeof m.modelUsage === "object" ? m.modelUsage : {};
        const entries = Object.entries(models);
        const selected = models[this.resolvedModel] || (entries.length === 1 ? entries[0][1] : undefined);
        if (selected && positive(selected.contextWindow)) {
          this.contextUsage.contextWindowTokens = selected.contextWindow;
          this.contextUsage.maxOutputTokens = positive(selected.maxOutputTokens);
        }
        const u = m.usage || {};
        const input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        const ev = { type: "usage", inputTokens: input, outputTokens: u.output_tokens || 0 };
        if (typeof m.total_cost_usd === "number") ev.costUsd = m.total_cost_usd;
        this.emitEvent(ev);
        const sid = m.session_id || this.sessionId || "";
        if (sid && sid !== this.sessionId) this.sessionId = sid;
        this.emitEvent({ type: "done", sessionId: sid, isError: !!m.is_error, result: typeof m.result === "string" ? m.result : undefined });
        if (sid) {
          const title = sessionTitle(this.opts.folder, sid);
          if (title) this.emit("session", { sessionId: sid, title });
        }
        return true;
      }
      default:
        return false;
    }
  }

  writeLine(obj) {
    const p = this.proc;
    if (!p || !p.stdin || p.stdin.destroyed || p.stdin.writableEnded) return false;
    try { p.stdin.write(JSON.stringify(obj) + "\n"); return true; } catch (e) { return false; }
  }

  respondPermission(requestId, { allow, message } = {}) {
    const input = this.pending.get(requestId);
    this.pending.delete(requestId);
    const response = allow
      ? { behavior: "allow", updatedInput: input || {} }
      : { behavior: "deny", message: message || "The user denied this action." };
    this.writeLine({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
  }

  respondQuestion(requestId, answers) {
    const input = this.pending.get(requestId) || {};
    this.pending.delete(requestId);
    this.writeLine({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: requestId,
        response: { behavior: "allow", updatedInput: Object.assign({}, input, { answers: answers || {} }) },
      },
    });
  }

  abort() {
    const turn = this._activeTurn;
    if (!turn || turn.result) return Promise.resolve();
    if (turn.interruption) return turn.interruption.promise;
    const requestId = "figlink-interrupt-" + randomUUID();
    let accept, reject;
    const promise = new Promise((resolve, rejectPromise) => { accept = resolve; reject = rejectPromise; });
    promise.catch(() => {});
    const interruption = { requestId, promise, accept, reject, settled: false, acknowledged: false, timer: null };
    turn.interruption = interruption;
    interruption.timer = setTimeout(() => this.failInterrupt(turn, "Claude did not confirm interruption. Its outcome is unknown; review the active work before continuing."), this.opts.interruptTimeoutMs ?? 15000);
    interruption.timer.unref?.();
    if (!this.writeLine({ type: "control_request", request_id: requestId, request: { subtype: "interrupt" } })) {
      this.failInterrupt(turn, "Could not send Claude's interruption request. Its outcome is unknown.");
    }
    return promise;
  }

  close() {
    this.closed = true;
    this.rejectControlRequests();
    // Explicit host shutdown/archive is the force-close fallback. Ordinary
    // Stop/Steer uses abort() and waits for the native terminal result instead.
    const p = this.proc;
    try { p?.kill(); } catch (e) {}
  }
}

function createChat(opts) {
  return new ClaudeChat(opts);
}

module.exports = { id: "claude", usesExecutionGate: true, detect, listModels, listSessions, readHistory, createChat, _encodeFolder: encodeFolder, _buildArgs: buildClaudeArgs, _buildBlocks: (text, attachments, context) => ClaudeChat.prototype.buildBlocks.call({}, text, attachments, context) };
