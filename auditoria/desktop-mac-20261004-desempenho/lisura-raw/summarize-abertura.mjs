// Resume aberturas: mediana e faixa por grupo (prefixo do rotulo ate o ultimo "-<n>").
// uso: node summarize-abertura.mjs <padrao-regex> [grupo-regex]
// Tempos em ms desde o lancamento do processo (launch.ps1 marca o instante antes do Start-Process).
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), 'out');
const [pattern, groupPattern = '^(.*)-\\d+$'] = process.argv.slice(2);
const files = readdirSync(out).filter((f) => f.endsWith('.json') && !f.endsWith('.trace.json') && new RegExp(pattern).test(f));
const groups = new Map();
for (const file of files) {
  const r = JSON.parse(readFileSync(join(out, file), 'utf8'));
  if (r.scenario !== 'abertura' || r.error) continue;
  const label = file.replace(/\.json$/, '');
  const group = label.match(new RegExp(groupPattern))?.[1] ?? label;
  const ev = r.views?.painel?.events ?? {};
  const markOf = (name) => r.marks.find((m) => m.name === name)?.t ?? null;
  const row = {
    janela: markOf('janela-show'),
    barraPronta: r.views?.barra?.events?.['did-finish-load:barra'] ?? null,
    painelPedido: ev['loadURL:painel'] ?? null,
    painelResposta: r.panel?.sinceLaunch?.responseStart ?? null,
    painelCarregado: ev['did-finish-load:painel'] ?? null,
    aberturaFechada: r.views?.abertura?.events?.destroyed ?? null,
    fcp: r.panel?.sinceLaunch?.fcp ?? null,
    lcp: r.panel?.sinceLaunch?.lcp ?? null,
    // Positivo: a abertura saiu antes do primeiro quadro do painel (tela vazia por esse tempo).
    vazioMs: Number.isFinite(r.panel?.sinceLaunch?.fcp) && Number.isFinite(r.views?.abertura?.events?.destroyed)
      ? r.panel.sinceLaunch.fcp - r.views.abertura.events.destroyed : null,
    viaSW: r.panel?.code?.viaServiceWorker ?? null,
    tarefasLongasMs: r.panel?.longtasks?.totalMs ?? null,
  };
  if (!groups.has(group)) groups.set(group, []);
  groups.get(group).push(row);
}
const median = (values) => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  return v.length % 2 ? v[(v.length - 1) / 2] : Math.round((v[v.length / 2 - 1] + v[v.length / 2]) / 2);
};
const summary = {};
for (const [group, rows] of [...groups].sort()) {
  summary[group] = { n: rows.length };
  for (const key of Object.keys(rows[0])) {
    const values = rows.map((row) => row[key]).filter(Number.isFinite);
    summary[group][key] = values.length ? `${median(values)} (${Math.min(...values)}–${Math.max(...values)})` : null;
  }
}
console.log(JSON.stringify(summary, null, 1));
