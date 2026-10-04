// Verificador: resume uma execução (out/<rótulo>.log) e confere a expectativa. Uma linha JSON em
// out/resultados.jsonl e uma linha legível na saída.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const V = path.dirname(fileURLToPath(import.meta.url));
const [label, which, plat, scen, panel, expect, code, ms, hash, left] = process.argv.slice(2);
const read = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const log = read(path.join(V, 'out', `${label}.log`));
const second = read(path.join(V, 'out', `${label}.second.log`));
let saida = null;
try { saida = fs.readFileSync(path.join(V, 'out', `${label}.saida.log`), 'utf8'); } catch { saida = null; }
const saidaEntries = saida ? (saida.match(/^\d{4}-\d\d-\d\dT[^\n]*(uncaughtException|unhandledRejection)/gm) ?? []).length : 0;
const all = [...log, ...second];
const of = (k) => all.filter((e) => e.k === k);
const exc = [...of('uncaughtException'), ...of('unhandledRejection')];
const boxes = of('errorBox');
const rejWarn = of('warning').filter((e) => /Unhandled/i.test(`${e.name} ${e.message}`));
const marks = log.filter((e) => e.k === 'mark').map((e) => e.name);
const quitMark = log.find((e) => e.k === 'mark' && e.name === 'quit');
const ROOT = path.resolve(V, '..', '..', '..', '..') + path.sep;
const firstFrames = (stack) => String(stack).split('\n').slice(0, 3).map((s) => s.trim().replaceAll(ROOT, '')).join(' | ');
const injected = boxes.filter((b) => String(b.content).includes('V: exceção injetada')).length;
const realBoxes = boxes.length - injected;
const fact = {
  label, which, plat, scen, panel, expect, exit: Number(code), ms: Number(ms), hash, left,
  uncaught: of('uncaughtException').length, rejection: of('unhandledRejection').length, box: boxes.length, injectedBox: injected,
  rejWarn: rejWarn.length, timeout: of('timeout').length, driverError: of('driver-error').length,
  quit: Boolean(quitMark), secondExit: second.find((e) => e.k === 'process-exit')?.code ?? null,
  saidaLog: Boolean(saida), saidaEntries,
  skipped: marks.includes('injecao-pulada'), trayMissing: marks.includes('sem-item-na-bandeja') || marks.includes('sem-item-no-menu-do-app'),
  stacks: exc.map((e) => `${e.k}: ${firstFrames(e.stack)}`), boxText: boxes.map((b) => firstFrames(b.content)),
};
let ok = false;
const noTrouble = fact.timeout === 0 && fact.driverError === 0 && !fact.trayMissing && !fact.skipped;
fact.selfEnded = scen === 'session-end' ? !marks.includes('ainda-vivo-depois-do-endsession') : null;
if (expect === 'limpo') ok = fact.exit === 0 && fact.uncaught === 0 && fact.rejection === 0 && fact.box === 0 && fact.rejWarn === 0 && !fact.saidaLog && noTrouble &&
  (scen !== 'installer' || fact.secondExit === 0);
else if (expect === 'caixa-na-operacao') ok = fact.exit === 0 && injected === 1 && realBoxes === 0 && fact.rejWarn === 0 && !fact.saidaLog && noTrouble;
else if (expect.startsWith('guarda:')) ok = fact.exit === 0 && fact.box === 0 && fact.saidaEntries === Number(expect.slice(7)) && noTrouble;
else if (expect === 'defeito') ok = [...fact.stacks, ...fact.boxText].some((s) => s.includes("reading 'isDestroyed'"));
fact.ok = ok;
fs.appendFileSync(path.join(V, 'out', 'resultados.jsonl'), `${JSON.stringify(fact)}\n`);
console.log(`${ok ? 'OK  ' : 'FALHA'} ${label} exit=${fact.exit} ms=${fact.ms} exc=${fact.uncaught}/${fact.rejection} caixa=${fact.box}(inj ${injected}) rejWarn=${fact.rejWarn} saida=${fact.saidaEntries} quit=${fact.quit} 2a=${fact.secondExit} sobra=${left} hash=${hash}${fact.stacks.length ? ' :: ' + fact.stacks[0] : ''}${fact.boxText.length ? ' :: caixa ' + fact.boxText.join(' // ') : ''}`);
