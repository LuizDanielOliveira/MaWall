// Tempo de compilacao do V8 por processo de pagina (fio principal e fundo) e quantas
// desserializacoes de cache de codigo houve. uso: node trace-compile.mjs <rastro.json>
import { readFileSync } from 'node:fs';
const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const events = Array.isArray(raw) ? raw : raw.traceEvents;
const names = new Map();
for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args?.name);
const per = {};
const add = (pid, key, ms) => { const b = (per[pid] ??= {}); b[key] = Math.round(((b[key] ?? 0) + ms) * 10) / 10; };
const KEYS = ['V8.CompileDeserialize', 'V8.CompileIgnition', 'V8.CompileCode', 'V8.CompileStreamedModule',
  'V8.StreamingFinalization.CheckCache', 'V8.CompileCodeBackground', 'BackgroundJSStreamManager::RunScriptStreamingTask',
  'v8.produceModuleCache', 'v8.produceCache', 'v8.evaluateModule', 'V8.CompileLazy', 'V8.ParseFunction', 'V8.PreParse', 'V8.Parse'];
for (const e of events) {
  if (e.ph !== 'X' || !KEYS.includes(e.name)) continue;
  const thread = names.get(`${e.pid}:${e.tid}`) === 'CrRendererMain' ? 'main' : 'bg';
  add(e.pid, `${e.name}@${thread}`, (e.dur ?? 0) / 1000);
  add(e.pid, `${e.name}@${thread}#n`, 1000 / 1000);
}
for (const [pid, b] of Object.entries(per)) {
  const ms = Object.entries(b).filter(([k]) => k.startsWith('V8.') && k.endsWith('@main')).reduce((a, [, v]) => a + v, 0);
  if (ms > 5) console.log(pid, JSON.stringify(b), 'mainCompileMs~', Math.round(ms));
}
