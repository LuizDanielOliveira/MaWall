import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {percentiles} from '../scripts/lib/bench-report.mjs';
const raw=readFileSync(process.argv[2]);
const {traceEvents:events}=JSON.parse(raw);
const mapCall=events.find(x=>x.name==='FunctionCall'&&/\/assets\/LeafletDeliveryMap-/.test(x.args?.data?.url??''));
if(!mapCall)throw new Error('No real Leaflet application call found in trace');
const {pid,tid}=mapCall;
const main=events.filter(x=>x.pid===pid&&x.tid===tid);
const compositor=events.filter(x=>x.pid===pid);
const layers=new Map();for(const event of compositor.filter(x=>x.name==='BeginFrame'))layers.set(event.args?.layerTreeId,(layers.get(event.args?.layerTreeId)??0)+1);
const layer=[...layers].sort((a,b)=>b[1]-a[1])[0]?.[0];
const begins=[...new Set(compositor.filter(x=>x.name==='BeginFrame'&&x.args?.layerTreeId===layer).map(x=>x.ts))].sort((a,b)=>a-b);
const union=(ranges)=>{const merged=[];for(const [a,b] of ranges.sort((x,y)=>x[0]-y[0])){const last=merged.at(-1);if(last&&a<=last[1])last[1]=Math.max(b,last[1]);else merged.push([a,b]);}return merged;};
const rangesFor=predicate=>union(main.filter(x=>x.ph==='X'&&x.dur>0&&predicate(x)).map(x=>[x.ts,x.ts+x.dur]));
// An intentionally conservative upper bound: includes app, SDK, benchmark
// and any injected host scripts. No external script is silently subtracted.
const allWork=rangesFor(x=>['FunctionCall','EvaluateScript','RunMicrotasks','EventDispatch','UpdateLayoutTree','Layout'].includes(x.name));
const appFunctions=rangesFor(x=>x.name==='FunctionCall'&&/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/assets\//.test(x.args?.data?.url??''));
const foreignFunctions=rangesFor(x=>x.name==='FunctionCall'&&/^https?:/.test(x.args?.data?.url??'')&&!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/assets\//.test(x.args?.data?.url??''));
const subtract=(ranges,removed)=>{const out=[];for(const [start,end] of ranges){let cursor=start;for(const [a,b] of removed){if(b<=cursor)continue;if(a>=end)break;if(a>cursor)out.push([cursor,Math.min(a,end)]);cursor=Math.max(cursor,b);if(cursor>=end)break;}if(cursor<end)out.push([cursor,end]);}return out;};
// Start with ALL work (including EventDispatch/EvaluateScript), then remove
// only known foreign callbacks outside app callbacks/style/layout/microtasks.
// Unknown work remains counted; synchronous app calls nested in a foreign
// callback are protected. This is an upper bound, not an exact allocation.
const protectedOwn=union([...appFunctions,...rangesFor(x=>['UpdateLayoutTree','Layout','RunMicrotasks'].includes(x.name))]);
const solelyForeign=subtract(foreignFunctions,protectedOwn);
const attributedOwnUpper=subtract(allWork,solelyForeign);
const overlap=(ranges,start,end)=>ranges.reduce((sum,[a,b])=>sum+Math.max(0,Math.min(end,b)-Math.max(start,a)),0)/1000;
const markers=events.filter(x=>/^central-v4:(idle|gestures):(start|end)$/.test(x.name));
const windows=markers.length?['idle','gestures'].map(name=>({name,start:markers.find(x=>x.name===`central-v4:${name}:start`)?.ts,end:markers.find(x=>x.name===`central-v4:${name}:end`)?.ts})).filter(x=>x.start&&x.end):[{name:'whole-trace-diagnostic',start:begins[0],end:begins.at(-1)}];
const result={traceSha256:createHash('sha256').update(raw).digest('hex'),traceBytes:raw.length,pid,tid,layerTreeId:layer,
 method:{frame:'BeginFrame intervals only describe occupancy of rendering opportunities; they must NOT approve a per-frame work budget because a long task spans many opportunities. DrawFrame intervals separately describe work between actual compositor draws.',work:'Union of main-thread FunctionCall/EvaluateScript/RunMicrotasks/EventDispatch/UpdateLayoutTree/Layout intervals avoids nesting double count. Draw-frame totals are not capped to nominal refresh intervals. Integral task durations and native rAF callback groups are reported separately to expose long tasks.',ownBudget:'allScriptStyleLayoutMs includes app, SDK, benchmark and host injection. conservativeOwnMs starts with that union, including EventDispatch/EvaluateScript, and subtracts only known foreign callback ranges outside protected app/style/layout/microtask ranges; unknown work remains included. This is an upper bound, not exact attribution. appFunctionMs alone is not total app cost. GPU raster/compositor work is addressed by draw/presentation timing, not this main-thread subtotal.',presentation:'DrawFrame and AnimationFrame::Presentation from Chromium. Headless GPU pipeline is not a physical phone/display or field INP.',profiling:'Separate trace run; no V8 CPU sampling or invalidation stacks in the prepared lightweight capture. Profiling overhead is retained, never subtracted.'},windows:[]};
for(const w of windows){
 const frames=[];for(let i=1;i<begins.length;i++){const start=begins[i-1],end=begins[i];if(start<w.start||end>w.end)continue;frames.push({startUs:start,intervalMs:(end-start)/1000,allScriptStyleLayoutMs:overlap(allWork,start,end),appFunctionMs:overlap(appFunctions,start,end),foreignFunctionMs:overlap(foreignFunctions,start,end)});}
 const times=name=>[...new Set(compositor.filter(x=>x.name===name&&x.ts>=w.start&&x.ts<=w.end&&(name!=='DrawFrame'||x.args?.layerTreeId===layer)).map(x=>x.ts))].sort((a,b)=>a-b);
 const intervals=a=>a.slice(1).map((x,i)=>(x-a[i])/1000);
 const draws=times('DrawFrame');const presentations=times('AnimationFrame::Presentation');
 const drawWork=draws.slice(1).map((end,i)=>({startUs:draws[i],intervalMs:(end-draws[i])/1000,allScriptStyleLayoutMs:overlap(allWork,draws[i],end),appFunctionMs:overlap(appFunctions,draws[i],end),foreignFunctionMs:overlap(foreignFunctions,draws[i],end),conservativeOwnMs:overlap(attributedOwnUpper,draws[i],end)}));
 const completeTasks=main.filter(x=>x.ph==='X'&&x.name==='RunTask'&&x.ts>=w.start&&x.ts+x.dur<=w.end).map(x=>x.dur/1000);
 const drops=new Set(compositor.filter(x=>x.name==='DroppedFrame'&&x.args?.layerTreeId===layer&&x.ts>=w.start&&x.ts<=w.end).map(x=>x.args?.frameSeqId));
 result.windows.push({...w,frameCount:frames.length,frameIntervalMs:percentiles(frames.map(x=>x.intervalMs)),opportunityOccupancyMs:percentiles(frames.map(x=>x.allScriptStyleLayoutMs)),drawWorkMs:percentiles(drawWork.map(x=>x.allScriptStyleLayoutMs)),drawAppFunctionMs:percentiles(drawWork.map(x=>x.appFunctionMs)),drawConservativeOwnMs:percentiles(drawWork.map(x=>x.conservativeOwnMs)),drawForeignFunctionMs:percentiles(drawWork.map(x=>x.foreignFunctionMs)),integralTaskMs:percentiles(completeTasks),drawIntervalMs:percentiles(intervals(draws)),presentationIntervalMs:percentiles(intervals(presentations)),draws:draws.length,presentations:presentations.length,droppedFrameIds:drops.size,drawWork,frames});
}
writeFileSync(process.argv[3],JSON.stringify(result,null,2)+'\n');
console.log(result.windows.map(({frames,...w})=>w));
