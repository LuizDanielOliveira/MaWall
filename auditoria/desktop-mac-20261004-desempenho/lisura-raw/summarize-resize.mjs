// Resume o redimensionamento (1440 -> 1100 -> 1440): por arquivo, mediana das rodadas.
// uso: node summarize-resize.mjs <padrao-regex>
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), 'out');
const [pattern] = process.argv.slice(2);
const median = (values) => {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
};
const rows = {};
for (const file of readdirSync(out).filter((f) => new RegExp(pattern).test(f) && f.endsWith('.json') && !f.endsWith('.trace.json'))) {
  const r = JSON.parse(readFileSync(join(out, file), 'utf8'));
  if (r.scenario !== 'redimensionar') continue;
  if (r.error || !r.resize?.length) { rows[file] = { erro: r.error ?? 'sem rodadas' }; continue; }
  const pick = (fn) => median(r.resize.map(fn));
  rows[file.replace(/\.json$/, '')] = {
    rodadas: r.resize.length,
    eventosResize: pick((x) => x.shell.resizeEvents),
    setBoundsPainel: pick((x) => x.shell.setBounds.painel ?? 0),
    setBoundsBarra: pick((x) => x.shell.setBounds.barra ?? 0),
    setVisible: pick((x) => x.shell.setVisible),
    msPrincipalPorEvento: pick((x) => Math.round((x.shell.resizeHandlerMs / Math.max(1, x.shell.resizeEvents)) * 100) / 100),
    quadrosPorSegundo: pick((x) => x.frames.fps),
    intervaloP50: pick((x) => x.frames.gapP50),
    intervaloP95: pick((x) => x.frames.gapP95),
    quadrosAcima33ms: pick((x) => x.frames.over33),
    resizeNoPainel: pick((x) => x.frames.resizeEvents),
    loafTotalMs: pick((x) => x.frames.loaf.totalMs),
    loafMaxMs: pick((x) => x.frames.loaf.maxMs),
    tamanhoFinalOk: r.resize.every((x) => x.final.panel?.width === x.final.window.width
      && x.final.panel?.height === x.final.window.height - 40 && x.final.bar?.width === x.final.window.width),
  };
}
console.log(JSON.stringify(rows, null, 1));
