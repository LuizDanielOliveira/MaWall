import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * O CARDAPIO EM UMA PAGINA montado de verdade (jsdom, 27/11/2026), com um
 * cliente HTTP falso que grava cada chamada:
 * - a pagina lista as categorias na ordem da loja, com os produtos dentro;
 * - a chave grava na hora, a barra "Feito" aparece e o Desfazer le o servidor
 *   antes de voltar;
 * - a recusa do servidor volta a chave e mostra o erro na PROPRIA linha;
 * - o preco da linha manda SO `{ priceCents }`;
 * - abrir um produto acontece NO LUGAR (sem trocar de tela) e o nome grava
 *   sozinho ao sair do campo, so com `{ name }`;
 * - a busca acha a pizza pelo sabor e diz qual; o sabor pausa pela rota da opcao;
 * - produto novo nasce na categoria e ja abre; quem saiu do cardapio volta;
 * - quem so ve o cardapio nao recebe nenhum controle.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  if (options.name !== undefined) return `${key}:${options.name}`;
  if (options.count !== undefined) return `${key}:${options.count}`;
  return key;
};

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1, isDefault: true };
const pizzas = { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [] };
const bebidas = { id: "c2", name: "Bebidas", sortOrder: 2, isActive: true, brands: [] };

const server = { products: [], groups: [], calls: [], fail: false };

function product(overrides) {
  return {
    type: "SIMPLE",
    sku: null,
    description: "Boa",
    imageUrl: "/x.jpg",
    priceCents: 1000,
    costCents: 0,
    compareAtCents: null,
    preparationTimeMinutes: 10,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    kitchenStationId: "st1",
    kitchenStation: station,
    modifierGroups: [],
    updatedAt: "2026-11-27T10:00:00.000Z",
    ...overrides,
  };
}

function reset() {
  server.groups = [
    {
      id: "g1",
      name: "Sabores",
      description: null,
      isActive: true,
      isRequired: true,
      minSelected: 1,
      maxSelected: 2,
      builderRole: "HALVES",
      pricingMode: "MAX_OF_SELECTED",
      sortOrder: 0,
      modifiers: [
        { id: "o1", modifierGroupId: "g1", name: "Calabresa", description: null, priceCents: 5000, isActive: true, sortOrder: 1 },
        { id: "o2", modifierGroupId: "g1", name: "Atum", description: null, priceCents: 5500, isActive: true, sortOrder: 2 },
      ],
    },
  ];
  server.products = [
    product({
      id: "p1",
      name: "Pizza Grande",
      categoryId: "c1",
      category: pizzas,
      priceCents: 0,
      builderKind: "HALF_AND_HALF",
      modifierGroups: [{ id: "l1", modifierGroupId: "g1", sortOrder: 0 }],
    }),
    product({ id: "p2", name: "Suco", categoryId: "c2", category: bebidas, sortOrder: 1 }),
    product({ id: "p3", name: "Agua", categoryId: "c2", category: bebidas, sortOrder: 2, isAvailable: false }),
    product({ id: "p4", name: "Bolo", categoryId: "c2", category: bebidas, sortOrder: 3, isActive: false, isAvailable: false }),
  ];
  server.calls = [];
  server.fail = false;
}

class ApiError extends Error {}

function mutate(id, change) {
  if (server.fail) return Promise.reject(new ApiError("recusado"));
  const current = server.products.find((item) => item.id === id);
  Object.assign(current, change, { updatedAt: "2026-11-27T10:05:00.000Z" });
  return Promise.resolve({ ...current });
}

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  product: async (_token, id) => {
    server.calls.push(["get", id]);
    return { ...server.products.find((item) => item.id === id) };
  },
  categories: async () => [bebidas, pizzas],
  kitchenStations: async () => [station],
  modifierGroups: async () => server.groups.map((group) => ({ ...group, modifiers: group.modifiers.map((option) => ({ ...option })) })),
  updateProductAvailability: (_token, id, isAvailable) => {
    server.calls.push(["availability", id, isAvailable]);
    return mutate(id, { isAvailable });
  },
  updateProduct: (_token, id, body) => {
    server.calls.push(["patch", id, body]);
    const change = { ...body };
    if (body.isActive === false && body.isAvailable === undefined) change.isAvailable = false;
    return mutate(id, change);
  },
  updateModifier: (_token, groupId, optionId, body) => {
    server.calls.push(["modifier", groupId, optionId, body]);
    if (server.fail) return Promise.reject(new ApiError("recusado"));
    const option = server.groups.find((group) => group.id === groupId).modifiers.find((item) => item.id === optionId);
    Object.assign(option, body);
    return Promise.resolve({ ...option });
  },
  createProduct: (_token, body) => {
    server.calls.push(["create", body]);
    const created = product({ id: "novo", category: [pizzas, bebidas].find((item) => item.id === body.categoryId) ?? null, ...body });
    server.products.push(created);
    return Promise.resolve({ ...created });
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
  "../../lib/api": { api: fakeApi, ApiError, apiFetch: async () => ({}) },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open({ canManage = true } = {}) {
  reset();
  window.history.replaceState(null, "", "/app/menu");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelectorAll(".cpg-item").length === 3, "o cardapio chegou");
  return view;
}

const row = (root, id) => root.querySelector(`[data-product="${id}"]`);
const switchOf = (root, id) => row(root, id).querySelector('.cpg-state [role="switch"]');
const mutations = () => server.calls.filter(([kind]) => kind !== "get");
const buttonWith = (root, text) => [...root.querySelectorAll("button")].find((button) => button.textContent.includes(text));

async function leave(field) {
  await act(async () => {
    field.focus();
  });
  return async (text) => {
    await input(field, text);
    await act(async () => {
      field.blur();
    });
  };
}

test("uma pagina: categorias na ordem da loja, produtos dentro, resumo e indice; sem abas", async () => {
  const view = await open();
  const sections = [...view.element.querySelectorAll("section.cpg-cat")];
  assert.deepEqual(
    sections.map((section) => [section.dataset.category, [...section.querySelectorAll(".cpg-item")].map((item) => item.dataset.product)]),
    [
      ["c1", ["p1"]],
      ["c2", ["p2", "p3"]],
    ],
  );
  assert.equal(view.element.querySelector(".cdp-nav"), null, "nao existem mais lugares nem abas");
  assert.equal(view.element.querySelectorAll(".cpg-index button").length, 2);
  assert.match(view.element.querySelector(".cpg-sum").textContent, /sum\.total:3.*sum\.selling:2.*sum\.paused:1/);
  // Quem saiu do cardapio so aparece no filtro proprio.
  assert.equal(row(view.element, "p4"), null);
  assert.ok(buttonWith(view.element, "cardapio.pagina.filter.removed:1"));
  await view.unmount();
});

test("a chave grava na hora, mostra o Feito e o Desfazer le o servidor antes de voltar", async () => {
  const view = await open();
  await click(switchOf(view.element, "p2"));
  await waitFor(() => mutations().length === 1, "gravou");
  assert.deepEqual(mutations()[0], ["availability", "p2", false]);
  assert.ok(row(view.element, "p2").classList.contains("is-paused"));
  await waitFor(() => view.element.querySelector(".cpg-done"), "a barra Feito apareceu");
  await click(view.element.querySelector(".cpg-done button"));
  await waitFor(() => mutations().length === 2, "desfez");
  assert.deepEqual(server.calls.slice(-2), [
    ["get", "p2"],
    ["availability", "p2", true],
  ]);
  await view.unmount();
});

test("o servidor recusou: a chave volta e o erro aparece na propria linha, sem aviso solto", async () => {
  const view = await open();
  server.fail = true;
  await click(switchOf(view.element, "p2"));
  await waitFor(() => row(view.element, "p2").querySelector(".cdp-err"), "o erro apareceu na linha");
  assert.equal(switchOf(view.element, "p2").getAttribute("aria-checked"), "true", "a chave voltou");
  assert.equal(view.element.querySelector(".cpg-done"), null, "nada foi feito: nao ha barra");
  await view.unmount();
});

test("o preco da linha manda so o preco", async () => {
  const view = await open();
  const type = await leave(row(view.element, "p2").querySelector("input.cdp-money"));
  await type("12,50");
  await waitFor(() => mutations().length === 1, "gravou o preco");
  assert.deepEqual(mutations()[0], ["patch", "p2", { priceCents: 1250 }]);
  await view.unmount();
});

test("o produto abre NO LUGAR e o nome grava sozinho ao sair do campo", async () => {
  const view = await open();
  const main = row(view.element, "p2").querySelector("button.cpg-main");
  assert.equal(main.getAttribute("aria-expanded"), "false");
  await click(main);
  await waitFor(() => row(view.element, "p2").querySelector(".cpg-in"), "o miolo abriu dentro da linha");
  assert.equal(view.element.querySelectorAll(".cpg-item").length, 3, "a lista continua na tela");
  assert.equal(row(view.element, "p2").querySelector("button.cpg-main").getAttribute("aria-expanded"), "true");
  const name = row(view.element, "p2").querySelector("textarea[data-grow]");
  const type = await leave(name);
  await type("Suco de Uva");
  await waitFor(() => mutations().length === 1, "gravou o nome");
  assert.deepEqual(mutations()[0], ["patch", "p2", { name: "Suco de Uva" }]);
  // Nao existe botao de salvar: o rodape so fecha, copia ou tira do cardapio.
  assert.equal(buttonWith(row(view.element, "p2"), "Salvar"), undefined);
  assert.ok(buttonWith(row(view.element, "p2"), "cardapio.pagina.foot.done"));
  await view.unmount();
});

test("a busca acha a pizza pelo sabor e diz qual; o sabor pausa pela rota da opcao", async () => {
  const view = await open();
  await input(view.element.querySelector(".cpg-search"), "atum");
  await waitFor(() => view.element.querySelectorAll(".cpg-item").length === 1, "so a pizza ficou");
  assert.match(row(view.element, "p1").querySelector(".cpg-chip.is-ok").textContent, /cardapio\.pagina\.hitOnly:Atum/);
  await click(row(view.element, "p1").querySelector(".cpg-open"));
  await waitFor(() => row(view.element, "p1").querySelector(".cpg-opt"), "os sabores abriram");
  // A busca do topo ja filtra os sabores do produto aberto.
  assert.equal(row(view.element, "p1").querySelectorAll(".cpg-opt").length, 1);
  await click(row(view.element, "p1").querySelector('.cpg-opt [role="switch"]'));
  await waitFor(() => mutations().length === 1, "pausou o sabor");
  assert.deepEqual(mutations()[0], ["modifier", "g1", "o2", { isActive: false }]);
  await view.unmount();
});

test("produto novo nasce na categoria e ja abre; quem saiu do cardapio volta pelo filtro", async () => {
  const view = await open();
  const drinks = view.element.querySelector('section[data-category="c2"]');
  await click(drinks.querySelector(".cpg-add"));
  const fields = drinks.querySelectorAll(".cpg-new input");
  await input(fields[0], "Refri");
  await input(fields[1], "6");
  await click(buttonWith(drinks, "cardapio.pagina.newProduct.create"));
  await waitFor(() => row(view.element, "novo"), "o produto novo apareceu");
  const created = mutations()[0];
  assert.equal(created[0], "create");
  assert.deepEqual(
    { name: created[1].name, priceCents: created[1].priceCents, categoryId: created[1].categoryId, kitchenStationId: created[1].kitchenStationId },
    { name: "Refri", priceCents: 600, categoryId: "c2", kitchenStationId: "st1" },
  );
  assert.ok(created[1].isAvailable === true, "com preco, nasce vendendo");
  assert.ok(row(view.element, "novo").classList.contains("is-open"), "abre para completar foto e descricao");

  await click(buttonWith(view.element, "cardapio.pagina.filter.removed:1"));
  await waitFor(() => row(view.element, "p4"), "o que saiu do cardapio apareceu");
  await click(buttonWith(row(view.element, "p4"), "cardapio.produtos.putBack"));
  await waitFor(() => mutations().length === 2, "pos de volta");
  assert.deepEqual(mutations()[1], ["patch", "p4", { isActive: true, isAvailable: true }]);
  await view.unmount();
});

test("produto novo SEM preco nasce pausado: ninguem pede de graca", async () => {
  const view = await open();
  const drinks = view.element.querySelector('section[data-category="c2"]');
  await click(drinks.querySelector(".cpg-add"));
  await input(drinks.querySelectorAll(".cpg-new input")[0], "Refri");
  await click(buttonWith(drinks, "cardapio.pagina.newProduct.create"));
  await waitFor(() => mutations().length === 1, "criou");
  const created = mutations()[0];
  assert.ok(created[0] === "create" && created[1].priceCents === 0, "sem preco digitado, vai 0");
  assert.ok(created[1].isAvailable === false, "sem preco, nasce pausado");
  await view.unmount();
});

test("quem so ve o cardapio nao recebe chave, campo de preco nem botao de abrir", async () => {
  const view = await open({ canManage: false });
  const page = view.element.querySelector(".cpg-page");
  assert.equal(page.querySelectorAll('[role="switch"], input.cdp-money, .cpg-open, .cpg-add').length, 0);
  // Nada que grave: na coluna do cardapio nao existe campo nenhum, e os unicos
  // botoes sao os filtros, o "limpar" do vazio e a volta ao Cardapio de antes.
  const column = view.element.querySelector(".cpg-main-col");
  assert.equal(column.querySelectorAll("textarea, select, input").length, 0, "nenhum campo para quem so ve");
  const loose = [...column.querySelectorAll("button")].filter((button) => !button.closest(".cpg-filters, .cpg-empty") && !button.classList.contains("cpg-old"));
  assert.ok(loose.length === 0, `botao que nao devia existir: ${loose.map((button) => button.className).join(" | ")}`);
  assert.equal(view.element.querySelector(".cpg-undo"), null);
  assert.ok(page.textContent.includes("Suco"));
  await view.unmount();
});
