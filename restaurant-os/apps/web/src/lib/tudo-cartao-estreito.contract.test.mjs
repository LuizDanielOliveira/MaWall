import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O CARTAO DA TELA DE TUDO ABAIXO DE 1366 (16/11/2026, defeitos H5a-3 e H5a-4
 * da conta de teste do pronto pelo tempo).
 *
 * H5a-3: de 1000 a 1240 px (grade de 4 colunas, o tablet deitado de 1024
 * incluso) o cartao do grupo espremia o "Confirmar" abaixo do texto ("Confi":
 * 41 px para um rotulo que pede 110) e o "Confirmar 3" do cabecalho saia ate
 * 23 px da coluna, coberto pela vizinha. Espec. 8.1: "Nenhum botao encolhe
 * abaixo do texto".
 *
 * H5a-4: no tema escuro o tonal e translucido; sobre o ambar do "passou do
 * prazo" o "Confirmar pronto" dava 3,76:1 (o minimo e 4,5:1).
 *
 * Sem layout no jsdom: as contas saem das regras do tudo.css e dos tokens.
 * As larguras dos rotulos sao as medidas na bancada com o CSS de verdade e as
 * fontes da marca (Space Grotesk e Hanken Grotesk, 16/11/2026); a medida na
 * largura real e do caso X-H5a-3 do roteiro de tela.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("../features/tudo/tudo.css");
const tokens = read("../design-system/v2/tokens.css");
const design100 = read("../design-system/v2/design-100.css");

/** O corpo do bloco `@container lista (max-width: N)`. */
function containerBlock(source, width) {
  const head = `@container lista (max-width: ${width}) {`;
  const at = source.indexOf(head);
  if (at < 0) return null;
  return source.slice(at, source.indexOf("\n}\n", at));
}

/** As larguras dos blocos `@container lista (max-width: N)`, em px. */
function listBreakpoints(source) {
  return [...source.matchAll(/@container lista \(max-width: ([\d.]+)px\) \{/g)].map((match) => Number(match[1]));
}

/**
 * O valor de `prop` na regra cujo seletor (uma das linhas da lista) e
 * `selector`, no topo do arquivo ou no bloco (com o recuo dado). Vale a ultima
 * que declara a propriedade.
 */
function declOf(source, selector, prop, indent = "") {
  let found = null;
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const bare = line.replace(/[,{]\s*$/, "").trim();
    if (!line.startsWith(indent) || line.startsWith(`${indent} `) || bare !== selector) continue;
    let open = index;
    while (open < lines.length && !lines[open].trimEnd().endsWith("{")) open += 1;
    for (let at = open + 1; at < lines.length && lines[at] !== `${indent}}`; at += 1) {
      const match = lines[at].match(new RegExp(`^\\s*${prop.replace(/[-]/g, "\\-")}: (.+);$`));
      if (match) found = match[1].trim();
    }
  }
  return found;
}

const px = (value) => {
  const match = String(value).match(/^([\d.]+)px$/);
  assert.ok(match, `valor sem px: ${value}`);
  return Number(match[1]);
};

/* -------------------------------- H5a-3 -------------------------------- */

// Medidas da bancada (botao inteiro: borda, recuo de 10 px e rotulo de 14 px).
const LABEL = {
  idle: 109.9, // icone + "Confirmar"
  wait: 113.6, // "Confirmando..."
  done: 87.6, // icone + "Pronto"
  off: 102.5, // "Sem internet" (sem o icone no cartao estreito)
};
// A lista a 1366 x 768 (a largura do prototipo aprovado, lado a lado): 256 px.
const LIST_AT_1366 = 256;

test("H5a-3: abaixo de um limite a linha do pronto empilha (Confirmar em cima, a vaga do +5 e do Desfazer embaixo, as duas com a linha toda)", () => {
  const narrow = containerBlock(css, "287.98px");
  assert.ok(narrow, "sem o cartao estreito");
  const stacks = listBreakpoints(css).filter((width) => {
    const block = containerBlock(css, `${width}px`);
    return block && declOf(block, ".tudo-card-actions:has(> .tudo-confirm)", "flex-wrap", "  ") === "wrap";
  });
  assert.equal(stacks.length, 1, "nenhum bloco empilha a linha do pronto (o Confirmar some abaixo do texto de 1000 a 1240)");
  const width = stacks[0];
  const block = containerBlock(css, `${width}px`);
  for (const selector of [
    ".tudo-card-actions .tudo-confirm",
    ".tudo-card-actions .tudo-snooze",
    ".tudo-card-actions .tudo-ready-undo",
    ".tudo-card-actions .tudo-slot-keep",
  ]) {
    assert.equal(declOf(block, selector, "flex", "  "), "1 1 100%", `${selector} nao ocupa a linha toda`);
    assert.equal(declOf(block, selector, "width", "  "), "auto", `${selector} segue com a largura fixa da vaga`);
  }
  // Nenhuma lista de seletores com `:has()`: o build embrulha a lista em
  // `:is()`, que cai no balde universal (css-style-cost-contract).
  const lists = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+\{/g) ?? [];
  const mixed = lists.map((head) => head.trim()).filter((head) => head.includes(",") && head.includes(":has(") && /tudo-card|tudo-grp/.test(head));
  assert.deepEqual(mixed, [], "lista de seletores com :has() no cartao");

  // Acima do limite cabe lado a lado: o maior rotulo do Confirmar (o
  // "Confirmando...") + o vao + a vaga do cartao estreito, no cartao de recuo
  // maior (14 + 12 px, acima de 1180) com a borda de 1 px.
  const slot = px(declOf(narrow, ".tudo-card-actions", "--tudo-slot-w", "  "));
  const gap = px(declOf(css, ".tudo-card-actions", "gap"));
  const padding = declOf(css, ".tudo-card", "padding").split(/\s+/).map(px);
  const side = padding[1] + padding[3];
  const room = width - 2 - side - gap - slot;
  const widest = Math.max(LABEL.idle, LABEL.wait, LABEL.done, LABEL.off);
  assert.ok(room >= widest, `acima de ${width} px sobram ${room.toFixed(1)} px para um Confirmar que pede ${widest}`);
  // E a 1366 o cartao continua lado a lado, como o prototipo.
  assert.ok(width < LIST_AT_1366, `a 1366 (lista de ${LIST_AT_1366} px) a linha do pronto empilharia`);
});

test("H5a-3: acima do limite, rotulo que nao cabe ao lado da vaga faz a vaga descer (a quebra mede o rotulo inteiro)", () => {
  assert.equal(declOf(css, ".tudo-card-actions:has(> .tudo-confirm)", "flex-wrap"), "wrap");
  // O Confirmar tem `overflow: hidden` (o rotulo rola dentro dele), entao o
  // minimo automatico e 0: quem segura o rotulo e a quebra, nao um min-width.
  // E palavra de tamanho intrinseco dentro de min()/max() e invalida (o
  // Chromium descarta a declaracao inteira).
  const intrinsic = css.match(/\b(min|max|clamp)\([^;]*\b(max-content|min-content|fit-content)\b[^;]*;/g) ?? [];
  assert.deepEqual(intrinsic, [], "declaracao invalida (palavra intrinseca dentro de min/max/clamp)");
  // "Sem internet" sem o icone no cartao estreito: cabe ao lado da vaga a 1366.
  assert.equal(declOf(containerBlock(css, "287.98px"), ".tudo-card-actions .tudo-confirm:disabled svg", "display", "  "), "none");
});

test("H5a-3: o 'Confirmar N' do cabecalho nao cede (quem cede e o titulo, com reticencias)", () => {
  assert.equal(declOf(css, ".tudo-grp-right:has(> .tudo-btn)", "flex-shrink"), "0");
  // O status do lote ("Confirmando 3...") continua cedendo ao lado do "Desfazer todos".
  assert.equal(declOf(css, ".tudo-grp-right", "min-width"), "0");
  assert.equal(declOf(css, ".tudo-grp-words", "text-overflow"), "ellipsis");
});

test("H5a-3: o selo desce para baixo do chip quando nao cabe ao lado (nao corta 'deve estar pr...')", () => {
  assert.equal(declOf(css, ".tudo-card-top:has(.tudo-seal)", "flex-wrap"), "wrap");
});

/* -------------------------------- H5a-4 -------------------------------- */

function hex(value) {
  const match = value.match(/^#([0-9a-f]{6})$/i);
  if (!match) return null;
  const n = Number.parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
}

function rgba(value) {
  const match = value.match(/^rgba?\(([^)]+)\)$/);
  if (!match) return null;
  const [r, g, b, a = 1] = match[1].split(/[\s,]+/).filter(Boolean).map(Number);
  return { r, g, b, a };
}

/** O valor de `--name` no bloco (o ultimo que o declara). */
function tokenIn(source, name) {
  const all = [...source.matchAll(new RegExp(`\\n\\s*${name.replace(/[-]/g, "\\-")}: ([^;]+);`, "g"))];
  return all.length ? all.at(-1)[1].trim() : null;
}

/** O trecho claro (antes do tema escuro) e o bloco do tema escuro de um arquivo. */
function split(source) {
  const at = source.indexOf('[data-theme="dark"] [data-ui-version="2"]');
  assert.ok(at >= 0, "sem o bloco do tema escuro");
  return { light: source.slice(0, at), dark: source.slice(at, source.indexOf("\n  }\n", at)) };
}

/**
 * Os tokens de um tema, na ordem da cascata: tokens.css (em camada) e, por
 * cima, design-100.css (sem camada, vence as camadas; por isso ele repete o
 * escuro). Vale o ultimo que declara.
 */
function theme(dark) {
  const t = split(tokens);
  const d = split(design100);
  const layers = dark ? [t.light, t.dark, d.light, d.dark] : [t.light, d.light];
  const resolve = (value, depth = 0) => {
    assert.ok(depth < 8, `token em laco: ${value}`);
    const v = value.match(/^var\((--[\w-]+)\)$/);
    if (!v) return hex(value) ?? rgba(value);
    let found = null;
    for (const layer of layers) found = tokenIn(layer, v[1]) ?? found;
    assert.ok(found !== null, `token sem valor: ${v[1]}`);
    return resolve(found, depth + 1);
  };
  return resolve;
}

const over = (top, base) => ({
  r: top.r * top.a + base.r * (1 - top.a),
  g: top.g * top.a + base.g * (1 - top.a),
  b: top.b * top.a + base.b * (1 - top.a),
  a: 1,
});

function luminance(color) {
  const f = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(color.r) + 0.7152 * f(color.g) + 0.0722 * f(color.b);
}

const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/**
 * O fundo do tonal no cartao que passou do prazo, pela regra do tudo.css:
 * o `background` da regra propria (se houver, opaco) com a sombra interna
 * de 100vmax por cima, ou o tonal comum por cima do ambar do cartao (a
 * sombra interna de 100vmax do cartao). Gradiente nao: o contrato de desenho
 * (scripts/check-web-design-contract.mjs) proibe no tudo.css.
 */
const OWN_TONAL = '.tudo-card[data-phase="overdue"] .tudo-btn[data-variant="tonal"]';
const K3_TONAL = '.tudo-card[data-phase="k3"] .tudo-btn[data-variant="tonal"]';

function tonalOnOverdue(resolve) {
  const card = declOf(css, '.tudo-card[data-phase="overdue"]', "box-shadow");
  const inset = card.match(/^inset 0 0 0 100vmax (var\([^)]+\))/);
  assert.ok(inset, `o 'passou do prazo' mudou de fundo: ${card}`);
  const surface = resolve(declOf(css, ".tudo-card", "background"));
  const amber = over(resolve(inset[1]), surface);
  const own = declOf(css, OWN_TONAL, "background");
  if (own === null) return over(resolve(declOf(css, '.tudo-btn[data-variant="tonal"]', "background")), amber);
  const color = resolve(own);
  assert.ok(color && color.a === 1, `o fundo proprio do tonal no 'passou do prazo' nao e opaco: ${own}`);
  const shadow = declOf(css, OWN_TONAL, "box-shadow");
  if (shadow === null) return color;
  const layer = shadow.match(/^inset 0 0 0 100vmax (var\([^)]+\))$/);
  assert.ok(layer, `camada que a conta nao sabe pintar: ${shadow}`);
  return over(resolve(layer[1]), color);
}

for (const dark of [true, false]) {
  test(`H5a-4: o 'Confirmar pronto' tonal no 'passou do prazo' tem pelo menos 4,5:1 (${dark ? "escuro" : "claro"})`, () => {
    const resolve = theme(dark);
    const background = tonalOnOverdue(resolve);
    const ink = resolve(declOf(css, '.tudo-btn[data-variant="tonal"]', "color"));
    const value = ratio(over(ink, background), background);
    assert.ok(value >= 4.5, `${value.toFixed(2)}:1 (texto ${JSON.stringify(ink)} sobre ${JSON.stringify(background)})`);
  });
}

test("H5a-4: o mesmo vale para o k3 (cozinha com tela, passou do prazo)", () => {
  assert.ok(declOf(css, K3_TONAL, "background") !== null, "o k3 sem regra propria");
  for (const prop of ["background", "box-shadow", "border-color"]) {
    assert.equal(declOf(css, K3_TONAL, prop), declOf(css, OWN_TONAL, prop), prop);
  }
});

test("H5a-4: a sombra interna do tonal nao apaga o anel de foco nem pinta a borda de outra cor", () => {
  const shadow = declOf(css, OWN_TONAL, "box-shadow");
  if (shadow === null) return;
  const tone = shadow.match(/^inset 0 0 0 100vmax (var\([^)]+\))$/);
  assert.ok(tone, shadow);
  // A borda transparente mostraria a superficie num anel de 1 px: ela leva o mesmo tom.
  assert.equal(declOf(css, OWN_TONAL, "border-color"), tone[1]);
  for (const rule of [OWN_TONAL, K3_TONAL]) {
    assert.equal(declOf(css, `${rule}:focus-visible`, "box-shadow"), `${shadow}, var(--ros-focus-ring)`, rule);
  }
});
