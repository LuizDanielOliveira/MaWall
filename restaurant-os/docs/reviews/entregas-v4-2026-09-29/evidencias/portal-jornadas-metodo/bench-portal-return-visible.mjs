import {beginInteractionTrace,inspectInteractionTrace} from './portal-gesture-interaction-trace.mjs';
// Local compiled-portal evidence, not production or physical navigation.
// Default: 8 journeys x 3 latencies x (1 excluded warmup + 5 runs).
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { cpus, platform, release, totalmem, tmpdir } from 'node:os';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { courierCaptureCases, tokenOf } from '../scripts/capture-courier-portal.mjs';
import { CdpClient, availablePort, captureOutput, waitForBrowserJson } from '../scripts/check-web-browser-quality.mjs';
import { clickSelector, delay, evaluate, key, launchChromium, requireCount, resolveChromium, stopBrowser, waitForDocument } from '../scripts/bench-delivery-dock.mjs';

const root = process.cwd();
const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const runs = Number(arg('runs') ?? 5), warmups = 1;
const latencies = (arg('latencies') ?? '0,800,3000').split(',').map(Number);
const selected = (arg('journeys') ?? 'return').split(',');
const faults = false;
assert.ok(selected.every(value=>['task','code','method','split','return','receipt','navigate'].includes(value)),'Only predeclared local gesture journeys');
const observeReceiptLoading = arg('observe-receipt-loading') === 'true';
const captureLoading = arg('capture-loading') === 'true';
const out = resolve(arg('out') ?? 'docs/reviews/entregas-v4-2026-09-29/evidencias/portal-jornadas-complementares');
const inputDist = resolve(arg('dist') ?? 'apps/menu/dist');
const traceOut=resolve(arg('trace-out'));assert.ok(traceOut.startsWith(resolve(root,'.tmp')+sep));
const allJourneys = ['task','code','method','split','return','receipt','navigate'];
assert.ok(Number.isInteger(runs) && runs >= 1 && runs <= 5);
assert.ok(latencies.length && latencies.every(value => [0,800,3000].includes(value)));
assert.ok(selected.length && selected.every(value => allJourneys.includes(value)));
const hash = value => createHash('sha256').update(value).digest('hex');
const base = JSON.parse(await readFile('apps/menu/src/courier/fixtures/run.json', 'utf8'));
const fixtureCase = name => {
  const found = courierCaptureCases.find(item => item.id === name);
  assert.ok(found, `Missing fixture ${name}`); return found;
};
const stopId = 'del-1042', nextStopId = 'del-1045';
const stopSelector = `[data-stop="${stopId}"]`;
const codeSelector = `${stopSelector} input[data-action="code"]`;
const paySelector = `details[data-detail="pay:${stopId}"]`;
const state = { startedAt: new Date().toISOString(), status: 'running',
  head: execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), node:process.version,
  inputDist, rawTraceDirectory:traceOut, traceScope:'return-visible-sending-feedback', runsPerCell:runs, excludedWarmupsPerCell:warmups, latencies, journeys:selected,
  environment:{platform:platform(),release:release(),cpu:cpus()[0]?.model,logicalCpus:cpus().length,totalMemoryBytes:totalmem(),viewport:{width:390,height:844,dpr:2},theme:'light',headful:false},
  formalMatrix:!observeReceiptLoading && !captureLoading && runs===5 && latencies.join(',')==='0,800,3000' && selected.join(',')==='return',
  observeReceiptLoading,captureLoading,cells:[], faults:[], diagnostics:[],cleanup:[], limits:[
    'Production assets, synthetic local API and deterministic fixtures; no production payment, physical app switch or external Maps/Waze.',
    'Fresh browser context per run, disabled HTTP cache, shared Chromium process; not cold-process/JIT startup. DPR2,390x844,light.',
    'DOM feedback is a state observation, never paint. rAF/MessageChannel is a proxy, never proof of GPU presentation. Event Timing requires a unique native interactionId; missing remains null.',
    'Network latency is applied to each API response. Busy feedback, terminal DOM, response-body-to-DOM and total elapsed are separate. Initial task opening includes API wait; Agora tab is measured separately.',
    'Instruction reception and browser-history return have no input Event Timing; local DOM clocks and actual pageshow/visibility events are reported instead.',
    'Navigation return uses local away/back history, not an external provider or a300s freeze. BFCache is claimed only for pageshow.persisted; reload is recorded honestly.',
    'Fault scenarios are separate functional/diagnostic journeys. Synthetic idempotency models exact bytes/key and one effect; real concurrent PostgreSQL proof remains the integration suite.',
    'ariaBusyAttributeMs records only a semantic attribute, not visible feedback. visibleLoadingDomMs requires a loading status inside the action region and viewport; its rAF/MessageChannel metric remains a proxy, not paint.',
    'The fault fixture holds the lightweight changes revision at its pre-command value to exercise explicit reconcile; the command journal and direct snapshot keep the committed authoritative state.',
  ] };
await mkdir(out,{recursive:true});await mkdir(traceOut,{recursive:true});
const save = () => writeFile(join(out,'resultados.json'),JSON.stringify(state,null,2)+'\n');
let workspace, server, browser, browserCdp;
const worlds = new Map(), failures=[];

const instrumentation = `(() => {
  const types=PerformanceObserver.supportedEntryTypes;
  const b=globalThis.__journeyBench={events:[],longTasks:[],network:[],lifecycle:[],errors:0,current:null,eventTimingSupported:types.includes('event')};
  addEventListener('error',()=>b.errors++);addEventListener('unhandledrejection',()=>b.errors++);
  for(const name of ['pageshow','pagehide','visibilitychange','focus'])addEventListener(name,e=>b.lifecycle.push({name,at:e.timeStamp,persisted:!!e.persisted,visibility:document.visibilityState}),true);
  b.recordEvents=entries=>b.events.push(...entries.filter(e=>e.interactionId).map(e=>({name:e.name,start:e.startTime,duration:e.duration,id:e.interactionId})));
  if(b.eventTimingSupported){b.eventObserver=new PerformanceObserver(list=>b.recordEvents(list.getEntries()));b.eventObserver.observe({type:'event',durationThreshold:16});}
  if(types.includes('longtask')){b.taskObserver=new PerformanceObserver(list=>b.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))));b.taskObserver.observe({type:'longtask'});}
  const fetchOriginal=globalThis.fetch;
  globalThis.fetch=async function(input,init){
    const path=new URL(input instanceof Request?input.url:String(input),location.href).pathname;
    const item={kind:path.replace(/^.*\\/run\\/[^/]+/,'')||'snapshot',method:init?.method||'GET',start:performance.now(),status:null,headersAt:null,bodyAt:null,error:false};
    b.network.push(item);
    try{const response=await fetchOriginal.call(this,input,init);item.headersAt=performance.now();item.status=response.status;
      for(const kind of ['json','text']){const original=response[kind].bind(response);response[kind]=async()=>{const value=await original();item.bodyAt=performance.now();return value;};}return response;
    }catch(error){item.error=true;item.endedAt=performance.now();throw error;}
  };
  b.arm=(label,selector,predicate,external=false)=>{
    if(predicate())throw new Error('Terminal state already present before '+label);
    const control=selector?document.querySelector(selector):null;
    const scope=control?.closest('[data-stop],.crun-ret,[data-key="runs"],.crun-card')??control;
    b.current={label,selector,predicate,scope,at:external?performance.now():null,domAt:null,busyAt:null,visibleLoadingAt:null,loadingProxyAt:null,expandedAt:null,proxyAt:null,gestures:[],networkStart:b.network.length};
  };
  b.check=()=>{const m=b.current;if(!m||m.at===null)return;
    const control=m.selector?document.querySelector(m.selector):null;
    if(m.busyAt===null&&(control?.matches('[aria-busy="true"]')||m.scope?.querySelector('[aria-busy="true"]')))m.busyAt=performance.now();
    if(m.visibleLoadingAt===null&&control?.matches('[data-action="return"]')&&control.textContent.trim()==='Enviando…'&&(()=>{const r=control.getBoundingClientRect(),s=getComputedStyle(control);return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0&&r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth})()){
      m.visibleLoadingAt=performance.now();m.visibleLoadingText=control.textContent.trim();requestAnimationFrame(()=>{const channel=new MessageChannel();channel.port1.onmessage=()=>{m.loadingProxyAt=performance.now();channel.port1.close();channel.port2.close();};channel.port2.postMessage(null);});
    }
    if(m.expandedAt===null&&control?.getAttribute('aria-expanded')==='true')m.expandedAt=performance.now();
    if(m.domAt===null&&m.predicate()) {m.domAt=performance.now();requestAnimationFrame(()=>{const channel=new MessageChannel();channel.port1.onmessage=()=>{m.proxyAt=performance.now();channel.port1.close();channel.port2.close();};channel.port2.postMessage(null);});}
  };
  for(const name of ['pointerdown','pointerup','click','keydown','keyup','input'])addEventListener(name,e=>{
    const m=b.current;if(!m?.selector||!(e.target instanceof Element)||!e.target.closest(m.selector))return;
    m.gestures.push({name,stamp:e.timeStamp,trusted:e.isTrusted});
    if(m.at===null&&(name==='pointerdown'||name==='keydown'))m.at=e.timeStamp;
    queueMicrotask(b.check);
  },true);
  new MutationObserver(b.check).observe(document,{subtree:true,attributes:true,childList:true,characterData:true});
})();`;

function world(journey, latency) {
  let view = fixtureCase(journey==='return'?'retorno-v4-localizado':journey==='navigate'?'na-porta-v3':'codigo-v4').view(structuredClone(base));
  view.sync.channel='changes-v1';
  const current=()=>view.run.stops.find(item=>item.deliveryId===stopId);
  if(journey.startsWith('fault-'))current().requiresCode=false;
  if(journey==='instruction')current().incidents=[];
  const initialRevision=view.sync.revision;
  const fixtureSha256=hash(JSON.stringify(view));
  const receiptFixture=fixtureCase('corridas-recibo');
  const receipt=receiptFixture.get(`/runs/${view.run.id}/receipt`);
  assert.ok(receipt,'Receipt fixture matches run');
  const counts={snapshot:0,changes:0,runs:0,receipt:0,post:0,return:0,delivery:0,code:0,other:0};
  const commands=[], journal=new Map();
  let effects=0, faultHappened=false;
  async function respond(method,suffix,raw,keyValue) {
    if(method==='GET') {
      if(suffix==='/changes') {counts.changes++;await delay(Math.max(latency,200));return {status:200,body:{revision:journey.startsWith('fault-')?initialRevision:view.sync.revision,serverNow:view.serverNow}};}
      const kind=!suffix?'snapshot':suffix==='/runs'?'runs':suffix===`/runs/${view.run.id}/receipt`?'receipt':'other';counts[kind]++;
      await delay(latency);
      if(!suffix)return {status:200,body:structuredClone(view)};
      if(suffix==='/runs')return {status:200,body:receiptFixture.get('/runs')};
      if(suffix===`/runs/${view.run.id}/receipt`)return {status:200,body:receipt};
      return {status:404};
    }
    counts.post++;
    const kind=suffix==='/return'?'return':suffix.endsWith('/delivered')?'delivery':suffix.endsWith('/code')?'code':'other';
    counts[kind]++;
    assert.ok(keyValue,'Command must contain its idempotency key');
    const signature=hash(suffix+'\0'+raw);
    commands.push({kind,signature,keyHash:hash(keyValue)});
    await delay(latency);
    if(journal.has(keyValue)) {assert.equal(journal.get(keyValue).signature,signature,'Replay changed bytes');return {status:200,body:structuredClone(journal.get(keyValue).view)};}
    if(journey==='fault-before'&&!faultHappened){faultHappened=true;return {status:503,body:{message:'Synthetic unavailable before effect'}};}
    assert.ok(kind==='return'||kind==='delivery','No unexpected mutation');
    if(kind==='return'){view.run.courierReportedReturnAt=view.serverNow;view.run.canReturn=false;}
    else {current().courierReportedDeliveredAt=view.serverNow;current().requiresCode=false;current().canDeliver=false;current().canArrive=false;const next=view.run.stops.find(item=>item.deliveryId===nextStopId);next.canArrive=true;next.canDeliver=true;}
    effects++;view.sync.revision++;
    journal.set(keyValue,{signature,view:structuredClone(view)});
    if(journey==='fault-after'&&!faultHappened){faultHappened=true;return {drop:true};}
    return {status:200,body:structuredClone(view)};
  }
  return {respond,counts,commands,get effects(){return effects;},get view(){return view;},initialRevision,fixtureSha256,
    instruction(){const newer=fixtureCase('ocorrencia-instrucao').view(structuredClone(base)).run.stops.find(item=>item.deliveryId===stopId).incidents;current().incidents=newer;view.sync.revision++;return {revision:view.sync.revision,text:newer[0].instruction.text,seq:newer[0].instruction.seq};},
    updateAddress(){current().address='Rua da retomada medida, 100';view.sync.revision++;return {revision:view.sync.revision,address:current().address};},
  };
}

async function serve(dist,port) {
  const instance=createServer(async(request,response)=>{
    try {
      const url=new URL(request.url??'/','http://127.0.0.1');
      const matched=/^\/api\/public\/v1\/run\/([A-Za-z0-9_-]+)(\/.*)?$/.exec(url.pathname);
      if(matched){const held=worlds.get(matched[1]);assert.ok(held,'Unknown synthetic run');let raw='';for await(const chunk of request)raw+=chunk;
        const result=await held.respond(request.method,matched[2]??'',raw,String(request.headers['idempotency-key']??''));
        if(result.drop){request.socket.destroy();return;}response.writeHead(result.status,{'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify(result.body??{}));return;}
      if(url.pathname==='/local-away'){response.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});response.end('<!doctype html><title>Retorno local de teste</title><p>Histórico local, sem provedor externo.</p>');return;}
      const asset=/^\/pedir\/e\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)?'courier.html':decodeURIComponent(url.pathname).replace(/^\//,'');
      const path=resolve(dist,asset);assert.ok(path.startsWith(resolve(dist)+sep));
      let content;try{content=await readFile(path);}catch(error){if(error.code==='ENOENT'){response.writeHead(404);response.end();return;}throw error;}
      const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'}[extname(path)]??'application/octet-stream';
      response.writeHead(200,{'Content-Type':type});response.end(content);
    } catch(error){if(!response.headersSent)response.writeHead(500,{'Content-Type':'application/json'});response.end(JSON.stringify({message:'Local evidence server error'}));failures.push(String(error.message));}
  });
  await new Promise(done=>instance.listen(port,'127.0.0.1',done));return instance;
}

async function waitPredicate(page,predicate,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){if(await evaluate(page,`Boolean(${predicate})`))return;await delay(25);}throw new Error('Expected journey state did not arrive: '+predicate);}
async function click(page,selector){await requireCount(page,selector,count=>count===1,5000);assert.ok(await clickSelector(page,selector));}
async function arm(page,label,selector,predicate,external=false){await evaluate(page,`__journeyBench.arm(${JSON.stringify(label)},${JSON.stringify(selector)},()=>Boolean(${predicate}),${external})`);}
async function metrics(page,predicate){
  await waitPredicate(page,predicate);await waitPredicate(page,'Number.isFinite(__journeyBench.current?.proxyAt)',5000);await delay(200);
  return evaluate(page,`(()=>{const b=__journeyBench,m=b.current;if(b.eventObserver)b.recordEvents(b.eventObserver.takeRecords());if(b.taskObserver)b.longTasks.push(...b.taskObserver.takeRecords().map(e=>({start:e.startTime,duration:e.duration})));
    const ids=[...new Set(b.events.filter(e=>m.gestures.some(g=>e.name===g.name&&Math.abs(e.start-g.stamp)<2)).map(e=>e.id))],events=ids.length===1?b.events.filter(e=>e.id===ids[0]):[];
    const network=b.network.filter(e=>e.start<=m.domAt&&(e.start>=m.at||(e.bodyAt!==null&&e.bodyAt>=m.at&&e.bodyAt<=m.domAt))),bodies=network.filter(e=>e.bodyAt!==null&&e.bodyAt<=m.domAt&&e.kind!=='/changes').sort((a,b)=>a.bodyAt-b.bodyAt);const body=bodies.at(-1);
    return {label:m.label,visibleLoadingText:m.visibleLoadingText??null,domFeedbackMs:m.domAt===null?null:m.domAt-m.at,ariaBusyAttributeMs:m.busyAt===null?null:m.busyAt-m.at,visibleLoadingDomMs:m.visibleLoadingAt===null?null:m.visibleLoadingAt-m.at,visibleLoadingRafChannelProxyMs:m.loadingProxyAt===null?null:m.loadingProxyAt-m.at,expandedAttributeMs:m.expandedAt===null?null:m.expandedAt-m.at,rafChannelProxyMs:m.proxyAt===null?null:m.proxyAt-m.at,
      responseBodyToDomMs:body?m.domAt-body.bodyAt:null,responseBodyKind:body?.kind??null,eventTimingSupported:b.eventTimingSupported,presentationInteractionMs:events.length?Math.max(...events.map(e=>e.duration)):null,
      presentationMatch:ids.length===1?'unique-interaction':ids.length>1?'ambiguous':m.gestures.length?'no-matching-emitted-entry':'no-input-event',presentationEvents:events,gestures:m.gestures,network,
      longTasks:b.longTasks.filter(e=>e.start+e.duration>m.at&&e.start<=m.domAt),errors:b.errors,overflow:document.documentElement.scrollWidth>innerWidth,lifecycle:b.lifecycle,navigationMode:m.navigationMode??null,
      window:{start:m.at,domAt:m.domAt,end:performance.now()}};})()`);
}
async function measureClick(page,label,selector,predicate){await arm(page,label,selector,predicate);await click(page,selector);return metrics(page,predicate);}
async function measureType(page,label,selector,text){await click(page,selector);
  if(await evaluate(page,`document.querySelector(${JSON.stringify(selector)})?.value!==''`)){await key(page,{key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});await key(page,{key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});}
  await waitPredicate(page,`document.querySelector(${JSON.stringify(selector)})?.value===''`);
  const samples=[];for(const [index,char] of [...text].entries()){const expected=text.slice(0,index+1);const predicate=`document.querySelector(${JSON.stringify(selector)})?.value===${JSON.stringify(expected)}`;await arm(page,label+'-'+(index+1),selector,predicate);await key(page,{key:char,code:'Digit'+char,text:char,windowsVirtualKeyCode:char.charCodeAt(0)});samples.push(await metrics(page,predicate));}return samples;}

const readyPredicate=`document.querySelector('[data-phase="ready"][data-tab="agora"] .crun-main') && document.querySelector(${JSON.stringify(stopSelector+' .crun-stop__addr')})`;
async function executeJourney(page,held,journey,baseUrl,latency,round) {
  const samples=[];
  if(journey==='task') {
    samples.push(await metrics(page,readyPredicate));
    await click(page,'a[data-tab="hoje"]');
    await requireCount(page,'[data-key="main:hoje"]',n=>n===1,5000);
    samples.push(await measureClick(page,'open-agora','a[data-tab="agora"]',readyPredicate));
  } else if(journey==='code') {
    samples.push(...await measureType(page,'code-digit',codeSelector,'147258'));
    const field=await evaluate(page,`(()=>{const el=document.querySelector(${JSON.stringify(codeSelector)});return {value:el.value,selectionStart:el.selectionStart,selectionEnd:el.selectionEnd,focused:el===document.activeElement};})()`);
    assert.deepEqual(field,{value:'147258',selectionStart:6,selectionEnd:6,focused:true});
  } else if(journey==='method'||journey==='split') {
    if(!await evaluate(page,`document.querySelector(${JSON.stringify(paySelector)})?.open`))await click(page,paySelector+' > summary');
    if(journey==='method') {
      const selector='[data-action="pay"][data-method="method:DEBIT_MACHINE"]';
      const predicate=`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed')==='true' && document.querySelector('${stopSelector} .crun-payment-commit')?.textContent.toLowerCase().includes('débito')`;
      samples.push(await measureClick(page,'change-method',selector,predicate));
    } else {
      const split='[data-action="pay"][data-method="mode:split"]';
      samples.push(await measureClick(page,'select-split',split,`document.querySelector('[data-action="pay-amount"]')!==null`));
      await click(page,'[data-action="pay"][data-method="method:CASH"]');
      await click(page,'[data-action="pay"][data-method="method2:DEBIT_MACHINE"]');
      samples.push(...await measureType(page,'split-digit','[data-action="pay-amount"]','35'));
      await waitPredicate(page,`[...document.querySelectorAll('.crun-declare__hint')].some(el=>/35,00.*35,00.*70,00/.test(el.textContent))`);
      assert.equal(await evaluate(page,`document.querySelector('form[data-complete] button[type=submit]').disabled`),false);
    }
  } else if(journey==='navigate') {
    samples.push(await measureClick(page,'open-navigate','details[data-detail="navigator:del-1042"] > summary',`document.querySelector('details[data-detail="navigator:del-1042"]')?.open===true`));
  } else if(journey==='instruction') {
    const text='Toque o interfone 2 e aguarde na portaria';
    const predicate=`document.querySelector('${stopSelector} .crun-inc__say')?.textContent.includes(${JSON.stringify(text)}) && document.querySelector('[data-action="ack"][data-id="inc-1"]')!==null`;
    await arm(page,'receive-server-instruction',null,predicate,true);
    const mutation=held.instruction();
    const measured=await metrics(page,predicate);measured.expectedServerMutation=mutation;
    assert.equal(held.view.sync.revision,held.initialRevision+1);
    assert.equal(held.view.run.stops.find(item=>item.deliveryId===stopId).incidents[0].instruction.acked,false);
    assert.ok(held.counts.snapshot>=2,'Instruction must arrive through snapshot refresh');
    samples.push(measured);
  } else if(journey==='return') {
    samples.push(await measureClick(page,'report-return','[data-action="return"]',`document.querySelector('.crun-ret[data-state="reported"]')!==null && !document.querySelector('[data-action="return"]')`));
    assert.equal(held.effects,1);assert.equal(held.counts.return,1);assert.equal(held.view.run.returnedAt,null);
    assert.ok(held.view.run.courierReportedReturnAt,'Courier reported, store has not confirmed');
  } else if(journey==='receipt') {
    await click(page,'a[data-tab="hoje"]');
    await click(page,'[data-action="runs"]');
    const selector=`[data-action="run"][data-id="${held.view.run.id}"]`;
    await requireCount(page,selector,n=>n===1,20000);
    const before=held.counts.receipt;
    const predicate=`document.querySelector('[data-key="runs"] [data-section="custody"]')?.textContent.includes('114,90') && document.querySelector('[data-key="runs"] [data-section="earnings"]')?.textContent.includes('12,00')`;
    await arm(page,'open-run-receipt',selector,predicate);await click(page,selector);
    let loading;
    if(latency>=800){
      await delay(100);
      loading=await evaluate(page,`(()=>{const control=document.querySelector(${JSON.stringify(selector)}),row=control.closest('li'),messages=[...row.querySelectorAll('[role="status"]')];return {expanded:control.getAttribute('aria-expanded'),busy:control.getAttribute('aria-busy'),hasCustody:!!row.querySelector('[data-section="custody"]'),statusText:messages.map(el=>el.textContent),visualStatusShown:messages.some(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&el.textContent.includes('Carregando'))};})()`);
      state.diagnostics.push({journey,latency,round,loading});
      if(captureLoading){const {data}=await page.send('Page.captureScreenshot',{format:'jpeg',quality:85});await writeFile(join(out,`receipt-loading-${latency}-${round}.jpg`),Buffer.from(data,'base64'));}
      assert.equal(loading.hasCustody,false,'No receipt amounts before its delayed response');
      if(!observeReceiptLoading)assert.equal(loading.visualStatusShown,true,'Receipt needs visible accessible feedback while loading');
    }
    const measured=await metrics(page,predicate);measured.loadingObservation=loading??null;samples.push(measured);
    if(latency>=800&&!observeReceiptLoading){assert.ok(Number.isFinite(measured.visibleLoadingDomMs));assert.ok(Number.isFinite(measured.visibleLoadingRafChannelProxyMs));}
    assert.equal(held.counts.receipt-before,1,'One detail read for opening one receipt');
  } else if(journey==='navigation-back') {
    const updated='Rua da retomada medida, 100';
    const predicate=`document.querySelector('${stopSelector} .crun-stop__addr')?.textContent.includes(${JSON.stringify(updated)})`;
    await evaluate(page,`sessionStorage.setItem('journey-back-address',${JSON.stringify(updated)})`);
    await arm(page,'navigation-back',null,predicate,true);
    const history=await page.send('Page.getNavigationHistory'),entry=history.entries[history.currentIndex];
    await page.send('Page.navigate',{url:baseUrl+'/local-away'});await waitForDocument(page);
    held.updateAddress();const start=performance.now();
    await page.send('Page.navigateToHistoryEntry',{entryId:entry.id});
    await requireCount(page,'[data-phase="ready"] .crun-main',n=>n===1,20000);
    await page.send('Page.bringToFront');
    // Actual history/pageshow is preferred. This explicit focus event is
    // recorded as an emulated local fallback, never an OS/application switch.
    await evaluate(page,`dispatchEvent(new Event('focus'))`);
    await waitPredicate(page,predicate);
    const observedAt=performance.now();
    const measured=await metrics(page,predicate);
    measured.historyReturnThroughObservedDomMs=observedAt-start;
    measured.runnerObservationIntervalMs=25;
    measured.restoredFromBfcache=measured.lifecycle.some(event=>event.name==='pageshow'&&event.persisted);
    measured.explicitFocusFallback=true;
    samples.push(measured);
  } else if(journey.startsWith('fault-')) {
    const terminal=`document.querySelector('[data-stop="${nextStopId}"][data-state="active"], [data-stop="${nextStopId}"][data-state="arrived"]')!==null`;
    const uncertain=`document.querySelector('[data-action="reconcile"]')!==null`;
    samples.push(await measureClick(page,journey+'-uncertain',`[data-action="deliver"][data-id="${stopId}"]`,uncertain));
    assert.equal(held.effects,journey==='fault-after'?1:0,'Correct commit boundary for induced failure');
    samples.push(await measureClick(page,journey+'-reconcile','[data-action="reconcile"]',terminal));
    assert.equal(held.effects,1);assert.equal(held.counts.delivery,2);assert.equal(held.counts.code,0);
    assert.equal(held.commands.length,2);assert.deepEqual(held.commands[0],held.commands[1],'Replay must reuse endpoint/body/key exactly');
  } else throw new Error('Unknown journey');
  for(const measured of samples){assert.equal(measured.errors,0);assert.equal(measured.overflow,false);assert.notEqual(measured.presentationMatch,'ambiguous');assert.ok(Number.isFinite(measured.domFeedbackMs)&&measured.domFeedbackMs>=0);assert.ok(Number.isFinite(measured.rafChannelProxyMs));assert.ok(measured.gestures.every(event=>event.trusted));}
  if(journey!=='return'&&!journey.startsWith('fault-'))assert.equal(held.counts.post,0,'Read/edit journey cannot issue a mutation');
  assert.equal(held.counts.other,0,'No unhandled API surface');
  return {fixtureSha256:held.fixtureSha256,initialRevision:held.initialRevision,samples,counts:{...held.counts},effects:held.effects,commands:held.commands};
}

try {
  workspace=await mkdtemp(join(tmpdir(),'mawall-portal-journeys-'));
  const dist=join(workspace,'dist');await cp(inputDist,dist,{recursive:true});
  const artifacts=[];async function inventory(folder){for(const entry of await readdir(folder,{withFileTypes:true})){const path=join(folder,entry.name);if(entry.isDirectory())await inventory(path);else artifacts.push({path:relative(dist,path).split(sep).join('/'),sha256:hash(await readFile(path))});}}
  await inventory(dist);state.artifacts=artifacts.sort((a,b)=>a.path.localeCompare(b.path));
  const port=await availablePort(),browserPort=await availablePort(),baseUrl=`http://127.0.0.1:${port}`;
  server=await serve(dist,port);
  browser=launchChromium({executable:resolveChromium(),debuggingPort:browserPort,userDataDirectory:join(workspace,'profile'),headful:false,viewport:{width:390,height:844}});
  state.browserPid=browser.pid;
  state.browserArguments=browser.spawnargs;
  const version=await waitForBrowserJson({url:`http://127.0.0.1:${browserPort}/json/version`,timeoutMs:60000,code:'BROWSER_NOT_READY',browser,browserOutput:captureOutput(browser)});
  state.browserVersion=version.Browser;browserCdp=await CdpClient.connect(version.webSocketDebuggerUrl);await save();
  async function runOne(journey,latency,round){
    const id=tokenOf(`${journey}_${latency}_${round}`),held=world(journey,latency);worlds.set(id,held);
    const {browserContextId}=await browserCdp.send('Target.createBrowserContext');let page,result,trace;
    try{
      const {targetId}=await browserCdp.send('Target.createTarget',{url:'about:blank',browserContextId});
      page=await CdpClient.connect(`ws://127.0.0.1:${browserPort}/devtools/page/${targetId}`);
      await page.send('Page.enable');await page.send('Runtime.enable');await page.send('Network.enable');await page.send('Network.setCacheDisabled',{cacheDisabled:true});
      await page.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
      await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
      const init=instrumentation+`\n(() => {
        if(${JSON.stringify(journey)}==='task'&&location.pathname.startsWith('/pedir/e/')){__journeyBench.arm('open-task-navigation',null,()=>Boolean(${readyPredicate}),true);__journeyBench.current.at=0;}
        const backAddress=sessionStorage.getItem('journey-back-address');
        if(backAddress&&location.pathname.startsWith('/pedir/e/')){__journeyBench.arm('navigation-back',null,()=>document.querySelector('${stopSelector} .crun-stop__addr')?.textContent.includes(backAddress),true);__journeyBench.current.at=0;__journeyBench.current.navigationMode='reload-navigation-clock';}
        addEventListener('pageshow',e=>{const address=sessionStorage.getItem('journey-back-address');if(!address||!location.pathname.startsWith('/pedir/e/'))return;
          if(e.persisted){const m=__journeyBench.current;if(m?.label!=='navigation-back'||m.predicate())throw new Error('History measurement was not armed before updated state');m.at=e.timeStamp;m.networkStart=__journeyBench.network.length;m.navigationMode='bfcache-pageshow';}
          __journeyBench.check();},true);
      })();`;
      await page.send('Page.addScriptToEvaluateOnNewDocument',{source:init});
      await page.send('Page.navigate',{url:baseUrl+'/pedir/e/'+id});await waitForDocument(page);
      await requireCount(page,'[data-phase="ready"] .crun-main',n=>n===1,20000);
      const frameId=(await page.send('Page.getFrameTree')).frameTree.frame.id;
      trace=await beginInteractionTrace(page);
      result=await executeJourney(page,held,journey,baseUrl,latency,round);
      const tracePath=join(traceOut,journey+'-'+latency+'-'+round+'.json');
      await trace.stop(tracePath);trace=null;
      for(const sample of result.samples){
        assert.equal(sample.visibleLoadingText,'Enviando…');assert.ok(Number.isFinite(sample.visibleLoadingDomMs));
        const response=sample.network.find(item=>item.method==='POST'&&item.kind==='/return');
        const visiblePageAt=sample.window.start+sample.visibleLoadingDomMs;
        assert.ok(Number.isFinite(response?.bodyAt)&&visiblePageAt<response.bodyAt,'Visible sending text must be observed before its response body');
        sample.trace=await inspectInteractionTrace(tracePath,sample,frameId);
        const event=sample.trace.paired.find(item=>item.type==='click'),proof=sample.trace.proofs.find(item=>item.type==='click');
        const feedback={confirmed:false,visibleText:sample.visibleLoadingText,visiblePageAt,responseBodyAt:response.bodyAt,terminalPageAt:sample.window.domAt};
        if(event&&proof?.confirmed){
          const originUs=event.startUs-event.stamp*1000,presentationPageAt=(proof.presentationUs-originUs)/1000;
          Object.assign(feedback,{originUs,presentationUs:proof.presentationUs,presentationPageAt});
          if(visiblePageAt<=presentationPageAt&&presentationPageAt<response.bodyAt)Object.assign(feedback,{confirmed:true,kind:'visible-sending-before-response',durationMs:(proof.presentationUs-(originUs+sample.window.start*1000))/1000});
          else if(sample.window.domAt<=presentationPageAt)Object.assign(feedback,{confirmed:true,kind:'terminal-return-acknowledgment',durationMs:(proof.presentationUs-(originUs+sample.window.start*1000))/1000});
        }
        sample.trace.feedbackPresentation=feedback;
      }
      return result;
    }catch(error){
      let browserDiagnostic=null;
      try{if(page)browserDiagnostic=await evaluate(page,`(()=>{const b=globalThis.__journeyBench,m=b?.current;return {network:b?.network,events:b?.events,lifecycle:b?.lifecycle,errors:b?.errors,measurement:m?{label:m.label,at:m.at,domAt:m.domAt,proxyAt:m.proxyAt,gestures:m.gestures}:null,reconcileControls:document.querySelectorAll('[data-action="reconcile"]').length,activeStates:[...document.querySelectorAll('[data-stop]')].map(el=>({id:el.dataset.stop,state:el.dataset.state}))};})()`);}catch(diagnosticError){browserDiagnostic={error:String(diagnosticError.message)};}
      state.diagnostics.push({journey,latency,round,failure:String(error.message),counts:{...held.counts},effects:held.effects,commands:held.commands,revision:held.view.sync.revision,browserDiagnostic});
      await save();throw error;
    }finally{
      if(trace&&page)await trace.stop(join(traceOut,'failed-'+journey+'-'+latency+'-'+round+'.json')).catch(error=>failures.push('Trace cleanup: '+error.message));
      try{page?.close();await browserCdp.send('Target.disposeBrowserContext',{browserContextId});if(result)result.contextCleanup='passed';}
      finally{worlds.delete(id);}
    }
  }
  for(const latency of latencies)for(const journey of selected){const cell={journey,latency,runs:[],warmups:[]};state.cells.push(cell);
    for(let round=0;round<runs+warmups;round++){const result=await runOne(journey,latency,round);(round<warmups?cell.warmups:cell.runs).push(result);await save();console.log(`${journey} latency=${latency} round=${round} passed`);}}
  if(faults)for(const latency of latencies)for(const journey of ['fault-before','fault-after']){state.faults.push({journey,latency,...await runOne(journey,latency,0)});await save();}
  state.status='passed-functional-measurements-recorded';
}catch(error){failures.push(String(error.stack??error));state.status='failed';}
finally{
  async function cleanup(name,operation){try{await operation();state.cleanup.push({name,status:'passed'});}catch(error){state.cleanup.push({name,status:'failed'});failures.push(name+': '+error.message);}}
  await cleanup('browser',async()=>{try{if(browserCdp)await browserCdp.send('Browser.close');}finally{browserCdp?.close();await stopBrowser(browser);}});
  await cleanup('fixture-server',async()=>{if(server){server.closeIdleConnections();await new Promise((done,reject)=>server.close(error=>error?reject(error):done()));}});
  await cleanup('owned-workspace',async()=>{if(!workspace)return;assert.ok(resolve(workspace).startsWith(resolve(tmpdir())+sep)&&basename(workspace).startsWith('mawall-portal-journeys-'));await rm(workspace,{recursive:true,force:true});});
  const retained=state.cells.flatMap(cell=>cell.runs.flatMap(run=>run.samples)).filter(sample=>sample.gestures.length);
  state.traceCoverage={retained:retained.length,presentationConfirmed:retained.filter(sample=>sample.trace?.presentationConfirmed).length,valueChangePresented:retained.filter(sample=>sample.trace?.valueChangePresentation?.confirmed).length,notAllEndpointsPresented:retained.filter(sample=>!sample.trace?.presentationConfirmed).length,gestureMeasurementComplete:retained.filter(sample=>sample.trace?.gestureMeasurementComplete).length,allGesturesMeasured:retained.length>0&&retained.every(sample=>sample.trace?.gestureMeasurementComplete),allRetainedPresented:retained.length>0&&retained.every(sample=>sample.trace?.presentationConfirmed)};
  state.traceCoverage.feedbackDomComplete=retained.filter(sample=>sample.visibleLoadingText==='Enviando…'&&Number.isFinite(sample.visibleLoadingDomMs)).length;
  state.traceCoverage.feedbackPaintComplete=retained.filter(sample=>sample.trace.feedbackPresentation?.confirmed).length;
  state.finishedAt=new Date().toISOString();state.failures=failures;if(failures.length){state.status='failed';process.exitCode=1;}await save();
}
