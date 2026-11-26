import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * HOJE DO CARDAPIO NOVO montado de verdade (jsdom, onda 6), com um cliente
 * HTTP falso que grava cada chamada:
 * - e o lugar inicial; o anel mostra a completude real;
 * - as tres filas tem o mesmo molde (linha com foto e nome, campo ou texto e
 *   um botao) e o aviso que completa o cartao quando ha menos de quatro;
 * - "Sem descricao" grava SO `{ description }` e a linha sai da fila;
 * - "Fora de venda": pausado volta pela rota de disponibilidade, fora do
 *   cardapio volta com `isActive`, bloqueado leva ao lugar que resolve;
 * - "Mudou hoje" mostra a mudanca e o Desfazer do item le o servidor antes;
 * - sem permissao de relatorio, o cartao de mais vendidos nao aparece.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  if (options.value !== undefined) return `${key}:${options.value}`;
  if (options.count !== undefined) return `${key}:${options.count}`;
  if (options.name !== undefined) return `${key}:${options.name}`;
  return key;
};

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1 };
const pizzas = { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [] };
const doces = { id: "c3", name: "Doces", sortOrder: 3, isActive: false, brands: [] };

function product(overrides) {
  return {
    type: "SIMPLE",
    sku: null,
    description: "Boa",
    imageUrl: "/x.jpg",
    priceCents: 1000,
    costCents: 0,
    preparationTimeMinutes: 10,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    kitchenStationId: "st1",
    kitchenStation: station,
    categoryId: "c1",
    category: pizzas,
    modifierGroups: [],
    updatedAt: "2026-11-19T10:00:00.000Z",
    ...overrides,
  };
}

const server = { products: [], calls: [] };
function reset() {
  server.products = [
    product({ id: "p1", name: "Calabresa" }),
    product({ id: "p2", name: "Suco", isAvailable: false, description: null }),
    product({ id: "p3", name: "Bolo", isActive: false, isAvailable: false }),
    product({ id: "p4", name: "Torta", categoryId: "c3", category: doces }),
    product({ id: "p5", name: "Agua", description: null, imageUrl: null }),
  ];
  server.calls = [];
  server.failWith = null;
}

async function mutation(id, change) {
  const current = server.products.find((item) => item.id === id);
  Object.assign(current, change, { updatedAt: "2026-11-19T10:05:00.000Z" });
  return { ...current };
}

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  product: async (_token, id) => {
    server.calls.push(["get", id]);
    return { ...server.products.find((item) => item.id === id) };
  },
  categories: async () => [pizzas, doces],
  kitchenStations: async () => [station],
  modifierGroups: async () => [],
  reportProducts: async () => {
    server.calls.push(["report"]);
    return { period: { from: "", to: "" }, products: [] };
  },
  updateProductAvailability: (token, id, isAvailable) => {
    server.calls.push(["availability", id, isAvailable]);
    return mutation(id, { isAvailable });
  },
  updateProduct: (token, id, body) => {
    server.calls.push(["patch", id, body]);
    if (server.failWith) return Promise.reject(server.failWith);
    return mutation(id, { ...body });
  },
};

const preference = loadComponent("features/cardapio/cardapio-preference.ts");
const i18nStub = {
  useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
  initReactI18next: { type: "3rdParty", init() {} },
};
const formatting = loadComponent("ui/formatters.ts", { "react-i18next": i18nStub });
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { CardapioScreen } = loadComponent("features/cardapio/CardapioScreen.tsx", {
  "react-i18next": i18nStub,
  "../../lib/api": { api: fakeApi },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open({ canManage = true, seed = null } = {}) {
  reset();
  if (seed) seed(server);
  window.history.replaceState(null, "", "/app/menu");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelectorAll(".cdp-q").length >= 3, "Hoje chegou");
  return view;
}

const cards = (root) => [...root.querySelectorAll(".cdp-queues.is-3 > .cdp-q")];
const rowsOf = (card) => [...card.querySelectorAll(".cdp-qi")];
const mutations = () => server.calls.filter(([kind]) => kind !== "get" && kind !== "report");
const button = (root, text) => [...root.querySelectorAll("button")].find((item) => item.textContent === text);

test("Hoje e o lugar inicial, com o anel da completude real", async () => {
  const view = await open();
  const currentPlace = view.element.querySelector('.cdp-nav [aria-current="page"]');
  assert.equal(currentPlace.dataset.place, "hoje");
  // 3 de 5 completos (Suco e Agua sem descricao; Agua sem foto).
  assert.equal(view.element.querySelector(".cdp-ringn .sr-only").textContent, "cardapio.hoje.percent:60");
  // O numero visivel corre ate o valor (anel animado) e para nele.
  await waitFor(
    () => view.element.querySelector('.cdp-ringn [aria-hidden="true"]').textContent === "cardapio.hoje.percent:60",
    "o numero chegou ao valor",
  );
  assert.match(view.element.querySelector(".cdp-hero-t p").textContent, /cardapio\.hoje\.lead:5/);
  await view.unmount();
});

test("o titulo do anel acompanha o numero: 60% esta no caminho, nao quase la", async () => {
  const view = await open();
  assert.equal(view.element.querySelector(".cdp-hero-t h3").textContent, "cardapio.hoje.halfway");
  await view.unmount();
  // Nenhum produto completo: o titulo convida a comecar.
  const empty = await open({
    seed: (state) => {
      state.products = state.products.map((item) => ({ ...item, imageUrl: null }));
    },
  });
  assert.equal(empty.element.querySelector(".cdp-hero-t h3").textContent, "cardapio.hoje.start");
  await empty.unmount();
});

test("tudo em dia: uma linha so no lugar das tres filas vazias, e fila vazia nao tem rodape", async () => {
  const view = await open({
    seed: (state) => {
      state.products = [product({ id: "p1", name: "Calabresa" }), product({ id: "p9", name: "Mussarela" })];
    },
  });
  assert.equal(view.element.querySelector(".cdp-hero-t h3").textContent, "cardapio.hoje.complete");
  assert.equal(view.element.querySelector(".cdp-clear b").textContent, "cardapio.hoje.allClear");
  assert.equal(view.element.querySelector(".cdp-queues.is-3").hidden, true, "as tres filas vazias saem da frente");
  assert.equal(view.element.querySelector(".cdp-head"), null, "sem o titulo Para resolver");
  await view.unmount();
  // Uma fila com item e duas vazias: so a que tem item ganha rodape.
  const mixed = await open({
    seed: (state) => {
      state.products = [product({ id: "p1", name: "Calabresa" }), product({ id: "p9", name: "Mussarela", imageUrl: null })];
    },
  });
  const [desc, photo, off] = cards(mixed.element);
  assert.equal(mixed.element.querySelector(".cdp-clear"), null);
  assert.equal(desc.querySelector("footer"), null, "fila vazia: sem botao que nao leva a nada");
  assert.ok(photo.querySelector("footer .cdp-btn"), "fila com item: o botao continua");
  assert.equal(off.querySelector("footer"), null);
  await mixed.unmount();
});

test("as tres filas: mesmo molde de linha, contagem e o aviso que completa o cartao", async () => {
  const view = await open();
  const [desc, photo, off] = cards(view.element);
  assert.equal(desc.querySelector(".cdp-qn").textContent, "2");
  assert.equal(photo.querySelector(".cdp-qn").textContent, "1");
  assert.equal(off.querySelector(".cdp-qn").textContent, "3");
  for (const card of [desc, photo, off]) {
    for (const row of rowsOf(card)) {
      assert.ok(row.querySelector(".cdp-qth .cdp-ph"), "foto na linha");
      assert.ok(row.querySelector(".cdp-qt"), "nome na linha");
      assert.ok(row.querySelector(".cdp-qs"), "campo ou texto embaixo");
      assert.ok(row.querySelector(".cdp-qa"), "botao embaixo a direita");
    }
    // Menos de quatro: o aviso fecha o cartao (do tamanho de uma linha).
    assert.ok(card.querySelector(".cdp-qok"), "o aviso que completa o cartao");
    assert.ok(card.querySelector("footer .cdp-btn"), "o rodape existe");
  }
  assert.match(desc.querySelector(".cdp-qok").textContent, /cardapio\.hoje\.onlyThese:2/);
  await view.unmount();
});

test("Sem descricao: grava SO { description } e a linha sai da fila", async () => {
  const view = await open();
  const [desc] = cards(view.element);
  const suco = desc.querySelector('[data-queue-row="desc:p2"]');
  const save = suco.querySelector(".cdp-qa button");
  assert.equal(save.disabled, true, "sem texto, o Salvar fica apagado");
  await input(suco.querySelector("input.cdp-inp"), "Laranja espremida na hora");
  assert.equal(save.disabled, false);
  await click(save);
  await waitFor(() => !view.element.querySelector('[data-queue-row="desc:p2"]'), "saiu da fila");
  assert.deepEqual(mutations(), [["patch", "p2", { description: "Laranja espremida na hora" }]]);
  assert.equal(cards(view.element)[0].querySelector(".cdp-qn").textContent, "1");
  await view.unmount();
});

test("erro na linha: a frase curta ocupa o lugar do campo (sem linha a mais) e o X devolve o rascunho", async () => {
  const view = await open();
  server.failWith = Object.assign(new Error("Conflito longo do servidor com detalhes"), { status: 409 });
  const row = () => cards(view.element)[0].querySelector('[data-queue-row="desc:p2"]');
  await input(row().querySelector("input.cdp-inp"), "Laranja espremida na hora");
  await click(row().querySelector(".cdp-qa button"));
  await waitFor(() => row().querySelector(".cdp-qs.is-err"), "o erro apareceu na linha");
  const err = row().querySelector(".cdp-qs.is-err");
  assert.equal(err.querySelector(".cdp-err").textContent, "cardapio.errors.short.changed", "a frase curta, nao o texto do servidor");
  assert.ok(row().querySelector("input.cdp-inp") === null, "o erro mora no lugar do campo");
  assert.equal(row().children.length, 4, "foto, nome, retorno e botao: nenhuma faixa a mais");
  assert.equal(row().querySelector(".cdp-qa button").disabled, false, "o Salvar segue valendo para tentar de novo");
  await click(err.querySelector("button"));
  await waitFor(() => row().querySelector("input.cdp-inp"), "o campo voltou");
  assert.equal(row().querySelector("input.cdp-inp").value, "Laranja espremida na hora", "o rascunho ficou");
  await view.unmount();
});

test("Fora de venda: pausado volta pela disponibilidade, fora do cardapio volta com isActive", async () => {
  const view = await open();
  const off = () => cards(view.element)[2];
  await click(off().querySelector('[data-queue-row="off:p2"] .cdp-qa button'));
  await waitFor(() => !off().querySelector('[data-queue-row="off:p2"]'), "o pausado voltou");
  await click(off().querySelector('[data-queue-row="off:p3"] .cdp-qa button'));
  await waitFor(() => !off().querySelector('[data-queue-row="off:p3"]'), "o de fora voltou");
  assert.deepEqual(mutations(), [
    ["availability", "p2", true],
    ["patch", "p3", { isActive: true, isAvailable: true }],
  ]);
  await view.unmount();
});

test("bloqueado pela categoria: sem 'Voltar agora', mostra o motivo e leva a Categorias", async () => {
  const view = await open();
  const torta = cards(view.element)[2].querySelector('[data-queue-row="off:p4"]');
  assert.match(torta.querySelector(".cdp-qs").textContent, /cardapio\.hoje\.blocked\.category:Doces/);
  const go = torta.querySelector(".cdp-qa button");
  assert.equal(go.textContent, "cardapio.hoje.resolve");
  await click(go);
  await flush();
  assert.equal(view.element.querySelector('.cdp-nav [aria-current="page"]').dataset.place, "categorias");
  assert.equal(mutations().length, 0, "levar ao lugar nao grava nada");
  await view.unmount();
});

test("Mudou hoje: a mudanca aparece com Desfazer, que le o servidor antes da inversa", async () => {
  const view = await open();
  const history = () => view.element.querySelector(".cdp-queues.is-2 .cdp-q:last-child");
  assert.match(history().textContent, /cardapio\.hoje\.changedEmpty/);
  await click(cards(view.element)[2].querySelector('[data-queue-row="off:p2"] .cdp-qa button'));
  await waitFor(() => history().querySelector(".cdp-qi.is-hist"), "a mudanca entrou");
  assert.match(history().querySelector(".cdp-hl").textContent, /cardapio\.history\.resumed:Suco/);
  await click(button(history(), "cardapio.undo"));
  await waitFor(() => history().querySelector(".cdp-qi.is-done"), "desfeito");
  assert.deepEqual(server.calls.filter(([kind]) => kind !== "report"), [
    ["availability", "p2", true],
    ["get", "p2"],
    ["availability", "p2", false],
  ]);
  assert.equal(history().querySelector(".cdp-tag").textContent, "cardapio.hoje.undone");
  await view.unmount();
});

test("sem permissao de relatorio o cartao de mais vendidos some e a consulta nem sai", async () => {
  const view = await open();
  assert.equal(button(view.element, "cardapio.hoje.topSold"), undefined);
  assert.equal(view.element.querySelectorAll(".cdp-queues.is-2 > .cdp-q").length, 1, "so o Mudou hoje");
  assert.equal(server.calls.filter(([kind]) => kind === "report").length, 0);
  await view.unmount();
});

test("quem so ve: sem campo de descricao nem 'Voltar agora'", async () => {
  const view = await open({ canManage: false });
  assert.equal(view.element.querySelectorAll(".cdp-hoje input.cdp-inp").length, 0);
  assert.equal(button(view.element, "cardapio.hoje.backNow"), undefined);
  await view.unmount();
});
