import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * A MONTAGEM PAGINADA (revisao W0-W3, achados 9/11 e 59), no retrato.
 *
 * O jsdom nao mede caixa; aqui o layout de verdade, simplificado: a coluna da
 * montagem tem COL px e a caixa dos grupos e a coluna MENOS a linha do "ja
 * escolhido" (44 + 10) e o paginador (44 + 10) quando eles estao la, como no
 * navegador. Cada grupo mede 110 px. O ResizeObserver avisa quando o teste
 * pede (`relayout`), como o de verdade avisa depois do layout.
 */

let COL = 560;
const GROUP = 110;
const base = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, "clientHeight");
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    if (this.classList?.contains("np-build-col")) return COL;
    if (this.classList?.contains("np-build-groups") && !this.classList.contains("np-pz")) {
      const col = this.parentElement;
      const earlier = col?.querySelector(":scope > .np-earlier") ? 54 : 0;
      const pager = col?.querySelector(":scope > .np-pager") ? 54 : 0;
      return COL - earlier - pager;
    }
    return base.get.call(this);
  },
});
Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", {
  configurable: true,
  get() {
    return this.matches?.("section.np-group[data-pg]") ? GROUP : 0;
  },
});

const observers = new Set();
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
};
async function relayout() {
  await act(async () => {
    for (const observer of [...observers]) observer.callback([]);
  });
  await flush();
}

// O Builder paginado mora no retrato, no celular e no modo largo abaixo de
// 1280 px; a partir de 1280 a montagem e o Quadro (11/11/2026), com testes
// proprios (novo-pedido-quadro*.test.mjs).
test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
  COL = 560;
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

const groupOf = (n) => ({
  id: `g${n}`,
  name: `Grupo ${n}`,
  isActive: true,
  isRequired: true,
  minSelected: 1,
  maxSelected: 1,
  pricingMode: "ADDITIVE",
  modifiers: [
    { id: `g${n}a`, name: `Opcao ${n}A`, priceCents: 0, isActive: true },
    { id: `g${n}b`, name: `Opcao ${n}B`, priceCents: 0, isActive: true },
  ],
});
const COMBO = product("combo", "Combo Mega", 7590, {
  modifierGroups: Array.from({ length: 9 }, (_, index) => ({ modifierGroup: groupOf(index + 1) })),
});

const label = () => $(".np-build-col .np-pager-lbl")?.textContent ?? "";
const shown = () =>
  $$(".np-build-groups > .np-group")
    .filter((group) => !group.hidden)
    .map((group) => group.querySelector(".np-gname").textContent);
/** Nada cortado: os grupos da pagina (com 12 px entre eles) cabem na caixa que sobrou. */
const assertFits = (where) => {
  const count = shown().length;
  const used = count * GROUP + Math.max(0, count - 1) * 12;
  assert.ok(used <= $(".np-build-groups").clientHeight, `${where}: ${used} px de grupos numa caixa de ${$(".np-build-groups").clientHeight}`);
};
const pagerButton = (name) => $$(".np-build-col .np-pager button").find((element) => element.getAttribute("aria-label") === name);
const tap = async (element) => {
  // Um toque de verdade: `detail` 1 (o `click()` do jsdom e o do teclado, 0).
  await act(async () => {
    element.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
  await flush();
};

async function openCombo() {
  const np = setupNovoPedido({ products: [COMBO] });
  const view = await np.open();
  await click(tile("Combo Mega"));
  await waitFor(() => $(".np-build-groups > .np-group"), "a montagem nao abriu");
  await relayout();
  await waitFor(() => label(), "a montagem nao paginou");
  return view;
}

each("9/11: a divisao dos grupos nao muda ao escolher nem ao trocar de pagina (R2)", async () => {
  const view = await openCombo();
  assert.equal(label(), "novoPedido.build.groupMany 1 4 9");
  assert.deepEqual(shown(), ["Grupo 1", "Grupo 2", "Grupo 3", "Grupo 4"]);
  assertFits("1a pagina");
  for (const n of [1, 2, 3, 4]) await click(button(`Opcao ${n}A`));
  await relayout();
  assert.equal(label(), "novoPedido.build.groupMany 1 4 9", "escolher mudou a divisao");

  await click(pagerButton("novoPedido.build.groupsNext"));
  await relayout();
  await relayout();
  assert.equal(label(), "novoPedido.build.groupMany 5 7 9", "a 2a pagina foi recalculada com a caixa encolhida");
  assert.deepEqual(shown(), ["Grupo 5", "Grupo 6", "Grupo 7"]);
  assertFits("2a pagina");
  assert.match($(".np-earlier").textContent, /Opcao 1A · Opcao 2A · Opcao 3A · Opcao 4A/);

  await click(pagerButton("novoPedido.build.groupsPrev"));
  await relayout();
  assert.equal(label(), "novoPedido.build.groupMany 1 4 9", "voltar mudou a divisao");
  assert.deepEqual(shown(), ["Grupo 1", "Grupo 2", "Grupo 3", "Grupo 4"]);

  await click(pagerButton("novoPedido.build.groupsNext"));
  await relayout();
  await click(pagerButton("novoPedido.build.groupsNext"));
  await relayout();
  assert.equal(label(), "novoPedido.build.groupMany 8 9 9");
  assert.deepEqual(shown(), ["Grupo 8", "Grupo 9"]);
  await view.unmount();
});

each("9/11: nenhuma pagina corta o ultimo grupo (a linha do ja escolhido e o paginador contam com o espaco da coluna)", async () => {
  // 455 px: com o espaco de 10 px de cada um, cabem 2 grupos nas paginas
  // seguintes; sem ele a conta poria 3 e o 3o sairia cortado 7 px.
  COL = 455;
  const view = await openCombo();
  for (let turn = 0; turn < 9; turn += 1) {
    assertFits(label());
    const next = pagerButton("novoPedido.build.groupsNext");
    if (next.getAttribute("aria-disabled") === "true") break;
    await click(next);
    await relayout();
  }
  assert.match(label(), / 9 9$/, "nao chegou ao ultimo grupo");
  await view.unmount();
});

each("9/11: o 'Proximo: <grupo>' leva ao grupo que falta num toque so", async () => {
  const view = await openCombo();
  for (const n of [1, 2, 3, 4]) await click(button(`Opcao ${n}A`));
  await relayout();
  assert.match($("#np-build-add").textContent, /novoPedido\.build\.next Grupo 5/);
  await click($("#np-build-add"));
  await relayout();
  await relayout();
  assert.deepEqual(shown(), ["Grupo 5", "Grupo 6", "Grupo 7"], "o Proximo caiu numa pagina sem o grupo que faltava");
  await view.unmount();
});

each("9/11: a caixa mudou de tamanho no meio: a pagina segue o grupo que estava no topo", async () => {
  const view = await openCombo();
  await click(pagerButton("novoPedido.build.groupsNext"));
  await relayout();
  await click(pagerButton("novoPedido.build.groupsNext"));
  await relayout();
  assert.deepEqual(shown(), ["Grupo 8", "Grupo 9"]);
  COL = 450;
  await relayout();
  await relayout();
  assert.equal(label(), "novoPedido.build.groupMany 8 9 9", "a pagina trocou o grupo debaixo do operador");
  assert.deepEqual(shown(), ["Grupo 8", "Grupo 9"]);
  await view.unmount();
});

/* ------------------------------- 59: a trava ------------------------------- */

const option = (id, priceCents = 0, extra = {}) => ({ id, name: id, priceCents, isActive: true, ...extra });
const PIZZA = product("pz", "Pizza salgada", 0, {
  builderKind: "HALF_AND_HALF",
  modifierGroups: [
    {
      modifierGroup: {
        id: "tamanho",
        name: "Tamanho",
        isActive: true,
        isRequired: true,
        minSelected: 1,
        maxSelected: 1,
        pricingMode: "ADDITIVE",
        builderRole: "SIZE",
        modifiers: [option("Broto", 0, { priceMultiplierBps: 6000 }), option("Grande", 0, { priceMultiplierBps: 10000 })],
      },
    },
    {
      modifierGroup: {
        id: "sabores",
        name: "Sabores",
        isActive: true,
        isRequired: true,
        minSelected: 1,
        maxSelected: 2,
        pricingMode: "MAX_OF_SELECTED",
        builderRole: "HALVES",
        modifiers: [option("Calabresa", 5400), option("Quatro queijos", 4900)],
      },
    },
  ],
});

each("59: o 2o toque de um toque duplo nao vale em Inteira/Meio a meio; o teclado vale; depois de 350 ms o toque vale", async () => {
  const np = setupNovoPedido({ products: [PIZZA] });
  const view = await np.open();
  await click(tile("Pizza salgada"));
  await waitFor(() => $(".np-split button"), "a pizza nao abriu");
  const meio = () => $$(".np-split button")[1];
  await tap(meio());
  assert.equal(meio().getAttribute("aria-checked"), "false", "o toque cedo virou meio a meio");
  assert.ok(meio().classList.contains("np-nudge"), "o botao nao disse que o toque nao valeu");
  // O teclado (Enter/Espaco: detail 0) nunca e travado.
  await click(meio());
  assert.equal(meio().getAttribute("aria-checked"), "true", "o teclado foi travado");
  const legend = () => $$(".np-legend button")[1];
  await settle(400);
  await tap(legend());
  assert.equal(legend().getAttribute("aria-pressed"), "true", "o toque depois da trava nao valeu");
  await view.unmount();
});

each("59: a trava vale para o paginador dos grupos e para as opcoes, nunca para o rodape", async () => {
  const view = await openCombo();
  const next = pagerButton("novoPedido.build.groupsNext");
  await tap(next);
  await relayout();
  assert.equal(label(), "novoPedido.build.groupMany 1 4 9", "o toque cedo virou a pagina");
  assert.ok(next.classList.contains("np-nudge"));
  const chip = button("Opcao 1A");
  await tap(chip);
  assert.equal(chip.getAttribute("aria-checked"), "false", "o toque cedo escolheu a opcao");
  // O rodape (quantidade e Adicionar) fica fora da trava, como no prototipo.
  const more = $$(".np-build-foot .np-step button")[1];
  await tap(more);
  assert.equal($(".np-build-foot .np-step .np-n").textContent, "2");
  await settle(400);
  await tap(button("Opcao 1A"));
  assert.equal(button("Opcao 1A").getAttribute("aria-checked"), "true");
  await view.unmount();
});
