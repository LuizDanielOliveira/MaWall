// Resume os rastros do Chromium desta bancada num JSON pequeno (out/rastros-resumo.json), para os
// rastros brutos (60-80 MB cada) ficarem fora do repositorio. Por rastro: scripts do painel
// compilados, quantos usaram o cache de codigo do V8 (consumedCacheSize), bytes gravados, motivo de
// nao usar streaming e o tempo de compilacao no fio principal; no de redimensionamento, o tempo
// proprio por evento no fio principal do painel (trace-selftime.mjs).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'out');
const summary = {};
for (const file of readdirSync(out).filter((f) => f.endsWith('.trace.json')).sort()) {
  const raw = JSON.parse(readFileSync(join(out, file), 'utf8'));
  const events = Array.isArray(raw) ? raw : raw.traceEvents;
  const compiles = events.filter((e) => (e.name === 'v8.compileModule' || e.name === 'v8.compile')
    && String(e.args?.data?.url ?? '').startsWith('https://restaurant-os.up.railway.app'));
  const reasons = {};
  for (const e of compiles) {
    const reason = e.args.data.notStreamedReason ?? `streamed=${e.args.data.streamed}`;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const consumed = compiles.filter((e) => e.args.data.consumedCacheSize > 0);
  const produced = events.filter((e) => /produce(Module)?Cache/.test(e.name));
  const entry = {
    scriptsDoPainel: compiles.length,
    usaramCacheDeCodigo: consumed.length,
    kbConsumidos: Math.round(consumed.reduce((a, e) => a + e.args.data.consumedCacheSize, 0) / 1024),
    kbGravados: Math.round(produced.reduce((a, e) => a + (e.args?.data?.producedCacheSize ?? 0), 0) / 1024),
    motivos: reasons,
  };
  try {
    entry.compilacao = execFileSync(process.execPath, ['--max-old-space-size=6000', join(here, 'trace-compile.mjs'), join(out, file)],
      { encoding: 'utf8' }).trim();
  } catch (error) { entry.compilacao = String(error.message).slice(0, 200); }
  if (file.startsWith('rz-')) {
    entry.tempoProprioPainel = JSON.parse(execFileSync(process.execPath, ['--max-old-space-size=6000',
      join(here, 'trace-selftime.mjs'), join(out, file), 'maior'], { encoding: 'utf8' }));
  }
  summary[file] = entry;
  console.log(file, JSON.stringify({ usados: entry.usaramCacheDeCodigo, de: entry.scriptsDoPainel, kbGravados: entry.kbGravados }));
}
writeFileSync(join(out, 'rastros-resumo.json'), JSON.stringify(summary, null, 1));
