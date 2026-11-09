import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * PAGINAS PELA ALTURA DO CONTEUDO (revisao W0-W3, achados 9/11, 10 e 18).
 *
 * As contas puras: grupos da montagem, linhas de sabores e ladrilhos do
 * cardapio. A medida do texto e de mentira (8 px por letra no nome, 7 no
 * valor): o que se prova aqui e a regra, nao a fonte.
 */
const builder = loadComponent("features/novo-pedido/model/builder-model.ts", {
  "../../../i18n": { default: { t: (key) => key } },
});
const catalog = loadComponent("features/novo-pedido/model/catalog-model.ts");

const measure = { name: (text) => text.length * 8, amount: (text) => text.length * 7 };

test("9/11: a divisao dos grupos usa a coluna inteira, o paginador e a linha do ja escolhido com o espaco", () => {
  const heights = Array(9).fill(110);
  // 560 px: tudo nao cabe; o paginador (54) sai de todas e a linha (54) das seguintes.
  assert.deepEqual(builder.pagesByHeight(heights, { height: 560, gap: 12, pager: 54, later: 54 }), [
    [0, 4],
    [4, 7],
    [7, 9],
  ]);
  // Cabe numa pagina: nem paginador nem linha entram na conta.
  assert.deepEqual(builder.pagesByHeight([110, 110], { height: 300, gap: 12, pager: 54, later: 54 }), [[0, 2]]);
  // Um bloco maior que a pagina fica sozinho nela (nunca some).
  assert.deepEqual(builder.pagesByHeight([90, 700, 90], { height: 400, gap: 10 }), [
    [0, 1],
    [1, 2],
    [2, 3],
  ]);
  assert.deepEqual(builder.pagesByHeight([], { height: 400, gap: 10, pager: 54 }), [[0, 0]]);
});

test("9/11: a caixa mudou com o operador no meio: a pagina segue o bloco do topo", () => {
  const before = [
    [0, 4],
    [4, 7],
    [7, 9],
  ];
  const after = [
    [0, 3],
    [3, 5],
    [5, 7],
    [7, 9],
  ];
  assert.equal(builder.keepTop(before, 2, after), 3);
  assert.equal(builder.keepTop(before, 1, after), 1);
  assert.equal(builder.pageWith(after, 6), 2);
  assert.equal(builder.pageWith(after, 9), -1);
});

test("10/18: linhas quebrando so entre palavras; a 1a linha pode ser mais curta (o nome contorna o valor)", () => {
  const words = catalog.wordsOf("Frango com Catupiry");
  assert.deepEqual(words, ["Frango", "com", "Catupiry"]);
  // 48 + 8 + 24 = 80 cabe em 100; + 8 + 64 nao.
  assert.equal(catalog.lineCount(words, measure.name, 100, 100), 2);
  assert.equal(catalog.lineCount(words, measure.name, 200, 200), 1);
  // A 1a linha estreita (ao lado do valor) empurra a 2a palavra para baixo.
  assert.equal(catalog.lineCount(words, measure.name, 60, 200), 2);
  // Na duvida de 1 px, uma linha a mais (sobra respiro, nunca falta lugar).
  assert.equal(catalog.lineCount(words, measure.name, 152, 152), 2);
  assert.equal(catalog.lineCount(words, measure.name, 153, 153), 1);
  // O numero com a unidade e a palavra com hifen nao quebram.
  assert.deepEqual(catalog.wordsOf("Coca-Cola 2 L"), ["Coca-Cola", "2 L"]);
  // Sem fonte para medir (jsdom), uma linha.
  assert.equal(catalog.lineCount(words, () => 0, 10, 10), 1);
});

const tile = (name, extra = {}) => ({ name, amount: "R$ 38,90", paused: false, meta: false, chevron: false, ...extra });

test("18: o ladrilho tem a altura do conteudo (nome em ate 3 linhas, a linha de baixo so quando existe)", () => {
  const width = 181;
  // Nome curto sem detalhe: o minimo (52), nunca um ladrilho de 100 px vazio.
  assert.equal(catalog.tileHeight(tile("Coca"), width, false, measure), 52);
  // Com "com opcoes": a linha de baixo (4 + 22).
  assert.equal(catalog.tileHeight(tile("Coca", { meta: true }), width, false, measure), 23 + 19.2 + 26);
  // Nome de 3 linhas cabe inteiro.
  const long = tile("Combo Mega Familia Burgers Fritas Grande Gelada");
  assert.equal(catalog.lineCount(catalog.wordsOf(long.name), measure.name, 181 - 28, 181 - 28), 3);
  assert.equal(catalog.tileHeight(long, width, true, measure), 23 + 3 * 19.2 + 26);
});

test("18 (N7): um ladrilho que pede o valor embaixo leva a pagina inteira junto", () => {
  const width = 181;
  // A 1a palavra nao cabe ao lado do valor (153 - 56 - 8 = 89 < 13 x 8).
  assert.equal(catalog.tileNeedsBelow(tile("Refrigerantes"), width, measure), true);
  assert.equal(catalog.tileNeedsBelow(tile("Coca"), width, measure), false);
  assert.equal(catalog.tileNeedsBelow(tile("Refrigerantes", { paused: true }), width, measure), false);
  const tiles = [tile("Coca"), tile("Agua"), tile("Suco"), tile("Refrigerantes"), tile("Cha"), tile("Cafe")];
  const pages = catalog.pageTiles(tiles, { cols: 3, width, height: 400, gap: 8, rows: false }, measure);
  assert.deepEqual(pages, [{ start: 0, end: 6, below: true }]);
  const plain = catalog.pageTiles(tiles.slice(0, 3), { cols: 3, width, height: 400, gap: 8, rows: false }, measure);
  assert.deepEqual(plain, [{ start: 0, end: 3, below: false }]);
});

test("18 (M9): 1366 x 768 cabe 15 ladrilhos por pagina (5 linhas pela altura do conteudo), nao 12", () => {
  // Grade de ~420 px, 3 colunas de 181 px, nomes curtos "com opcoes".
  const tiles = Array.from({ length: 30 }, (_, index) => tile(`Item ${index}`, { meta: true }));
  const pages = catalog.pageTiles(tiles, { cols: 3, width: 181, height: 420, gap: 8, rows: false }, measure);
  assert.equal(pages[0].end - pages[0].start, 15);
  // As paginas sao continuas e cobrem a lista toda.
  assert.equal(pages.at(-1).end, 30);
  pages.slice(1).forEach((page, index) => assert.equal(page.start, pages[index].end));
});

test("18: a linha mais alta decide a linha da grade; a pagina soma as linhas", () => {
  const tiles = [tile("Coca"), tile("Combo Mega Familia Burgers Fritas Grande", { meta: true }), tile("Agua")];
  const tall = catalog.tileHeight(tiles[1], 181, false, measure);
  assert.equal(tall, 23 + 3 * 19.2 + 26, "3 linhas lado a lado e a linha de baixo");
  // A linha da grade tem a altura do mais alto: cabe numa pagina de 'tall'; com 1 px a menos, nao.
  const grid = { cols: 3, width: 181, gap: 8, rows: false };
  assert.deepEqual(catalog.pageTiles([...tiles, ...tiles], { ...grid, height: tall * 2 + 8 }, measure), [
    { start: 0, end: 6, below: false },
  ]);
  assert.deepEqual(catalog.pageTiles([...tiles, ...tiles], { ...grid, height: tall * 2 + 7 }, measure), [
    { start: 0, end: 3, below: false },
    { start: 3, end: 6, below: false },
  ]);
});

test("18: celular em linhas: o selo da quantidade ja conta (tocar nunca muda a altura)", () => {
  const row = { name: "Batata Trufada", amount: "R$ 28,90", paused: false, meta: false, chevron: false };
  const height = catalog.tileHeight(row, 340, false, measure, true);
  assert.equal(height, 48);
  // O nome que nao cabe ao lado do valor, do selo e da seta desce para 2 linhas.
  const long = { ...row, name: "Batata Trufada com Parmesao e Bacon", chevron: true };
  assert.equal(catalog.tileHeight(long, 340, false, measure, true), Math.max(48, 14 + 2 * 18));
});
