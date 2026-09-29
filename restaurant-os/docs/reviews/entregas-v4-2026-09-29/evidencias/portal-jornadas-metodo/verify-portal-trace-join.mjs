import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {inspectInteractionTrace,presentationProof} from './portal-interaction-trace.mjs';
const folder=process.argv[2];
const state=JSON.parse(await readFile(join(folder,'resultados.json'),'utf8'));
const records=[];
for(const cell of state.cells)for(const sample of [...cell.warmups,...cell.runs]){
  const revised=await inspectInteractionTrace(sample.trace.path,sample,sample.trace.frameId);
  assert.equal(revised.presentationConfirmed,true,JSON.stringify(revised.proofs));
  const events=JSON.parse(await readFile(sample.trace.path,'utf8')).traceEvents;
  const reject=(name,list,paired=revised.paired)=>{
    assert.equal(presentationProof(list,paired).every(item=>item.confirmed),false,name);
    return name;
  };
  const processing=events.find(e=>e.name==='EventProcessing'&&e.args?.event_timing?.interaction_id===revised.candidateInteractionIds[0]);
  const checks=[
    reject('missing-presentation',events.filter(e=>e.name!=='EventPresentation')),
    reject('wrong-presentation-track',events.map(e=>e.name==='EventPresentation'?{...e,id2:{local:'wrong-track'}}:e)),
    reject('explicit-event-fallback',events.map(e=>e===processing?{...e,args:{...e.args,fallback_reason:'DoesNotNeedNextPaint',fallback_time:e.ts}}:e)),
    reject('duplicate-exact-processing',[...events,structuredClone(processing)]),
    reject('wrong-document-frame',events,revised.paired.map(e=>({...e,frame:'wrong-frame'}))),
    reject('inconsistent-endpoint',events,revised.paired.map(e=>({...e,endUs:e.endUs+5000}))),
    reject('missing-duration',events,revised.paired.map(({exactReportedDurationMs,...rest})=>rest)),
    reject('negative-input-delay',events,revised.paired.map(e=>({...e,inputDelayMs:-1}))),
  ];
  records.push({trace:sample.trace.path,sha256:revised.sha256,presentationConfirmed:revised.presentationConfirmed,proofs:revised.proofs,rejectedInvalidVariants:checks});
}
await writeFile(join(folder,'join-verification.json'),JSON.stringify({status:'passed-instrument-only',concurrency:'Smoke concurrent with central build; durations not accepted as temporal evidence.',records},null,2)+'\n');
console.log(JSON.stringify({status:'passed-instrument-only',traces:records.length,eventProofs:records.reduce((n,r)=>n+r.proofs.length,0),rejectedVariants:records.reduce((n,r)=>n+r.rejectedInvalidVariants.length,0)}));
