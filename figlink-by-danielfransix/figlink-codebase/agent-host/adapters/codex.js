"use strict";
// Codex adapter discovery/history and compatibility helpers. See ../PROTOCOL.md.
// Public createChat uses the native app-server transport in codex-app-server.js;
// steering uses a confirmed turn/interrupt boundary, not process termination.
// Existing permission behavior remains read-only for manual/plan, workspace-write
// for acceptEdits/auto and danger-full-access for bypassPermissions. Native
// approval escalation remains disabled; manual still means read-only here.
// The exec implementation below is retained only through _createExecChat for
// historical fixtures. Production never falls back to it after a native error.
//
// Notes on the CLI (0.171): `exec resume` accepts -m, -c, -i, --json, --dangerously-bypass-...,
// but NOT -C or -s, so cwd comes from the spawn cwd and the sandbox from `-c sandbox_mode=...`
// (used for both new and resumed threads to keep one code path).

const { spawn, execFile } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { formatCommentBlocks } = require("../lib/comment-prompt");
const { withQuotes } = require("../lib/quotes");
const { withFileContext } = require("../lib/file-context");
const history = require("../lib/history");

const MODELS_TTL_MS = 60 * 1000;
const MAX_SESSION_FILES = 300;
const MAX_HEAD_BYTES = 2 * 1024 * 1024; // the first user message sits ~220KB into a rollout file
const RESULT_MAX = 4000;
const LOG_MAX = 300;
const EVIDENCE_TYPES = new Set(["init", "text", "tool_use", "tool_result", "usage", "done", "error"]);
const PUBLIC_MESSAGE_CHANNELS = new Set(["final", "commentary", "final_answer"]);

function isPublicMessage(message) {
  // Older public message records have no channel/phase metadata. Explicit
  // analysis, reasoning and unrecognized channels must never enter history.
  return [message.channel, message.phase].every((value) => value == null || value === "" || PUBLIC_MESSAGE_CHANNELS.has(value));
}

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

// "Reconnecting... 2/5 (stream disconnected ...)": Codex is retrying, not failing.
const TRANSIENT_ERROR_RE = /^Reconnecting\.\.\.\s*\d+\s*\/\s*\d+/i;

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

function killTree(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
    } else {
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    }
  } catch {}
}

function clip(s, n) {
  s = String(s == null ? "" : s);
  return s.length > n ? s.slice(0, n) : s;
}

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

function pickOptions(patch) {
  const out = {};
  for (const k of ["model", "effort", "permissionMode", "transport"]) if (patch && patch[k] !== undefined) out[k] = patch[k];
  return out;
}

function buildExecArgs(opts, threadId, imageFiles) {
  const resume = !!threadId;
  const args = ["exec"];
  if (resume) args.push("resume");
  // -i is variadic on `exec`, so it must be followed by another flag (--json always is).
  for (const f of imageFiles || []) args.push("-i", f);
  args.push("--json", "--skip-git-repo-check");
  if (!resume) args.push("-C", opts.folder);
  if (opts.model) args.push("-m", opts.model);
  if (opts.effort) args.push("-c", `model_reasoning_effort="${opts.effort}"`);
  switch (opts.permissionMode) {
    case "bypassPermissions":
      args.push("--dangerously-bypass-approvals-and-sandbox");
      break;
    case "acceptEdits":
    case "auto":
      args.push("-c", 'sandbox_mode="workspace-write"');
      break;
    default: // "manual" and "plan": exec cannot ask, so read-only is the closest safe equivalent
      args.push("-c", 'sandbox_mode="read-only"');
  }
  if (opts.transport === "mcp" && opts.mcpUrl) {
    args.push("-c", `mcp_servers.figlink.url=${JSON.stringify(String(opts.mcpUrl))}`);
  }
  if (resume) args.push(threadId);
  args.push("-"); // prompt from stdin
  return args;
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

function createChat(opts) {
  const chat = new EventEmitter();
  const log = typeof opts.log === "function" ? opts.log : () => {};
  let threadId = opts.sessionId || null;
  // A resumed native session may predate the current FigLink guidance. Deliver
  // it once per adapter attachment without replacing the provider's thread.
  let primed = false;
  let child = null;
  let aborted = false;
  let closed = false;
  let turnCli = false; // the running turn got the system prompt (cli transport)
  chat.emitsEvidence = true;
  // exec retains its native local command/file toolset for CLI and MCP
  // transports. Read-only/workspace-write sandbox modes allow reads; this is
  // not a grant overriding a CLI configuration, filesystem ACL or sandbox path.
  chat.contextCapabilities = Object.freeze({ canReadLocalFiles: true });
  const evidenceIds = new Set();

  const emitEvent = (event, full = event) => {
    // Only normalized, public event fields reach durable evidence. Raw JSON
    // envelopes, stderr and reasoning remain excluded. The host redacts secrets.
    if (full && EVIDENCE_TYPES.has(full.type)) {
      const id = full.type === "text" ? full.id
        : full.type === "tool_use" || full.type === "tool_result" ? full.toolUseId : null;
      const key = id ? `${full.type}:${id}` : null;
      if (!key || !evidenceIds.has(key)) {
        if (key) evidenceIds.add(key);
        chat.emit("evidence", full);
      }
    }
    chat.emit("event", event);
  };

  function buildArgs(imageFiles) {
    return buildExecArgs(opts, threadId, imageFiles);
  }

  async function buildPrompt(text, attachments, context) {
    let prompt = composePrompt(text, attachments, context);
    if (!primed && opts.systemPromptPath) {
      try {
        const sys = await fsp.readFile(opts.systemPromptPath, "utf8");
        prompt = `<figlink_instructions>\n${sys.trim()}\n</figlink_instructions>\n\n` + prompt;
      } catch (e) {
        log(`[codex] could not read systemPromptPath: ${e.message}`);
        throw new Error("Could not load FigLink instructions; restore the system prompt before sending a turn.", { cause: e });
      }
    }
    return prompt;
  }

  async function writeImages(attachments) {
    const imgs = (attachments || []).filter((a) => a && a.kind === "image" && (a.path || a.data));
    if (!imgs.length) return { files: [], dir: null };
    let dir = null;
    const files = [];
    for (let i = 0; i < imgs.length; i++) {
      // Durable host artifacts are already valid CLI image inputs. Reuse them
      // without copying or including them in temporary-file cleanup.
      if (imgs[i].path) { files.push(imgs[i].path); continue; }
      if (!dir) dir = await fsp.mkdtemp(path.join(os.tmpdir(), "figlink-codex-"));
      const f = path.join(dir, `image-${i}.png`);
      await fsp.writeFile(f, Buffer.from(imgs[i].data, "base64"));
      files.push(f);
    }
    return { files, dir };
  }

  chat.send = async function send({ text, attachments, context } = {}) {
    if (closed) throw new Error("chat closed");
    evidenceIds.clear();
    aborted = false;
    const { files, dir } = await writeImages(attachments);
    turnCli = opts.transport === "cli";
    const prompt = await buildPrompt(text, attachments, context);
    // Stop/Steer can arrive while image or prompt preparation is awaiting I/O,
    // before there is a child for abort() to kill. Never start that cancelled
    // operation afterwards; the next send gets its own cancellation state.
    if (aborted || closed) {
      if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      emitEvent({ type: "done", sessionId: threadId || "", isError: false, result: "aborted" });
      return;
    }
    const firstTitle = cleanTitle(text);
    const args = buildArgs(files);
    log(`[codex] spawn: codex ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);

    await new Promise((resolve) => {
      let doneSent = false;
      let sawTurnEnd = false;
      const started = new Set();
      let lastUsage = null;

      const sendDone = (isError, result) => {
        if (doneSent) return;
        doneSent = true;
        emitEvent({ type: "done", sessionId: threadId || "", isError: !!isError, ...(result ? { result } : {}) });
      };

      try {
        child = spawn(resolveBin(), args, {
          cwd: opts.folder,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
          detached: process.platform !== "win32",
        });
      } catch (e) {
        emitEvent({ type: "error", message: `Could not start codex: ${e.message}` });
        sendDone(true, e.message);
        return resolve();
      }
      const proc = child;

      proc.on("error", (e) => {
        emitEvent({ type: "error", message: `Could not run codex: ${e.message}` });
        sendDone(true, e.message);
        resolve();
      });

      proc.stdin.on("error", () => {});
      proc.stdin.end(prompt);

      const toolUse = (id, name, input) => {
        started.add(id);
        emitEvent({ type: "tool_use", toolUseId: id, name, input });
      };
      const toolResult = (id, isError, content) => {
        const full = { type: "tool_result", toolUseId: id, isError: !!isError, content: String(content == null ? "" : content) };
        emitEvent({ ...full, content: clip(full.content, RESULT_MAX) }, full);
      };

      const handleItem = (item, phase) => {
        if (!item || !item.type) return;
        const id = String(item.id || crypto.randomUUID());
        switch (item.type) {
          case "agent_message":
            if (phase === "completed" && item.text && isPublicMessage(item)) emitEvent({ type: "text", id, text: item.text });
            break;
          case "reasoning":
            if (phase === "completed" && item.text) emitEvent({ type: "thinking", text: item.text });
            break;
          case "command_execution":
            if (phase === "started" || (phase === "completed" && !started.has(id))) toolUse(id, "command", { command: item.command });
            if (phase === "completed") {
              const failed = item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0);
              toolResult(id, failed, item.aggregated_output || (failed ? `exit code ${item.exit_code}` : ""));
            }
            break;
          case "mcp_tool_call": {
            if (phase === "started" || (phase === "completed" && !started.has(id))) {
              toolUse(id, `${item.server || "mcp"}.${item.tool || "tool"}`, item.arguments == null ? {} : item.arguments);
            }
            if (phase === "completed") {
              let content = "";
              if (item.error) content = typeof item.error === "string" ? item.error : item.error.message || JSON.stringify(item.error);
              else if (item.result) {
                const parts = item.result.content;
                content = Array.isArray(parts)
                  ? parts.map((c) => (c && typeof c.text === "string" ? c.text : JSON.stringify(c))).join("\n")
                  : JSON.stringify(item.result);
              }
              toolResult(id, item.status === "failed" || !!item.error, content);
            }
            break;
          }
          case "file_change":
            if (phase === "started" || (phase === "completed" && !started.has(id))) toolUse(id, "file_change", { changes: item.changes || [] });
            if (phase === "completed") {
              const summary = (item.changes || []).map((c) => `${c.kind || "change"} ${c.path}`).join("\n");
              toolResult(id, item.status === "failed", summary || item.status || "");
            }
            break;
          case "web_search":
            // Codex starts a search with an empty query and fills it in on completion.
            // Wait for the query rather than recording a search with no query.
            if ((phase === "started" && item.query) || (phase === "completed" && !started.has(id))) toolUse(id, "web_search", { query: item.query || "" });
            if (phase === "completed") toolResult(id, false, item.query || "");
            break;
          case "error":
            if (phase === "completed" && item.message) log(`[codex] item error: ${item.message}`);
            break;
          default:
            break; // todo_list and future item types: logged only
        }
      };

      const handleLine = (line) => {
        if (!line.trim()) return;
        log(clip(line, LOG_MAX));
        let ev;
        try { ev = JSON.parse(line); } catch { return; }
        switch (ev.type) {
          case "thread.started":
            if (ev.thread_id) {
              const isNew = threadId !== ev.thread_id;
              threadId = ev.thread_id;
              emitEvent({ type: "init", sessionId: threadId, ...(opts.model ? { model: opts.model } : {}) });
              if (isNew) chat.emit("session", { sessionId: threadId, title: firstTitle || undefined });
            }
            break;
          case "item.started":
            handleItem(ev.item, "started");
            break;
          case "item.updated":
            break;
          case "item.completed":
            handleItem(ev.item, "completed");
            break;
          case "turn.completed": {
            sawTurnEnd = true;
            primed = true;
            const u = ev.usage || {};
            lastUsage = { inputTokens: u.input_tokens || 0, outputTokens: u.output_tokens || 0 };
            emitEvent({ type: "usage", ...lastUsage });
            sendDone(false);
            break;
          }
          case "turn.failed": {
            sawTurnEnd = true;
            const msg = (ev.error && ev.error.message) || "Codex turn failed";
            emitEvent({ type: "error", message: msg });
            sendDone(true, msg);
            break;
          }
          case "error":
            if (ev.message) {
              const message = String(ev.message);
              // Codex retries a dropped stream by itself and says so with a plain
              // error event. A real failure still ends with turn.failed or a
              // process exit, which report the error and a failed done event.
              emitEvent({ type: "error", message, ...(TRANSIENT_ERROR_RE.test(message) ? { transient: true } : {}) });
            }
            break;
          default:
            break;
        }
      };

      let outBuf = "";
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk) => {
        outBuf += chunk;
        let nl;
        while ((nl = outBuf.indexOf("\n")) >= 0) {
          const line = outBuf.slice(0, nl).replace(/\r$/, "");
          outBuf = outBuf.slice(nl + 1);
          handleLine(line);
        }
      });

      // stderr carries noise (e.g. failures of the user's other MCP servers): host log only, never chat.
      let errBuf = "";
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (chunk) => {
        errBuf += chunk;
        let nl;
        while ((nl = errBuf.indexOf("\n")) >= 0) {
          const line = errBuf.slice(0, nl).replace(/\r$/, "");
          errBuf = errBuf.slice(nl + 1);
          if (line.trim()) log(`[codex stderr] ${clip(line, LOG_MAX)}`);
        }
      });

      proc.on("close", (code) => {
        if (outBuf.trim()) handleLine(outBuf.replace(/\r$/, ""));
        if (errBuf.trim()) log(`[codex stderr] ${clip(errBuf.trim(), LOG_MAX)}`);
        if (!sawTurnEnd) {
          if (aborted) {
            sendDone(false, "aborted");
          } else {
            const msg = `Codex exited with code ${code} before finishing the turn`;
            emitEvent({ type: "error", message: msg });
            sendDone(true, msg);
          }
        }
        child = null;
        resolve();
      });
    });

    if (dir) fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  };

  chat.abort = function abort() {
    aborted = true;
    killTree(child);
  };

  chat.close = function close() {
    closed = true;
    aborted = true;
    killTree(child);
    chat.removeAllListeners();
  };

  // Takes effect from the next turn: args are built at the start of each send().
  chat.updateOptions = function updateOptions(patch) {
    Object.assign(opts, pickOptions(patch));
  };

  // Codex exec cannot ask for approval, so these are accepted and ignored.
  chat.respondPermission = function respondPermission() {};
  chat.respondQuestion = function respondQuestion() {};

  return chat;
}

module.exports = {
  id: "codex", usesExecutionGate: true, detect, listModels, listSessions, readHistory,
  createChat: (options) => require("./codex-app-server").createChat(options, { spawn, resolveBin, composePrompt, cleanTitle }),
  // Historical exec fixtures remain explicit; production never falls back to
  // process-kill steering when native app-server negotiation fails.
  _createExecChat: createChat,
  _describeAttachments: describeAttachments, _composePrompt: composePrompt, _buildExecArgs: buildExecArgs,
};
