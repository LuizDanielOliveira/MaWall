import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A MONTAGEM ORGANIZADA (producao, 10/11/2026, conta Dom Vitorio: "nao esta
 * nada organizado", "ta muito pequeno"). Depois do #522 as opcoes de "Massa e
 * borda" saiam de larguras diferentes (o nome longo ocupava 2 colunas, o curto
 * 1) e a grade ficava torta; os sabores eram linhas baixas de 13 px.
 *
 * Agora: as opcoes de um grupo vao numa grade REGULAR de colunas iguais (4, 3
 * ou 2: a maior em que todo nome cabe em 2 linhas; sem nenhuma, 2), todas da
 * mesma altura, com o preco na linha de baixo. Os sabores sao ladrilhos
 * iguais de 74 px, 2 ou 3 colunas, nome de 16 px em ate 2 linhas.
 */

const { optionLayout, optionColumn, OPTION_GRID } = loadComponent("features/novo-pedido/model/option-layout.ts");
const { lineCount, wordsOf } = loadComponent("features/novo-pedido/model/catalog-model.ts");

// Largura media de um caractere do nome a 16 px / 700 e do preco a 14 px / 650.
const measure = { name: (text) => text.length * 9.3, price: (text) => text.length * 7.7 };
const LONG = "Massa Integral Fermentada 48 h + Borda Recheada com Catupiry"; // 60 caracteres
// Os nomes reais da Massa e borda da Pizza Tradicional Grande (Dom Vitorio) e um longo.
const borda = [
  { name: "Massa Tradicional", price: null },
  { name: "Massa Tradicional + Borda Catupiry", price: "+R$ 15,00" },
  { name: "Massa Tradicional + Borda Mussarela", price: "+R$ 25,00" },
  { name: "Massa Fina + Borda Cheddar", price: "+R$ 15,00" },
  { name: "Massa Pan + Borda Chocolate", price: "+R$ 25,00" },
];
const sizes = ["Broto", "Média", "Grande", "Gigante"].map((name) => ({ name, price: null }));
const WIDTHS = [300, 420, 560, 700, 900, 1200];

test("toda opcao do grupo tem a mesma largura: 4, 3 ou 2 colunas iguais, e a maior em que todo nome cabe em 2 linhas", () => {
  for (const items of [borda, [...borda, { name: LONG, price: "+R$ 30,00" }], sizes]) {
    for (const width of WIDTHS) {
      const layout = optionLayout(width, items, measure, false);
      assert.ok([2, 3, 4].includes(layout.cols), `${width}px: ${layout.cols} colunas`);
      assert.equal(Object.hasOwn(layout, "spans"), false, "voltou a opcao que ocupa mais de uma coluna");
      const room = optionColumn(width, layout.cols) - OPTION_GRID.side;
      const fitsAt = (cols) => {
        const at = optionColumn(width, cols) - OPTION_GRID.side;
        return items.every((item) => {
          const words = wordsOf(item.name);
          return (
            words.every((word) => measure.name(word) <= at - 1) &&
            (!item.price || measure.price(item.price) <= at - 1) &&
            lineCount(words, measure.name, at, at) <= 2
          );
        });
      };
      if (!layout.clamped) {
        for (const item of items) {
          assert.ok(lineCount(wordsOf(item.name), measure.name, room, room) <= 2, `${width}px: "${item.name}" passou de 2 linhas`);
        }
        // Nenhuma grade mais larga que tambem coubesse ficou de fora.
        for (const more of OPTION_GRID.colChoices.filter((cols) => cols > layout.cols)) {
          if (more <= Math.floor((width + OPTION_GRID.gap) / (OPTION_GRID.minW + OPTION_GRID.gap)) && more <= Math.max(2, items.length)) {
            assert.equal(fitsAt(more), false, `${width}px: ${more} colunas cabiam`);
          }
        }
      } else {
        // Nem 2 colunas comportam: 2, e o nome para em 2 linhas.
        assert.equal(layout.cols, 2);
        assert.equal(fitsAt(2), false);
      }
      assert.ok(layout.lines.every((count) => count >= 1 && count <= 2));
      assert.equal(layout.rows, Math.ceil(items.length / layout.cols));
    }
  }
});

test("4 colunas so quando todo nome cabe: os tamanhos vao em 4, a massa e borda nunca", () => {
  assert.equal(optionLayout(560, sizes, measure, false).cols, 4);
  // Na largura do modal (ate 700 px) o nome longo nao cabe em 2 linhas numa quarta coluna.
  for (const width of [300, 420, 560, 700]) assert.notEqual(optionLayout(width, borda, measure, false).cols, 4, `${width}px`);
  // Com folga (1200 px) todo nome cabe em 2 linhas em 4 colunas: ai sim, 4.
  assert.equal(optionLayout(1200, borda, measure, false).cols, 4);
  // O nome de 60 caracteres derruba a grade inteira para menos colunas (nunca um chip largo ao lado de um estreito).
  assert.ok(optionLayout(700, [...borda, { name: LONG, price: "+R$ 30,00" }], measure, false).cols < optionLayout(700, borda, measure, false).cols);
});

test("todas as linhas com a mesma altura: a da opcao mais alta do grupo, 48 no minimo, com o preco embaixo", () => {
  const two = optionLayout(560, borda, measure, false);
  assert.ok(two.lines.includes(2));
  assert.equal(two.rowHeight, OPTION_GRID.pad + 2 * OPTION_GRID.line + OPTION_GRID.price);
  const plain = optionLayout(560, sizes, measure, false);
  assert.equal(plain.rowHeight, Math.max(OPTION_GRID.minH, OPTION_GRID.pad + OPTION_GRID.line));
  assert.ok(plain.rowHeight >= 44);
});

const css = readFileSync(new URL("../features/novo-pedido/novo-pedido.css", import.meta.url), "utf8");
const builder = readFileSync(new URL("../features/novo-pedido/ui/Builder.tsx", import.meta.url), "utf8");
const rule = (selector) => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `sem a regra ${selector}`);
  return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
};

test("a folha das opcoes: colunas iguais, a mesma altura em toda opcao, nome de 16 px em 2 linhas e o preco embaixo", () => {
  assert.match(rule(".np-opts.np-optgrid"), /grid-template-columns: repeat\(var\(--np-opt-cols, 1\), minmax\(0, 1fr\)\);/);
  assert.match(rule(".np-opts.np-optgrid"), /grid-auto-rows: var\(--np-opt-h, 48px\);/);
  assert.match(rule(".np-optgrid .np-chip"), /height: 100%;/);
  assert.match(rule(".np-optgrid .np-ctx"), /grid-template-rows: minmax\(0, 1fr\) auto;/);
  assert.match(rule(".np-optgrid .np-nm"), /-webkit-line-clamp: 2;/);
  assert.match(rule(".np-optgrid .np-nm"), /font-size: var\(--ros-text-md\);/);
  assert.match(rule(".np-optgrid .np-pr"), /grid-row: 2;/);
  assert.doesNotMatch(builder, /gridColumn: `span/, "voltou a opcao que ocupa mais de uma coluna");
  assert.match(builder, /\["--np-opt-h" as string\]: `\$\{layout\.rowHeight\}px`/);
  assert.equal((builder.match(/<OptionChips\b/g) ?? []).length, 3, "todo grupo de opcoes usa a grade regular");
});

test("os sabores em ladrilhos iguais: 74 px, 2 ou 3 colunas, nome de 16 px em ate 2 linhas e o preco na linha de baixo", () => {
  const tile = builder.match(/const FLAVOR_TILE = \{ height: (\d+), gap: (\d+), minW: (\d+), phoneMinW: (\d+) \} as const;/);
  assert.ok(tile, "sem a medida dos ladrilhos");
  const [, height, gap] = tile.map(Number);
  assert.match(rule(".np-flavors"), new RegExp(`grid-auto-rows: ${height}px;\\s*gap: ${gap}px;`));
  assert.match(rule(".np-flavor"), new RegExp(`height: ${height}px;`));
  assert.match(rule(".np-flavor"), /grid-template-rows: minmax\(0, 1fr\) auto;/);
  assert.match(builder, /clamp\(Math\.floor\(\(box\.w \+ FLAVOR_TILE\.gap\) \/ \(colMin \+ FLAVOR_TILE\.gap\)\), 2, 3\)/);
  assert.match(rule(".np-fx"), /font-size: var\(--ros-text-md\);/);
  assert.match(rule(".np-fx"), /-webkit-line-clamp: 2;/);
  assert.match(rule(".np-flv-foot"), /align-items: baseline;/);
  assert.match(rule(".np-flv-foot"), /grid-column: 2;/);
  assert.match(builder, /<span className="np-flv-foot">/);
  // A altura nao depende do nome: a pagina dos sabores conta ladrilhos iguais.
  assert.match(builder, /Array\.from\(\{ length: Math\.ceil\(list\.length \/ cols\) \}, \(\) => FLAVOR_TILE\.height\)/);
  // Nome e preco nunca abaixo de 12 px.
  assert.match(rule(".np-flavor .np-pr"), /font-size: var\(--ros-text-sm\);/);
});

test("na pizza os sabores ficam com a altura: tamanho numa linha, paginadores no titulo e a massa e borda cede uma linha", () => {
  // Tamanho: uma linha so, colunas iguais (volta a grade comum se um nome nao couber).
  assert.match(builder, /<OptionChips\s+radio\s+oneRow\b/);
  assert.match(builder, /return \{ cols: items\.length, rowHeight: OPTION_GRID\.rowH, pages: \[\[0, items\.length\] as PageRange\], row: true \};/);
  assert.match(rule(".np-optgrid[data-row] .np-chip"), /justify-content: center;/);
  assert.match(rule(".np-optgrid[data-noprice] .np-ctx"), /align-content: center;/);
  // O paginador dos sabores mora na linha do titulo e nao conta na altura dos ladrilhos.
  assert.match(builder, /<div className="np-sec-row">\s*<h4 className="np-sec-h" id="np-g-flv">/);
  assert.match(builder, /pagesByHeight\(rows, \{ height: box\.h, gap: FLAVOR_TILE\.gap, pager: 0 \}\)/);
  assert.match(builder, /pager: pagerInHead \? 0 : PAGER_H \+ OPTION_GRID\.gap/);
  assert.match(css, /\n\.np-pz \.np-borda > \.np-pager \{\s*grid-column: 2;\s*grid-row: 1;/);
  // A massa e borda mostra 2 linhas so quando os sabores ainda ficam com 2 linhas de ladrilho.
  assert.match(builder, /if \(chipRows === 2 && box\.h < FLAVOR_TWO_ROWS\) setChipRows\(1\);/);
  assert.match(builder, /else if \(chipRows === 1 && box\.h - PIZZA_CHIP_ROW >= FLAVOR_TWO_ROWS\) setChipRows\(2\);/);
  assert.match(builder, /maxHeight=\{rows \* PIZZA_CHIP_ROW - OPTION_GRID\.gap\}\s*pagerInHead/);
});
