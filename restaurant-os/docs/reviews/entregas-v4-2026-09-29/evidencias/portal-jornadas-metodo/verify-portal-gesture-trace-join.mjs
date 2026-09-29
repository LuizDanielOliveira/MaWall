import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {inspectInteractionTrace,presentationProof,valueChangeProof} from './portal-gesture-interaction-trace.mjs';
const folder=process.argv[2],state=JSON.parse(await readFile(join(folder,'resultados.json'),'utf8'));
const records=[];
for(const cell of state.cells)for(const run of [...cell.warmups,...cell.runs])for(const sample of run.samples){
  const revised=await inspectInteractionTrace(sample.trace.path,sample,sample.trace.frameId);
  if(!revised.gestureMeasurementComplete){
    assert.ok(sample.trace.path.endsWith('code-0-0.json')&&['code-digit-1','code-digit-6'].includes(sample.label),'Unexpected unproven sample');
    records.push({label:sample.label,trace:sample.trace.path,sha256:revised.sha256,unproven:true,proofs:revised.proofs,valueChange:revised.valueChangePresentation,rejectedInvalidVariants:[]});
    continue;
  }
  const events=JSON.parse(await readFile(sample.trace.path,'utf8')).traceEvents;
  const keyboard=sample.gestures.some(e=>e.name==='keydown');
  const reject=(name,list,paired=revised.paired,measured=sample)=>{
    const proofs=presentationProof(list,paired);
    const passed=keyboard?valueChangeProof(measured,paired,proofs).confirmed:proofs.every(p=>p.confirmed);
    assert.equal(passed,false,name);return name;
  };
  const checks=[
    reject('wrong-presentation-track',events.map(e=>e.name==='EventPresentation'?{...e,id2:{local:'wrong-track'}}:e)),
    reject('wrong-presentation-timestamp',events.map(e=>e.name==='EventPresentation'?{...e,ts:e.ts+5000}:e)),
    reject('missing-duration',events,revised.paired.map(({exactReportedDurationMs,...rest})=>rest)),
    reject('wrong-document-frame',events,revised.paired.map(e=>({...e,frame:'wrong-frame'}))),
  ];
  if(keyboard){checks.push(reject('input-outside-processing',events,revised.paired,{...sample,gestures:sample.gestures.map(e=>e.name==='input'?{...e,stamp:e.stamp+1000}:e)}));checks.push(reject('dom-after-presentation',events,revised.paired,{...sample,window:{...sample.window,domAt:sample.window.domAt+1000}}));}
  records.push({label:sample.label,trace:sample.trace.path,sha256:revised.sha256,wholeInteractionPresented:revised.presentationConfirmed,valueChange:revised.valueChangePresentation,maximumEventEndpointMs:revised.maximumEventEndpointMs,proofs:revised.proofs,endpoints:revised.endpointDetails,rejectedInvalidVariants:checks});
}
assert.equal(records.filter(r=>r.unproven).length,2);
await writeFile(join(folder,'join-verification.json'),JSON.stringify({status:'passed-instrument-checks-with-two-unproven-warmup-samples',concurrency:'Smoke concurrent with central gate; all durations diagnostic, including the 52.320ms split key event.',records},null,2)+'\n');
console.log(JSON.stringify({status:'passed-instrument-checks-with-two-unproven-warmup-samples',samples:records.length,unproven:records.filter(r=>r.unproven).length,valueChanges:records.filter(r=>r.valueChange?.confirmed).length,wholePresented:records.filter(r=>r.wholeInteractionPresented).length,rejectedVariants:records.reduce((n,r)=>n+r.rejectedInvalidVariants.length,0)}));
