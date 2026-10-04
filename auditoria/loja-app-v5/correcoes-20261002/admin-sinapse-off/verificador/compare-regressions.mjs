// Compara, texto a texto, as regressoes estruturais de duas saidas do gate do
// painel. Uso: node compare-regressions.mjs <base.txt> <agora.txt>
// Junta as linhas quebradas pelo PowerShell, separa por "- structural
// regression at KEY:" e, por chave, lista os itens "campo expected X, received Y".
import { readFileSync } from "node:fs";

const parse = (file) => {
  const raw = readFileSync(file, "utf8").replace(/^﻿/, "");
  const joined = raw.replace(/\r?\n(?!- |INTERACTION_DIAGNOSTICS|    at |Node\.js|exit=)/g, "");
  const map = new Map();
  const other = [];
  for (const line of joined.split(/\r?\n/)) {
    const m = /^- structural regression at (\S+): (.*)$/.exec(line);
    if (m) {
      const body = m[2].replace(/\s*Review screenshots before running pnpm check:web:browser:update\s*$/, "");
      map.set(m[1], body.split(/; (?=[a-zA-Z]+(?:\[\d+\])?[ .])/));
      continue;
    }
    if (/^- /.test(line)) other.push(line);
  }
  return { map, other };
};

const [baseFile, nowFile] = process.argv.slice(2);
const base = parse(baseFile);
const now = parse(nowFile);
const keys = new Set([...base.map.keys(), ...now.map.keys()]);
const report = { base: base.map.size, now: now.map.size, onlyBase: [], onlyNow: [], identical: [], changed: [], otherFailuresNow: now.other, otherFailuresBase: base.other };
for (const key of [...keys].sort()) {
  const a = base.map.get(key);
  const b = now.map.get(key);
  if (!a) { report.onlyNow.push({ key, items: b }); continue; }
  if (!b) { report.onlyBase.push({ key, items: a }); continue; }
  if (JSON.stringify(a) === JSON.stringify(b)) { report.identical.push(key); continue; }
  const field = (item) => item.split(" ")[0];
  report.changed.push({
    key,
    fieldsBase: a.map(field),
    fieldsNow: b.map(field),
    diff: [
      ...a.filter((x) => !b.includes(x)).map((x) => `- ${x}`),
      ...b.filter((x) => !a.includes(x)).map((x) => `+ ${x}`),
    ],
  });
}
console.log(JSON.stringify(report, null, 2));
