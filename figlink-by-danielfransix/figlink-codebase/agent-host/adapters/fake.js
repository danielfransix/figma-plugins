"use strict";
const EventEmitter = require("events");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;

class FakeChat extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.sessionId = opts.sessionId || "fake-session-" + ++seq;
    this.pending = new Map();
    this.aborted = false;
    this.closed = false;
    this.started = false;
  }
  _ask(kind, payload) {
    const requestId = "fake-" + kind + "-" + ++seq;
    return new Promise((resolve) => {
      this.pending.set(requestId, resolve);
      this.emit(kind, Object.assign({ requestId }, payload));
    });
  }
  async send({ text, attachments, context }) {
    this.aborted = false;
    const ev = (e) => this.emit("event", e);
    if (!this.started) {
      this.started = true;
      ev({ type: "init", sessionId: this.sessionId, model: this.opts.model || "fake-model" });
      this.emit("session", { sessionId: this.sessionId, title: String(text).slice(0, 40) });
    }
    // Options are read once per turn, so updateOptions during a running turn only affects the next one.
    const turn = Object.assign({}, this.opts);
    ev({ type: "text", id: "t" + ++seq, text: "Working on: " + text });
    ev({ type: "text", id: "t" + ++seq, text: `Using model=${turn.model || "none"} mode=${turn.permissionMode || "none"} effort=${turn.effort || "none"} transport=${turn.transport || "none"}` });
    const ctxBlock = require("../lib/file-context").formatFileContext(context);
    if (ctxBlock) ev({ type: "text", id: "t" + ++seq, text: "Received context:\n" + ctxBlock });
    const filePaths = (attachments || []).filter((a) => a && a.kind === "file" && a.path).map((a) => a.path);
    if (filePaths.length) ev({ type: "text", id: "t" + ++seq, text: "Attached files: " + filePaths.join(", ") });
    await sleep(40);
    if (this.aborted) return;
    ev({ type: "text", id: "t" + ++seq, text: "Looking at the file." });
    ev({ type: "tool_use", toolUseId: "tu" + ++seq, name: "Read", input: { file_path: "a.txt" } });
    ev({ type: "tool_result", toolUseId: "tu" + seq, isError: false, content: "file contents" });
    await sleep(40);
    if (this.aborted) return;
    const perm = await this._ask("permission", { tool: "Bash", input: { command: "echo hi" }, description: "Run echo" });
    if (this.aborted) return;
    ev({ type: "text", id: "t" + ++seq, text: perm && perm.allow ? "Permission granted." : "Permission denied." });
    if (/ask me/i.test(text)) {
      const answers = await this._ask("question", {
        questions: [{ question: "Which one?", header: "Pick", options: [{ label: "A", description: "first" }, { label: "B" }] }],
      });
      if (this.aborted) return;
      ev({ type: "text", id: "t" + ++seq, text: "You chose: " + JSON.stringify(answers) });
    }
    ev({ type: "usage", inputTokens: 10, outputTokens: 20 });
    ev({ type: "done", sessionId: this.sessionId, isError: false, result: "ok" });
  }
  updateOptions(patch) {
    for (const k of ["model", "effort", "permissionMode", "transport"]) if (patch && patch[k] !== undefined) this.opts[k] = patch[k];
  }
  abort() {
    this.aborted = true;
    this._flush({ allow: false, message: "aborted" });
    this.emit("event", { type: "done", sessionId: this.sessionId, isError: true, result: "aborted" });
  }
  close() {
    this.closed = true;
    this.aborted = true;
    this._flush({ allow: false });
  }
  _flush(v) {
    for (const r of this.pending.values()) r(v);
    this.pending.clear();
  }
  respondPermission(requestId, r) {
    const f = this.pending.get(requestId);
    if (f) { this.pending.delete(requestId); f(r); }
  }
  respondQuestion(requestId, answers) {
    const f = this.pending.get(requestId);
    if (f) { this.pending.delete(requestId); f(answers); }
  }
}

module.exports = {
  id: "fake",
  async detect() { return { installed: true, version: "fake-1.0" }; },
  async listModels() {
    return [{ id: "fake-fast", label: "Fake Fast" }, { id: "fake-deep", label: "Fake Deep", efforts: ["low", "high"] }];
  },
  async listSessions() {
    const now = Date.now();
    return [
      { id: "fake-s2", title: "Second fake session", updatedAt: now - 1000, messageCount: 4 },
      { id: "fake-s1", title: "First fake session", updatedAt: now - 100000, messageCount: 2 },
    ];
  },
  async readHistory(folder, sessionId) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(sessionId || ""))) throw new Error("Invalid session id");
    return {
      items: [
        { kind: "user", text: "Hello from history" },
        { kind: "assistant", text: "Earlier reply in " + sessionId },
        { kind: "tool", name: "Read", input: { file_path: "a.txt" }, result: "file contents", isError: false },
        { kind: "assistant", text: "Done." },
      ],
    };
  },
  createChat(opts) { return new FakeChat(opts); },
};
