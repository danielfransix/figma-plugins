import test from "node:test";
import assert from "node:assert/strict";
import { HostClient } from "./client.ts";
import type { WebSocketCtor } from "./client.ts";
import { createChatStore } from "./store.ts";
import { FakeWebSocket, fakeBridge, standardHost } from "./fakes.ts";
import { agentMessages, agentPath } from "./subagent-navigation.ts";
async function setup() {
 FakeWebSocket.reset();
 class Socket extends FakeWebSocket { constructor(url:string) { super(url); this.autoReply = standardHost("good"); } }
 const store = createChatStore({bridge:fakeBridge(),storageTimeoutMs:20,createClient:()=>new HostClient({WebSocketCtor:Socket as unknown as WebSocketCtor,autoReconnect:false})});
 await store.actions.start(); store.actions.setSetting("token","good"); store.actions.setSetting("folder","C:/project"); await store.actions.connect(); await store.actions.startChat();
 const ws = FakeWebSocket.last(), chatId = store.getState().activeChat!.chatId;
 return {store,ws, push:(event:unknown)=>ws.receive({type:"chat.event",chatId,event})};
}
test("child public activity is isolated, nested navigation does not dispatch messages or replace parent session",async t=>{
 const f=await setup();t.after(()=>f.store.actions.disconnect());
 const session=f.store.getState().activeChat!.sessionId;
 f.push({type:"subagent",agentId:"child",name:"Reviewer",task:"Inspect layout",status:"running"});
 f.push({type:"text",agentId:"child",id:"child:reply",text:"Checking the layout"});
 f.push({type:"tool_use",agentId:"child",toolUseId:"child:tool",name:"Read",input:{path:"layout"}});
 f.push({type:"tool_result",agentId:"child",toolUseId:"child:tool",isError:false,content:"checked"});
 f.push({type:"subagent",agentId:"nested",parentAgentId:"child",name:"Tester",status:"completed",report:"Pass"});
 f.push({type:"init",agentId:"child",sessionId:"do-not-replace-parent"});
 f.push({type:"done",agentId:"child",sessionId:"do-not-replace-parent",isError:false});
 const messages=f.store.getState().activeChat!.messages;
 assert.deepEqual(agentMessages(messages).filter(m=>m.kind==="subagent").map(m=>m.agentId),["child"]);
 const child=agentMessages(messages,"child");assert.equal(child.length,3);
 assert.ok(child.some(m=>m.kind==="tool"&&m.status==="ok"&&m.result==="checked"));
 assert.deepEqual(agentPath(messages,"nested").map(m=>m.agentId),["child","nested"]);
 assert.equal(f.store.getState().activeChat!.sessionId,session);
 assert.equal(f.ws.sentOfType("chat.send").length,0); assert.equal(f.ws.sentOfType("chat.steer").length,0);
});
test("snapshot restores completed and unknown child views with their tool ownership",async t=>{
 const f=await setup();t.after(()=>f.store.actions.disconnect()); const chatId=f.store.getState().activeChat!.chatId;
 f.ws.receive({type:"chat.snapshot",chatId,conversationId:"saved",mode:"managed",agent:"claude",revision:7,state:"idle",queue:[],history:[{kind:"subagent",agentId:"child",name:"Reviewer",status:"unknown"},{kind:"assistant",id:"reply",agentId:"child",text:"Public update"},{kind:"tool",id:"tool",toolUseId:"tool",agentId:"child",name:"Read",status:"ok",result:"file"}]});
 const messages=f.store.getState().activeChat!.messages;
 assert.equal(agentPath(messages,"child")[0].status,"unknown"); assert.equal(agentMessages(messages,"child").length,2);
});
