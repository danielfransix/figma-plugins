"use strict";
// Codex adapter discovery/history and compatibility helpers. See ../PROTOCOL.md.
// Public createChat uses the native app-server transport in codex-app-server.js;
// steering uses a confirmed turn/interrupt boundary, not process termination.
// Existing permission behavior remains read-only for manual/plan, workspace-write
// for acceptEdits/auto and danger-full-access for bypassPermissions. Native
// approval escalation remains disabled; manual still means read-only here.

const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { formatCommentBlocks } = require("../lib/comment-prompt");
const { withQuotes } = require("../lib/quotes");
const { withFileContext } = require("../lib/file-context");
const history = require("../lib/history");

const MODELS_TTL_MS = 60 * 1000;
const MAX_SESSION_FILES = 300;
const MAX_HEAD_BYTES = 2 * 1024 * 1024; // the first user message sits ~220KB into a rollout file
const { isPublicMessage } = history;

let cachedBin = null;

function sessionsRoot() {
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "sessions");
}

// Resolve the codex binary. On Windows `codex` is usually codex.exe on PATH, which spawn finds without
// a shell. If only the npm .cmd shim exists, locate the vendored codex.exe next to it instead.
function resolveBin() {
  if (cachedBin) return cachedBin;
  cachedBin = "codex";
  if (process.platform !== "win32") return cachedBin;
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    if (fs.existsSync(path.join(d, "codex.exe"))) return cachedBin;
  }
  for (const d of dirs) {
    if (!fs.existsSync(path.join(d, "codex.cmd"))) continue;
    const scope = path.join(d, "node_modules", "@openai", "codex", "node_modules", "@openai");
    try {
      for (const pkg of fs.readdirSync(scope)) {
        if (!pkg.startsWith("codex-win32")) continue;
        const vendor = path.join(scope, pkg, "vendor");
        for (const triple of fs.readdirSync(vendor)) {
          const exe = path.join(vendor, triple, "bin", "codex.exe");
          if (fs.existsSync(exe)) return (cachedBin = exe);
        }
      }
    } catch {}
  }
  return cachedBin;
}

function runCapture(args, { cwd, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(resolveBin(), args, { cwd, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; return reject(err); }
      resolve(String(stdout));
    });
  });
}

async function detect() {
  try {
    const out = (await runCapture(["--version"], { timeoutMs: 15000 })).trim();
    const m = out.match(/(\d+\.\d+\.\d+[^\s]*)/);
    return { installed: true, version: m ? m[1] : out };
  } catch {
    return { installed: false };
  }
}

let modelsCache = null; // { at, models }
async function listModels() {
  if (modelsCache && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.models;
  const out = await runCapture(["debug", "models"]);
  const start = out.indexOf("{");
  const json = JSON.parse(start > 0 ? out.slice(start) : out);
  const models = (json.models || [])
    .filter((m) => m && m.slug && m.visibility !== "hide")
    .map((m) => {
      const efforts = (m.supported_reasoning_levels || []).map((l) => l.effort).filter(Boolean);
      const model = { id: m.slug, label: m.display_name || m.slug };
      if (efforts.length) model.efforts = efforts;
      return model;
    });
  modelsCache = { at: Date.now(), models };
  return models;
}

// ---------- sessions ----------

function normPath(p) {
  return String(p || "")
    .replace(/^\\\\\?\\/, "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

const INSTR_RE = /<figlink_instructions>[\s\S]*?<\/figlink_instructions>\s*/;

function cleanTitle(text) {
  return String(text || "").replace(INSTR_RE, "").replace(/\s+/g, " ").trim().slice(0, 80);
}

// Reads a rollout file line by line (only as far as needed). onLine(obj) returns true to stop.
async function scanHead(file, onLine, maxBytes) {
  const fh = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    let pending = "";
    let total = 0;
    const decoder = new (require("node:string_decoder").StringDecoder)("utf8");
    while (total < maxBytes) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, total);
      if (!bytesRead) break;
      total += bytesRead;
      pending += decoder.write(buf.subarray(0, bytesRead));
      let nl;
      while ((nl = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, nl);
        pending = pending.slice(nl + 1);
        if (!line.trim()) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        if (onLine(obj)) return;
      }
    }
  } finally {
    await fh.close();
  }
}

async function readDirsDesc(dir) {
  try {
    return (await fsp.readdir(dir)).sort().reverse();
  } catch {
    return [];
  }
}

async function listRolloutFiles(cap) {
  const root = sessionsRoot();
  const files = [];
  for (const y of await readDirsDesc(root)) {
    for (const mo of await readDirsDesc(path.join(root, y))) {
      for (const d of await readDirsDesc(path.join(root, y, mo))) {
        const dayDir = path.join(root, y, mo, d);
        for (const f of await readDirsDesc(dayDir)) {
          if (!/^rollout-.*\.jsonl$/.test(f)) continue;
          files.push(path.join(dayDir, f));
          if (files.length >= cap) return files;
        }
      }
    }
  }
  return files;
}

async function listSessions(folder) {
  const want = normPath(folder);
  const files = await listRolloutFiles(MAX_SESSION_FILES);
  const out = [];
  for (const file of files) {
    try {
      let cwd = null;
      let id = null;
      let title = "";
      let wrongCwd = false;
      await scanHead(file, (o) => {
        if (o.type === "session_meta") {
          const p = o.payload || {};
          cwd = p.cwd;
          id = p.id || p.session_id || null;
          if (normPath(cwd) !== want) { wrongCwd = true; return true; }
          return false;
        }
        if (cwd === null) return true; // no meta first: not a session file we understand
        if (o.type === "event_msg" && o.payload && o.payload.type === "item_completed" && o.payload.item && o.payload.item.type === "UserMessage") {
          const parts = o.payload.item.content || [];
          const text = parts.map((c) => (c && c.text) || "").join(" ");
          title = cleanTitle(text);
          return !!title;
        }
        // Native rollout formats vary across CLI versions. The conversation ID
        // still comes from session_meta; only the display title is read here.
        if (o.type === "event_msg" && o.payload && o.payload.type === "user_message") {
          title = cleanTitle(o.payload.message);
          return !!title;
        }
        if (o.type === "response_item" && o.payload && o.payload.type === "message" && o.payload.role === "user") {
          const content = o.payload.content;
          const text = typeof content === "string" ? content
            : Array.isArray(content) ? content.map((c) => (c && c.text) || "").join(" ") : "";
          title = cleanTitle(text);
          return !!title;
        }
        return false;
      }, MAX_HEAD_BYTES);
      if (wrongCwd || cwd === null) continue;
      if (!id) {
        const m = path.basename(file).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
        if (!m) continue;
        id = m[1];
      }
      const st = await fsp.stat(file);
      out.push({ id, title: title || "Untitled", updatedAt: Math.round(st.mtimeMs) });
    } catch {}
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

async function findRolloutFile(sessionId) {
  const root = sessionsRoot();
  const suffix = "-" + sessionId + ".jsonl";
  for (const y of await readDirsDesc(root)) {
    for (const mo of await readDirsDesc(path.join(root, y))) {
      for (const d of await readDirsDesc(path.join(root, y, mo))) {
        const dayDir = path.join(root, y, mo, d);
        for (const f of await readDirsDesc(dayDir)) {
          if (/^rollout-.*\.jsonl$/.test(f) && f.endsWith(suffix)) return path.join(dayDir, f);
        }
      }
    }
  }
  return null;
}

function codexParts(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((c) => c && typeof c.text === "string").map((c) => c.text).join("\n");
}

function codexOutput(o) {
  if (typeof o === "string") {
    // function_call_output is often JSON like {"output": "...", "metadata": {...}}
    if (o.startsWith("{")) { try { const j = JSON.parse(o); if (j && typeof j.output === "string") return j.output; } catch {} }
    return o;
  }
  if (o && typeof o.output === "string") return o.output;
  if (o && typeof o.content === "string") return o.content;
  return o == null ? "" : JSON.stringify(o);
}

function capInputValue(input) {
  try {
    const j = JSON.stringify(input);
    if (j && j.length > history.MAX_TEXT) return history.capText(j);
  } catch {}
  return input;
}

// Replays a rollout file as HistoryItems (see PROTOCOL.md, chat.history).
// User text comes from event_msg/user_message (clean); the response_item user message is only a
// fallback for files without those events, since it also carries environment/instruction context.
async function readHistory(folder, sessionId) {
  if (!history.validSessionId(sessionId)) throw new Error("Invalid session id");
  const file = await findRolloutFile(sessionId);
  if (!file) throw new Error("Session not found");
  const { records, truncated } = await history.readJsonl(file);
  const hasUserEvents = records.some((r) => r && r.type === "event_msg" && r.payload && r.payload.type === "user_message");
  const items = [];
  const tools = new Map();
  const addUser = (raw) => {
    const text = String(raw || "").replace(INSTR_RE, "").trim();
    if (text && !text.startsWith("<")) items.push({ kind: "user", text: history.capText(text) });
  };
  for (const rec of records) {
    const p = rec && rec.payload;
    if (!p) continue;
    if (rec.type === "event_msg") {
      if (p.type === "user_message") addUser(p.message);
    } else if (rec.type === "response_item") {
      if (p.type === "message") {
        if (p.role === "user" && !hasUserEvents) addUser(codexParts(p.content));
        else if (p.role === "assistant" && isPublicMessage(p)) {
          const content = Array.isArray(p.content) ? p.content.filter((part) => part && (part.type === "output_text" || part.type === "text")) : p.content;
          const text = codexParts(content).trim();
          if (text) items.push({ kind: "assistant", text: history.capText(text) });
        }
      } else if (p.type === "function_call" || p.type === "custom_tool_call") {
        let input = p.type === "function_call" ? p.arguments : p.input;
        if (typeof input === "string") { try { input = JSON.parse(input); } catch {} }
        const item = { kind: "tool", name: String(p.name || "tool"), input: capInputValue(input) };
        items.push(item);
        if (p.call_id) tools.set(p.call_id, item);
      } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
        const t = tools.get(p.call_id);
        if (t) t.result = history.capText(codexOutput(p.output));
      }
    }
  }
  return history.finish(items, truncated);
}

// ---------- chat ----------

function describeAttachments(attachments) {
  const nodes = (attachments || []).filter((a) => a && a.kind === "node");
  const files = (attachments || []).filter((a) => a && a.kind === "file" && a.path);
  const parts = [];
  if (nodes.length) {
    const lines = nodes.map((n) => {
      const size = n.width != null && n.height != null ? `, ${Math.round(n.width)}x${Math.round(n.height)}` : "";
      const parent = n.parent ? `, parent: ${n.parent}` : "";
      return `- ${n.name} (id: ${n.id}, type: ${n.type}${size}${parent})`;
    });
    parts.push("Selected layers:\n" + lines.join("\n"));
  }
  if (files.length) parts.push("Attached files (read them with your file tools):\n" + files.map((f) => `- ${f.path}`).join("\n"));
  return parts.join("\n\n");
}

function composePrompt(text, attachments, context) {
  let prompt = String(text || "");
  const nodes = describeAttachments(attachments);
  if (nodes) prompt += "\n\n" + nodes;
  const comments = formatCommentBlocks(attachments);
  if (comments) prompt = comments + "\n\n" + prompt;
  prompt = withQuotes(attachments, prompt);
  return withFileContext(context, prompt);
}

module.exports = {
  id: "codex", usesExecutionGate: true, detect, listModels, listSessions, readHistory,
  createChat: (options) => require("./codex-app-server").createChat(options, { spawn, resolveBin, composePrompt, cleanTitle }),
  _describeAttachments: describeAttachments, _composePrompt: composePrompt,
};
