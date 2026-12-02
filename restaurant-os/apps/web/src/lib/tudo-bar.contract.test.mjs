import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * A BARRA E OS PAINEIS DA TELA DE TUDO, PELO FONTE (27/11/2026).
 *
 * O que nenhuma montagem pega: o texto nos dois idiomas com as mesmas chaves e
 * a mesma interpolacao, os paineis chegando SO por import() (a rota mora perto
 * do teto de bytes), o CSS so com tokens, sem gradiente e com a guarda de
 * movimento, e nenhuma folha (gaveta) nem fundo escuro nos paineis.
 */
registerTsxHooks();

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const LOCALES = ["pt-BR", "en-US"];
const load = async (part) =>
  Object.fromEntries(
    await Promise.all(
      LOCALES.map(async (locale) => [locale, (await import(`../i18n/locales/parts/${locale}.${part}.ts`)).default]),
    ),
  );
function leaves(node, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object") leaves(value, path, out);
    else out.set(path, value);
  }
  return out;
}
const marks = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();

const panels = await load("tudoPanels");
const section = await load("tudo");
const PANELS_SOURCE = read("../features/tudo/TudoPanels.tsx");
const TOP_SOURCE = read("../features/tudo/TudoTop.tsx");
const SCREEN_SOURCE = read("../features/tudo/TudoScreen.tsx");
const BAR_CSS = read("../features/tudo/tudo-bar.css");
const PANELS_CSS = read("../features/tudo/tudo-panels.css");

test("os paineis: as mesmas chaves e a mesma interpolacao nos dois idiomas, todas com texto", () => {
  for (const locale of LOCALES) assert.deepEqual(Object.keys(panels[locale]), ["tudoPanels"], locale);
  const pt = leaves(panels["pt-BR"]);
  const en = leaves(panels["en-US"]);
  assert.deepEqual([...en.keys()].sort(), [...pt.keys()].sort());
  assert.ok(pt.size >= 50, `so ${pt.size} textos`);
  for (const [path, text] of pt) {
    assert.ok(typeof text === "string" && text.trim().length > 0, `pt-BR ${path} sem texto`);
    assert.ok(en.get(path).trim().length > 0, `en-US ${path} sem texto`);
    assert.deepEqual(marks(en.get(path)), marks(text), path);
    const plural = /_(one|other)$/.exec(path);
    if (plural) assert.ok(pt.has(path.replace(/_(one|other)$/, plural[1] === "one" ? "_other" : "_one")), `${path} sem o par`);
    // Nada de reticencias: o dono nao aceita texto cortado nem "...".
    assert.doesNotMatch(text, /\.\.\.|…/, `pt-BR ${path} com reticencias`);
    assert.doesNotMatch(en.get(path), /\.\.\.|…/, `en-US ${path} com reticencias`);
  }
});

test("toda chave que o painel pede existe no catalogo dele (e a do topo, na parte da secao)", () => {
  const pt = leaves(panels["pt-BR"]);
  const top = leaves(section["pt-BR"]);
  // `${PREFIX}.canais.pause` e afins: o prefixo e a constante do arquivo.
  const literal = [...PANELS_SOURCE.matchAll(/t\(`\$\{PREFIX\}\.([\w.]+)`/g)].map((match) => `tudoPanels.${match[1]}`);
  assert.ok(literal.length >= 30, `so ${literal.length} chaves literais lidas`);
  for (const key of literal) {
    assert.ok(pt.has(key) || pt.has(`${key}_one`), `o painel pede ${key}, que nao existe`);
  }
  // As chaves montadas: o canal, o tipo de aviso, os minutos e o estado sem hora.
  for (const channel of ["link", "ifood", "ninetynine"]) {
    assert.ok(pt.has(`tudoPanels.channels.only.${channel}`), channel);
    for (const group of ["chanName", "chanMark", "chanOne"]) assert.ok(top.has(`tudo.top.${group}.${channel}`), `${group}.${channel}`);
  }
  for (const kind of ["failed", "unconfirmed", "foreign"]) assert.ok(pt.has(`tudoPanels.channels.${kind}`), kind);
  for (const minutes of [15, 30, 60]) assert.ok(pt.has(`tudoPanels.channels.minutes${minutes}`), String(minutes));
  for (const key of ["closedNoTime", "paused"]) assert.ok(pt.has(`tudoPanels.channels.${key}`), key);
  for (const key of ["out", "back", "markOut"]) assert.ok(pt.has(`tudoPanels.soldOut.${key}`), key);
  // O topo: tudo que `TudoTop.tsx` pede em `tudo.top.chan*`, `soldOut` e `leadTime*`.
  const asked = [...TOP_SOURCE.matchAll(/"tudo\.top\.((?:chan|soldOut|leadTime)\w*)"/g)].map((match) => match[1]);
  assert.ok(asked.length >= 12, `so ${asked.length} chaves do topo`);
  for (const key of asked) assert.ok(top.has(`tudo.top.${key}`), `tudo.top.${key}`);
});

test("os textos do topo cabem na barra: o curto tem ate 18 caracteres e o do botao ate 26", () => {
  for (const locale of LOCALES) {
    const top = section[locale].tudo.top;
    for (const key of ["chanOpenShort", "chanAllShort", "chanOneShort", "chanUndo", "leadTimeShort", "soldOut"]) {
      assert.ok(top[key].length <= 18, `${locale} ${key}: ${top[key]}`);
    }
    for (const key of ["chanOpen", "chanAll", "chanPausing", "chanClosing", "leadTime"]) {
      assert.ok(top[key].length <= 26, `${locale} ${key}: ${top[key]}`);
    }
    for (const text of Object.values(top.chanOne)) assert.ok(text.length <= 26, `${locale}: ${text}`);
    // A marca de cada canal e a mesma nos dois idiomas, com ate 2 letras.
    assert.deepEqual(top.chanMark, section["pt-BR"].tudo.top.chanMark);
    for (const mark of Object.values(top.chanMark)) assert.ok(mark.length <= 2, mark);
  }
});

test("os paineis so chegam por import(): nenhum arquivo da tela os importa de forma estatica", () => {
  const dir = new URL("../features/tudo/", import.meta.url);
  for (const file of readdirSync(dir)) {
    if (!/\.tsx?$/.test(file) || file === "TudoPanels.tsx") continue;
    const source = read(`../features/tudo/${file}`);
    assert.doesNotMatch(source, /from "\.\/TudoPanels"/, `${file} importa os paineis de forma estatica`);
    if (file !== "tudo-panels-locale.ts") {
      assert.doesNotMatch(source, /tudoPanels"|tudo-panels-locale|tudo-panels\.css/, `${file} puxa o texto ou o CSS dos paineis`);
    }
  }
  assert.match(SCREEN_SOURCE, /const loadTudoPanels = \(\) => import\("\.\/TudoPanels"\);/);
  assert.match(SCREEN_SOURCE, /retryableLazyComponent\(loadTudoPanels\)/);
  // O texto viaja com o painel, registrado antes do primeiro render dele.
  assert.match(PANELS_SOURCE, /^import "\.\/tudo-panels-locale";\nimport "\.\/tudo-panels\.css";/);
  // E o pedaco e cobrado como preguicoso no teto de bytes.
  assert.match(read("../../../../scripts/check-web-bundle-budget.mjs"), /tudo: \[[^\]]*"TudoPanels-"/);
  assert.match(read("../../build-lazy-boundaries.mjs"), /"TudoPanels-": "src\/features\/tudo\/TudoPanels\.tsx"/);
});

test("nenhum painel e folha: sem gaveta, sem fundo escuro, sem `aria-modal`", () => {
  assert.doesNotMatch(PANELS_SOURCE, /TudoSheet|tudo-sheet|backdrop|aria-modal/i);
  assert.doesNotMatch(PANELS_CSS, /backdrop|overlay|inset: 0;/);
  // Preso ao botao: fixo na janela e medido a partir dele.
  assert.match(PANELS_CSS, /\.tudo-pop \{\n  position: fixed;/);
  assert.match(PANELS_SOURCE, /anchor\.getBoundingClientRect\(\)/);
  // Esc devolve o foco; clicar fora fecha sem devolver (e sem confirmar nada).
  assert.match(PANELS_SOURCE, /if \(event\.key === "Escape"\) \{[\s\S]{0,120}onClose\(true\);/);
  assert.match(PANELS_SOURCE, /anchor\.contains\(target\)\) return;\n\s+onClose\(false\);/);
  assert.match(PANELS_SOURCE, /trapTabKey\(event\);/);
});

test("o CSS novo: so tokens, sem gradiente, com a guarda de movimento e 44 px no celular", () => {
  for (const [name, css] of [
    ["tudo-bar.css", BAR_CSS],
    ["tudo-panels.css", PANELS_CSS],
  ]) {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(rules, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, `${name} com cor fora dos tokens`);
    assert.doesNotMatch(rules, /(linear|radial|conic)-gradient\(/, `${name} com gradiente`);
    assert.doesNotMatch(rules, /:has\(/, `${name} com :has()`);
    // Toda animacao declarada e desligada na guarda de movimento reduzido.
    const guard = rules.slice(rules.indexOf("@media (prefers-reduced-motion: reduce)"));
    assert.ok(guard.startsWith("@media"), `${name} sem a guarda de movimento`);
    for (const match of rules.matchAll(/\n(\.[\w-]+(?:\[[^\]]+\])?) \{[^}]*animation: /g)) {
      assert.ok(guard.includes(match[1]), `${name}: a guarda nao desliga ${match[1]}`);
    }
    // A entrada so com deslocamento: nada nasce transparente.
    for (const frame of rules.matchAll(/@keyframes [\w-]+ \{[\s\S]*?\n\}/g)) assert.doesNotMatch(frame[0], /opacity/, name);
    // O foco com o anel da casa.
    assert.match(rules, /:focus-visible[\s\S]{0,80}outline: none;\n\s+box-shadow: var\(--ros-focus-ring\);/, name);
  }
  const phone = PANELS_CSS.slice(PANELS_CSS.indexOf("@media (max-width: 900px)"));
  assert.match(phone, /\.tudo-pop-chip,[\s\S]{0,60}min-height: 44px;/);
  assert.match(phone, /\.tudo-pop-dial button \{\s*width: 44px;\s*height: 44px;/);
  assert.match(BAR_CSS.slice(BAR_CSS.indexOf("@media (max-width: 900px)")), /\.tudo-statbtn \{[^}]*min-height: 44px;/);
  // A espera do Desfazer e a barra que esvazia tem o mesmo tempo.
  assert.match(BAR_CSS, /animation: tudo-chan-drain 5s linear both;/);
  assert.match(read("../features/tudo/use-tudo-channels.ts"), /export const CHANNEL_HOLD_MS = 5_000;/);
  // E as duas folhas estao na lista do contrato de desenho.
  const contract = read("../../../../scripts/check-web-design-contract.mjs");
  for (const file of ["tudo-bar.css", "tudo-panels.css"]) assert.ok(contract.includes(`apps/web/src/features/tudo/${file}`), file);
});
