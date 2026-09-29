import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const inputs=[['before-single-render','.tmp/portal-before-render-portal-0-1.json'],['after-single-render','.tmp/portal-after-render-portal-0-1.json'],['forms-final','.tmp/portal-forms-approved-portal-0-1.json']];
const metric=xs=>{const a=xs.map(x=>x.dur/1000).sort((a,b)=>a-b);return{count:a.length,totalMs:a.reduce((a,b)=>a+b,0),p50Ms:a.length?a[Math.ceil(a.length*.5)-1]:null,p95Ms:a.length?a[Math.ceil(a.length*.95)-1]:null,maxMs:a.at(-1)??null}};
const reports=inputs.map(([label,path])=>{
 const raw=readFileSync(path),all=JSON.parse(raw).traceEvents;
 const thread=all.find(e=>e.name==='thread_name'&&e.args?.name==='CrRendererMain');
 if(!thread)throw new Error('Renderer main thread absent');
 const events=all.filter(e=>e.pid===thread.pid&&e.tid===thread.tid);
 const profiles=all.filter(e=>e.pid===thread.pid&&e.name==='ProfileChunk'),nodes=new Map(profiles.flatMap(e=>e.args?.data?.cpuProfile?.nodes??[]).map(n=>[n.id,n]));
 const counts=new Map();for(const p of profiles)for(const n of p.args?.data?.cpuProfile?.samples??[])counts.set(n,(counts.get(n)??0)+1);
 const own=(url)=>/\/assets\/courier-[\w-]+\.js(?:$|\?)/.test(url??'');
 const safeUrl=url=>!url?'':own(url)?url.split('/assets/')[1].split('?')[0]:url.startsWith('chrome-extension:')?'chrome-extension':url.includes('kaspersky')?'host-security-script':url.startsWith('http')?'external-or-harness-script':url;
 const kinds=['RunTask','EventDispatch','FunctionCall','ParseHTML','UpdateLayoutTree','Layout','Paint','MinorGC','MajorGC'];
 return{label,trace:path,sha256:createHash('sha256').update(raw).digest('hex'),bytes:raw.length,
  mainThread:thread.tid,
  categories:Object.fromEntries(kinds.map(k=>[k,metric(events.filter(e=>e.ph==='X'&&e.name===k&&typeof e.dur==='number'))])),
  eventTypes:Object.fromEntries([...new Set(events.filter(e=>e.name==='EventDispatch').map(e=>e.args?.data?.type))].filter(Boolean).map(type=>[type,metric(events.filter(e=>e.name==='EventDispatch'&&e.ph==='X'&&e.args?.data?.type===type))])),
  ownSelfSampleCount:[...counts].reduce((n,[id,count])=>n+(own(nodes.get(id)?.callFrame?.url)?count:0),0),
  allSelfSampleCount:[...counts.values()].reduce((a,b)=>a+b,0),
  topSelfSamples:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,25).map(([id,count])=>{const f=nodes.get(id)?.callFrame;return{samples:count,function:f?.functionName,url:safeUrl(f?.url),line:f?.lineNumber,column:f?.columnNumber}}),
  marks:events.filter(e=>e.cat?.includes('blink.user_timing')&&e.name.startsWith('portal:')).map(e=>({name:e.name,ts:e.ts})),
  caveat:'Diagnostic trace with profiler overhead and concurrent validation. Category durations overlap and must not be added. CPU samples are sampled attribution, not exact per-function wall time. Forms run explicitly collects garbage after its gestures; whole-run GC/task maxima include that harness work. Not a five-run latency-budget approval.'};
});
writeFileSync('docs/reviews/entregas-v4-2026-09-29/evidencias/portal-trace-attribution.json',JSON.stringify(reports,null,2)+'\n');
console.log(JSON.stringify(reports.map(({label,categories,ownSelfSampleCount})=>({label,categories,ownSelfSampleCount}))));
