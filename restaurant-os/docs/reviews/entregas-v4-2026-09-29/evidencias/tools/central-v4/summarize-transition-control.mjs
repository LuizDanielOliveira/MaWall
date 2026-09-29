import {readFileSync,writeFileSync} from 'node:fs';
const base='docs/reviews/entregas-v4-2026-09-29/evidencias/perf-depois/linux-controlado-final/transition-control';
const parse=p=>JSON.parse(readFileSync(p,'utf8'));
const rows=['baseline','native-opacity'].map(mode=>{
 const report=parse(`${base}/${mode}/dock-pico.json`),measured=report.runs.filter(row=>!row.warmup);
 if(measured.length!==1||report.runs.filter(row=>row.warmup).length!==1)throw Error('Sample count changed');
 const sample=measured[0],trace=parse(`${base}/${mode}/frames.json`),explain=parse(`${base}/${mode}/explanation.json`),pan=explain.phases.find(p=>p.phase==='bench:gestures:mapa'),transitions=sample.transitionControl;
 if(transitions.overflow||sample.runtimeErrors.length||sample.requestsOutsideAllowlist.length)throw Error('Invalid diagnostic');
 return {mode,traceSha256:trace.traceSha256,transitions:{count:transitions.count,opacity:transitions.rows.filter(row=>row.property==='opacity').reduce((sum,row)=>sum+row.count,0),observerOverheadMs:transitions.overheadMs,tileTransition:transitions.tileTransition},map:{markers:transitions.markers,canvas:transitions.canvas,inventory:sample.inventory},pan:{wholeDrawOwnMs:pan.wholeDrawOwnMs,drawAppMs:pan.drawAppMs,react:pan.functionsBySource.find(row=>row.url.includes('/assets/react-dom')),eventDispatchMs:pan.byKind.EventDispatch,styleMs:pan.byKind.UpdateLayoutTree,layoutMs:pan.byKind.Layout,layerizeMs:pan.byKind.Layerize},windows:trace.windows.map(window=>({name:window.name,drawConservativeOwnMs:window.drawConservativeOwnMs,drawIntervalMs:window.drawIntervalMs,taskMaxMs:window.integralTaskMs.max}))};
});
writeFileSync(`${base}/summary.json`,JSON.stringify({method:'Predeclared causal diagnostic, 1 warm-up plus 1 measured per cell. All content and SDK motion retained; only duplicate opacity CSS transition removed in second cell. Histograms bounded and sampled identically. No five-run acceptance or overhead subtraction; this patch alone does not approve frame budgets.',rows},null,2)+'\n');
console.log(JSON.stringify(rows.map(row=>({mode:row.mode,transitions:row.transitions,pan:row.pan,windows:row.windows.map(window=>({name:window.name,ownP95:window.drawConservativeOwnMs.p95,drawP95:window.drawIntervalMs.p95}))})),null,2));
