// Prova estática de chaves storefrontV5 sem uso no restaurant-os (R5, 03/10/2026).
// Uso: node r5-repositorio-i18n-chaves.cjs -> grava i18n-dead.json ao lado (resumo, sem uso, mantidas só por dúvida).
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const ts = require(require.resolve('typescript', { paths: [path.join(ROOT, 'apps/web')] }));
const PARTS = path.join(ROOT, 'apps/web/src/i18n/locales/parts');
const OUT = path.join(__dirname, 'i18n-dead.json'); // no rascunho da sessão; o recibo é r5-repositorio-i18n-chaves.json

// 1. Dicionários: cada fonte avaliada sozinha (as partes importadas viram objetos vazios).
function loadModule(file, stubs = {}) {
  const src = fs.readFileSync(file, 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const req = (name) => { if (name in stubs) return stubs[name]; throw new Error(`import inesperado ${name} em ${file}`); };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, req);
  return mod.exports.default;
}
// Parte vazia: sem chaves próprias, para não sombrear as do arquivo principal nos spreads.
const EMPTY_PART = { default: {} };
const sources = {};
for (const loc of ['pt-BR', 'en-US']) {
  const parts = {};
  for (const p of ['shell', 'ops', 'clients', 'preview']) parts[p] = loadModule(path.join(PARTS, `storefront-v5/${p}.${loc}.ts`));
  const stubs = Object.fromEntries(['shell', 'ops', 'clients', 'preview'].map((p) => [`./storefront-v5/${p}.${loc}`, EMPTY_PART]));
  const main = loadModule(path.join(PARTS, `${loc}.storefrontV5.ts`), stubs);
  const full = loadModule(path.join(PARTS, `${loc}.storefrontV5.ts`), Object.fromEntries(['shell', 'ops', 'clients', 'preview'].map((p) => [`./storefront-v5/${p}.${loc}`, { default: parts[p] }])));
  sources[loc] = { main, parts, full };
}

function leaves(obj, prefix, out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') leaves(v, p, out); else out.set(p, v);
  }
  return out;
}
// Runtime: o que o i18next enxerga.
const runtime = leaves(sources['pt-BR'].full, '');
const runtimeEn = leaves(sources['en-US'].full, '');
// Origem de cada folha: arquivo-fonte e caminho dentro dele.
const origin = new Map();
function addOrigin(loc, file, obj, inner, mount) {
  for (const [p, v] of leaves(obj, '')) {
    const key = `${mount}${p}`;
    const list = origin.get(`${loc}|${key}`) || [];
    list.push({ file, path: `${inner}${p}`, value: v });
    origin.set(`${loc}|${key}`, list);
  }
}
for (const loc of ['pt-BR', 'en-US']) {
  const s = sources[loc];
  addOrigin(loc, `${loc}.storefrontV5.ts`, s.main, '', '');
  for (const p of ['shell', 'ops', 'clients']) addOrigin(loc, `storefront-v5/${p}.${loc}.ts`, s.parts[p], '', 'storefrontV5.');
  addOrigin(loc, `storefront-v5/preview.${loc}.ts`, s.parts.preview.preview || {}, 'preview.', 'storefrontV5.preview.');
}

// 2. Corpus: todo texto do restaurant-os fora de node_modules/dist e fora dos 10 dicionários.
const DICT = new Set(['pt-BR', 'en-US'].flatMap((l) => [`${l}.storefrontV5.ts`, ...['shell', 'ops', 'clients', 'preview'].map((p) => `storefront-v5/${p}.${l}.ts`)]).map((f) => path.join(PARTS, f).replace(/\\/g, '/')));
const SKIP_DIR = new Set(['node_modules', 'dist', '.git', '.tmp', 'coverage', 'artifacts', '.turbo', 'dist-studio', 'build', '.vite']);
const corpus = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const a = path.join(dir, e.name).replace(/\\/g, '/');
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(a); continue; }
    if (!/\.(tsx?|jsx?|mjs|cjs|json|html|md|yml|yaml)$/.test(e.name) || DICT.has(a)) continue;
    const st = fs.statSync(a);
    if (st.size > 5 * 1024 * 1024) continue;
    corpus.push({ file: a, text: fs.readFileSync(a, 'utf8') });
  }
})(ROOT);

// 3. Evidências.
const exact = new Set(); // literal completo: cobre a chave e a subárvore
const prefixes = new Set(); // prefixo dinâmico ou acesso por propriedade: cobre por caractere
const relLiterals = new Set(); // literais relativos (sem o namespace), para o acesso `storefrontV5.${x}`
const textReaders = []; // testes que leem o TEXTO do dicionário: valem as palavras
let rootDynamic = [];
// Segmento não pode começar por `${` (é interpolação de template, não nome de chave).
const OCC = /storefrontV5((?:\.(?!\$\{)[A-Za-z_$][\w$]*)*)(\.?)/g;
for (const { file, text } of corpus) {
  for (const m of text.matchAll(OCC)) {
    const S = `storefrontV5${m[1]}${m[2]}`;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 12);
    if (S === 'storefrontV5') continue; // nome do namespace ou do chunk
    if (S === 'storefrontV5.') { if (after.startsWith('${')) rootDynamic.push(`${path.relative(ROOT, file)}:${text.slice(0, m.index).split('\n').length}`); else prefixes.add(S); continue; }
    const quoted = /^["'`]/.test(after);
    const concat = quoted && /^["'`]\s*\+/.test(after);
    if (S.endsWith('.') || after.startsWith('${') || !quoted || concat) prefixes.add(S); else exact.add(S);
  }
  // Literais relativos: strings entre aspas e cabeças estáticas de template.
  for (const m of text.matchAll(/(["'`])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.?)(?=\1|\$\{)/g)) relLiterals.add(m[2]);
  if (/storefront-v5\/(shell|ops|clients|preview)\.|parts\/(pt-BR|en-US)\.storefrontV5|\$\{locale\}\.storefrontV5/.test(text) && !/i18n\/index\.ts$/.test(file)) textReaders.push(file);
}
// Testes que carregam o dicionário e andam por propriedade (pt.shell..., v5.fields...).
const propertyReaders = ['apps/web/src/lib/storefront-shell.behavior.test.mjs', 'apps/web/src/lib/storefront-v5.behavior.test.mjs'];
for (const rel of propertyReaders) {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const m of text.matchAll(/\b(?:pt|en|v5)((?:\.[A-Za-z_$][\w$]*)+)/g)) prefixes.add(`storefrontV5${m[1].replace(/^\.storefrontV5/, '')}`);
}
const readerWords = new Set();
for (const file of textReaders) for (const m of fs.readFileSync(file, 'utf8').matchAll(/[A-Za-z_$][\w$]*/g)) readerWords.add(m[0]);

// 4. Veredito por chave (pt-BR e en-US têm as mesmas chaves; o teste de paridade confere).
const PLURAL = /_(zero|one|two|few|many|other)$/;
const rows = [];
for (const key of runtime.keys()) {
  const base = key.replace(PLURAL, '');
  const rel = base.slice('storefrontV5.'.length);
  const segs = rel.split('.');
  const why = [];
  if (exact.has(base) || exact.has(key)) why.push('literal');
  for (let i = 1; i < segs.length; i += 1) if (exact.has(`storefrontV5.${segs.slice(0, i).join('.')}`)) { why.push('subarvore-literal'); break; }
  for (const p of prefixes) if (base.startsWith(p) || key.startsWith(p)) { why.push(`prefixo:${p}`); break; }
  if (segs.length === 1) why.push('raiz (acesso storefrontV5.${estado})');
  for (let i = segs.length; i >= 1; i -= 1) {
    const r = segs.slice(0, i).join('.');
    if (relLiterals.has(r) || relLiterals.has(`${r}.`)) { if (i === segs.length || i > 1) { why.push(`literal-relativo:${r}`); break; } }
  }
  if (readerWords.has(segs[segs.length - 1])) why.push('palavra-em-teste-que-le-o-texto');
  const o = origin.get(`pt-BR|${key}`) || [];
  const oe = origin.get(`en-US|${key}`) || [];
  rows.push({ key, used: why.length > 0, why, origin: o, originEn: oe, inEn: runtimeEn.has(key) });
}
// Folhas de fonte sombreadas (sobrescritas por uma parte espalhada depois).
const shadowed = [];
for (const [k, list] of origin) {
  const [loc, key] = k.split('|');
  const rt = loc === 'pt-BR' ? runtime : runtimeEn;
  for (const o of list) if (!rt.has(key) || rt.get(key) !== o.value) shadowed.push({ loc, key, ...o });
}
const dead = rows.filter((r) => !r.used);
const summary = { runtimeKeys: runtime.size, runtimeKeysEn: runtimeEn.size, corpusFiles: corpus.length, exact: exact.size, prefixes: prefixes.size, rootDynamic, textReaders: textReaders.map((f) => path.relative(ROOT, f)), dead: dead.length, kept: rows.length - dead.length, shadowed: shadowed.length };
// Chaves mantidas só pelas regras mais fracas (palavra em teste que lê o texto, literal relativo).
const weakOnly = rows.filter((r) => r.used && r.why.every((w) => w.startsWith('literal-relativo') || w === 'palavra-em-teste-que-le-o-texto')).map((r) => [r.key, r.why]);
fs.writeFileSync(OUT, `${JSON.stringify({ summary, dead, shadowed, weakOnly, prefixes: [...prefixes].sort() }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
const byFile = {};
for (const d of dead) for (const o of [...d.origin, ...d.originEn]) byFile[o.file] = (byFile[o.file] || 0) + 1;
console.log(byFile);
