// Tempo proprio (self time) por evento no fio principal de um processo de pagina, numa janela do
// rastro. Serve para ver onde o painel gasta cada quadro durante o redimensionamento.
// uso: node trace-selftime.mjs <rastro.json> <pid|maior> [inicio_ms] [fim_ms] (relativo ao 1o evento)
import { readFileSync } from 'node:fs';

const [file, pidArg = 'maior', fromArg, toArg] = process.argv.slice(2);
const raw = JSON.parse(readFileSync(file, 'utf8'));
const events = (Array.isArray(raw) ? raw : raw.traceEvents).filter((e) => e.ph === 'X' && Number.isFinite(e.dur));
const names = new Map();
for (const e of (Array.isArray(raw) ? raw : raw.traceEvents)) {
  if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args?.name);
}
const t0 = events.reduce((m, e) => Math.min(m, e.ts), Infinity);
const from = fromArg ? t0 + Number(fromArg) * 1000 : -Infinity;
const to = toArg ? t0 + Number(toArg) * 1000 : Infinity;
const mains = new Map();
for (const e of events) {
  if (names.get(`${e.pid}:${e.tid}`) !== 'CrRendererMain' || e.ts < from || e.ts > to) continue;
  if (!mains.has(e.pid)) mains.set(e.pid, []);
  mains.get(e.pid).push(e);
}
const total = (l) => l.reduce((s, e) => s + e.dur, 0);
let pid = Number(pidArg);
if (!mains.has(pid)) pid = [...mains].sort((a, b) => total(b[1]) - total(a[1]))[0][0];
const list = mains.get(pid).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
// Self time: subtrai dos pais a duracao dos filhos aninhados (mesmo fio).
const self = new Map();
const stack = [];
let busy = 0;
for (const e of list) {
  while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
  const parent = stack.at(-1);
  if (parent) self.set(parent, (self.get(parent) ?? parent.dur) - e.dur);
  else busy += e.dur;
  self.set(e, self.get(e) ?? e.dur);
  stack.push(e);
}
const byName = {};
for (const [e, us] of self) {
  const key = e.name === 'FunctionCall' || e.name === 'EvaluateScript' ? `${e.name} ${(e.args?.data?.url ?? '').split('/').pop()}` : e.name;
  byName[key] = (byName[key] ?? 0) + us;
}
const top = Object.entries(byName).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, us]) => [k, Math.round(us / 100) / 10]);
const count = (name) => list.filter((e) => e.name === name).length;
console.log(JSON.stringify({ pid, busyMs: Math.round(busy / 1000), layouts: count('Layout'), updateLayoutTree: count('UpdateLayoutTree'),
  paints: count('Paint'), top }, null, 1));
