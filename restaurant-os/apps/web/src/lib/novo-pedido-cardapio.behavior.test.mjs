import assert from "node:assert/strict";
import test from "node:test";
import { click, input } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, key, product, setupNovoPedido, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O CARDAPIO PELA ALTURA DO CONTEUDO (revisao W0-W3, achado 18: M9 e N7).
 *
 * No jsdom nao ha fonte para medir: todo nome cabe numa linha e o ladrilho
 * sem detalhe tem o minimo de 52 px. A caixa do teste (640 x 420, grade de
 * 632 x 412) leva 3 colunas e 7 linhas: 21 ladrilhos por pagina. Com a altura
 * fixa de antes (88 a 112 px) eram 12.
 *
 * Desde o Quadro do cardapio (11/11/2026) a tela larga a partir de 1280 px nao
 * pagina mais (o quadro mostra tudo: novo-pedido-quadro-cardapio.behavior.test.mjs);
 * a grade paginada vive no tablet em pe, no celular e no modo largo abaixo de
 * 1280 px (a producao de hoje), e e la que estes casos rodam.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  globalThis.innerWidth = 768;
  window.innerWidth = 768;
});

test.afterEach(async () => {
  await unmountAll();
  globalThis.innerWidth = 1366;
  window.innerWidth = 1366;
});

// Cada caso roda no retrato (768) e no modo largo abaixo de 1280 px (1024),
// onde o modal e a producao de 11/11/2026 (o desenho novo so a partir de 1280).
const each = (name, fn) => {
  for (const width of [768, 1024]) {
    test(`${name} [${width} px]`, async (context) => {
      globalThis.innerWidth = width;
      window.innerWidth = width;
      await fn(context);
    });
  }
};

const MENU = Array.from({ length: 30 }, (_, index) =>
  product(`p${index + 1}`, `Produto ${String(index + 1).padStart(2, "0")}`, 1000 + index, { sortOrder: index }),
);
const names = () => $$(".np-grid .np-tile").map((element) => element.getAttribute("title"));
const pager = (name) => $$(".np-catalog > .np-pager button").find((element) => element.getAttribute("aria-label") === name);

each("18: as paginas somam as linhas pela altura do conteudo; a pagina cheia estica, a ultima nao", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  assert.equal(names().length, 21, "a pagina nao seguiu a altura do conteudo");
  assert.equal($(".np-catalog .np-pager-lbl").textContent, "novoPedido.catalog.page 1 2");
  assert.ok($(".np-grid").hasAttribute("data-full"), "a pagina cheia nao estica as linhas");
  await click(pager("novoPedido.catalog.next"));
  assert.deepEqual(names(), MENU.slice(21).map((item) => item.name));
  assert.ok(!$(".np-grid").hasAttribute("data-full"), "a ultima pagina esticou poucas linhas");
  // Tocar um produto nao reorganiza a pagina.
  await click($$(".np-grid .np-tile")[0]);
  assert.deepEqual(names(), MENU.slice(21).map((item) => item.name));
  await view.unmount();
});

each("18: a busca anda pelas paginas pelo comeco de cada uma (nunca por um 'por pagina' fixo)", async () => {
  const np = setupNovoPedido({ products: MENU });
  const view = await np.open();
  await input($("#np-search"), "produto");
  for (let step = 0; step < 21; step += 1) await key($("#np-search"), { key: "ArrowDown" });
  assert.equal($(".np-catalog .np-pager-lbl").textContent, "novoPedido.catalog.page 2 2");
  assert.equal($(".np-tile[data-hl]")?.getAttribute("title"), "Produto 22", "o destaque saiu da pagina");
  await key($("#np-search"), { key: "ArrowUp" });
  assert.equal($(".np-catalog .np-pager-lbl").textContent, "novoPedido.catalog.page 1 2");
  assert.equal($(".np-tile[data-hl]")?.getAttribute("title"), "Produto 21");
  // Virar a pagina com a busca leva o destaque ao 1o da pagina nova.
  await click(pager("novoPedido.catalog.next"));
  assert.equal($(".np-tile[data-hl]")?.getAttribute("title"), "Produto 22");
  await view.unmount();
});
