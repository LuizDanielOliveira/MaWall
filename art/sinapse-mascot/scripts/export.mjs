// Exports the open document from the Rive editor and copies it to rive/sinapse-mascot.riv (+ optional .rev backup).
import { mkdirSync, copyFileSync, statSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { call } from './rive-client.mjs';
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const dir = resolve('rive/export', stamp); mkdirSync(dir, { recursive: true });
const formats = process.argv.includes('--rev') ? ['riv', 'rev'] : ['riv'];
for (const format of formats) {
  const r = await call('export_file', { format, destination: dir }, { allowError: true });
  console.log(format, JSON.stringify(r).slice(0, 500));
  const f = readdirSync(dir).find((n) => n.endsWith('.' + format));
  if (f) { const out = resolve(`rive/sinapse-mascot.${format}`); copyFileSync(join(dir, f), out); console.log(out, statSync(out).size, 'bytes'); }
}
