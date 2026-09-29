import {readFileSync,writeFileSync} from 'node:fs';
const [rawPath,summaryPath,outPath]=process.argv.slice(2);
const events=JSON.parse(readFileSync(rawPath,'utf8')).traceEvents;
const summary=JSON.parse(readFileSync(summaryPath,'utf8'));
const main=events.filter(e=>e.pid===summary.pid&&e.tid===summary.tid);
const phases=main.filter(e=>e.name.startsWith('bench:gestures:')).sort((a,b)=>a.ts-b.ts);
const end=summary.windows.find(w=>w.name==='gestures').end;
const rows=phases.map((mark,i)=>{
 const groups=new Map(),stop=phases[i+1]?.ts??end;
 for(const e of main.filter(e=>e.name==='FunctionCall'&&e.ph==='X'&&e.ts>=mark.ts&&e.ts<stop)){
  const d=e.args?.data??{},k=JSON.stringify([d.url,d.functionName,d.lineNumber,d.columnNumber]);
  let g=groups.get(k);if(!g){g={url:d.url,name:d.functionName,line:d.lineNumber,column:d.columnNumber,count:0,totalMs:0,maxMs:0};groups.set(k,g)};
  g.count++;g.totalMs+=(e.dur??0)/1000;g.maxMs=Math.max(g.maxMs,(e.dur??0)/1000);
 }
 return {phase:mark.name,groups:[...groups.values()].sort((a,b)=>b.totalMs-a.totalMs)};
});
writeFileSync(outPath,JSON.stringify({method:'Every FunctionCall grouped by recorded URL/name/offset per marked phase. Sums are not unioned across nested calls and are diagnostic only; no own-work or frame approval from this table.',traceSha256:summary.traceSha256,rows},null,2)+'\n');
console.log(JSON.stringify(rows.map(r=>({phase:r.phase,groups:r.groups.slice(0,8)})),null,2));
