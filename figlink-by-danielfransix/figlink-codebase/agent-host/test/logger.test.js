const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
function run(verbose) {
  return spawnSync(process.execPath,['-e',`const l=require(${JSON.stringify(path.resolve(__dirname,'../lib/logger.js'))});l.in({type:'chat.send',text:'private message'});l.out({type:'chat.event',event:{type:'text',text:'stream snapshot'}});l.adapter('codex','adapter trace');l.out({type:'chat.event',event:{type:'error',message:'provider detail'}});l.info('connected');`],{encoding:'utf8',env:{...process.env,FIGLINK_DEBUG_LOGS:verbose?'1':''}});
}
test('normal host logs do not flood the terminal with conversation snapshots',()=>{
  const r=run(false); assert.equal(r.status,0); assert.match(r.stdout,/connected/); assert.match(r.stdout,/Agent reported an error/);
  assert.doesNotMatch(r.stdout,/private message|stream snapshot|adapter trace|provider detail/);
});
test('explicit debug mode retains detailed protocol diagnostics',()=>{
  const r=run(true); assert.equal(r.status,0); assert.match(r.stdout,/private message/);assert.match(r.stdout,/stream snapshot/);assert.match(r.stdout,/adapter trace/);
});
