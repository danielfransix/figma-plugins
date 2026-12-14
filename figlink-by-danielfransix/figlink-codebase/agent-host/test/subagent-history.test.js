"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createStore } = require("../lib/conversation-store");
const { createConversationService } = require("../lib/conversation-service");

async function eventually(predicate, label = "condition") {
  const until = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > until) throw new Error("Timed out waiting for " + label);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-lifecycle-"));
  const dataDir = path.join(directory, "data");
  const folder = path.join(directory, "work");
  fs.mkdirSync(folder);
  const calls = [];
  const instances = [];
  let nativeSequence = 0;
  let store;
  let service;
  let requestSequence = 0;
  class ControlledChat extends EventEmitter {
    constructor(engine, options) {
      super();
      this.engine = engine; this.options = options;
      this.sessionId = options.sessionId || `native-${engine}-${++nativeSequence}`;
      this.emitsEvidence = true;
      this.contextCapabilities = { canReadLocalFiles: true };
      instances.push(this);
    }
    public(event) { this.emit("evidence", event); this.emit("event", event); }
    send(job) {
      calls.push({ engine: this.engine, options: { ...this.options }, job, chat: this });
      return new Promise((resolve) => {
        this.resolve = resolve;
        this.public({ type: "init", sessionId: this.sessionId, model: this.options.model });
        this.emit("session", { sessionId: this.sessionId });
        this.public({ type: "text", id: "item_0", text: `Reply from ${this.engine}` });
        if (job.text.endsWith("open tool")) this.public({ type: "tool_use", toolUseId: "tool_0", name: "Write", input: { file_path: "result.txt" } });
      });
    }
    finish() { this.public({ type: "done", sessionId: this.sessionId, isError: false }); this.resolve?.(); }
    abort() { this.public({ type: "done", sessionId: this.sessionId, isError: true, result: "aborted" }); this.resolve?.(); }
    close() { this.resolve?.(); }
    updateOptions(patch) { Object.assign(this.options, patch); }
    respondPermission() {}
    respondQuestion() {}
  }
  const getAdapter = (engine) => ["claude", "codex", "fake"].includes(engine)
    ? { id: engine, createChat: (options) => new ControlledChat(engine, options) } : null;
  function boot() {
    store = createStore({ dataDir });
    service = createConversationService({ store, dataDir, getAdapter });
  }
  boot();
  const inbox = [];
  const send = (message) => inbox.push(message);
  t.after(() => {
    service.close(); store.close();
    const resolved = path.resolve(directory);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith("figlink-lifecycle-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  async function request(message, sender = send, messages = inbox) {
    const reqId = "request-" + ++requestSequence;
    const after = messages.length;
    await service.handle({ ...message, reqId }, sender);
    return messages.slice(after).find((item) => item.reqId === reqId);
  }
  async function start(mode = "managed") {
    const reply = await request({ type: "chat.start", chatId: "visible", folder, mode, agent: "claude", model: "model-a" });
    assert.equal(reply.type, "chat.started", reply.message);
    return reply.conversationId;
  }
  async function sendTurn(text, messageId) {
    const count = calls.length;
    const reply = await request({ type: "chat.send", chatId: "visible", text, messageId });
    assert.equal(reply.type, "chat.accepted", reply.message);
    await eventually(() => calls.length > count, "adapter dispatch");
    return calls[calls.length - 1];
  }
  async function finish(call, conversationId) {
    call.chat.finish();
    await eventually(() => !store.get(conversationId).inFlight, "durable completion");
  }
  return { directory, folder, dataDir, inbox, send, calls, instances, request, start, sendTurn, finish,
    get store() { return store; }, get service() { return service; },
    restart() { service.close(); store.close(); boot(); } };
}

test("child public history and status survive restart without settling parent or colliding IDs", async t => {
 const f=fixture(t),id=await f.start();const call=await f.sendTurn("Inspect", "first");
 call.chat.public({type:"subagent",agentId:"child",name:"Reviewer",task:"Review layout",status:"running"});
 call.chat.public({type:"text",id:"same",text:"Parent public"});
 call.chat.public({type:"text",id:"same",agentId:"child",text:"Child public"});
 call.chat.public({type:"tool_use",toolUseId:"tool",agentId:"child",name:"Read",input:{path:"fixture"}});
 call.chat.public({type:"tool_result",toolUseId:"tool",agentId:"child",isError:false,content:"Read result"});
 call.chat.public({type:"done",agentId:"child",isError:false});
 assert.ok(f.store.get(id).inFlight);
 call.chat.public({type:"subagent",agentId:"child",name:"Reviewer",status:"completed",report:"Reviewed"});
 await f.finish(call,id);f.restart();
 const snapshot=await f.request({type:"chat.attach",chatId:"visible",conversationId:id});
 assert.ok(snapshot.history.some(r=>r.kind==="subagent"&&r.agentId?.endsWith(":child")&&r.status==="completed"));
 assert.ok(snapshot.history.some(r=>r.kind==="tool"&&r.agentId?.endsWith(":child")&&r.result==="Read result"));
 const rows=snapshot.history.filter(r=>["Parent public","Child public"].includes(r.text));
 assert.equal(rows.length,2);assert.notEqual(rows[0].id,rows[1].id);
});
