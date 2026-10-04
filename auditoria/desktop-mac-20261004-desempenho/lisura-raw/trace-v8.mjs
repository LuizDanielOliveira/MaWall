// Le um rastro do Chromium (contentTracing) e resume, por processo de pagina, o custo de compilar
// JavaScript e o uso do cache de codigo do V8: quantos scripts consumiram cache, bytes consumidos,
// quantos produziram cache e o tempo de compilacao/avaliacao no fio principal.
// uso: node trace-v8.mjs <rastro.json> [origem]
import { readFileSync } from 'node:fs';

const [file, origin = 'https://restaurant-os.up.railway.app'] = process.argv.slice(2);
const raw = JSON.parse(readFileSync(file, 'utf8'));
const events = Array.isArray(raw) ? raw : raw.traceEvents;
const names = new Map();
for (const e of events) {
  if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args?.name);
}
const main = (e) => names.get(`${e.pid}:${e.tid}`) === 'CrRendererMain';
const out = {};
const bucket = (pid) => (out[pid] ??= { compile: 0, compileMs: 0, consumed: 0, consumedBytes: 0, rejected: 0, produce: 0,
  producedBytes: 0, produceMs: 0, evaluateMs: 0, moduleEvaluateMs: 0, parseOnBackgroundMs: 0, urls: new Set(),
  streamed: 0, layoutMs: 0, layouts: 0 });
for (const e of events) {
  if (e.ph !== 'X' && e.ph !== 'B') continue;
  const data = e.args?.data ?? e.args?.beginData ?? {};
  const url = data.url ?? data.fileName ?? '';
  const b = bucket(e.pid);
  const ms = (e.dur ?? 0) / 1000;
  if (e.name === 'v8.compile' || e.name === 'v8.compileModule') {
    if (url && !url.startsWith(origin)) continue;
    b.compile++; if (main(e)) b.compileMs += ms;
    if (url) b.urls.add(url);
    if (data.consumedCacheSize > 0) { b.consumed++; b.consumedBytes += data.consumedCacheSize; }
    if (data.cacheRejected) b.rejected++;
    if (data.streamed) b.streamed++;
  } else if (e.name === 'v8.produceCache' || e.name === 'v8.produceModuleCache') {
    if (url && !url.startsWith(origin)) continue;
    b.produce++; b.producedBytes += data.producedCacheSize ?? 0; b.produceMs += ms;
  } else if (e.name === 'v8.evaluateModule' && main(e)) {
    b.moduleEvaluateMs += ms;
  } else if (e.name === 'EvaluateScript' && main(e)) {
    if (url && !url.startsWith(origin)) continue;
    b.evaluateMs += ms;
  } else if (e.name === 'v8.parseOnBackground' || e.name === 'v8.parseOnBackgroundParsing') {
    b.parseOnBackgroundMs += ms;
  } else if (e.name === 'Layout' && main(e)) {
    b.layouts++; b.layoutMs += ms;
  }
}
const summary = Object.fromEntries(Object.entries(out).filter(([, b]) => b.compile > 0).map(([pid, b]) => [pid, {
  ...b, urls: b.urls.size, compileMs: Math.round(b.compileMs), consumedKB: Math.round(b.consumedBytes / 1024),
  producedKB: Math.round(b.producedBytes / 1024), produceMs: Math.round(b.produceMs), evaluateMs: Math.round(b.evaluateMs),
  moduleEvaluateMs: Math.round(b.moduleEvaluateMs), parseOnBackgroundMs: Math.round(b.parseOnBackgroundMs),
  layoutMs: Math.round(b.layoutMs), consumedBytes: undefined, producedBytes: undefined }]));
console.log(JSON.stringify(summary));
