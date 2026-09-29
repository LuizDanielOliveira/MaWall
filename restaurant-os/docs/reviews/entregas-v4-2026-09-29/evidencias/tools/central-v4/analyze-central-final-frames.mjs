import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const base='docs/reviews/entregas-v4-2026-09-29/evidencias/perf-depois/linux-controlado-final/frames';
const quality=JSON.parse(readFileSync('docs/reviews/entregas-v4-2026-09-29/evidencias/perf-depois/linux-controlado-final/qualidade/cenario-qualidade.json','utf8'));
const parse=path=>JSON.parse(readFileSync(path,'utf8'));
const run=(...args)=>{const result=spawnSync(process.execPath,args,{stdio:['ignore','ignore','inherit'],windowsHide:true});if(result.status!==0)throw Error('Analysis failed: '+args[0]);};
const result={method:'All predeclared five measured traces per mode; warmups excluded. Every rAF callback is measured whole and grouped by timestamp. Renderer upper bound includes script/style/layout and unknown work; whole tasks remain separately visible. No mean substitutes p95, no null is dropped, no timing from instrumented runs replaces uninstrumented quality. Raw traces remain local, input hashes in each sanitized report.',modes:[]};
for(const mode of ['full','lite','auto']){
  const folder=base+'/'+mode,report=parse(folder+'/dock-pico.json');
  const measured=report.runs.filter(row=>!row.warmup);
  const control=quality.result.modes.find(row=>row.quality===mode);
  if(measured.length!==5||report.runs.filter(row=>row.warmup).length!==1||control.runs.length!==5||control.warmups.length!==1)throw Error('Incomplete five-run cell');
  mkdirSync(folder+'/analysis',{recursive:true});
  run('.tmp/summarize-raf-probe.mjs',folder+'/dock-pico.json',folder+'/analysis/raf-groups.json');
  const raf=parse(folder+'/analysis/raf-groups.json');
  const rows=[];
  for(let index=1;index<=5;index++){
    const file=folder+'/analysis/trace-'+index+'.json';
    run('.tmp/summarize-central-frames.mjs','.tmp/central-v4-final-frame-traces/'+mode+'-pico-'+index+'.json',file);
    const trace=parse(file),sample=measured[index-1];
    if(sample.errors?.length||sample.requestsOutsideAllowlist?.length||sample.frameProbe.windows.some(window=>window.overflow))throw Error('Invalid sample');
    rows.push({index,inventory:sample.inventory,mapDiag:sample.mapDiag,counts:sample.counts,traceSha256:trace.traceSha256,windows:trace.windows.map(window=>({name:window.name,frameIntervalMs:window.frameIntervalMs,drawIntervalMs:window.drawIntervalMs,drawWorkMs:window.drawWorkMs,drawConservativeOwnMs:window.drawConservativeOwnMs,drawAppFunctionMs:window.drawAppFunctionMs,integralTaskMs:window.integralTaskMs,draws:window.draws,presentations:window.presentations,raf:raf.runs[index-1].windows.find(value=>value.name===window.name)}))});
  }
  result.modes.push({mode,control:control.runs.map(row=>({inventory:row.inventory,idle:row.idle,gestures:row.gestures,mapDiag:row.mapDiag,counts:row.counts,errors:row.errors})),rows});
}
writeFileSync(base+'/summary.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result.modes.map(mode=>({mode:mode.mode,runs:mode.rows.map(row=>({index:row.index,windows:row.windows.map(window=>({name:window.name,drawOwnP95:window.drawConservativeOwnMs.p95,drawIntervalP95:window.drawIntervalMs.p95,appCallbackP95:window.raf.applicationMs.p95,callbackMax:window.raf.maxCallbackMs,taskMax:window.integralTaskMs.max}))}))})),null,2));
