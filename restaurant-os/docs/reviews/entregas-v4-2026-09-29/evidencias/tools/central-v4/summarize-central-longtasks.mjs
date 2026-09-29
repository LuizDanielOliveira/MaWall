import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const raw=readFileSync(process.argv[2]);
const {traceEvents:events}=JSON.parse(raw);
const anchor=events.find(x=>x.name==='FunctionCall'&&/\/assets\/LeafletDeliveryMap-/.test(x.args?.data?.url??''));
if(!anchor)throw Error('No real Leaflet callback in trace');
const main=events.filter(x=>x.pid===anchor.pid&&x.tid===anchor.tid);
const scrub=url=>url?.split('?')[0].replace(/127\.0\.0\.1:\d+/,'127.0.0.1:<preview>');
const names=['FunctionCall','EventDispatch','UpdateLayoutTree','Layout','RunMicrotasks','Paint','PrePaint','EvaluateScript','Rasterize','HitTest'];
const tasks=main.filter(x=>x.ph==='X'&&x.name==='RunTask'&&x.dur>=50000);
const union=ranges=>{let end=-Infinity,sum=0;for(const [a,b] of ranges.sort((x,y)=>x[0]-y[0])){sum+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}return sum/1000;};
const result={recordedAt:new Date().toISOString(),traceSha256:createHash('sha256').update(raw).digest('hex'),traceBytes:raw.length,pid:anchor.pid,tid:anchor.tid,
 method:'Exact complete main-thread RunTasks at least 50 ms, with nested work and function attribution from the same trace. Durations include diagnostic overhead; concurrency is declared by the linked execution manifest. This is not an uninstrumented temporal acceptance run. Nested event durations must not be summed; per-kind union and coverage union are reported. Missing function attribution is unknown, never classified as external by default.',
 tasks:tasks.map(task=>{
 const children=main.filter(x=>x.ph==='X'&&x.dur>0&&x.ts>=task.ts&&x.ts+x.dur<=task.ts+task.dur&&names.includes(x.name));
 const byKind=Object.fromEntries(names.map(name=>[name,union(children.filter(x=>x.name===name).map(x=>[x.ts,x.ts+x.dur]))]));
 const controllers=main.filter(x=>x.ph==='X'&&x.name==='ThreadControllerImpl::RunTask'&&x.ts>=task.ts&&x.ts+x.dur<=task.ts+task.dur);
 return {startUs:task.ts,durationMs:task.dur/1000,threadDurationMs:task.tdur==null?null:task.tdur/1000,controllerTasks:controllers.map(x=>({durationMs:x.dur/1000,threadDurationMs:x.tdur==null?null:x.tdur/1000,source:x.args})),coveredMs:union(children.map(x=>[x.ts,x.ts+x.dur])),byKind,events:children.sort((a,b)=>b.dur-a.dur).slice(0,20).map(x=>({name:x.name,durationMs:x.dur/1000,type:x.args?.data?.type,function:x.args?.data?.functionName,url:scrub(x.args?.data?.url),line:x.args?.data?.lineNumber,elementCount:x.args?.elementCount??x.args?.data?.elementCount,beginData:x.name==='Layout'?x.args?.beginData:undefined}))};
 })};
writeFileSync(process.argv[3],JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
