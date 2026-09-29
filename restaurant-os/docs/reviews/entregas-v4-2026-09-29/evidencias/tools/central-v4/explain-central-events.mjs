import {readFileSync,writeFileSync} from 'node:fs';
const events=JSON.parse(readFileSync(process.argv[2],'utf8')).traceEvents;
const summary=JSON.parse(readFileSync(process.argv[3],'utf8'));
const main=events.filter(e=>e.pid===summary.pid&&e.tid===summary.tid);
const phases=main.filter(e=>e.name.startsWith('bench:gestures:')).sort((a,b)=>a.ts-b.ts);
const gestures=summary.windows.find(w=>w.name==='gestures');
const result=phases.map((phase,index)=>{const start=phase.ts,end=phases[index+1]?.ts??gestures.end,items=main.filter(e=>e.name==='EventDispatch'&&e.ts>=start&&e.ts<end);const types=[...new Set(items.map(e=>e.args?.data?.type))];return {phase:phase.name,events:types.map(type=>{const rows=items.filter(e=>e.args?.data?.type===type);return {type,n:rows.length,totalMs:rows.reduce((s,e)=>s+(e.dur||0),0)/1000,maxMs:Math.max(...rows.map(e=>e.dur||0))/1000};}).sort((a,b)=>b.n-a.n)};});
writeFileSync(process.argv[4],JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
