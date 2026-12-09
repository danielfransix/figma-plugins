/** Capture the complete shipped plugin UI with safe illustrative data.
 * Install Playwright separately and its Chromium browser, then run:
 *   node docs/scripts/capture-guide.cjs   (from figlink-codebase)
 * Optional: PLAYWRIGHT_MODULE=/path/to/playwright, PLAYWRIGHT_CHANNEL=msedge.
 * No real Figma bridge, AI service, personal files or credentials are accessed.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const codebase=path.resolve(__dirname,'../..');
const out=path.join(codebase,'docs/images/guide');
const folder='C:\\Projects\\figma-plugins\\figlink-by-danielfransix\\figlink-codebase';
const selection=[{id:'1:1',name:'Header',type:'FRAME',width:1440,height:80},{id:'1:2',name:'Navigation',type:'FRAME'},{id:'1:3',name:'Hero image',type:'RECTANGLE'},{id:'1:4',name:'Primary button',type:'INSTANCE'},{id:'1:5',name:'Footer',type:'FRAME'}];
const comments=[{id:'comment-1',parentId:null,author:{handle:'Example reviewer'},message:'Give this section more breathing space and align the primary action.',createdAt:'2026-01-01T12:00:00Z',resolvedAt:null,nodeId:'1:1',replies:[]},{id:'comment-2',parentId:null,author:{handle:'Example designer'},message:'Keep the hierarchy clear when this panel becomes narrow.',createdAt:'2026-01-01T12:00:00Z',resolvedAt:null,nodeId:'1:2',replies:[]}];
(async()=>{
 await fs.mkdir(out,{recursive:true});
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
 let html=await fs.readFile(path.join(codebase,'figma-plugin/ui.html'),'utf8');
 html=html.replace('<html lang="en">','<html lang="en" class="figma-dark dark">');
 const captured=[];
 try{
 async function open(kind='setup'){
  const context=await browser.newContext({viewport:{width:620,height:760},deviceScaleFactor:2,colorScheme:'dark',reducedMotion:'reduce'});
  const page=await context.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  let socket,chatId,revision=1;
  await page.routeWebSocket(/.*/,ws=>{ws.onMessage(raw=>{
   const m=JSON.parse(String(raw));let r;
   if(m.type==='register')r={type:'registered'};
   if(m.type==='hello'){socket=ws;r={type:'hello.ok',hostVersion:'1.2.0',agents:{claude:{installed:true},codex:{installed:true}},folders:[folder]};}
   if(m.type==='folders.list')r={type:'folders',folders:[folder]};
   if(m.type==='folder.check')r={type:'folder.result',path:m.path,ok:true,sessions:{claude:[{id:'native-example',title:'Review the landing page',updatedAt:Date.now()-3600000}],codex:[]}};
   if(m.type==='conversation.list')r={type:'conversation.list',conversations:[{conversationId:'example-conversation',folder,mode:'managed',agent:'claude',model:'sonnet',revision:1,title:'Improve the settings panel',status:'idle',updatedAt:Date.now()-600000}]};
   if(m.type==='models.list')r={type:'models',agent:m.agent,models:[{id:'sonnet',label:'Sonnet (latest)',efforts:['low','medium','high']},{id:'opus',label:'Opus (latest)'},{id:'haiku',label:'Haiku (latest)'}]};
   if(m.type==='figma.token.status')r={type:'figma.token',present:true};
   if(m.type==='comments.list')r={type:'comments.listed',comments};
   if(m.type==='file.pick')r={type:'file.picked',paths:['C:/Projects/figma-plugins/design-notes.md'],cancelled:false};
   if(m.type==='chat.start'){chatId=m.chatId;r={type:'chat.started',chatId,sessionId:'example-session',conversationId:'example-chat',mode:'managed',agent:'claude',model:'sonnet',revision:1,title:'Review the landing page'};}
   if(r)ws.send(JSON.stringify({...r,reqId:m.reqId}));
  });});
  await page.addInitScript(({kind,folder,selection})=>{
   const post=msg=>window.postMessage({pluginMessage:msg},'*');
   window.addEventListener('message',e=>{
    const m=e.data?.pluginMessage;
    if(m?.type==='chat/storage-get')setTimeout(()=>post({type:'chat/storage-value',key:m.key,value:{placement:kind==='external'?'external':'builtin',token:kind==='pairing'?'':'guide-example-token',folder:kind==='pairing'?'':folder,mode:'managed'}}),0);
    if(m?.type==='chat/ready')setTimeout(()=>{post({type:'chat/selection',editorType:'figma',nodes:selection});post({type:'chat/file-info',fileName:'Example design file',figlinkFileId:'fl_example',fileKey:'ExampleFileKey',editorType:'figma',page:'Page 1'});post({type:'file_info',fileName:'Example design file',fileKey:'ExampleFileKey',editorType:'figma'});},0);
    if(m?.type==='chat/export-selection')setTimeout(()=>post({type:'chat/selection-image',error:'No screenshot in this documentation fixture.'}),0);
   });
  },{kind,folder,selection});
  await page.route('http://figlink-guide.local/',r=>r.fulfill({contentType:'text/html',body:html}));
  await page.goto('http://figlink-guide.local/',{waitUntil:'domcontentloaded'});
  await page.locator('#tabBtnChat').click();
  await page.getByRole('radio',{name:kind==='external'?'External agent':'Built-in chat',exact:true}).waitFor();
  await page.evaluate(()=>document.fonts.ready);
  if(kind!=='pairing'&&kind!=='external')await page.getByRole('button',{name:'Start chat',exact:true}).waitFor();
  const snap=(history=[],busy=false,queue=[])=>socket.send(JSON.stringify({type:'chat.snapshot',chatId,conversationId:'example-chat',mode:'managed',agent:'claude',model:'sonnet',revision:++revision,sessionId:'example-session',title:'Review the landing page',options:{model:'sonnet',permissionMode:'manual',transport:'cli'},state:busy?'busy':'idle',queue,history,pendingSwitch:null}));
  const start=async()=>{await page.getByRole('button',{name:'Start chat',exact:true}).click();await page.getByRole('textbox',{name:'Message',exact:true}).waitFor();};
  return{page,context,errors,start,snap,emit:m=>socket.send(JSON.stringify({...m,chatId}))};
 }
 async function shot(p,name,target){
  await p.page.locator('[data-guide-focus]').evaluateAll(els=>els.forEach(e=>e.remove()));
  await target.waitFor({state:'visible'});
  await p.page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const box=await target.boundingBox();if(!box||box.width<4||box.height<4)throw Error('No highlight target: '+name);
  await p.page.evaluate(({x,y,width,height})=>{const focus=document.createElement('div');focus.dataset.guideFocus='';focus.setAttribute('aria-hidden','true');const left=Math.max(4,x-8),top=Math.max(4,y-8);Object.assign(focus.style,{position:'fixed',left:left+'px',top:top+'px',width:Math.min(innerWidth-left-4,width+16)+'px',height:Math.min(innerHeight-top-4,height+16)+'px',border:'2px solid rgba(235,235,235,.8)',borderRadius:'8px',background:'rgba(255,255,255,.035)',boxShadow:'0 0 0 2000px rgba(0,0,0,.42)',pointerEvents:'none',zIndex:'2147483647'});document.body.append(focus);},box);
  if(p.errors.length)throw Error(p.errors.join('\n'));
  await p.page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});captured.push(name);console.log('Captured '+name);
 }
 let p=await open('pairing');await shot(p,'pairing',p.page.getByRole('region',{name:'Host pairing'}));await p.context.close();
 p=await open('external');await shot(p,'external-selection',p.page.getByText('Selection',{exact:true}).locator('..'));await p.context.close();
 p=await open();await p.page.locator('#tabBtnStatus').click();await shot(p,'status',p.page.getByRole('region',{name:'Connections'}));await p.page.locator('#logToggle').click();await shot(p,'activity-log',p.page.locator('#log'));await p.context.close();
 p=await open();await shot(p,'workspace',p.page.getByRole('region',{name:'Workspace and session'}));
 await p.page.getByRole('combobox',{name:'Session',exact:true}).click();await shot(p,'sessions',p.page.getByRole('listbox'));await p.page.keyboard.press('Escape');
 await p.page.getByRole('combobox',{name:'Context',exact:true}).click();await shot(p,'context-mode',p.page.getByRole('listbox'));await p.page.keyboard.press('Escape');
 await p.start();await shot(p,'chat-empty',p.page.locator('#figlink-chat-root'));
 const history=[{kind:'user',id:'user-one',text:'Review the **selected header**. Suggest improvements before changing anything.',attachments:[{kind:'node',id:'1:1',name:'Header',type:'FRAME'},{kind:'file',path:'C:/Projects/figma-plugins/design-notes.md',name:'design-notes.md'}]},{kind:'assistant',id:'assistant-one',text:'## Suggested improvements\n\nThe structure is clear. I suggest:\n\n- Give the header more breathing space.\n- Keep related actions together.\n- Use one spacing cadence throughout.\n\nI can apply these after you review the plan.'}];
 p.snap(history);await p.page.getByRole('heading',{name:'Suggested improvements'}).waitFor();await shot(p,'chat',p.page.locator('#figlink-chat-root'));
 await p.page.getByRole('button',{name:/^Model:/}).click();await shot(p,'model-menu',p.page.getByRole('textbox',{name:'Search models'}).locator('xpath=ancestor::*[@data-slot="popover-popup"]'));await p.page.keyboard.press('Escape');
 await p.page.getByRole('button',{name:'Chat settings',exact:true}).click();await shot(p,'settings',p.page.getByText('Keyboard shortcut',{exact:true}).locator('xpath=ancestor::*[@data-slot="popover-popup"]'));await p.page.keyboard.press('Escape');
 await p.page.getByRole('button',{name:'Attach Figma comments',exact:true}).click();await p.page.getByRole('textbox',{name:'Search comments'}).waitFor();await shot(p,'comments',p.page.getByRole('textbox',{name:'Search comments'}).locator('xpath=ancestor::*[@data-slot="popover-popup"]'));await p.page.keyboard.press('Escape');
 await p.page.getByRole('button',{name:'Attach file',exact:true}).click();await p.page.getByRole('button',{name:'Remove design-notes.md',exact:true}).waitFor();await shot(p,'attachments',p.page.getByRole('textbox',{name:'Message',exact:true}).locator('xpath=ancestor::form'));
 const queue=[{messageId:'queue-one',text:'Check the mobile layout next.'},{messageId:'queue-two',text:'Then review the empty state.'}];p.snap(history,true,queue);await p.page.getByRole('region',{name:'Queued messages'}).waitFor();await shot(p,'queue',p.page.getByRole('region',{name:'Queued messages'}));
 await p.page.getByRole('button',{name:'Queued message actions'}).first().click();await shot(p,'queue-menu',p.page.getByRole('menu'));await p.page.keyboard.press('Escape');
 const tools=[...history.slice(0,1),{kind:'assistant',id:'tool-intro',text:'I’m reading the selected layers before proposing any changes.'},{kind:'tool',id:'tool-one',name:'figma.get_selection',input:{include:['name','type','bounds']},result:'Header · FRAME · 1440 × 80\nNavigation · FRAME · 1080 × 48',status:'ok'},{kind:'tool',id:'tool-two',name:'figma.get_styles',input:{scope:'local'},result:'Found 12 text styles and 8 paint styles.',status:'ok'}];p.snap(tools);await p.page.getByText('Tool activity',{exact:true}).waitFor();await p.page.getByText('Tool activity',{exact:true}).click();await p.page.getByRole('button',{name:/get_selection/}).click();await shot(p,'tool-activity',p.page.getByText('Tool activity',{exact:true}).locator('xpath=ancestor::*[@data-slot="collapsible"]'));
 p.emit({type:'permission.request',requestId:'permission-example',tool:'figma.update_node',input:{nodeId:'1:1',padding:24},description:'Apply the spacing change to the selected header.'});await shot(p,'permission-request',p.page.getByRole('region',{name:'Review tool request'}));
 await p.context.close();
 await fs.writeFile(path.join(out,'captures.json'),JSON.stringify({source:'figma-plugin/ui.html',data:'Synthetic example bridge and host responses; no live Figma or provider connection.',capture:'Headless Playwright; complete plugin viewport; guide-only translucent highlight overlays.',screenshots:captured},null,2)+'\n');
 console.log('Complete: '+captured.length+' screenshots; no page errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
