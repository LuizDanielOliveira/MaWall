#!/usr/bin/env node
/**
 * D4 — Catraca de i18n (plano: docs/plano-apex-total.md).
 *
 * Métrica-proxy monotônica: caracteres acentuados de pt-BR em arquivos TSX
 * (fora de src/i18n/). String traduzida vive nos locales; TSX com acento é
 * texto hardcoded. A contagem por arquivo nunca pode SUBIR (baseline em
 * scripts/baselines/i18n-adoption.json); migrou uma tela → rode
 * check:web:i18n:update para apertar.
 *
 * SEGUNDA HEURÍSTICA (03/09/2026): contar acento premia quem tira o acento.
 * A varredura de telas achou 14 textos crus em um só componente, todos
 * escritos sem acento ("Operacao sob controle", "recepcao", "salao") — e o
 * portão dizia zero. `jsxText` conta nós de texto JSX (o que fica entre `>`
 * e `<` na mesma linha, fora de `{}`) com pelo menos duas palavras. Mesma
 * catraca, baseline própria dentro do mesmo arquivo.
 *
 * TERCEIRA HEURÍSTICA (03/09/2026, rodada seguinte): texto cru em PROP.
 * `label="Mesas livres"`, `hint={\`Maior espera ${n} min\`}` e
 * `aria-label="Dia anterior"` não são nó de texto nem têm acento — as duas
 * heurísticas anteriores diziam zero. `propText` conta literais com duas
 * palavras ou mais nas props de texto (`label`, `hint`, `title`,
 * `placeholder`, `aria-label`, `description`), string ou template. Mesma
 * catraca, baseline própria.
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

/*
 * O APP DO DONO (v2, `src/dono/**`) NAO USA O i18next DO PAINEL: cada area
 * guarda o proprio catalogo em `texts.pt-BR.ts` + `texts.en-US.ts` (objeto TS
 * tipado, mesmas chaves conferidas pelo tsc) e cria o seu `t` com
 * `defineTexts` (`src/dono/i18n`). Esses dois arquivos SAO o lugar do texto,
 * como `src/i18n/` e para o painel: ficam fora da contagem. Em troca, o par e
 * obrigatorio (um catalogo sem o outro idioma reprova abaixo).
 */
const DONO_CATALOG = /[\\/]src[\\/]dono[\\/](?:.+[\\/])?texts\.(?:pt-BR|en-US)\.ts$/;

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const f = join(dir, e);
    if (statSync(f).isDirectory()) {
      if (!f.includes(`${join("src", "i18n")}`)) walk(f, out);
    } else if (DONO_CATALOG.test(f)) {
      donoCatalogs.push(f);
    } else if (/\.tsx?$/.test(f) && !/\.(test|spec)\./.test(f) && !f.endsWith(".d.ts")) {
      out.push(f);
    }
  }
  return out;
}

const donoCatalogs = [];

// Nó de texto JSX na mesma linha: `>` texto `<`, sem `{}` no meio, e com ao
// menos duas palavras de duas letras. Só TSX: em .ts não há JSX.
const JSX_TEXT = />\s*([^<>{}\n]*?)\s*</g;
const TWO_WORDS = /[A-Za-zÀ-ÿ]{2,}\s+[A-Za-zÀ-ÿ]{2,}/;

function countJsxText(source) {
  let n = 0;
  for (const match of source.matchAll(JSX_TEXT)) {
    if (TWO_WORDS.test(match[1])) n += 1;
  }
  return n;
}

// Prop de texto com literal (string ou template) de duas palavras ou mais.
// `${...}` sai antes da contagem: interpolação não é texto cru.
const PROP_TEXT =
  /\b(?:label|hint|title|placeholder|aria-label|description)=(?:"([^"\n]*)"|\{`([^`\n]*)`\})/g;

function countPropText(source) {
  let n = 0;
  for (const match of source.matchAll(PROP_TEXT)) {
    const literal = (match[1] ?? match[2] ?? "").replace(/\$\{[^}]*\}/g, " ");
    if (TWO_WORDS.test(literal)) n += 1;
  }
  return n;
}

const files = {};
let total = 0;
const jsxFiles = {};
let jsxTotal = 0;
const propFiles = {};
let propTotal = 0;
for (const f of walk(WEB_SRC)) {
  const source = readFileSync(f, "utf8");
  const rel = relative(WEB_SRC, f).replaceAll("\\", "/");
  const n = (source.match(ACCENTS) ?? []).length;
  if (n > 0) {
    files[rel] = n;
    total += n;
  }
  if (f.endsWith(".tsx")) {
    const j = countJsxText(source);
    if (j > 0) {
      jsxFiles[rel] = j;
      jsxTotal += j;
    }
    const p = countPropText(source);
    if (p > 0) {
      propFiles[rel] = p;
      propTotal += p;
    }
  }
}

const current = {
  generatedBy: "scripts/check-i18n-adoption.mjs",
  total,
  files,
  jsxText: { total: jsxTotal, files: jsxFiles },
  propText: { total: propTotal, files: propFiles },
};
console.log(`[i18n] ${total} caracteres acentuados hardcoded em ${Object.keys(files).length} arquivos TSX.`);
console.log(`[i18n] ${jsxTotal} nós de texto JSX com duas palavras ou mais em ${Object.keys(jsxFiles).length} arquivos TSX.`);
console.log(`[i18n] ${propTotal} props de texto com literal cru em ${Object.keys(propFiles).length} arquivos TSX.`);

if (!existsSync(BASELINE_PATH)) {
  writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
  console.log("[i18n] baseline inicial gravada.");
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
const failures = [];
let improvements = 0;
for (const catalog of donoCatalogs) {
  const pair = catalog.replace(/texts\.(pt-BR|en-US)\.ts$/, (_, locale) =>
    `texts.${locale === "pt-BR" ? "en-US" : "pt-BR"}.ts`,
  );
  if (!existsSync(pair)) {
    failures.push(`catalogo do app do dono sem o par de idioma: ${relative(WEB_SRC, catalog).replaceAll("\\", "/")}`);
  }
}
console.log(`[i18n] ${donoCatalogs.length} catálogos do app do dono (texts.pt-BR/en-US) fora da contagem, em pares.`);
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

if (!baseline.jsxText && !UPDATE) {
  failures.push("baseline sem `jsxText`: rode check:web:i18n:update para registrar o estoque de texto JSX.");
}
for (const [file, n] of Object.entries(jsxFiles)) {
  const base = baseline.jsxText?.files?.[file];
  if (!baseline.jsxText) break;
  if (base === undefined) {
    failures.push(`arquivo novo com texto JSX cru: ${file} (${n}). Texto novo nasce em t().`);
  } else if (n > base) {
    failures.push(`${file}: nós de texto JSX cru subiram ${base} → ${n}.`);
  } else if (n < base) {
    improvements += 1;
  }
}

if (!baseline.propText && !UPDATE) {
  failures.push("baseline sem `propText`: rode check:web:i18n:update para registrar o estoque de texto cru em props.");
}
for (const [file, n] of Object.entries(propFiles)) {
  const base = baseline.propText?.files?.[file];
  if (!baseline.propText) break;
  if (base === undefined) {
    failures.push(`arquivo novo com texto cru em prop: ${file} (${n}). Texto novo nasce em t().`);
  } else if (n > base) {
    failures.push(`${file}: props de texto com literal cru subiram ${base} → ${n}.`);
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
