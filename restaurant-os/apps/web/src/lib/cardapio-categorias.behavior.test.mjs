import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * CATEGORIAS E PRODUCAO DO CARDAPIO NOVO montadas de verdade (jsdom, onda 7),
 * com um cliente HTTP falso:
 * - subir/descer manda 2 PATCH de `sortOrder` (trocar com a vizinha) e entra
 *   no historico como uma mudanca so, que o Desfazer volta;
 * - a ultima loja da categoria nao sai (o botao fica travado); por a loja
 *   principal manda `brandIds` e `mainStoreHidden` juntos;
 * - desligar a categoria grava `isActive` e volta no Desfazer, que le o
 *   servidor antes;
 * - Producao: desligar a padrao pede confirmacao NA LINHA; mover produto
 *   manda o PATCH do produto com a estacao.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  if (options.count !== undefined) return `${key}:${options.count}`;
  if (options.name !== undefined) return `${key}:${options.name}`;
  return key;
};

const server = { categories: [], stations: [], products: [], calls: [] };

function reset() {
  server.categories = [
    { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [], mainStoreHidden: false },
    { id: "c2", name: "Sushis", sortOrder: 2, isActive: true, brands: [{ brandId: "sushi" }], mainStoreHidden: true },
  ];
  server.stations = [
    { id: "st1", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, isDefault: true },
    { id: "st2", name: "Bar", type: "BAR", isActive: true, sortOrder: 2, isDefault: false },
  ];
  server.products = [
    {
      id: "p1",
      name: "Calabresa",
      type: "SIMPLE",
      description: "Boa",
      imageUrl: "/x.jpg",
      priceCents: 1000,
      isActive: true,
      isAvailable: true,
      sortOrder: 0,
      categoryId: "c1",
      category: server.categories[0],
      kitchenStationId: "st1",
      modifierGroups: [],
      updatedAt: "2026-11-19T10:00:00.000Z",
    },
  ];
  server.calls = [];
}

function patchIn(list, id, body) {
  const item = list.find((entry) => entry.id === id);
  const { brandIds, ...rest } = body;
  Object.assign(item, rest);
  if (brandIds) item.brands = brandIds.map((brandId) => ({ brandId }));
  return { ...item };
}

const apiFetch = async (path, options = {}) => {
  server.calls.push([options.method ?? "GET", path, options.body]);
  const match = /^\/categories\/([^/]+)$/.exec(path);
  if (match && options.method === "PATCH") return patchIn(server.categories, match[1], options.body);
  if (path === "/categories" && options.method === "POST") {
    const { brandIds, ...rest } = options.body;
    const created = { id: `c${server.categories.length + 1}`, brands: (brandIds ?? []).map((brandId) => ({ brandId })), ...rest };
    server.categories.push(created);
    return { ...created };
  }
  throw new Error(`rota inesperada ${path}`);
};

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  categories: async () => server.categories.map((item) => ({ ...item, brands: [...(item.brands ?? [])] })),
  kitchenStations: async () => server.stations.map((item) => ({ ...item })),
  modifierGroups: async () => [],
  createKitchenStation: async (_token, body) => {
    server.calls.push(["POST", "/kitchen-stations", body]);
    const created = { id: `st${server.stations.length + 1}`, isActive: true, sortOrder: server.stations.length + 1, isDefault: false, ...body };
    server.stations.push(created);
    return { ...created };
  },
  updateKitchenStation: async (_token, id, body) => {
    server.calls.push(["PATCH", `/kitchen-stations/${id}`, body]);
    return patchIn(server.stations, id, body);
  },
  updateProduct: async (_token, id, body) => {
    server.calls.push(["PATCH", `/products/${id}`, body]);
    return patchIn(server.products, id, body);
  },
};

const lens = {
  token: "tk",
  canManage: true,
  canViewReports: false,
  enabled: true,
  brands: [
    { id: "none", name: "Matriz" },
    { id: "sushi", name: "Sushi" },
  ],
  activeBrandId: null,
  activeBrand: null,
  selectBrand: () => undefined,
  menuOpen: false,
  switchCount: 0,
  toggleMenu: () => undefined,
  closeMenu: () => undefined,
  openNewBrand: () => undefined,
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
  "../../lib/api": { api: fakeApi, apiFetch },
  "../../lib/brand-lens": {
    MAIN_STORE_ID: "none",
    NO_BRANDS: [],
    realBrandId: (id) => (id === "none" ? null : id),
    useBrandLens: () => lens,
    BrandLensContext: React.createContext(lens),
  },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open(search, prepare = () => undefined) {
  reset();
  prepare();
  window.history.replaceState(null, "", `/app/menu${search}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return mount(
    CardapioScreen,
    {
      token: "tk",
      canView: true,
      canManage: true,
      canManageBrands: true,
      canViewInventory: false,
      canManageInventory: false,
      realtimeActive: true,
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
}

const writes = () => server.calls.filter(([method]) => method !== "GET");
const undoButton = (root) =>
  [...root.querySelectorAll(".cdp-undo button")].find((button) => button.textContent.includes("cardapio.undo"));
const rowOf = (root, id) => root.querySelector(`[data-category="${id}"] .cdp-crow`);

test("descer troca a posicao com a vizinha: 2 PATCH de sortOrder e um Desfazer", async () => {
  const view = await open("?tab=categorias");
  await waitFor(() => view.element.querySelectorAll("[data-category]").length === 2, "as categorias chegaram");
  const down = [...rowOf(view.element, "c1").querySelectorAll(".cdp-ord button")][1];
  await click(down);
  await waitFor(() => writes().length === 2, "os dois PATCH");
  assert.deepEqual(
    writes().map(([, path, body]) => [path, body]).sort((a, b) => a[0].localeCompare(b[0])),
    [
      ["/categories/c1", { sortOrder: 2 }],
      ["/categories/c2", { sortOrder: 1 }],
    ],
  );
  await waitFor(() => undoButton(view.element).disabled === false, "entrou no historico");
  assert.match(undoButton(view.element).title, /cardapio\.undoManyNote/, "avisa que volta em varias chamadas");
  await view.unmount();
});

test("a ultima loja nao sai; por a principal manda brandIds e mainStoreHidden juntos; Desfazer volta", async () => {
  const view = await open("?tab=categorias");
  await waitFor(() => rowOf(view.element, "c2"), "as categorias chegaram");
  const tags = () => [...rowOf(view.element, "c2").querySelectorAll(".cdp-stag")];
  const sushi = tags().find((tag) => tag.textContent === "Sushi");
  const matriz = tags().find((tag) => tag.textContent === "Matriz");
  assert.equal(sushi.getAttribute("aria-pressed"), "true");
  assert.equal(sushi.disabled, true, "a ultima loja fica travada");
  assert.equal(matriz.getAttribute("aria-pressed"), "false");
  await click(matriz);
  await waitFor(() => writes().length === 1, "gravou");
  assert.deepEqual(writes()[0], ["PATCH", "/categories/c2", { brandIds: ["sushi"], mainStoreHidden: false }]);
  await waitFor(() => tags().every((tag) => tag.getAttribute("aria-pressed") === "true"), "as duas lojas ligadas");
  await waitFor(() => undoButton(view.element).disabled === false, "o Desfazer acendeu");
  await click(undoButton(view.element));
  await waitFor(() => writes().length === 2, "a inversa");
  assert.deepEqual(writes()[1], ["PATCH", "/categories/c2", { brandIds: ["sushi"], mainStoreHidden: true }]);
  await view.unmount();
});

test("desligar a categoria grava isActive; Desfazer recusa se alguem mudou depois", async () => {
  const view = await open("?tab=categorias");
  await waitFor(() => rowOf(view.element, "c1"), "as categorias chegaram");
  await click(rowOf(view.element, "c1").querySelector('[role="switch"]'));
  await waitFor(() => writes().length === 1, "gravou");
  assert.deepEqual(writes()[0], ["PATCH", "/categories/c1", { isActive: false }]);
  await waitFor(() => undoButton(view.element).disabled === false, "o Desfazer acendeu");
  server.categories[0].isActive = true;
  await click(undoButton(view.element));
  await waitFor(() => view.element.querySelector(".cdp-undo [role='alert']"), "a recusa");
  assert.equal(view.element.querySelector(".cdp-undo [role='alert']").textContent, "cardapio.undoRefused:Pizzas");
  assert.equal(writes().length, 1, "nenhuma inversa por cima");
  await view.unmount();
});

test("Producao: desligar a padrao pede confirmacao na linha; mover produto manda a estacao", async () => {
  const view = await open("?tab=production");
  await waitFor(() => view.element.querySelector('[data-station="st1"]'), "as estacoes chegaram");
  const row = () => view.element.querySelector('[data-station="st1"]');
  await click(row().querySelector('[role="switch"]'));
  await flush();
  assert.ok(row().querySelector(".cdp-srow.is-ask"), "a pergunta apareceu na linha");
  assert.equal(writes().length, 0, "nada gravado antes do sim");
  const keep = [...row().querySelectorAll(".is-ask button")].find((button) => button.textContent === "cardapio.producao.keep");
  await click(keep);
  assert.equal(row().querySelector(".cdp-srow.is-ask"), null);
  const tag = view.element.querySelector(".cdp-ptag");
  await click(tag);
  await waitFor(() => document.querySelector('.cdp-pop [role="menuitemradio"]'), "o menu abriu");
  const bar = [...document.querySelectorAll('.cdp-pop [role="menuitemradio"]')].find((item) => item.textContent.includes("Bar"));
  await act(async () => bar.click());
  await waitFor(() => writes().length === 1, "moveu");
  assert.deepEqual(writes()[0], ["PATCH", "/products/p1", { kitchenStationId: "st2" }]);
  await view.unmount();
});

const buttonByText = (root, text) => [...root.querySelectorAll("button")].find((item) => item.textContent.includes(text));

test("criar categoria: POST com o nome e a ordem no fim; a nova aparece", async () => {
  const view = await open("?tab=categorias");
  await waitFor(() => view.element.querySelectorAll("[data-category]").length === 2, "as categorias chegaram");
  await click(buttonByText(view.element, "cardapio.categorias.new"));
  await input(view.element.querySelector('input[aria-label="cardapio.categorias.newLabel"]'), "Sobremesas");
  await click(buttonByText(view.element, "cardapio.categorias.add"));
  await waitFor(() => view.element.querySelectorAll("[data-category]").length === 3, "a nova apareceu");
  const [method, path, body] = writes()[0];
  assert.equal(method, "POST");
  assert.equal(path, "/categories");
  assert.equal(body.name, "Sobremesas");
  assert.equal(body.sortOrder, 3, "entra no fim da ordem");
  assert.equal(body.isActive, true);
  assert.equal(writes().length, 1);
  await view.unmount();
});

test("criar estacao: POST com o nome e o tipo Cozinha; a nova linha aparece", async () => {
  const view = await open("?tab=producao");
  await waitFor(() => view.element.querySelector('[data-station="st2"]'), "as estacoes chegaram");
  await input(view.element.querySelector('input[aria-label="cardapio.producao.newLabel"]'), "Forno");
  await click(buttonByText(view.element, "cardapio.producao.add"));
  await waitFor(() => view.element.querySelector('[data-station="st3"]'), "a nova estacao apareceu");
  assert.deepEqual(writes(), [["POST", "/kitchen-stations", { name: "Forno", type: "KITCHEN" }]]);
  await view.unmount();
});

test("reajuste em todas as lojas: o dialogo mostra a loja ao lado de cada produto", async () => {
  const view = await open("?tab=produtos", () => {
    server.products.push({
      ...server.products[0],
      id: "p2",
      name: "Calabresa",
      categoryId: "c2",
      category: server.categories[1],
    });
  });
  await waitFor(() => view.element.querySelectorAll(".cdp-row").length === 2, "os produtos chegaram");
  for (const box of view.element.querySelectorAll(".cdp-row .cdp-ck input")) await act(async () => box.click());
  await waitFor(() => buttonByText(document.body, "cardapio.bulk.reajuste"), "a barra apareceu");
  await click(buttonByText(document.body, "cardapio.bulk.reajuste"));
  await waitFor(() => document.body.querySelectorAll(".cdp-dlg tbody tr").length === 2, "o dialogo abriu");
  const stores = [...document.body.querySelectorAll(".cdp-dlg tbody tr")].map((row) => [
    row.querySelector(".cdp-dlg-nm").textContent,
    row.querySelector(".cdp-dlg-store")?.textContent ?? null,
  ]);
  assert.deepEqual(
    new Set(stores.map((pair) => pair.join("|"))),
    new Set(["Calabresa|Sushi", "Calabresa|cardapio.store.main"]),
  );
  await view.unmount();
});
