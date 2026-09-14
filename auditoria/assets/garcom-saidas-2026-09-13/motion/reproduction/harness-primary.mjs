import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp,stat} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {authenticatedQualityFixtureScript,availablePort,CdpClient,launchBrowser,requestJson} from '../../restaurant-os/scripts/check-web-browser-quality.mjs';
import {directorySha256} from '../../restaurant-os/scripts/lib/web-browser-quality-evidence.mjs';

const arg=(name,fallback)=>process.argv.find(v=>v.startsWith('--'+name+'='))?.slice(name.length+3)||fallback;
const dist=resolve(arg('dist','restaurant-os/apps/web/dist')),out=resolve('.tmp/garcom-saidas',arg('label','motion-candidate'));
const fixtureBytes=await readFile('.tmp/operacao-ui/fixtures.json'),fixture=JSON.parse(fixtureBytes);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const evaluate=async(cdp,expression)=>{const r=await cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
async function until(cdp,expression,ms=20000){const end=Date.now()+ms;while(Date.now()<end){if(await evaluate(cdp,expression))return;await delay(25);}throw Error('Timeout '+expression+'\n'+await evaluate(cdp,'document.body.innerText.slice(-1600)'));}
async function click(cdp,selector){const point=await evaluate(cdp,`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&!e.disabled&&!e.closest('[inert]'));if(!e)return null;e.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);assert.ok(point,'click target '+selector);await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});}

function install(data,config){
  const RealDate=Date,started=performance.now();class OperationalDate extends RealDate{constructor(...args){super(...(args.length?args:[data.now+performance.now()-started]));}static now(){return data.now+performance.now()-started;}}Object.setPrototypeOf(OperationalDate,RealDate);globalThis.Date=OperationalDate;
  localStorage.setItem('ros-theme',config.theme);sessionStorage.setItem('ros-quality-audit','realtime-off');
  for(const name of['kds-prefs-v1','kds-prefs-bar-v1'])localStorage.setItem(name,JSON.stringify({view:config.view,kioskView:config.view,viewDefaults:2,stationId:'ALL',density:'comfortable',historyOpen:false}));
  const base=structuredClone(data[config.route==='orders'?'kitchen':config.route].find(t=>t.status==='IN_PREPARATION'));
  base.items=base.items.slice(0,2);base.status=config.view==='pass'?'READY':'IN_PREPARATION';base.order.origin='INTERNAL';base.order.channel='DINE_IN';base.order.status=base.status;
  for(const item of base.items){item.status=base.status==='READY'?'READY':'SENT';item.orderItem.status=item.status;}
  const internal=structuredClone(data.orders.find(o=>o.origin==='INTERNAL'));internal.status='READY';internal.items.forEach(i=>i.status='READY');internal.code='#QA-SAIDA';internal.kitchenTickets?.forEach(t=>t.status='READY');
  globalThis.__qa={config,base,orders:[internal],tickets:[base],requests:[],mutations:[],errors:[],calls:[],exits:[],longTasks:[],raf:[],resetAt:performance.now()};
  window.addEventListener('error',e=>__qa.errors.push(String(e.error||e.message)));window.addEventListener('unhandledrejection',e=>__qa.errors.push(String(e.reason)));
  try{new PerformanceObserver(list=>{for(const entry of list.getEntries())__qa.longTasks.push({start:entry.startTime,duration:entry.duration});}).observe({type:'longtask',buffered:true});}catch{}
  let previous=performance.now();function frame(now){__qa.raf.push({at:now,delta:now-previous});previous=now;requestAnimationFrame(frame);}requestAnimationFrame(frame);
  const rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};};
  const native=Element.prototype.animate;Element.prototype.animate=function(frames,options){
    const animation=native.call(this,frames,options);const record={at:performance.now(),id:this.getAttribute('data-kds-flip')||this.getAttribute('data-flip-id')||this.getAttribute('data-kds-item-presence'),class:String(this.className),duration:options?.duration,frames};__qa.calls.push(record);
    if(this.classList.contains('operation-exit-copy')){const e=this,entry={...record,rect:rect(e),text:e.innerText,bg:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color,inert:e.inert,hidden:e.getAttribute('aria-hidden'),ids:e.querySelectorAll('[id],[data-kds-flip],[data-kds-ticket-id],[data-kds-pass-tickets],[data-kds-item-presence],[data-flip-id]').length,enabledControls:[...e.querySelectorAll('button,input,select')].filter(n=>!n.disabled).length};__qa.exits.push(entry);animation.addEventListener('finish',()=>{entry.finishedAt=performance.now();entry.finishConnected=e.isConnected;});animation.addEventListener('cancel',()=>entry.cancelledAt=performance.now());setTimeout(()=>{entry.sample100={at:performance.now(),connected:e.isConnected,opacity:getComputedStyle(e).opacity,rect:rect(e)};},100);setTimeout(()=>entry.connectedAfter500=e.isConnected,500);}
    return animation;
  };
  const fallback=window.fetch.bind(window);window.fetch=async(input,init={})=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href);if(url.origin!==location.origin){url.pathname=url.pathname.startsWith('/api/')?url.pathname:'/api'+url.pathname;url.protocol=location.protocol;url.host=location.host;}const method=String(init.method||'GET').toUpperCase(),path=url.pathname;
    const reply=(body,status=200)=>{__qa.requests.push({path,method,status,at:performance.now()});return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});};
    if(/^\/api\/(kitchen|bar)\/tickets$/.test(path)){let rows=__qa.tickets;const status=url.searchParams.get('status');if(status)rows=rows.filter(t=>status.split(',').includes(t.status));return reply(rows);}
    if(path==='/api/kitchen-stations')return reply(data.stations);
    if(path==='/api/channel-orders/disputes')return reply([]);
    if(path==='/api/orders'||path==='/api/orders/summary'){let rows=__qa.orders;for(const name of['origin','status'])if(url.searchParams.get(name))rows=rows.filter(r=>url.searchParams.get(name).split(',').includes(r[name]));if(path.endsWith('/summary')){const byStatus={},byOrigin={};for(const row of rows){byStatus[row.status]=(byStatus[row.status]||0)+1;byOrigin[row.origin]=(byOrigin[row.origin]||0)+1;}return reply({asOf:new Date().toISOString(),total:rows.length,byStatus,byOrigin,awaitingChannel:0,lateCount:0});}return reply({data:rows,total:rows.length,page:1,limit:30});}
    const detail=/^\/api\/orders\/([^/]+)$/.exec(path);if(detail)return reply(__qa.orders.find(o=>o.id===detail[1]));
    const mutation=/^\/api\/(kitchen|bar)\/tickets\/([^/]+)\/(start|ready|deliver|items\/([^/]+)\/ready)$/.exec(path);
    if(mutation){const t=__qa.tickets.find(t=>t.id===mutation[2]);__qa.mutations.push({path,method,at:performance.now()});if(!t)return reply({},404);if(mutation[3]==='ready')t.status='READY';else if(mutation[3]==='deliver')t.status='DELIVERED';else if(mutation[3]==='start')t.status='IN_PREPARATION';else{const item=t.items.find(i=>i.orderItemId===mutation[4]);if(item){item.status='READY';item.orderItem.status='READY';}}return reply(t);}
    return fallback(url.href,init);
  };
}

function state(){const live=[...document.querySelectorAll('[data-kds-flip],[data-flip-id]')].filter(e=>!e.closest('[data-operation-exit]'));return{at:performance.now(),ids:live.map(e=>e.getAttribute('data-kds-flip')||e.getAttribute('data-flip-id')),copies:document.querySelectorAll('.operation-exit-copy').length,calls:__qa.calls,exits:__qa.exits,mutations:__qa.mutations,errors:__qa.errors,lifecycle:__qa.lifecycle,docHidden:document.hidden,reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,requests:__qa.requests,dom:document.querySelector('.kds-board,.orders-center')?.innerText, longTasks:__qa.longTasks,rafMax:Math.max(0,...__qa.raf.filter(f=>f.at>=__qa.resetAt).map(f=>f.delta)),paint:document.querySelector('.kds-board')?getComputedStyle(document.querySelector('.kds-board')).backgroundColor:null};}
const refresh='button[aria-label*="Atualizar"],button[title*="Atualizar"],button[aria-label*="atualizar"],button[title*="atualizar"]';
async function reset(cdp){await evaluate(cdp,'__qa.calls=[];__qa.exits=[];__qa.longTasks=[];__qa.raf=[];__qa.resetAt=performance.now();true');}
async function screenshot(cdp,path){const image=await cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(path,Buffer.from(image.data,'base64'));}
async function captureDeparture(cdp,c,result,name,previousExits=0){
  await until(cdp,c.motion==='reduce'?`__qa.tickets[0]?.status==='DELIVERED'`:`__qa.exits.length>${previousExits}`,12000);
  result[name+'Early']=await evaluate(cdp,`(${state.toString()})()`);
  await screenshot(cdp,join(out,c.id+'-'+name+'.png'));await delay(600);
  result[name+'Settled']=await evaluate(cdp,`(${state.toString()})()`);
}
async function extraAudit(cdp,c){
  const result={case:c};await reset(cdp);
  if(c.extra==='item'){
    result.before=await evaluate(cdp,`(${state.toString()})()`);
    await click(cdp,'.kds-item-bump:not(.is-done)');
    await until(cdp,'__qa.tickets[0].items[0].orderItem.status==="READY"');
    await until(cdp,'!!document.querySelector(".kds-item-bump.is-done")');
    result.early=await evaluate(cdp,`(${state.toString()})()`);await screenshot(cdp,join(out,c.id+'-item-ready.png'));
    result.item=await evaluate(cdp,`(()=>{const e=document.querySelector('.kds-item-bump.is-done');return {disabled:e.disabled,text:e.closest('[data-kds-item-presence]')?.innerText,itemCount:document.querySelectorAll('[data-kds-item-presence]').length,ticketStatus:__qa.tickets[0].status,firstStatus:__qa.tickets[0].items[0].orderItem.status,secondStatus:__qa.tickets[0].items[1].orderItem.status}})()`);
    await delay(450);result.settled=await evaluate(cdp,`(${state.toString()})()`);
    assert.equal(result.item.firstStatus,'READY');assert.equal(result.item.secondStatus,'SENT');assert.equal(result.item.ticketStatus,'IN_PREPARATION');assert.equal(result.item.disabled,true);assert.equal(result.item.itemCount,2);assert.ok(result.item.text.trim().length>0);assert.equal(result.settled.mutations.length,1);assert.equal(result.settled.exits.length,0);
    if(c.motion==='reduce')assert.equal(result.settled.calls.length,0);else assert.ok(result.settled.calls.some(a=>a.duration===240));
  }else if(c.extra==='burst'){
    await evaluate(cdp,`__qa.orders=Array.from({length:9},(_,i)=>{const o=structuredClone(__qa.orders[0]);o.id='qa-burst-'+i;o.code='#BURST-'+i;o.createdAt=new Date(Date.now()-600000-i*60000).toISOString();o.items.forEach((item,j)=>{item.id=o.id+'-i'+j;item.orderId=o.id});return o});true`);
    await click(cdp,'.orders-refresh-button');await until(cdp,'document.querySelectorAll("[data-flip-id]").length===9');await delay(900);await reset(cdp);
    result.before=await evaluate(cdp,`(${state.toString()})()`);
    result.rows=await evaluate(cdp,`[...document.querySelectorAll('[data-flip-id]')].map(e=>({id:e.dataset.flipId,y:e.getBoundingClientRect().y,h:e.getBoundingClientRect().height,visible:e.getBoundingClientRect().bottom>0&&e.getBoundingClientRect().top<innerHeight}))`);
    assert.equal(result.rows.filter(r=>r.visible).length,9,'nine displayed rows exercise the shared budget');
    await evaluate(cdp,`{const first=document.querySelector('[data-flip-id]').dataset.flipId;__qa.orders.find(o=>o.id===first).status='DELIVERED';const o=structuredClone(__qa.orders.find(o=>o.status==='READY'));o.id='qa-burst-arrival';o.code='#BURST-NEW';o.createdAt=new Date().toISOString();__qa.orders.push(o)};true`);
    await click(cdp,'.orders-refresh-button');await until(cdp,'!!document.querySelector("[data-flip-id=qa-burst-arrival]")');result.early=await evaluate(cdp,`(${state.toString()})()`);await screenshot(cdp,join(out,c.id+'-burst.png'));await delay(650);result.settled=await evaluate(cdp,`(${state.toString()})()`);
    assert.equal(result.settled.ids.length,9);assert.equal(result.settled.copies,0);assert.equal(result.settled.mutations.length,0);
    if(c.motion==='reduce')assert.equal(result.settled.calls.length,0);else{assert.equal(result.settled.exits.length,1);assert.ok(result.settled.calls.length<=8,'shared exit/travel/arrival WAAPI cap');}
  }else{
    // External operational removal through the real refresh handler; cancel the live copy with a genuine browser event.
    await evaluate(cdp,"__qa.tickets[0].status='DELIVERED';true");await click(cdp,refresh);await until(cdp,'__qa.exits.length===1');
    result.before=await evaluate(cdp,`(${state.toString()})()`);assert.equal(result.before.copies,1);
    if(c.extra==='hidden'){
      const other=await cdp.send('Target.createTarget',{url:'about:blank',background:false});await cdp.send('Target.activateTarget',{targetId:other.targetId});await delay(70);result.cancelled=await evaluate(cdp,`(${state.toString()})()`);await cdp.send('Target.closeTarget',{targetId:other.targetId});await cdp.send('Page.bringToFront');assert.equal(result.cancelled.docHidden,true);
    }else{await cdp.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});result.cancelled=await evaluate(cdp,`(${state.toString()})()`);}
    assert.equal(result.cancelled.copies,0);await delay(500);result.settled=await evaluate(cdp,`(${state.toString()})()`);assert.equal(result.settled.copies,0);assert.equal(result.settled.exits.length,1);assert.equal(result.settled.mutations.length,0);
  }
  assert.deepEqual(result.settled.errors,[]);result.verdict='PASS';return result;
}
async function audit(cdp,c){
  if(c.extra)return extraAudit(cdp,c);
  const result={case:c};await reset(cdp);
  if(c.route==='orders'){
    if(arg('diagnose','')==='true')await evaluate(cdp,`(()=>{const e=document.querySelector('[data-flip-id]');let f=e[Object.keys(e).find(k=>k.startsWith('__reactFiber'))];for(;f;f=f.return){const n=f.stateNode;if(!n?.getSnapshotBeforeUpdate)continue;__qa.lifecycle=[];const original=n.getSnapshotBeforeUpdate;n.getSnapshotBeforeUpdate=function(previous){const record={at:performance.now(),before:{settled:previous.settled,key:previous.layoutKey,entities:[...previous.entities]},after:{settled:this.props.settled,key:this.props.layoutKey,entities:[...this.props.entities]},rows:[...document.querySelectorAll('[data-flip-id]')].map(e=>({id:e.dataset.flipId,rect:e.getBoundingClientRect().toJSON(),ancestors:(()=>{const a=[];for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p);if(/auto|scroll|hidden|clip/.test(s.overflowX+s.overflowY))a.push({class:p.className,x:s.overflowX,y:s.overflowY,rect:p.getBoundingClientRect().toJSON()})}return a})()}))};const snapshot=original.call(this,previous);record.snapshot=snapshot?.copies.map(c=>({id:c.id,clip:c.clip,rect:c.rect.toJSON()}));__qa.lifecycle.push(record);return snapshot};return true}return false})()`);
    result.initial=await evaluate(cdp,`(${state.toString()})()`);assert.equal(result.initial.ids.length,1);
    await evaluate(cdp,`__qa.orders[0].status='DELIVERED';__qa.orders[0].items.forEach(i=>i.status='DELIVERED');true`);
    await click(cdp,'.orders-refresh-button');await until(cdp,'document.querySelectorAll("[data-flip-id]").length===0');
    result.departureEarly=await evaluate(cdp,`(${state.toString()})()`);await screenshot(cdp,join(out,c.id+'-departure.png'));await delay(650);result.departureSettled=await evaluate(cdp,`(${state.toString()})()`);
    assert.equal(result.departureSettled.copies,0);assert.equal(result.departureSettled.mutations.length,0);
    assert.equal(result.departureSettled.exits.length,c.motion==='reduce'?0:1);
    result.verdict='PASS';return result;
  }
  const action=c.view==='pass'?'.action-deliver':'.action-ready';
  result.initial=await evaluate(cdp,`(${state.toString()})()`);
  // The first gesture is undone while its existing 5-second server deadline remains open.
  await click(cdp,action);await delay(120);result.pending=await evaluate(cdp,`(${state.toString()})()`);
  await click(cdp,'.kds-ticket-undo-button,.action-undo');await delay(130);result.undo=await evaluate(cdp,`(${state.toString()})()`);
  assert.equal(result.undo.mutations.length,0,'Undo before deadline cannot issue the command');
  const gestureAt=await evaluate(cdp,'performance.now()');await click(cdp,action);
  await delay(4300);assert.equal((await evaluate(cdp,'__qa.mutations')).length,0,'no command before five seconds');
  if(c.view==='pass') await captureDeparture(cdp,c,result,'departure');
  else{
    await until(cdp,'__qa.tickets[0].status==="READY"',10000);result.ready=await evaluate(cdp,`(${state.toString()})()`);
    const readyMutation=result.ready.mutations.find(m=>m.path.endsWith('/ready'));assert.ok(readyMutation.at-gestureAt>=4900,'ready respects five seconds');
    await until(cdp,'[...document.querySelectorAll(".action-deliver")].some(e=>!e.disabled&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&!e.closest("[inert]"))');await delay(650);
    const previousExits=await evaluate(cdp,'__qa.exits.length');await click(cdp,'.action-deliver');
    await captureDeparture(cdp,c,result,'departure',previousExits);
  }
  assert.equal(result.departureSettled.ids.length,0);assert.equal(result.departureSettled.copies,0);
  const count=c.view==='pass'?1:2;assert.equal(result.departureSettled.mutations.length,count,'motion cannot generate extra requests');
  if(c.motion==='reduce'){assert.equal(result.departureSettled.exits.length,0);assert.equal(result.departureSettled.calls.length,0);}
  else{assert.ok(result.departureSettled.exits.length>=1);for(const exit of result.departureSettled.exits){assert.equal(exit.duration,360);assert.equal(exit.inert,true);assert.equal(exit.hidden,'true');assert.equal(exit.ids,0);assert.equal(exit.enabledControls,0);assert.equal(exit.connectedAfter500,false);}}
  assert.deepEqual(result.departureSettled.errors,[]);result.verdict='PASS';return result;
}

let cases=[];for(const route of['kitchen','bar'])for(const view of['focus','flow','grid','stations','pass'])for(const motion of['normal','reduce'])cases.push({route,view,motion,theme:motion==='normal'?'dark':'light',w:1366,h:768,id:`${route}-${view}-${motion}`});for(const motion of['normal','reduce'])cases.push({route:'orders',view:'orders',motion,theme:motion==='normal'?'dark':'light',w:1280,h:640,id:`orders-${motion}`});
if(arg('suite','primary')==='extra'){
 cases=[];for(const route of['kitchen','bar'])for(const motion of['normal','reduce'])cases.push({route,view:'grid',extra:'item',motion,theme:motion==='normal'?'dark':'light',w:1366,h:768,id:`${route}-item-${motion}`});
 for(const motion of['normal','reduce'])cases.push({route:'orders',view:'orders',extra:'burst',motion,theme:'dark',w:2560,h:1440,id:`orders-burst-${motion}`});
 for(const extra of['hidden','gesture'])cases.push({route:'kitchen',view:'grid',extra,motion:'normal',theme:'dark',w:1366,h:768,id:`kitchen-cancel-${extra}`});
}
if(arg('only',''))cases=cases.filter(c=>arg('only','').split(',').includes(c.id));
await mkdir(out,{recursive:true});const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const metadata={started:new Date().toISOString(),dist,distHash:await directorySha256(dist),version:JSON.parse(await readFile(join(dist,'version.json'),'utf8')),harnessHash:hash(await readFile(new URL(import.meta.url))),fixtureHash:hash(fixtureBytes),boundary:'Chrome Windows; application built artifact; HTTP backend emulated inside official authenticated quality fixture; native JS clocks advance at real speed'};
await writeFile(join(out,'fixture.json'),fixtureBytes);await writeFile(join(out,'harness.mjs'),await readFile(new URL(import.meta.url)));await writeFile(join(out,'matrix.json'),JSON.stringify(cases,null,2));
let browser,cdp,server;const results=[];
try{
 const port=await availablePort(),mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
 server=createServer(async(req,res)=>{try{const candidate=resolve(dist,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(candidate!==dist&&!candidate.startsWith(dist+sep)){res.writeHead(403);return res.end();}let file=candidate;try{if(!(await stat(file)).isFile())file=join(dist,'index.html');}catch{file=join(dist,'index.html');}res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(await readFile(file));}catch{res.writeHead(500);res.end();}});await new Promise(r=>server.listen(port,'127.0.0.1',r));
 const debug=await availablePort();browser=launchBrowser({debuggingPort:debug,userDataDirectory:await mkdtemp(join(tmpdir(),'mawall-exit-'))});browser.stderr.on('data',()=>{});browser.stdout.on('data',()=>{});let version;for(let i=0;i<80;i++){try{version=await requestJson(`http://127.0.0.1:${debug}/json/version`);break;}catch{await delay(150);}}assert.ok(version);metadata.browser=version.Browser;
 const tab=await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`,{method:'PUT'});cdp=await CdpClient.connect(tab.webSocketDebuggerUrl);for(const name of['Page','Runtime','Network'])await cdp.send(name+'.enable');await cdp.send('Network.setBypassServiceWorker',{bypass:true});await cdp.send('Network.setBlockedURLs',{urls:['https://*']});
 await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:authenticatedQualityFixtureScript()});let script;
 await writeFile(join(out,'identity.json'),JSON.stringify(metadata,null,2));
 for(const c of cases){let result;const start=Date.now();try{
  if(script)await cdp.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:script});script=(await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${install.toString()})(${JSON.stringify(fixture)},${JSON.stringify(c)})`})).identifier;
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:c.w,height:c.h,deviceScaleFactor:1,mobile:false});await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:c.motion==='reduce'?'reduce':'no-preference'}]});await cdp.send('Page.navigate',{url:`http://127.0.0.1:${port}/app/${c.route}?motion=${c.id}`});await until(cdp,`globalThis.__qa?.config.id===${JSON.stringify(c.id)}`);await until(cdp,c.route==='orders'?'!!document.querySelector("[data-flip-id]")':'!!document.querySelector("[data-kds-flip]")');await evaluate(cdp,'document.fonts.ready.then(()=>true)');await delay(900);result=await audit(cdp,c);
 }catch(error){result={case:c,verdict:'FAIL',error:String(error.stack||error)};try{result.failureState=await evaluate(cdp,`(${state.toString()})()`);await screenshot(cdp,join(out,c.id+'-error.png'));}catch{}}
 result.elapsedMs=Date.now()-start;results.push(result);await writeFile(join(out,c.id+'.json'),JSON.stringify(result,null,2));await writeFile(join(out,'results.json'),JSON.stringify({metadata,results},null,2));console.log(JSON.stringify({id:c.id,verdict:result.verdict,ms:result.elapsedMs,error:result.error?.split('\n')[0]}));
 }
 await writeFile(join(out,'summary.json'),JSON.stringify({metadata,total:results.length,passed:results.filter(r=>r.verdict==='PASS').length,failed:results.filter(r=>r.verdict!=='PASS').map(r=>({id:r.case.id,error:r.error}))},null,2));
}finally{cdp?.close();browser?.kill('SIGTERM');if(server)await new Promise(r=>server.close(r));}
if(results.some(r=>r.verdict!=='PASS'))process.exitCode=1;
