import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * AS OPCOES DA MONTAGEM NUNCA SE SOBREPOEM (producao, 10/11/2026: "Massa e
 * borda" da Pizza Tradicional Grande, na conta Dom Vitorio). Numa grade de
 * colunas fixas de 92 px com o texto sem quebra, "Massa Tradicional + Borda
 * Catupiry" saia cortado na borda e impresso por cima do vizinho. Agora as
 * colunas saem da largura medida e cada opcao ocupa as colunas de que precisa:
 * o nome cabe em ate 2 linhas sem palavra maior que o espaco, e o preco fica
 * na linha dele.
 */

const { optionLayout, OPTION_GRID } = loadComponent("features/novo-pedido/model/option-layout.ts");
const { lineCount, wordsOf } = loadComponent("features/novo-pedido/model/catalog-model.ts");

// Largura media de um caractere do nome a 14 px / 700 e do preco a 12 px.
const measure = { name: (text) => text.length * 8.1, price: (text) => text.length * 6.6 };
const LONG = "Massa Integral Fermentada 48 h + Borda Recheada com Catupiry"; // 60 caracteres
const options = [
  { name: "Massa Tradicional", price: null },
  { name: "Massa Tradicional + Borda Catupiry", price: "+R$ 15,00" },
  { name: "Massa Tradicional + Borda Mussarela", price: "+R$ 25,00" },
  { name: "Massa Fina + Borda Cheddar", price: "+R$ 15,00" },
  { name: "Massa Pan + Borda Chocolate", price: "+R$ 25,00" },
  { name: LONG, price: "+R$ 30,00" },
  { name: "Borda Quatroqueijoscatupirycheddar", price: "+R$ 18,00" },
];

const roomOf = (width, cols, span) => {
  const colW = (width - OPTION_GRID.gap * (cols - 1)) / cols;
  return colW * span + OPTION_GRID.gap * (span - 1) - OPTION_GRID.side;
};

test("cada opcao ocupa as colunas de que precisa: nome inteiro em ate 2 linhas e o preco numa linha, em toda largura", () => {
  assert.equal(LONG.length, 60);
  for (const width of [300, 420, 560, 700, 900, 1200]) {
    const { cols, spans, lines, rowStarts } = optionLayout(width, options, measure, false);
    for (const [index, option] of options.entries()) {
      assert.ok(spans[index] >= 1 && spans[index] <= cols);
      const room = roomOf(width, cols, spans[index]);
      for (const word of wordsOf(option.name)) {
        assert.ok(measure.name(word) <= room, `${width}px: "${word}" passa do espaco de ${room.toFixed(0)} px`);
      }
      const count = lineCount(wordsOf(option.name), measure.name, room, room);
      assert.ok(count <= 2, `${width}px: "${option.name}" em ${count} linhas`);
      assert.equal(lines[index], count);
      if (option.price) assert.ok(measure.price(option.price) <= room, `${width}px: o preco passa do espaco`);
    }
    // Nenhuma linha da grade passa do numero de colunas (os chips nao se sobrepoem).
    const ends = [...rowStarts.slice(1), options.length];
    rowStarts.forEach((start, row) => {
      const used = spans.slice(start, ends[row]).reduce((sum, span) => sum + span, 0);
      assert.ok(used <= cols, `${width}px: a linha ${row + 1} usa ${used} de ${cols} colunas`);
    });
  }
  // A 560 px (o modal do dono): o nome curto ocupa menos colunas que o longo.
  const at560 = optionLayout(560, options, measure, false);
  assert.ok(at560.spans[5] > at560.spans[0], "o nome de 60 caracteres ficou espremido");
});

test("a linha da grade tem a altura da opcao mais alta dela (2 linhas e o preco), 44 no minimo", () => {
  const { rowHeights, lines } = optionLayout(560, options, measure, false);
  assert.ok(rowHeights.every((height) => height >= 44));
  assert.ok(lines.some((count) => count === 2));
  assert.equal(Math.max(...rowHeights), OPTION_GRID.pad + 2 * OPTION_GRID.line + OPTION_GRID.price);
});

test("a folha: o texto do chip quebra, o nome para em 2 linhas e a grade usa as colunas medidas", () => {
  const css = readFileSync(new URL("../features/novo-pedido/novo-pedido.css", import.meta.url), "utf8");
  const rule = (selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `sem a regra ${selector}`);
    return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  };
  assert.match(rule(".np-opts.np-optgrid"), /grid-template-columns: repeat\(var\(--np-opt-cols, 1\), minmax\(0, 1fr\)\);/);
  assert.match(rule(".np-optgrid .np-chip"), /white-space: normal;/);
  assert.match(rule(".np-optgrid .np-chip"), /min-width: 0;/);
  assert.match(rule(".np-optgrid .np-nm"), /-webkit-line-clamp: 2;/);
  assert.match(rule(".np-optgrid .np-ctx"), /flex-direction: column;/);
  assert.doesNotMatch(css, /minmax\(92px, 1fr\)/, "voltou a grade de colunas fixas");
  const builder = readFileSync(new URL("../features/novo-pedido/ui/Builder.tsx", import.meta.url), "utf8");
  assert.equal((builder.match(/<OptionChips\b/g) ?? []).length, 3, "todo grupo de opcoes usa a grade medida");
  assert.doesNotMatch(builder, /className="np-opts"/, "sobrou grupo de opcoes fora da grade medida");
  assert.match(builder, /gridColumn: `span \$\{layout\.spans\[index\]\}`/, "o chip longo nao ocupa as colunas medidas");
});
