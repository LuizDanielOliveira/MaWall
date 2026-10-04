// uso: node summarize.mjs <prefixo> [...]  → uma linha por execução: exceções, diálogos, marcos.
import fs from 'node:fs';
import path from 'node:path';
const out = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), 'out');
const prefixes = process.argv.slice(2);
const rows = [];
for (const file of fs.readdirSync(out).filter((f) => f.endsWith('.log') && prefixes.some((p) => f.startsWith(`${p}-`))).sort()) {
  const entries = fs.readFileSync(path.join(out, file), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const errors = entries.filter((e) => ['uncaughtException', 'unhandledRejection', 'errorBox', 'driver-error', 'timeout'].includes(e.kind));
  const frame = (stack) => (String(stack).split('\n').find((l) => /main\.cjs:\d+/.test(l)) ?? '').trim().replace(/\(.*[\\/](src-\w+|desktop)[\\/]src[\\/]/, '(').replace(/^at /, '');
  rows.push({ run: file.replace(/\.log$/, ''),
    exit: entries.find((e) => e.kind === 'process-exit')?.code ?? null,
    quit: entries.find((e) => e.name === 'quit')?.code ?? null,
    erros: errors.map((e) => `${e.kind}: ${e.message ?? e.title ?? ''} @ ${frame(e.stack)}`),
    dialogos: entries.filter((e) => e.name === 'dialogo').map((e) => `${e.title}→${e.response}`),
    marcos: entries.filter((e) => e.kind === 'mark' && /^(acao|pronto|will-prevent|instalador-saiu|mensagens|dispositivos-aberto|beforeunload-armado|impressao|envio)/.test(e.name))
      .map((e) => e.name + (e.code !== undefined ? `=${e.code}` : '') + (e.stdout ? `(${e.stdout.replace(/\s+/g, ' ')})` : '') + (e.result ? `(${e.result})` : '') + (e.ok !== undefined ? `(${e.ok})` : '') + (e.loaded !== undefined ? `(${e.loaded})` : '') + (e.activated !== undefined ? `(${e.activated})` : '')) });
}
for (const row of rows) {
  console.log(`${row.run}  exit=${row.exit} quit=${row.quit}  erros=${row.erros.length}`);
  for (const e of row.erros) console.log(`    ! ${e}`);
  if (row.dialogos.length) console.log(`    dialogos: ${row.dialogos.join(' | ')}`);
  console.log(`    ${row.marcos.join(' ')}`);
}
if (process.env.SUM_JSON) fs.writeFileSync(process.env.SUM_JSON, JSON.stringify(rows, null, 2));
