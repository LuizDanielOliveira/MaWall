import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const folder = 'docs/reviews/entregas-v4-2026-09-29/evidencias/portal-final-comparison';
const input = async name => JSON.parse(await readFile(join(folder, name), 'utf8'));
const supervisor = await input('supervisor.json');
assert.equal(supervisor.status, 'completed', 'Do not summarize incomplete runs as final');
const before = await input('commands-before/resultados.json');
const after = await input('commands-after/resultados.json');
const surfaces = await input('first-surfaces/resultados.json');
assert.equal(surfaces.status, 'passed-functional-measurements-recorded');
const stats = values => {
  const available = values.filter(Number.isFinite).sort((a,b) => a-b);
  const n = available.length, middle = Math.floor(n/2);
  return { samples:n, missing:values.length-n, median:n ? (n%2 ? available[middle] : (available[middle-1]+available[middle])/2) : null,
    p95:n ? available[Math.ceil(n*0.95)-1] : null, max:n ? available[n-1] : null };
};
const finiteWithin = (summary, maximum) => summary.samples === 5 && summary.missing === 0 && summary.p95 <= maximum;
const budgetStatus = (summary, maximum) => summary.samples !== 5 || summary.missing !== 0 ? 'incomplete-measurement' : summary.p95 <= maximum ? 'passed' : 'failed';
const result = {
  generatedAt:new Date().toISOString(),
  method:'Predeclared exclusion of run1 in each command cell; run2..6 are all five measured samples. Surface warmups are stored separately. No outlier deletion.',
  summaryMethodSha256:createHash('sha256').update(await readFile(import.meta.filename)).digest('hex'),
  statistics:'Median and nearest-rank p95. Five samples per cell imply p95 equals maximum. Missing Event Timing is null, not zero and not a latency approval.',
  commandMetrics:'DOM and presentation values for each intention are the maximum of its human gesture values, never their sum. Legacy has two gestures and V4 has one. The separate completionIncludingNetwork statistic spans the full sequence, including network and runner observation.',
  limits:supervisor.limits,
  identities:{before:{build:before.artifactBuild,hashes:before.artifactHashes,fixture:before.fixtureSha256},after:{build:after.artifactBuild,hashes:after.artifactHashes,fixture:after.fixtureSha256},surfaces:{artifacts:surfaces.artifacts,fixture:surfaces.fixtureSha256}},
  commands:[],surfaces:[],
};
assert.equal(before.fixtureSha256, after.fixtureSha256, 'Paired command data must match');
for (const [variant, raw] of [['before',before],['after',after]]) {
  for (const latency of [0,800,3000]) {
    const all = raw.results.filter(row => row.latency === latency);
    assert.deepEqual(all.map(row => row.run), [1,2,3,4,5,6]);
    const rows = all.slice(1);
    assert.ok(rows.every(row => row.codeCommands === 1 && row.deliveryCommands === 1 && row.errors === 0 && row.nextAddress && row.overflow === 0));
    const dom = stats(rows.map(row => row.domFeedbackMs));
    const presentation = stats(rows.map(row => row.presentationInteractionMs));
    const gestures = {};
    for (const action of new Set(rows.flatMap(row => row.humanGestures.map(gesture => gesture.action)))) {
      const samples = rows.map(row => row.humanGestures.find(gesture => gesture.action === action));
      assert.ok(samples.every(Boolean));
      gestures[action] = {dom:stats(samples.map(row => row.domFeedbackMs)),presentation:stats(samples.map(row => row.presentationInteractionMs))};
    }
    result.commands.push({variant,latency,humanSubmits:rows.map(row => row.humanSubmits),dom,presentation,
      completionIncludingNetwork:stats(rows.map(row => row.completionMs)),gestures,
      longTaskCount:rows.flatMap(row => row.longTasks).length,
      longestTaskMs:Math.max(0,...rows.flatMap(row => row.longTasks.map(task => task.duration))),
      localFeedbackBudgetPassed:finiteWithin(dom,100),presentationBudgetPassed:finiteWithin(presentation,200),presentationBudgetStatus:budgetStatus(presentation,200)});
  }
}
for (const cell of surfaces.cells) {
  assert.equal(cell.warmups.length,1); assert.equal(cell.runs.length,5);
  assert.ok(cell.runs.every(row => row.errors === 0 && !row.overflow && row.visible && row.open && row.contextCleanup === 'passed'));
  const dom = stats(cell.runs.map(row => row.domFeedbackMs));
  const presentation = stats(cell.runs.map(row => row.presentationInteractionMs));
  result.surfaces.push({surface:cell.surface,latency:cell.latencyMs,dom,presentation,
    rafChannelProxy:stats(cell.runs.map(row => row.rafChannelProxyMs)),
    longTaskCount:cell.runs.flatMap(row => row.longTasks).length,
    longestTaskMs:Math.max(0,...cell.runs.flatMap(row => row.longTasks.map(task => task.duration))),
    localFeedbackBudgetPassed:finiteWithin(dom,100),presentationBudgetPassed:finiteWithin(presentation,200),presentationBudgetStatus:budgetStatus(presentation,200)});
}
assert.equal(result.surfaces.length,9);
await writeFile(join(folder,'resumo.json'),JSON.stringify(result,null,2)+'\n');
const format = summary => summary.samples ? `${summary.median.toFixed(1)} / ${summary.p95.toFixed(1)} (${summary.samples}/5)` : 'sem amostra';
const lines = ['# Comparação final do portal','',result.method,'',result.statistics,'',
  'DOM e rAF/MessageChannel são observações intermediárias; somente Event Timing é apresentado como duração de interação que inclui apresentação. Atraso por requisição não é trabalho de interface. Nas linhas de conclusão, cada rodada usa o maior tempo entre seus gestos humanos (dois antes, um depois), sem somá-los; não é o tempo total até concluir com rede.','',
  '| Artefato / gesto | Atraso por requisição | DOM mediana / p95 (ms) | Event Timing mediana / p95 (ms) | Maior long task (ms) |',
  '| --- | ---: | ---: | ---: | ---: |'];
for (const row of result.commands) lines.push(`| ${row.variant} / maior gesto da conclusão | ${row.latency} | ${format(row.dom)} | ${format(row.presentation)} | ${row.longestTaskMs.toFixed(1)} |`);
for (const row of result.surfaces) lines.push(`| depois / ${row.surface} | ${row.latency} | ${format(row.dom)} | ${format(row.presentation)} | ${row.longestTaskMs.toFixed(1)} |`);
lines.push('', 'As amostras brutas, inclusive aquecimentos, identidades dos artefatos, tempos com rede e limites ficam em `resumo.json` e nos três subdiretórios. Esta tabela não aprova os demais critérios de retenção, aparelhos físicos ou parceiros externos.','');
await writeFile(join(folder,'leitura.md'),lines.join('\n'));
console.log(JSON.stringify({commandCells:result.commands.length,surfaceCells:result.surfaces.length,
  commandAfterBudgets:result.commands.filter(row=>row.variant==='after').map(row=>({latency:row.latency,feedback:row.localFeedbackBudgetPassed,presentation:row.presentationBudgetPassed})),
  surfaceBudgets:result.surfaces.map(row=>({surface:row.surface,latency:row.latency,feedback:row.localFeedbackBudgetPassed,presentation:row.presentationBudgetPassed}))}));
