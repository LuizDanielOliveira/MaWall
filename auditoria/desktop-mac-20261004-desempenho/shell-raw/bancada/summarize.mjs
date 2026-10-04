// Resume as medições da bancada (out/*.json) em tabelas Markdown e num JSON único.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
const outJson = process.argv[3];
const load = (name) => {
  const file = path.join(dir, `${name}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};
const runs = ['before-win32', 'after-win32', 'before-darwin', 'after-darwin'].map((name) => [name, load(name)]).filter(([, r]) => r);
const offline = ['offline-before-darwin', 'offline-after-darwin'].map((name) => [name, load(name)]).filter(([, r]) => r);
const mark = (r, name, filter = () => true) => r.marks.find((m) => m.name === name && filter(m))?.t ?? null;
const roleCpu = (cpu, role) => cpu?.processes.filter((p) => p.role === role).reduce((s, p) => s + p.cpuPercentAvg, 0);
const fmt = (v) => (v === null || v === undefined ? '—' : typeof v === 'number' ? (Math.round(v * 10) / 10).toString() : String(v));

const lines = [];
lines.push('### CPU por processo (média em 60 s, % de um núcleo; 100% = um núcleo inteiro)', '');
lines.push('| execução | estado | Principal | GPU | Painel | Barra | Total |', '|---|---|---|---|---|---|---|');
for (const [name, r] of runs) {
  for (const state of ['visible', 'hidden']) {
    const cpu = r.cpu?.[state];
    if (!cpu) continue;
    lines.push(`| ${name} | ${state === 'visible' ? 'visível' : 'escondida'} | ${fmt(roleCpu(cpu, 'Browser'))} | ${fmt(roleCpu(cpu, 'GPU'))} | ` +
      `${fmt(roleCpu(cpu, 'panel'))} | ${fmt(roleCpu(cpu, 'titlebar'))} | ${fmt(cpu.totalCpuPercent)} |`);
  }
}
lines.push('', '### Linha de base do shell: servidor fora do ar, página indisponível no lugar do painel (média em 30 s)', '');
lines.push('| execução | estado | Principal | GPU | página indisponível | Barra | Total |', '|---|---|---|---|---|---|---|');
for (const [name, r] of offline) {
  for (const state of ['visible', 'hidden']) {
    const cpu = r.cpu?.[state];
    if (!cpu) continue;
    lines.push(`| ${name} | ${state === 'visible' ? 'visível' : 'escondida'} | ${fmt(roleCpu(cpu, 'Browser'))} | ${fmt(roleCpu(cpu, 'GPU'))} | ` +
      `${fmt(roleCpu(cpu, 'panel'))} | ${fmt(roleCpu(cpu, 'titlebar'))} | ${fmt(cpu.totalCpuPercent)} |`);
  }
}
lines.push('', '### Consultas do painel de teste (uma por segundo, só com a página não oculta)', '');
lines.push('| execução | visível (60 s) | escondida (60 s) | minimizada (1,5 s) | escondida, impressão automática ligada (≈5 s) | escondida, desligada (≈5 s) |', '|---|---|---|---|---|---|');
for (const [name, r] of runs) {
  const q = r.polls ?? {};
  lines.push(`| ${name} | ${fmt(q.visible)} | ${fmt(q.hidden)} | ${fmt(q.minimized)} | ${fmt(q['hidden-autoprint-on'])} | ${fmt(q['hidden-autoprint-off'])} |`);
}
lines.push('', '### O painel com a janela fora da frente (visibilityState e quadros/s medidos por requestAnimationFrame)', '');
lines.push('| execução | visível | escondida (fechar) | minimizada | escondida, impressão automática ligada em Pedidos | escondida, impressão automática desligada |', '|---|---|---|---|---|---|');
for (const [name, r] of runs) {
  const p = (key) => {
    const panel = r.probes?.[key]?.panel;
    return panel ? `${panel.visibility}, ${panel.rafPerSecond}/s` : '—';
  };
  lines.push(`| ${name} | ${p('visible')} | ${p('hidden')} | ${p('minimized')} | ${p('hidden-autoprint-on')} | ${p('hidden-autoprint-off')} |`);
}
lines.push('', '### Redução de segundo plano do painel (getBackgroundThrottling)', '');
lines.push('| execução | ao abrir | Pedidos + interruptor ligado | interruptor desligado |', '|---|---|---|---|');
for (const [name, r] of runs) {
  const a = r.autoPrint ?? {};
  lines.push(`| ${name} | ${fmt(a.initialThrottling)} | ${fmt(a.afterOnThrottling)} | ${fmt(a.afterOffThrottling)} |`);
}
lines.push('', '### Tempestade de resize (3 s, um setBounds na janela a cada 8 ms)', '');
lines.push('| execução | eventos resize | setBounds nas views | por evento | setVisible | estado da barra (IPC) | CPU do processo principal |', '|---|---|---|---|---|---|---|');
for (const [name, r] of runs) {
  const z = r.resize;
  if (!z) continue;
  lines.push(`| ${name} | ${z.resizeEvents} | ${z.setBounds} | ${fmt(z.setBoundsPerResizeEvent)} | ${z.setVisible} | ${z.chromeStateSends} | ${fmt(z.browserCpuPercent)}% |`);
}
lines.push('', '### Abertura fria contra a produção (perfil novo a cada vez; ms desde o início do processo principal da bancada)', '');
lines.push('| execução | janela aparece | barra pronta | abertura pronta | painel did-finish-load | abertura destruída | recarga com a janela na frente (ms) | redução depois da carga |', '|---|---|---|---|---|---|---|---|');
const startupNames = fs.readdirSync(dir).filter((f) => /^startup-.*\.json$/.test(f)).map((f) => f.replace(/\.json$/, '')).sort();
const startup = {};
for (const name of startupNames) {
  const r = load(name);
  if (!r) continue;
  const row = { show: mark(r, 'window-show'), bar: mark(r, 'did-finish-load', (m) => m.url?.includes('titlebar')),
    boot: mark(r, 'did-finish-load', (m) => m.url?.includes('boot')), panel: mark(r, 'did-finish-load', (m) => m.url?.startsWith('https://')),
    bootGone: mark(r, 'contents-destroyed', (m) => m.url?.includes('boot')), reload: r.reloadMs ?? null, throttling: r.throttlingAfterLoad };
  startup[name] = row;
  lines.push(`| ${name} | ${fmt(row.show)} | ${fmt(row.bar)} | ${fmt(row.boot)} | ${fmt(row.panel)} | ${fmt(row.bootGone)} | ${fmt(row.reload)} | ${fmt(row.throttling)} |`);
}
const median = (values) => {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
lines.push('', '### Abertura, mediana das 4 aberturas frias por variante', '');
lines.push('| variante | janela aparece | painel did-finish-load | recarga |', '|---|---|---|---|');
for (const variant of ['before-darwin', 'after-darwin', 'before-win32', 'after-win32']) {
  const rows = Object.entries(startup).filter(([n]) => n.startsWith(`startup-${variant}-`)).map(([, row]) => row);
  lines.push(`| ${variant} | ${fmt(median(rows.map((r) => r.show)))} | ${fmt(median(rows.map((r) => r.panel)))} | ${fmt(median(rows.map((r) => r.reload)))} |`);
}
const diag = runs.find(([, r]) => r.diagnostics?.text)?.[1]?.diagnostics;
if (diag) lines.push('', '### Diagnóstico de desempenho, texto real (Electron 44 no Windows, Mac emulado no processo principal)', '', '```', diag.text.trimEnd(), '```', '',
  `Coleta: ${diag.ms} ms. Aviso: "${diag.confirmation?.message}" / "${diag.confirmation?.detail}".`);
console.log(lines.join('\n'));
if (outJson) fs.writeFileSync(outJson, JSON.stringify({ runs: Object.fromEntries(runs), offline: Object.fromEntries(offline), startup }, null, 2));
