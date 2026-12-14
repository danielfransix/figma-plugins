"use strict";

// Native app-server transport. FigLink's execution gate is closed before abort()
// is called for Steer; the provider then confirms the old turn ended before the
// host starts a new turn with the new instruction. An RPC acknowledgement alone
// is never treated as turn completion.
const { spawn: defaultSpawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { codexCapabilities, measureVisibleRequest, positive } = require("../lib/context-capabilities");

const RESULT_MAX = 4000;
const RPC_TIMEOUT = 20000;
const INTERRUPT_TIMEOUT = 15000;
const MAX_LINE = 32 * 1024 * 1024;
const clip = (value) => String(value == null ? "" : value).slice(0, RESULT_MAX);
const publicMessage = (item) => [item.phase, item.channel].every((v) => v == null || v === "" || ["final", "commentary", "final_answer"].includes(v));
const resultText = (value) => typeof value === "string" ? value : Array.isArray(value?.content)
  ? value.content.map((part) => typeof part?.text === "string" ? part.text : JSON.stringify(part)).join("\n")
  : value == null ? "" : JSON.stringify(value);
const fallbackTitle = (text) => String(text || "").replace(/<figlink_instructions>[\s\S]*?<\/figlink_instructions>\s*/, "").replace(/\s+/g, " ").trim().slice(0, 80);

function sandbox(mode) {
  if (mode === "bypassPermissions") return "danger-full-access";
  if (["acceptEdits", "auto"].includes(mode)) return "workspace-write";
  return "read-only";
}

function createChat(options = {}, dependencies = {}) {
  const opts = { ...options };
  const spawn = dependencies.spawn || defaultSpawn;
  const chat = new EventEmitter();
  chat.emitsEvidence = true;
  chat.persistentRuntime = true;
  chat.contextCapabilities = Object.freeze({ canReadLocalFiles: true });
  let proc = null;
  let ready = null;
  let threadReady = null;
  let threadId = opts.sessionId || null;
  // Capability discovery can initialize a thread before its first user turn.
  // Keep the explicit FigLink instruction prefix tied to delivery, not ID creation.
  let firstPromptPending = !opts.sessionId;
  // Reattached sessions also receive the current installation's guidance once.
  // Keep this separate from native-session existence used for budget discovery.
  let instructionsPending = true;
  let effectiveConfig = {};
  let resolvedModel = opts.model;
  const contextUsage = {};
  const usageWaiters = new Set();
  let usageProbed = false;
  let turn = null;
  let closed = false;
  let runtimeFailure = null;
  Object.defineProperty(chat, "runtimeAlive", { get: () => !!proc && !closed && !runtimeFailure });
  let sequence = 0;
  const pending = new Map();
  const children = new Map();
  const childAliases = new Map();
  const scope = current => current.agentId ? { agentId: current.agentId, ...(current.parentAgentId ? { parentAgentId: current.parentAgentId } : {}) } : {};
  const log = typeof opts.log === "function" ? opts.log : () => {};
  const emit = (event, full = event) => { chat.emit("evidence", full); chat.emit("event", event); };
  const agentStatus = value => ["errored", "failed", "error"].includes(value) ? "failed"
    : ["completed", "done"].includes(value) ? "completed"
    : ["running", "pendingInit", "pending", "waiting", "idle"].includes(value) ? "running" : "unknown";
  const findChild = id => children.get(childAliases.get(id) || id);
  function childState(id, parentAgentId, agentPath) {
    if (!parentAgentId && agentPath?.includes("/")) parentAgentId = findChild(agentPath.slice(0, agentPath.lastIndexOf("/")))?.agentId;
    let child = findChild(id) || (agentPath && findChild(agentPath));
    if (!child) {
      child = { agentId: id, parentAgentId, tools: new Set(), results: new Set(), texts: new Set(), agentMessages: new Map(), status: "running" };
      children.set(id, child);
    }
    if (!child.parentAgentId && parentAgentId) child.parentAgentId = parentAgentId;
    childAliases.set(id, child.agentId);
    if (agentPath) childAliases.set(agentPath, child.agentId);
    return child;
  }
  function publishChild(child, patch) {
    Object.assign(child, patch);
    const event = { type: "subagent", ...scope(child), ...(child.name ? { name: child.name } : {}), ...(child.task ? { task: child.task } : {}), status: child.status, ...(child.report ? { report: child.report } : {}) };
    const signature = JSON.stringify(event);
    if (child.lastPublished === signature) return;
    child.lastPublished = signature;
    emit(event);
  }
  function unknownChildren(message) {
    for (const child of children.values()) if (child.status === "running") publishChild(child, { status: "unknown", report: message });
  }

  function write(message) {
    if (!proc || proc.stdin.destroyed || proc.stdin.writableEnded) throw new Error("Codex app-server control channel is closed");
    proc.stdin.write(JSON.stringify(message) + "\n");
  }
  function request(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Codex app-server did not answer ${method}. Its outcome is not confirmed.`));
      }, opts.rpcTimeoutMs || RPC_TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      try { write({ id, method, params }); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  function rejectPending(error) {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
  }
  function settle(current, isError, result) {
    if (turn !== current || current.finished) return;
    current.finished = true;
    current.terminalError = isError ? result || "Codex did not confirm turn completion" : null;
    clearTimeout(current.interruptTimer);
    if (current.started) emit({ type: "done", sessionId: threadId || "", isError, ...(result ? { result } : {}) });
    current.resolve();
  }
  function fail(error) {
    const message = String(error?.message || error);
    if (runtimeFailure) return;
    runtimeFailure = message;
    rejectPending(new Error(message));
    unknownChildren("The Codex runtime ended before this subagent reported completion.");
    chat.emit("runtimeClosed", { message });
    const current = turn;
    if (current && !current.finished) {
      emit({ type: "error", message });
      // Initialization errors also need a failed terminal event for the host.
      current.started = true;
      settle(current, true, message);
    }
    const child = proc; proc = null; ready = null;
    try { child?.stdin.end(); } catch { /* unusable control channel */ }
    try { child?.kill(); } catch { /* cleanup is not completion */ }
  }
  function interrupt(current) {
    if (turn !== current || current.finished || current.interruptSent || !current.id) return;
    current.interruptSent = true;
    current.interruptTimer = setTimeout(() => {
      if (turn !== current || current.finished) return;
      fail(new Error("Codex did not confirm interruption. Review unfinished operations before continuing."));
      try { proc?.kill(); } catch { /* the failure remains unknown */ }
    }, opts.interruptTimeoutMs || INTERRUPT_TIMEOUT);
    request("turn/interrupt", { threadId, turnId: current.id }).catch((error) => {
      if (!current.finished) fail(error);
    });
  }

  function toolUse(current, item, name, input) {
    if (current.tools.has(item.id)) return;
    current.tools.add(item.id);
    emit({ type: "tool_use", toolUseId: item.id, name, input, ...scope(current) });
  }
  function toolResult(current, item, isError, content) {
    if (current.results.has(item.id)) return;
    current.results.add(item.id);
    const full = { type: "tool_result", toolUseId: item.id, isError, content: String(content || ""), ...scope(current) };
    emit({ ...full, content: clip(full.content) }, full);
  }
  function itemEvent(current, item, completed) {
    if (!item?.id) return;
    switch (item.type) {
      case "subAgentActivity": {
        if (typeof item.agentThreadId !== "string" || !item.agentThreadId || typeof item.agentPath !== "string") return;
        if (!findChild(item.agentThreadId) && !findChild(item.agentPath) && item.kind !== "started") return;
        const child = childState(item.agentThreadId, current.agentId, item.agentPath);
        publishChild(child, { name: child.name || item.agentPath.split("/").pop() || "Subagent", status: item.kind === "completed" ? "completed" : item.kind === "interrupted" ? "unknown" : item.kind === "started" ? "running" : child.status, ...(item.kind === "started" ? { report: undefined } : {}) });
        return;
      }
      case "collabAgentToolCall": {
        for (const id of item.receiverThreadIds || []) {
          if (!findChild(id) && !["spawnAgent", "spawn_agent"].includes(item.tool)) continue;
          const child = childState(id, current.agentId);
          const state = item.agentsStates?.[id];
          publishChild(child, { name: state?.agentNickname || child.name || "Subagent", task: item.prompt || child.task, status: state ? agentStatus(state.status) : child.status, ...(state?.message ? { report: state.message } : {}) });
        }
        return;
      }
      case "agentMessage": {
        const previous = current.agentMessages.get(item.id);
        const metadata = { ...previous?.metadata, ...item };
        if (!completed) {
          current.agentMessages.set(item.id, { metadata: { phase: metadata.phase, channel: metadata.channel }, text: "", lastUi: undefined });
          return;
        }
        if (publicMessage(metadata) && typeof item.text === "string" && !current.texts.has(item.id)) {
          current.texts.add(item.id);
          const event = { type: "text", id: item.id, text: item.text, ...scope(current) };
          // Only the authoritative completed message is journaled. Streaming
          // snapshots update the same UI row but never duplicate durable text.
          chat.emit("evidence", event);
          if (previous?.lastUi !== item.text) chat.emit("event", event);
        }
        return;
      }
      case "commandExecution":
        toolUse(current, item, "command", { command: item.command || "", cwd: item.cwd });
        if (completed) toolResult(current, item, ["failed", "declined"].includes(item.status) || typeof item.exitCode === "number" && item.exitCode !== 0, item.aggregatedOutput || "");
        return;
      case "fileChange":
        toolUse(current, item, "file_change", { changes: item.changes || [] });
        if (completed) toolResult(current, item, ["failed", "declined"].includes(item.status), (item.changes || []).map((change) => `${change.kind?.type || change.kind || "change"} ${change.path || ""}`).join("\n"));
        return;
      case "mcpToolCall":
        toolUse(current, item, `${item.server || "mcp"}.${item.tool || "tool"}`, item.arguments ?? {});
        if (completed) toolResult(current, item, item.status === "failed" || !!item.error || item.result?.isError === true, item.error?.message || resultText(item.result));
        return;
      case "webSearch":
        if (item.query || completed) toolUse(current, item, "web_search", { query: item.query || "" });
        if (completed) toolResult(current, item, false, item.query || "");
        return;
      case "dynamicToolCall":
        toolUse(current, item, item.tool || "dynamic_tool", item.arguments ?? {});
        if (completed) toolResult(current, item, item.success === false || item.status === "failed", resultText({ content: item.contentItems }));
        return;
      default:
        // Raw reasoning, private channels, provider envelopes and unknown item
        // structures do not enter the public journal.
        return;
    }
  }

  function handle(message) {
    if (Object.hasOwn(message, "id") && !message.method) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id); clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message || "Codex app-server request failed"));
      else entry.resolve(message.result);
      return;
    }
    if (Object.hasOwn(message, "id") && message.method) {
      // Preserve the previous Codex exec permission contract: manual/plan are
      // read-only, never an implicit permission escalation. Unexpected provider
      // requests are refused instead of hanging or being silently approved.
      const response = message.method === "item/tool/requestUserInput" ? { answers: {} }
        : message.method === "mcpServer/elicitation/request" ? { action: "decline", content: null }
        : message.method === "item/permissions/requestApproval" ? { permissions: {}, scope: "turn" }
        : ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(message.method) ? { decision: "decline" } : null;
      try {
        write(response ? { id: message.id, result: response } : { id: message.id, error: { code: -32601, message: "FigLink does not support this server request" } });
      } catch (error) { fail(error); }
      return;
    }
    const p = message.params || {};
    if (message.method === "thread/started" && p.thread?.parentThreadId) {
      const parent = p.thread.parentThreadId === threadId ? null : findChild(p.thread.parentThreadId);
      if (p.thread.parentThreadId === threadId || parent) {
        const spawnInfo = p.thread.source?.subAgent?.thread_spawn;
        if (typeof p.thread.id === "string") {
          const child = childState(p.thread.id, parent?.agentId, spawnInfo?.agent_path);
          publishChild(child, { name: spawnInfo?.agent_nickname || child.name || spawnInfo?.agent_path?.split("/").pop() || "Subagent", status: "running" });
        }
      }
      return;
    }
    if (p.threadId && threadId && p.threadId !== threadId) {
      const child = findChild(p.threadId);
      if (!child) return; // only descendants proven by the parent's spawn event
      if (message.method === "turn/started") {
        child.tools.clear(); child.results.clear(); child.texts.clear(); child.agentMessages.clear();
        publishChild(child, { status: "running", report: undefined });
      } else if (["item/started", "item/completed"].includes(message.method)) {
        const item = p.item && { ...p.item, id: child.agentId + ":" + (p.turnId ? p.turnId + ":" : "") + p.item.id };
        itemEvent(child, item, message.method === "item/completed");
      } else if (message.method === "turn/completed") {
        publishChild(child, { status: p.turn?.status === "completed" ? "completed" : p.turn?.status === "failed" ? "failed" : "unknown" });
      } else if (message.method === "thread/closed") {
        if (child.status === "running") publishChild(child, { status: "unknown", report: "The provider closed this subagent before its outcome was confirmed." });
      } else if (message.method === "error") {
        const message = p.error?.message || p.message || "The subagent reported an error";
        emit({ type: "error", message, ...scope(child), ...(p.willRetry === true ? { transient: true } : {}) });
      }
      return;
    }
    if (message.method === "thread/closed" && p.threadId === threadId) {
      fail(new Error("Codex closed its native thread before FigLink closed the runtime."));
      return;
    }
    if (message.method === "thread/name/updated") {
      if (threadId && typeof p.threadName === "string" && p.threadName.trim()) chat.emit("session", { sessionId: threadId, title: p.threadName });
      return;
    }
    if (message.method === "thread/tokenUsage/updated") {
      const usage = p.tokenUsage?.last || {};
      if (positive(p.tokenUsage?.modelContextWindow)) contextUsage.contextWindowTokens = p.tokenUsage.modelContextWindow;
      if (Number.isSafeInteger(usage.inputTokens) && usage.inputTokens >= 0) {
        contextUsage.existingInputTokens = usage.inputTokens + (positive(usage.outputTokens) || 0);
      }
      for (const wake of [...usageWaiters]) wake();
    }
    const current = turn;
    // Descendant lifecycle can be delivered on the parent thread after its own
    // response has ended. Keep observing it while the runtime remains alive.
    if (current && p.threadId === threadId && ["item/started", "item/completed"].includes(message.method) && ["subAgentActivity", "collabAgentToolCall"].includes(p.item?.type)) {
      itemEvent(current, p.item, message.method === "item/completed");
      return;
    }
    if (!current || current.finished) return;
    if (p.turnId && current.id && p.turnId !== current.id) return;
    switch (message.method) {
      case "turn/started":
        if (p.turn?.id) { current.id = p.turn.id; if (current.aborted) interrupt(current); }
        break;
      case "item/started": itemEvent(current, p.item, false); break;
      case "item/completed": itemEvent(current, p.item, true); break;
      case "item/agentMessage/delta": {
        const message = current.agentMessages.get(p.itemId);
        // Do not publish a delta before its item metadata is known, nor after
        // completion. Explicit analysis/private channels never reach the UI.
        if (!message || current.texts.has(p.itemId) || !publicMessage(message.metadata) || typeof p.delta !== "string") break;
        message.text += p.delta;
        message.lastUi = message.text;
        chat.emit("event", { type: "text", id: p.itemId, text: message.text });
        break;
      }
      case "thread/tokenUsage/updated": {
        const usage = p.tokenUsage?.last || {};
        emit({ type: "usage", inputTokens: usage.inputTokens || 0, outputTokens: usage.outputTokens || 0 });
        break;
      }
      case "error": {
        const message = p.error?.message || p.message || "Codex reported an error";
        emit({ type: "error", message, ...(p.willRetry === true ? { transient: true } : {}) });
        break;
      }
      case "turn/completed": {
        if (current.id && p.turn?.id && p.turn.id !== current.id) return;
        const status = p.turn?.status;
        if (status === "completed") settle(current, false);
        else if (status === "interrupted") settle(current, false, "aborted");
        else {
          const message = p.turn?.error?.message || `Codex turn ended with status ${status || "unknown"}`;
          emit({ type: "error", message }); settle(current, true, message);
        }
        break;
      }
      default: break;
    }
  }

  async function initialize() {
    if (runtimeFailure) throw new Error(runtimeFailure);
    if (ready) return ready;
    ready = (async () => {
      const args = ["app-server", "--listen", "stdio://"];
      if (opts.transport === "mcp" && !opts.mcpUrl) throw new Error("FigLink MCP transport requires its gated endpoint");
      // The process and its shell tools must inherit the per-turn bridge URL.
      // Config overrides are process-local and never written to user config.
      for (const [name, value] of Object.entries(opts.env || {})) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || typeof value !== "string") throw new Error("Invalid Codex turn environment");
        args.push("-c", `shell_environment_policy.set.${name}=${JSON.stringify(value)}`);
      }
      proc = spawn(dependencies.resolveBin ? dependencies.resolveBin() : "codex", args, {
        cwd: opts.folder, env: { ...process.env, ...(opts.env || {}) }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
      });
      const child = proc;
      child.stdin.on("error", (error) => fail(new Error(`Codex app-server control channel failed: ${error.message}`)));
      child.on("error", (error) => fail(new Error(`Could not start Codex app-server: ${error.message}. Install a Codex CLI version with app-server support.`)));
      let buffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        buffer += chunk;
        if (buffer.length > MAX_LINE && !buffer.includes("\n")) { fail(new Error("Codex app-server returned an oversized protocol record")); return; }
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).replace(/\r$/, ""); buffer = buffer.slice(nl + 1);
          if (!line.trim()) continue;
          let message;
          try { message = JSON.parse(line); } catch { fail(new Error("Codex app-server returned invalid JSON")); continue; }
          handle(message);
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", () => { /* provider diagnostics can contain private paths/configuration */ });
      child.on("close", (code) => {
        if (proc !== child) return;
        proc = null; ready = null; threadReady = null;
        fail(new Error(`Codex app-server exited (${code}) before its control channel was closed by FigLink`));
      });
      await request("initialize", { clientInfo: { name: "figlink", title: "FigLink", version: "1.2.0" } });
      write({ method: "initialized", params: {} });
      // Read effective config without writing it. Codex merges server tables
      // across config layers, so replacing a saved stdio server with a URL can
      // otherwise leave both transports present and fail before initialization.
      // The original standard FigLink server is disabled before the thread is
      // loaded; unrelated configured MCP servers remain untouched.
      const configured = await request("config/read", { includeLayers: false });
      if (!configured?.config || typeof configured.config !== "object" || Array.isArray(configured.config)) throw new Error("Codex app-server did not return a usable configuration; FigLink routing was not established");
      // Keep only the relevant public numeric override, never unrelated config.
      effectiveConfig = { model_context_window: positive(configured.config.model_context_window),
        model_provider: typeof configured.config.model_provider === "string" ? configured.config.model_provider : undefined };
      const servers = configured?.config?.mcp_servers || {};
      const config = {};
      if (Object.hasOwn(servers, "figlink")) {
        config["mcp_servers.figlink.enabled"] = false;
        config["mcp_servers.figlink.required"] = false;
      }
      if (opts.transport === "mcp") {
        let serverName = "figlink";
        if (Object.hasOwn(servers, serverName)) {
          serverName = "figlink_turn";
          for (let n = 2; Object.hasOwn(servers, serverName); n++) serverName = "figlink_turn_" + n;
        }
        config[`mcp_servers.${serverName}`] = { url: String(opts.mcpUrl), enabled: true, required: true };
      }
      const params = { cwd: opts.folder, sandbox: sandbox(opts.permissionMode), approvalPolicy: "never", config, ...(opts.model ? { model: opts.model } : {}) };
      return params;
    })();
    return ready;
  }

  async function connect() {
    if (runtimeFailure) throw new Error(runtimeFailure);
    if (threadReady) return threadReady;
    threadReady = (async () => {
      const params = await initialize();
      const wasResuming = !!threadId;
      const response = await request(wasResuming ? "thread/resume" : "thread/start", { ...params, ...(wasResuming ? { threadId, excludeTurns: true } : {}) });
      if (!response?.thread?.id) throw new Error("Codex app-server did not return a native thread ID");
      threadId = response.thread.id;
      resolvedModel = response.model || opts.model;
      emit({ type: "init", sessionId: threadId, ...(response.model || opts.model ? { model: response.model || opts.model } : {}) });
      const title = response.thread.name || (!wasResuming ? turn?.userTitle : "");
      chat.emit("session", { sessionId: threadId, ...(title ? { title } : {}) });
      log("[codex] native app-server control channel ready");
    })();
    return threadReady;
  }

  chat.send = async function send({ text, attachments, context } = {}) {
    if (closed) throw new Error("chat closed");
    if (runtimeFailure) throw new Error(runtimeFailure);
    if (turn && !turn.finished) throw new Error("Codex already has an active turn");
    let resolve;
    const completed = new Promise((done) => { resolve = done; });
    const current = { resolve, completed, started: false, finished: false, aborted: false, id: null,
      userTitle: dependencies.cleanTitle ? dependencies.cleanTitle(text) : fallbackTitle(text),
      tools: new Set(), results: new Set(), texts: new Set(), agentMessages: new Map() };
    turn = current;
    let temporary = null;
    try {
      let prompt = dependencies.composePrompt ? dependencies.composePrompt(text, attachments, context) : String(text || "");
      // FigLink guidance applies to CLI and MCP alike. Prefix once after attach,
      // preserving the native thread and later user turns unchanged.
      if (instructionsPending && opts.systemPromptPath) {
        const system = await fs.readFile(opts.systemPromptPath, "utf8");
        prompt = `<figlink_instructions>\n${system.trim()}\n</figlink_instructions>\n\n${prompt}`;
      }
      const input = [{ type: "text", text: prompt }];
      for (const attachment of attachments || []) {
        if (attachment?.kind !== "image" || !(attachment.path || attachment.data)) continue;
        if (attachment.path) {
          await fs.access(attachment.path);
          input.push({ type: "localImage", path: attachment.path });
        } else {
          temporary ||= await fs.mkdtemp(path.join(os.tmpdir(), "figlink-codex-app-"));
          const file = path.join(temporary, `image-${input.length}.png`);
          await fs.writeFile(file, Buffer.from(attachment.data, "base64"));
          input.push({ type: "localImage", path: file });
        }
      }
      if (current.aborted || closed) { current.started = true; settle(current, false, "aborted"); return; }
      await connect();
      if (current.aborted || closed) { current.started = true; settle(current, false, "aborted"); return; }
      current.started = true;
      const response = await request("turn/start", { threadId, input, ...(opts.effort ? { effort: opts.effort } : {}) });
      if (!response?.turn?.id && !current.id) throw new Error("Codex app-server did not return a native turn ID");
      firstPromptPending = false;
      instructionsPending = false;
      current.id ||= response.turn.id;
      if (current.aborted) interrupt(current);
      await completed;
    } catch (error) { fail(error); }
    finally {
      if (temporary) await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
    }
  };
  chat.abort = () => {
    const current = turn;
    if (!current) return Promise.resolve();
    if (!current.finished) { current.aborted = true; interrupt(current); }
    return current.completed.then(() => {
      if (current.terminalError) throw new Error(current.terminalError);
    });
  };
  chat.getContextBudgetCapabilities = async () => {
    if (closed) throw new Error("chat closed");
    await initialize(); // Control-channel/config only; no native thread or model turn.
    // A resumed thread has no usage figure until the runtime reattaches to it.
    // Reattach once (the same thread/resume the next turn needs anyway) and give
    // the runtime a short window to report occupied tokens. No model turn runs.
    if (threadId && !firstPromptPending && !usageProbed && contextUsage.existingInputTokens === undefined) {
      usageProbed = true;
      try {
        await connect();
        if (contextUsage.existingInputTokens === undefined) {
          await new Promise(resolve => {
            const done = () => { clearTimeout(timer); usageWaiters.delete(done); resolve(); };
            const timer = setTimeout(done, positive(opts.contextUsageWaitMs) || 1500);
            usageWaiters.add(done);
          });
        }
      } catch { threadReady = null; /* The next turn retries; usage stays explicitly unknown. */ }
    }
    return codexCapabilities({ model: resolvedModel || opts.model, config: effectiveConfig, runtime: contextUsage,
      sessionExists: !firstPromptPending, home: opts.codexHome || opts.env?.CODEX_HOME, readFile: dependencies.readFile });
  };
  chat.measureContextRequest = async ({ text, attachments, context } = {}) => {
    let prompt = dependencies.composePrompt ? dependencies.composePrompt(text, attachments, context) : String(text || "");
    if (instructionsPending && opts.systemPromptPath) {
      const system = await fs.readFile(opts.systemPromptPath, "utf8");
      prompt = `<figlink_instructions>\n${system.trim()}\n</figlink_instructions>\n\n${prompt}`;
    }
    const images = (attachments || []).filter(item => item?.kind === "image" && (item.path || item.data));
    const input = [{ type: "text", text: prompt }, ...images.map(item => ({ type: "localImage", path: item.path || "temporary-image.png" }))];
    const envelope = { id: sequence + 1, method: "turn/start", params: { threadId, input, ...(opts.effort ? { effort: opts.effort } : {}) } };
    return measureVisibleRequest(prompt, { requestBytes: Buffer.byteLength(JSON.stringify(envelope) + "\n"), images: images.length });
  };
  chat.close = () => {
    if (closed) return;
    closed = true;
    unknownChildren("The Codex runtime was closed before this subagent reported completion.");
    if (turn && !turn.finished) fail(new Error("Codex session closed before the active turn confirmed completion"));
    rejectPending(new Error("Codex session closed"));
    const child = proc; proc = null;
    try { child?.stdin.end(); } catch { /* already closed */ }
    try { child?.kill(); } catch { /* cleanup only, not a successful interrupt */ }
    chat.removeAllListeners();
  };
  chat.updateOptions = (patch) => { for (const key of ["model", "effort", "permissionMode", "transport", "env", "mcpUrl"]) if (patch?.[key] !== undefined) opts[key] = patch[key]; };
  chat.respondPermission = () => {};
  chat.respondQuestion = () => {};
  return chat;
}

module.exports = { createChat };
