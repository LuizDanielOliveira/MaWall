// Verificador: agrega out/resultados.jsonl por caminho x sistema x versão.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const V = path.dirname(fileURLToPath(import.meta.url));
const rows = fs.readFileSync(path.join(V, 'out', 'resultados.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const key = (r) => `${r.which}|${r.label.replace(/^(r1|r23|c4|c3|g|x|rapido|fino)-/, '').replace(/-\d+(-\d+ms)?$/, '').replace(/-\d+ms$/, '')}`;
const groups = new Map();
for (const r of rows) { const k = key(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
let total = 0, ok = 0;
for (const [k, list] of [...groups].sort()) {
  const exits = [...new Set(list.map((r) => r.exit))].join(',');
  const exc = list.reduce((s, r) => s + r.uncaught + r.rejection, 0);
  const box = list.reduce((s, r) => s + r.box, 0);
  const inj = list.reduce((s, r) => s + r.injectedBox, 0);
  const saida = list.reduce((s, r) => s + r.saidaEntries, 0);
  const rw = list.reduce((s, r) => s + r.rejWarn, 0);
  const good = list.filter((r) => r.ok).length;
  total += list.length; ok += good;
  console.log(`${k.padEnd(48)} n=${String(list.length).padStart(2)} ok=${String(good).padStart(2)} exit=${exits.padEnd(5)} exc=${exc} caixa=${box}(inj ${inj}) rejWarn=${rw} saida=${saida} expect=${[...new Set(list.map((r) => r.expect))].join(',')}`);
}
console.log(`TOTAL ${total} execuções, ${ok} dentro da expectativa`);
const atual = rows.filter((r) => r.which === 'atual');
const clean = atual.filter((r) => r.expect === 'limpo');
console.log(`ATUAL: ${atual.length} execuções; limpo: ${clean.length}, todas ok=${clean.every((r) => r.ok)}, exceções=${clean.reduce((s, r) => s + r.uncaught + r.rejection, 0)}, caixas=${clean.reduce((s, r) => s + r.box, 0)}, exits=${[...new Set(clean.map((r) => r.exit))]}, hashes=${[...new Set(atual.map((r) => r.hash))]}`);
