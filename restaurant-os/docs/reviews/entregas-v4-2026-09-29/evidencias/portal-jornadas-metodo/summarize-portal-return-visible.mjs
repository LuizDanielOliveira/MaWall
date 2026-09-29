import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
const input=process.argv[2],out=dirname(input),state=JSON.parse(await readFile(input,'utf8'));
assert.ok(state.finishedAt);assert.equal(state.status,'passed-functional-measurements-recorded');assert.equal(state.formalMatrix,true);assert.equal(state.cells.length,3);
const stats=values=>{const items=values.filter(Number.isFinite).sort((a,b)=>a-b);return{n:items.length,nulls:values.length-items.length,median:items.length?items[Math.ceil(items.length*.5)-1]:null,p95:items.length?items[Math.ceil(items.length*.95)-1]:null,max:items.at(-1)??null};};
const raw=new Map(),rows=[];
for(const cell of state.cells){assert.equal(cell.runs.length,5);assert.equal(cell.warmups.length,1);
  for(const run of [...cell.warmups,...cell.runs])for(const s of run.samples)if(s.trace?.path)raw.set(s.trace.path,{path:s.trace.path,bytes:s.trace.bytes,sha256:s.trace.sha256});
  const samples=cell.runs.map(run=>run.samples[0]),proofs=samples.map(s=>s.trace.feedbackPresentation);
  rows.push({latency:cell.latency,n:5,visibleDomMs:stats(samples.map(s=>s.visibleLoadingDomMs)),rafChannelProxyMs:stats(samples.map(s=>s.visibleLoadingRafChannelProxyMs)),feedbackPresentationMs:stats(proofs.map(p=>p.confirmed?p.durationMs:null)),kinds:proofs.map(p=>p.kind??'unproven'),traceEndpointMs:stats(samples.map(s=>s.trace.maximumEventEndpointMs)),responseBodyToDomMs:stats(samples.map(s=>s.responseBodyToDomMs)),counts:cell.runs.map(run=>run.counts),effects:cell.runs.map(run=>run.effects)});
}
const summary={status:rows.every(r=>r.visibleDomMs.n===5&&r.feedbackPresentationMs.n===5)?'complete-visible-feedback-measurements':'incomplete-measurements',source:input,startedAt:state.startedAt,finishedAt:state.finishedAt,rows,traceCoverage:state.traceCoverage,rawTraces:[...raw.values()],rawBytes:[...raw.values()].reduce((n,r)=>n+r.bytes,0),cleanup:state.cleanup};
await writeFile(join(out,'resumo.json'),JSON.stringify(summary,null,2)+'\n');
const number=n=>n===null?'—':n.toFixed(3);
const lines=['# Feedback visível do retorno','',`Cobertura: **${summary.status}**. Uma preparação excluída e cinco medidas por latência. Originais preservados, sem preencher seus nulos.`,
  '', 'O DOM comprova o texto Enviando… visível antes da resposta. O proxy rAF/canal não é paint. A apresentação vem do trace do mesmo gesto: espera antes da resposta ou confirmação terminal já observada, conforme a ordem real registrada. Com n=5, p95=maior medida.','',
  '| API ms | DOM visível p95 | Proxy p95 | Apresentação p95 (n) | Tipos apresentados |','|---:|---:|---:|---:|---|'];
for(const r of rows)lines.push(`| ${r.latency} | ${number(r.visibleDomMs.p95)} | ${number(r.rafChannelProxyMs.p95)} | ${number(r.feedbackPresentationMs.p95)} (${r.feedbackPresentationMs.n}) | ${r.kinds.join(', ')} |`);
lines.push('',`${raw.size} traces, ${summary.rawBytes} bytes, preservados em .tmp com hash por arquivo. Limpeza: ${JSON.stringify(summary.cleanup)}.`, 'Uma intenção/um efeito por rodada; retorno confirmado pela loja permanece ausente. Tempos do terminal após a rede não são comparados ao orçamento de feedback local.');
await writeFile(join(out,'medidas.md'),lines.join('\n')+'\n');
console.log(JSON.stringify({status:summary.status,rows:rows.map(({latency,visibleDomMs,feedbackPresentationMs,kinds})=>({latency,visibleDomMs,feedbackPresentationMs,kinds})),rawBytes:summary.rawBytes}));
