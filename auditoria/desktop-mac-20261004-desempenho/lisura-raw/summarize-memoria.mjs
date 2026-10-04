// Resume o cenario de memoria: processos e memoria no inicio e depois de 10 min, por papel.
// uso: node summarize-memoria.mjs <arquivo.json>...
import { readFileSync } from 'node:fs';

for (const file of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  if (r.error) { console.log(file, 'erro', r.error); continue; }
  const first = r.memory.samples[0];
  const last = r.memory.samples.at(-1);
  const table = (sample) => sample.processes.map((p) => `${p.type}:${p.label} ws=${p.workingSetMB} priv=${p.privateMB}`);
  const total = (sample, key) => Math.round(sample.processes.reduce((a, p) => a + (p[key] ?? 0), 0));
  console.log(JSON.stringify({ file, segundos: last.t, processos: last.processes.length,
    renderers: last.processes.filter((p) => p.type === 'Tab').length,
    inicio: { workingSetMB: total(first, 'workingSetMB'), privateMB: total(first, 'privateMB'), lista: table(first) },
    fim: { workingSetMB: total(last, 'workingSetMB'), privateMB: total(last, 'privateMB'), lista: table(last) },
    heapPainelMB: r.memory.panelHeap ? { usado: Math.round(r.memory.panelHeap.usedSize / 2 ** 20), total: Math.round(r.memory.panelHeap.totalSize / 2 ** 20) } : r.memory.panelHeapError,
    cpuParado20s: r.memory.cpuIdle }, null, 1));
}
