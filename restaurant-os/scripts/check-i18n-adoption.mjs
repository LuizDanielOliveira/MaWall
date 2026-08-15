#!/usr/bin/env node
/**
 * D4 — Catraca de i18n (plano: docs/plano-apex-total.md).
 *
 * Métrica-proxy monotônica: caracteres acentuados de pt-BR em arquivos TSX
 * (fora de src/i18n/). String traduzida vive nos locales; TSX com acento é
 * texto hardcoded. A contagem por arquivo nunca pode SUBIR (baseline em
 * scripts/baselines/i18n-adoption.json); migrou uma tela → rode
 * check:web:i18n:update para apertar.
 */

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";

// `decodeURIComponent` antes do replace: `URL#pathname` vem percent-encoded, e
// sem isto um checkout debaixo de "C:\Users\Joao Silva\" vira ".../Joao%20Silva"
// e o gate morre com ENOENT apontando para um caminho que existe.
const ROOT = decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const WEB_SRC = join(ROOT, "apps", "web", "src");
const BASELINE_PATH = join(ROOT, "scripts", "baselines", "i18n-adoption.json");
const UPDATE = process.argv.includes("--update-baseline");
const ALLOW_REGRESSION = process.argv.includes("--allow-regression");

const ACCENTS = /[áâãàéêíóôõúçÁÂÃÀÉÊÍÓÔÕÚÇ]/g;

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const f = join(dir, e);
    if (statSync(f).isDirectory()) {
      if (!f.includes(`${join("src", "i18n")}`)) walk(f, out);
    } else if (/\.tsx?$/.test(f) && !/\.(test|spec)\./.test(f) && !f.endsWith(".d.ts")) {
      out.push(f);
    }
  }
  return out;
}

const files = {};
let total = 0;
for (const f of walk(WEB_SRC)) {
  const n = (readFileSync(f, "utf8").match(ACCENTS) ?? []).length;
  if (n > 0) {
    const rel = relative(WEB_SRC, f).replaceAll("\\", "/");
    files[rel] = n;
    total += n;
  }
}

const current = { generatedBy: "scripts/check-i18n-adoption.mjs", total, files };
console.log(`[i18n] ${total} caracteres acentuados hardcoded em ${Object.keys(files).length} arquivos TSX.`);

if (!existsSync(BASELINE_PATH)) {
  writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
  console.log("[i18n] baseline inicial gravada.");
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
const failures = [];
let improvements = 0;
for (const [file, n] of Object.entries(files)) {
  const base = baseline.files?.[file];
  if (base === undefined) {
    failures.push(`arquivo novo com texto pt-BR hardcoded: ${file} (${n}). Strings novas nascem em t().`);
  } else if (n > base) {
    failures.push(`${file}: acentos hardcoded subiram ${base} → ${n}.`);
  } else if (n < base) {
    improvements += 1;
  }
}

if (UPDATE) {
  if (failures.length > 0 && !ALLOW_REGRESSION) {
    console.error("[i18n] recuso apertar com regressões (use --allow-regression se intencional):");
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
  console.log(`[i18n] baseline atualizada (${improvements} melhorias).`);
  process.exit(0);
}

if (improvements > 0) {
  console.log(`[i18n] ${improvements} arquivos melhoraram — rode check:web:i18n:update para apertar.`);
}
if (failures.length > 0) {
  console.error("[i18n] FALHA — texto hardcoded cresceu:");
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log("[i18n] OK — nenhuma regressão de i18n.");
