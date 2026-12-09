"use strict";
// Claude Code adapter: drives the `claude` CLI in --print stream-json mode, one process per message.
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
const EVIDENCE_TYPES = new Set(["init", "text", "tool_use", "tool_result", "usage", "done", "error"]);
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
    "--permission-prompt-tool", "stdio",
    "--permission-mode", o.permissionMode || "manual",
  ];
  if (o.model) args.push("--model", o.model);
  if (o.effort) args.push("--effort", o.effort);
  if (sessionId) args.push("--resume", sessionId);
  if (o.transport === "mcp" && o.mcpUrl) {
    args.push("--mcp-config", JSON.stringify({ mcpServers: { figlink: { type: "http", url: o.mcpUrl } } }));
  } else if (o.transport === "cli" && o.systemPromptPath) {
    args.push("--append-system-prompt-file", o.systemPromptPath);
  }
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
    // Both transport choices keep Claude's native Read toolset: MCP config
    // adds FigLink tools; no invocation flag disables local file tools. This
    // declares capability, not approval for a path or a bypass of Read prompts.
    this.contextCapabilities = Object.freeze({ canReadLocalFiles: true });
    this.evidenceIds = new Set();
    this.evidenceTextHashes = new Set();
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
      const key = `${full.type}:${id}`;
      if (this.evidenceIds.has(key)) return;
      this.evidenceIds.add(key);
    }
    if (full.type === "text") this.evidenceTextHashes.add(textDigest(full.text));
    this.emit("evidence", full);
  }

  emitEvent(event, full = event) {
    this.recordEvidence(full);
    this.emit("event", event);
  }

  log(line) {
    if (typeof this.opts.log === "function") {
      try { this.opts.log(line); } catch (e) {}
    }
  }

  // Takes effect from the next turn: args are built at the start of each send().
  updateOptions(patch) {
    for (const k of ["model", "effort", "permissionMode", "transport"]) if (patch && patch[k] !== undefined) this.opts[k] = patch[k];
  }

  buildArgs() {
    return buildClaudeArgs(this.opts, this.sessionId);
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
    this.evidenceIds.clear();
    this.evidenceTextHashes.clear();
    let blocks;
    try { blocks = this.buildBlocks(text, attachments, context); }
    catch (e) {
      this.emitEvent({ type: "error", message: `Could not read an attached image: ${e.message}` });
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const args = this.buildArgs();
      this.log(`spawn claude ${args.map((a) => (a.length > 60 ? a.slice(0, 60) + "..." : a)).join(" ")}`);
      let proc;
      try {
        proc = spawn("claude", args, { cwd: this.opts.folder, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      } catch (e) {
        this.emitEvent({ type: "error", message: `Could not start claude: ${e.message}` });
        return resolve();
      }
      this.proc = proc;
      this.pending.clear();
      let sawResult = false;
      let aborted = false;
      let buf = "";
      let finished = false;
      this._aborted = () => { aborted = true; };

      const finish = (code) => {
        if (finished) return;
        finished = true;
        if (this.proc === proc) this.proc = null;
        this.pending.clear();
        if (!sawResult) {
          if (aborted) {
            this.emitEvent({ type: "done", sessionId: this.sessionId || "", isError: true, result: "aborted" });
          } else {
            this.emitEvent({ type: "error", message: `claude exited unexpectedly (code ${code})` });
          }
        }
        resolve();
      };

      const endStdin = () => { try { proc.stdin.end(); } catch (e) {} };

      const onLine = (line) => {
        if (!line.trim()) return;
        this.log(trunc(line, 300));
        let m;
        try { m = JSON.parse(line); } catch (e) { return; }
        if (this.handleMessage(m)) { sawResult = true; endStdin(); }
      };

      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          onLine(line);
        }
      });
      proc.stdout.on("end", () => { if (buf) { onLine(buf); buf = ""; } });
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (d) => { for (const l of String(d).split("\n")) if (l.trim()) this.log("[stderr] " + trunc(l, 300)); });
      proc.stdin.on("error", () => {});
      proc.on("error", (e) => {
        this.emitEvent({ type: "error", message: `claude failed: ${e.message}` });
        sawResult = true;
        finish(-1);
      });
      proc.on("close", (code) => finish(code));

      const msg = { type: "user", message: { role: "user", content: blocks } };
      try { proc.stdin.write(JSON.stringify(msg) + "\n"); } catch (e) {}
    });
  }

  // returns true when the turn is over
  handleMessage(m) {
    switch (m.type) {
      case "system":
        if (m.subtype === "init") {
          if (m.session_id) {
            this.sessionId = m.session_id;
            this.started = true;
            this.emit("session", { sessionId: m.session_id, title: sessionTitle(this.opts.folder, m.session_id) });
          }
          this.emitEvent({ type: "init", sessionId: m.session_id || this.sessionId || "", model: m.model });
        }
        return false;
      case "assistant": {
        const content = (m.message && m.message.content) || [];
        const mid = (m.message && m.message.id) || "msg";
        const publicText = isPublicMessage(m) && isPublicMessage(m.message || {});
        const texts = publicText ? content.filter((block) => block && block.type === "text" && typeof block.text === "string").map((block) => block.text) : [];
        if (texts.length) {
          this.evidenceTextHashes.add(textDigest(texts.join("\n")));
          this.evidenceTextHashes.add(textDigest(texts.join("")));
        }
        content.forEach((b, i) => {
          if (!b) return;
          if (b.type === "text" && b.text) {
            const event = { type: "text", id: `${mid}:${i}`, text: b.text };
            this.emitEvent(event, publicText ? event : null);
          }
          else if (b.type === "thinking" && b.thinking) this.emitEvent({ type: "thinking", text: b.thinking });
          else if (b.type === "tool_use") this.emitEvent({ type: "tool_use", toolUseId: b.id, name: b.name, input: b.input });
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
    const p = this.proc;
    if (!p) return;
    if (this._aborted) this._aborted();
    try { p.kill(); } catch (e) {}
  }

  close() {
    this.closed = true;
    this.abort();
  }
}

function createChat(opts) {
  return new ClaudeChat(opts);
}

module.exports = { id: "claude", detect, listModels, listSessions, readHistory, createChat, _encodeFolder: encodeFolder, _buildArgs: buildClaudeArgs, _buildBlocks: (text, attachments, context) => ClaudeChat.prototype.buildBlocks.call({}, text, attachments, context) };
