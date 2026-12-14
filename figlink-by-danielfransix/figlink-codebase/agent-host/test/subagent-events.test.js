"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createChat } = require("../adapters/codex-app-server");

const tick = () => new Promise(setImmediate);
async function until(predicate) {
  for (let i = 0, end = Date.now() + 5000; i < 100 || Date.now() < end; i++) { if (predicate()) return; await tick(); }
  assert.fail("app-server fixture did not reach expected state");
}
function fixture(t, options = {}, behavior = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "figlink-codex-app-test-"));
  const requests = [], responses = [], spawns = [], events = [], evidence = [], sessions = [];
  let child;
  const send = (message) => child.stdout.emit("data", JSON.stringify(message) + "\n");
  function spawn(command, args, opts) {
    child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdout.setEncoding = child.stderr.setEncoding = () => {};
    child.killCount = 0; child.kill = () => { child.killCount++; };
    child.stdin.end = () => { child.stdin.writableEnded = true; };
    child.stdin.write = (value) => {
      const message = JSON.parse(value);
      if (message.method) {
        requests.push(message);
        if (message.id !== undefined && !behavior.manual) queueMicrotask(() => {
          if (behavior.error === message.method) return send({ id: message.id, error: { code: -32601, message: "Unsupported native method" } });
          if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex-test" } });
          if (message.method === "config/read") send({ id: message.id, result: { config: { mcp_servers: behavior.servers || {} } } });
          if (message.method === "thread/start" || message.method === "thread/resume") send({ id: message.id, result: { thread: { id: message.params.threadId || "thread-fixture", name: behavior.threadName === undefined ? "Native fixture" : behavior.threadName }, model: "resolved-model" } });
          if (message.method === "turn/start") {
            const id = "turn-" + requests.filter((r) => r.method === "turn/start").length;
            send({ method: "turn/started", params: { threadId: "thread-fixture", turn: { id } } });
            send({ id: message.id, result: { turn: { id, status: "inProgress" } } });
          }
          if (message.method === "turn/interrupt") send({ id: message.id, result: {} });
        });
      } else responses.push(message);
      return true;
    };
    spawns.push({ command, args, opts, child }); return child;
  }
  const chat = createChat({ folder: directory, permissionMode: "manual", ...options }, { spawn, resolveBin: () => "codex-fixture", composePrompt: (text) => "composed: " + text });
  chat.on("event", (event) => events.push(event));
  chat.on("evidence", (event) => evidence.push(event));
  chat.on("session", (event) => sessions.push(event));
  t.after(() => { chat.close(); assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir())); fs.rmSync(directory, { recursive: true, force: true }); });
  return { send, chat, directory, requests, responses, spawns, events, evidence, sessions, send,
    get child() { return child; },
    async start(message = { text: "inspect" }) { const pending = chat.send(message); await until(() => requests.some((request) => request.method === "turn/start")); await tick(); return { pending }; },
    item(item, completed = true, turnId = "turn-1") { send({ method: completed ? "item/completed" : "item/started", params: { threadId: "thread-fixture", turnId, item } }); },
    finish(status = "completed", turnId = "turn-1") { send({ method: "turn/completed", params: { threadId: "thread-fixture", turn: { id: turnId, status } } }); },
  };
}

 test("known Codex descendants have isolated public tools and completion", async t => {
 const f=fixture(t); const {pending}=await f.start();
 f.item({type:"collabAgentToolCall",id:"spawn",tool:"spawnAgent",receiverThreadIds:["child"],prompt:"Review"},true);
 f.item({type:"collabAgentToolCall",id:"send",tool:"sendInput",receiverThreadIds:["other"]},true);
 f.send({method:"item/completed",params:{threadId:"child",item:{type:"commandExecution",id:"t",status:"completed",command:"read",aggregatedOutput:"done"}}});
 f.send({method:"item/completed",params:{threadId:"other",item:{type:"agentMessage",id:"x",text:"SECRET"}}});
 f.send({method:"turn/completed",params:{threadId:"child",turn:{id:"childturn",status:"completed"}}});
 assert.ok(f.events.some(e=>e.agentId==="child"&&e.type==="tool_result"));
 assert.equal(f.events.filter(e=>e.type==="done").length,0);
 assert.ok(!f.events.some(e=>e.agentId==="other")); f.finish(); await pending;
 });
 test("Claude child identities stay stable and child terminal/private messages cannot affect parent",()=>{
 const c=require("../adapters/claude").createChat({}); const ev=[];c.on("event",e=>ev.push(e));
 c.handleMessage({type:"assistant",message:{id:"m",content:[{type:"tool_use",id:"spawn",name:"Agent",input:{name:"Reviewer"}}]}});
 c.handleMessage({type:"system",subtype:"task_started",task_id:"real",tool_use_id:"spawn"});
 c.handleMessage({type:"assistant",agent_id:"real",parent_tool_use_id:"spawn",message:{id:"a",content:[{type:"text",text:"Public progress"},{type:"tool_use",id:"t",name:"Read",input:{}}]}});
 c.handleMessage({type:"assistant",agent_id:"real",parent_tool_use_id:"spawn",message:{id:"private",channel:"analysis",content:[{type:"text",text:"SECRET"},{type:"thinking",thinking:"SECRET"}]}});
 assert.equal(c.handleMessage({type:"result",agent_id:"real",parent_tool_use_id:"spawn",result:"Reviewed"}),false);
 assert.ok(ev.some(e=>e.agentId==="tool:spawn"&&e.type==="text"));assert.ok(ev.some(e=>e.agentId==="tool:spawn"&&e.status==="completed"));
 assert.ok(!ev.some(e=>e.type==="done"||/SECRET/.test(e.text||"")));c.close();
 });
