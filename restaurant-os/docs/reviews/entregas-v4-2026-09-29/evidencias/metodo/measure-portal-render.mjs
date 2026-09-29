import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Session } from 'node:inspector/promises';
import { createHash } from 'node:crypto';
import { buildApp, renderApp, renderAppFragment } from '../apps/menu/src/courier/render.ts';
import { parseRunView } from '../apps/menu/src/courier/api.ts';
import { initialState, reduce } from '../apps/menu/src/courier/state.ts';
import { patch } from '../apps/menu/src/courier/patch.ts';
import { courierCaptureCases } from '../scripts/capture-courier-portal.mjs';
import { environmentInfo } from '../scripts/lib/bench-report.mjs';
const { JSDOM } = createRequire(new URL('../apps/web/package.json',import.meta.url))('jsdom');
const raw=await readFile(new URL('../apps/menu/src/courier/fixtures/run.json',import.meta.url),'utf8');
const fixture=courierCaptureCases.find(c=>c.id==='na-porta-v3').view(JSON.parse(raw));
const view=parseRunView(fixture);
const initial=reduce(initialState(),{type:'snapshot',view,receivedAt:1000,generation:0,startedEpoch:0});
const env={nowPerf:1000,timeZone:'America/Sao_Paulo'};
const cases=[
 ['connection',(i)=>({...initial,sync:{...initial.sync,connection:i%2?'offline':'live'}})],
 ['code',(i)=>({...initial,codeDraft:{stopId:'del-1042',value:i%2?'147258':'14725'}})],
 ['payment',(i)=>reduce(initial,{type:'pay',stopId:'del-1042',field:'mode',value:i%2?'partial':'split'})],
 ['incident',(i)=>({...initial,incident:{stopId:'del-1042',kind:i%2?'ORDER_PROBLEM':'PAYMENT_PROBLEM',reason:i%2?'DAMAGED':'OTHER',note:'Relato sintetico de medicao'}})],
];
const modes=['duplicate-generation-replay','single-generation'];
const samples=[];
const summarize=a=>{a=[...a].sort((a,b)=>a-b);return{count:a.length,p50:a[Math.ceil(a.length*.5)-1],p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1)}};
const inspector=new Session();inspector.connect();
await inspector.post('HeapProfiler.startSampling',{samplingInterval:16384,includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
for(const mode of modes)for(const [name,stateAt]of cases){
 const dom=new JSDOM('<!doctype html><main id="root"></main>');
 const root=dom.window.document.getElementById('root');
 root.append(buildApp(stateAt(0),env).fragment(dom.window.document));
 try{
  for(let i=0;i<45;i++){
   const state=stateAt(i),before=process.memoryUsage().heapUsed;
   const t0=performance.now();
   const output=mode==='single-generation'?buildApp(state,env):{html:renderApp(state,env)};
   const t1=performance.now();
   const next=mode==='single-generation'?output.fragment(dom.window.document):renderAppFragment(state,env,dom.window.document);
   const t2=performance.now();
   assert.ok(root.firstElementChild&&next.firstElementChild);
   patch(root.firstElementChild,next.firstElementChild);
   const t3=performance.now();
   if(i>=15)samples.push({mode,scenario:name,generationMs:t1-t0,fragmentMs:t2-t1,patchMs:t3-t2,totalMs:t3-t0,htmlBytes:Buffer.byteLength(output.html),netHeapBeforeCollectionBytes:process.memoryUsage().heapUsed-before,nodes:root.querySelectorAll('*').length});
  }
 }finally{dom.window.close()}
}
const {profile}=await inspector.post('HeapProfiler.stopSampling');inspector.disconnect();
const allocations=[];
const visit=n=>{const f=n.callFrame;if(n.selfSize&&f.url.includes('/courier/'))allocations.push({function:f.functionName,file:f.url.split('/courier/')[1],line:f.lineNumber+1,sampledSelfBytes:n.selfSize});for(const child of n.children??[])visit(child)};visit(profile.head);
const summary=modes.flatMap(mode=>cases.map(([scenario])=>{const group=samples.filter(s=>s.mode===mode&&s.scenario===scenario);return{mode,scenario,generationMs:summarize(group.map(s=>s.generationMs)),fragmentMs:summarize(group.map(s=>s.fragmentMs)),patchMs:summarize(group.map(s=>s.patchMs)),totalMs:summarize(group.map(s=>s.totalMs)),htmlBytes:group.map(s=>s.htmlBytes),nodes:group.map(s=>s.nodes)}}));
await writeFile('docs/reviews/entregas-v4-2026-09-29/evidencias/portal-render-cost.json',JSON.stringify({environment:environmentInfo(process.cwd()),fixtureSha256:createHash('sha256').update(raw).digest('hex'),warmupPerCell:15,samplesPerCell:30,summary,samples,sampledOwnAllocations:allocations.sort((a,b)=>b.sampledSelfBytes-a.sampledSelfBytes),limits:['Node22 + JSDOM mechanism diagnostic, not browser layout/paint/input latency. Ran alongside validation; does not approve timing budgets.','Duplicate-generation-replay reproduces the pre-fix call path using the same current renderer; it is not a V3 artifact measurement. Its fragmentMs includes the redundant HTML generation.','Heap sampling interval16KiB covers both paths combined and is approximate, not total allocations. Net heap deltas may be negative due to collection. No claim of allocation reduction is derived from them.','Browser compiled-artifact traces provide separate real ParseHTML/Layout/GC evidence.']},null,2)+'\n');
console.log(JSON.stringify(summary.map(({mode,scenario,totalMs})=>({mode,scenario,totalMs}))));
