import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
const input=process.argv[2],out=dirname(input),state=JSON.parse(await readFile(input,'utf8'));
assert.ok(state.finishedAt,'Never summarize an active run');
assert.equal(state.status,'passed-functional-measurements-recorded','Functional failures need a partial/failure report');
assert.equal(state.formalMatrix,true);assert.equal(state.cells.length,21);
assert.ok(state.cells.every(cell=>cell.runs.length===5&&cell.warmups.length===1));
const stats=values=>{const finite=values.filter(Number.isFinite).sort((a,b)=>a-b);return {n:finite.length,nulls:values.length-finite.length,min:finite[0]??null,median:finite.length?finite[Math.ceil(finite.length*.5)-1]:null,p95:finite.length?finite[Math.ceil(finite.length*.95)-1]:null,max:finite.at(-1)??null};};
const rows=[],raw=new Map();
for(const cell of state.cells){
  for(const run of [...cell.warmups,...cell.runs])for(const sample of run.samples)if(sample.trace?.path)raw.set(sample.trace.path,{path:sample.trace.path,sha256:sample.trace.sha256,bytes:sample.trace.bytes});
  const labels=[...new Set(cell.runs.flatMap(run=>run.samples.filter(sample=>sample.gestures.length).map(sample=>sample.label)))];
  for(const label of labels){const samples=cell.runs.map(run=>run.samples.find(sample=>sample.label===label));assert.ok(samples.every(Boolean));
    const traces=samples.map(sample=>sample.trace),types=[...new Set(traces.flatMap(trace=>trace.paired.map(item=>item.type)))];
    rows.push({journey:cell.journey,latency:cell.latency,label,n:samples.length,complete:traces.filter(trace=>trace.gestureMeasurementComplete).length,
      wholeInteractionPresentationMs:stats(traces.map(trace=>trace.presentationInteractionMs)),valueChangePresentationMs:stats(traces.map(trace=>trace.valueChangePresentation?.confirmed?trace.valueChangePresentation.durationMs:null)),maximumEventEndpointMs:stats(traces.map(trace=>trace.maximumEventEndpointMs)),
      endpoints:types.map(type=>{const events=traces.map(trace=>trace.paired.find(item=>item.type===type));const proofs=traces.map(trace=>trace.proofs.find(item=>item.type===type));return {type,inputDelayMs:stats(events.map(e=>e?.inputDelayMs)),processingMs:stats(events.map(e=>e?.processingMs)),exactEndpointMs:stats(events.map(e=>e?.exactReportedDurationMs)),presented:proofs.filter(p=>p?.confirmed).length,fallbacks:proofs.filter(p=>p?.fallbackReason&&p.fallbackReason!=='None').map(p=>p.fallbackReason)};}),
      missingProofs:traces.flatMap((trace,index)=>trace.gestureMeasurementComplete?[]:[{round:index+1,reasons:trace.proofs.filter(p=>!p.confirmed),value:trace.valueChangePresentation}])});
  }
}
const summary={status:rows.every(row=>row.complete===5)?'complete-gesture-measurements':'incomplete-measurements-functional-pass',source:input,startedAt:state.startedAt,finishedAt:state.finishedAt,coverage:state.traceCoverage,definition:'All endpoints presented is distinct from value-change presentation with an explicitly nonpainting keyup. Maximum endpoint includes all events. Missing values remain null.',percentile:'Nearest-rank, n=5 => p95=max; no warmup in statistics.',rows,rawTraces:[...raw.values()],rawBytes:[...raw.values()].reduce((n,item)=>n+item.bytes,0),cleanup:state.cleanup};
await writeFile(join(out,'resumo.json'),JSON.stringify(summary,null,2)+'\n');
const number=value=>value===null?'—':value.toFixed(3);
const lines=['# Trace dos gestos locais','',`Resultado de cobertura: **${summary.status}**. ${summary.coverage.retained} gestos retidos; ${summary.coverage.gestureMeasurementComplete} com prova completa sob a semântica declarada. Preparações excluídas previamente e preservadas nos dados.`,
  '', 'Durações em ms. Endpoint máximo inclui keyup, mesmo quando não precisa de nova pintura. “Valor” é a apresentação ligada à mudança do input; “inteira” só é preenchida quando todos os eventos têm apresentação comprovada. Ausência não significa zero. Os percentis deste trace não se misturam com a rodada sem trace. Com cinco amostras, p95 é o máximo.',
  '', '| Gesto | API ms | Prova/5 | Endpoint p95 | Valor p95 (n) | Inteira p95 (n) |','|---|---:|---:|---:|---:|---:|'];
for(const row of rows)lines.push(`| ${row.label} | ${row.latency} | ${row.complete} | ${number(row.maximumEventEndpointMs.p95)} | ${number(row.valueChangePresentationMs.p95)} (${row.valueChangePresentationMs.n}) | ${number(row.wholeInteractionPresentationMs.p95)} (${row.wholeInteractionPresentationMs.n}) |`);
lines.push('',`${raw.size} traces brutos, ${summary.rawBytes} bytes, preservados no diretório local pré-declarado. O JSON contém caminho/hash/tamanho. Qualquer célula abaixo de 5 provas fica sem aceite completo; seus percentis parciais são somente descritivos.`,`Limpeza: ${JSON.stringify(summary.cleanup)}.`);
await writeFile(join(out,'medidas.md'),lines.join('\n')+'\n');
console.log(JSON.stringify({status:summary.status,rows:rows.length,coverage:summary.coverage,rawCount:raw.size,rawBytes:summary.rawBytes}));
