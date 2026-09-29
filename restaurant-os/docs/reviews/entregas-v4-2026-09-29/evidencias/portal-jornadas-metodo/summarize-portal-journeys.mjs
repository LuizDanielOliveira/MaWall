import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
const path=resolve(process.argv[2]);
const r=JSON.parse(await readFile(path,'utf8'));
assert.ok(r.finishedAt,'Only summarize a closed run');
assert.equal(r.status,'passed-functional-measurements-recorded');
const fields=['domFeedbackMs','ariaBusyAttributeMs','visibleLoadingDomMs','visibleLoadingRafChannelProxyMs','rafChannelProxyMs','responseBodyToDomMs','presentationInteractionMs','historyReturnThroughObservedDomMs'];
const stats=values=>{const finite=values.filter(Number.isFinite).sort((a,b)=>a-b);return {n:finite.length,nulls:values.length-finite.length,min:finite[0]??null,median:finite.length?finite.length%2?finite[(finite.length-1)/2]:(finite[finite.length/2-1]+finite[finite.length/2])/2:null,p95:finite[Math.ceil(finite.length*.95)-1]??null,max:finite.at(-1)??null};};
const cells=r.cells.map(cell=>{
  if(r.formalMatrix){assert.equal(cell.runs.length,5);assert.equal(cell.warmups.length,1);}
  const labels=[...new Set(cell.runs.flatMap(run=>run.samples.map(sample=>sample.label)))];
  const metrics=labels.map(label=>{
    const samples=cell.runs.map(run=>run.samples.find(sample=>sample.label===label));
    assert.ok(samples.every(Boolean),'Every repetition must contain each expected sample');
    return {label,statistics:Object.fromEntries(fields.map(field=>[field,stats(samples.map(sample=>sample[field]??null))])),
      eventMatches: samples.map(sample=>sample.presentationMatch),
      longTaskOccurrences:samples.reduce((sum,sample)=>sum+sample.longTasks.length,0),
      maxLongTaskMs:Math.max(0,...samples.flatMap(sample=>sample.longTasks.map(task=>task.duration))),
      responseBodyKinds:[...new Set(samples.map(sample=>sample.responseBodyKind??null))]};
  });
  return {journey:cell.journey,latency:cell.latency,repetitions:cell.runs.length,excludedWarmups:cell.warmups.length,metrics,
    checks:{allContextsDisposed:cell.runs.every(run=>run.contextCleanup==='passed'),postCounts:cell.runs.map(run=>run.counts.post),effects:cell.runs.map(run=>run.effects)}};
});
const summary={source:path,head:r.head,startedAt:r.startedAt,finishedAt:r.finishedAt,formalMatrix:r.formalMatrix,
  method:'One excluded warmup per cell. p95 uses nearest rank: with five repetitions it is the maximum. Missing Event Timing remains null and is never assigned zero. Initial navigation/server instruction/history return are not input interactions. DOM/ARIA/proxy and network-inclusive total are separate.',
  cells,faults:r.faults.map(item=>({journey:item.journey,latency:item.latency,effects:item.effects,counts:item.counts,commands:item.commands,contextCleanup:item.contextCleanup})),cleanup:r.cleanup};
await writeFile(join(dirname(path),'resumo.json'),JSON.stringify(summary,null,2)+'\n');
const number=v=>v===null?'—':v.toFixed(1);
const text=['# Jornadas complementares — medidas locais','',summary.method,'','A aprovação funcional do runner não transforma todo tempo total em latência local nem prova INP de campo, paint ou aplicativos físicos. Interações sem entrada Event Timing permanecem ausentes. Os cenários de falha são provas separadas, sem mistura nos percentis.','',
  '| Jornada / gesto | API ms | n | DOM med/p95 | Corpo→DOM med/p95 | Event Timing med/p95 (n; ausentes) | Maior long task |',
  '|---|---:|---:|---:|---:|---:|---:|'];
for(const cell of cells)for(const m of cell.metrics){const d=m.statistics.domFeedbackMs,b=m.statistics.responseBodyToDomMs,e=m.statistics.presentationInteractionMs;text.push(`| ${cell.journey} / ${m.label} | ${cell.latency} | ${cell.repetitions} | ${number(d.median)}/${number(d.p95)} | ${number(b.median)}/${number(b.p95)} | ${number(e.median)}/${number(e.p95)} (${e.n}; ${e.nulls}) | ${number(m.maxLongTaskMs)} |`);}
text.push('','Feedback visual de carregamento e seu proxy, atributo aria-busy, todas as amostras, revisões, contagens, efeitos e limpeza estão em resumo.json/resultados.json. Ausência de long task relatada é observação desta janela, não prova universal.');
await writeFile(join(dirname(path),'medidas.md'),text.join('\n')+'\n');
console.log(JSON.stringify({cells:cells.length,formalMatrix:r.formalMatrix,summary:join(dirname(path),'resumo.json')}));
