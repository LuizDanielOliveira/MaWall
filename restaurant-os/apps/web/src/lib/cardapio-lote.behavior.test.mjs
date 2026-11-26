import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * MARCAR VARIOS NO CARDAPIO NOVO (onda 3), montado de verdade (jsdom), com um
 * cliente HTTP falso que grava cada chamada:
 * - "Voltar a vender" separa quem esta fora do cardapio ANTES (o servidor
 *   recusaria o lote inteiro) e deixa esses marcados com o porque;
 * - o lote vai de 100 em 100;
 * - reajuste nunca vira lote: um PATCH { priceCents } por produto, e a falha
 *   vem com o nome do produto, no proprio dialogo;
 * - "Tirar do cardapio" confirma na propria barra;
 * - Desfazer: pausar volta num lote; reajuste volta um produto por vez.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  const values = Object.entries(options)
    .filter(([name]) => name !== "defaultValue")
    .map(([, value]) => value);
  return values.length ? `${key}|${values.join("|")}` : key;
};

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1 };
const bar = { id: "st2", name: "Bar", isActive: true, type: "BAR", sortOrder: 2 };
const pizzas = { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [] };
const bebidas = { id: "c2", name: "Bebidas", sortOrder: 2, isActive: true, brands: [] };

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
    modifierGroups: [],
    updatedAt: "2026-11-19T10:00:00.000Z",
    ...overrides,
  };
}

const server = { products: [], calls: [], failPatch: new Set() };
function reset(extra = []) {
  server.products = [
    product({ id: "p1", name: "Calabresa", categoryId: "c1", category: pizzas, priceCents: 4990 }),
    product({ id: "p2", name: "Suco", categoryId: "c2", category: bebidas, isAvailable: false, priceCents: 800 }),
    product({ id: "p3", name: "Bolo", categoryId: "c2", category: bebidas, isActive: false, isAvailable: false }),
    ...extra,
  ];
  server.calls = [];
  server.failPatch = new Set();
  server.gate = null;
  server.afterPatch = null;
}

class ApiError extends Error {}

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  product: async (_token, id) => ({ ...server.products.find((item) => item.id === id) }),
  categories: async () => [bebidas, pizzas],
  kitchenStations: async () => [station, bar],
  modifierGroups: async () => [],
  updateProductAvailability: async (_token, id, isAvailable) => {
    server.calls.push(["availability", id, isAvailable]);
    Object.assign(server.products.find((item) => item.id === id), { isAvailable });
    return { ...server.products.find((item) => item.id === id) };
  },
  updateProduct: async (_token, id, body) => {
    server.calls.push(["patch", id, body]);
    if (server.gate) await server.gate;
    if (server.failPatch.has(id)) throw new ApiError("recusado");
    const current = server.products.find((item) => item.id === id);
    Object.assign(current, body, { updatedAt: "2026-11-19T10:05:00.000Z" });
    const saved = { ...current };
    server.afterPatch?.(id);
    return saved;
  },
  apiFetch: async (path, options) => {
    server.calls.push(["fetch", options.method, path, options.body]);
    if (path !== "/products/bulk") throw new Error(`rota inesperada ${path}`);
    const { productIds, action } = options.body;
    const targets = productIds.map((id) => server.products.find((item) => item.id === id));
    if (action === "resume" && targets.some((item) => !item.isActive)) throw new ApiError("inativo no lote");
    const updatedIds = [];
    const unchangedIds = [];
    for (const item of targets) {
      const next =
        action === "deactivate" ? { isActive: false, isAvailable: false } : { isAvailable: action === "resume" };
      const changed = Object.entries(next).some(([key, value]) => item[key] !== value);
      Object.assign(item, next);
      (changed ? updatedIds : unchangedIds).push(item.id);
    }
    return { updatedIds, unchangedIds };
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
  "../../lib/api": { api: fakeApi, apiFetch: fakeApi.apiFetch, ApiError },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open(extra = []) {
  reset(extra);
  window.history.replaceState(null, "", "/app/menu?tab=produtos");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage: true, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  const total = 3 + extra.length;
  await waitFor(() => view.element.querySelectorAll(".cdp-row").length === total, "a lista chegou");
  return view;
}

const row = (root, id) => root.querySelector(`[data-product="${id}"]`);
const markRow = (root, id) => click(row(root, id).querySelector(".cdp-ck input"));
const markGroup = (root, name) =>
  click(
    [...root.querySelectorAll(".cdp-grp-h .cdp-ck input")].find((box) =>
      box.getAttribute("aria-label").includes(name),
    ),
  );
const barButton = (label) =>
  [...document.querySelectorAll(".cdp-bulk button")].find((button) => button.textContent.startsWith(label));
const undoButton = (root) =>
  [...root.querySelectorAll(".cdp-undo button")].find((button) => button.textContent.includes("cardapio.undo"));
const writes = () => server.calls.filter(([kind]) => kind !== "get");

test("a barra so mostra o que tem o que fazer: Pausar com alguem vendendo, Voltar a vender com alguem parado", async () => {
  const view = await open();
  // So a Calabresa (vendendo): pausar faz sentido, voltar a vender nao.
  await markRow(view.element, "p1");
  await waitFor(() => barButton("cardapio.bulk.pause"), "a barra abriu");
  assert.ok(barButton("cardapio.bulk.pause"));
  assert.equal(barButton("cardapio.bulk.resume"), undefined, "ninguem parado: sem Voltar a vender");
  assert.ok(barButton("cardapio.bulk.off"));
  // Junta o Suco (pausado): as duas valem.
  await markRow(view.element, "p2");
  await waitFor(() => barButton("cardapio.bulk.resume"), "apareceu o Voltar a vender");
  assert.ok(barButton("cardapio.bulk.pause"));
  // So o Suco: pausar some.
  await markRow(view.element, "p1");
  await waitFor(() => !barButton("cardapio.bulk.pause"), "sem ninguem vendendo, Pausar some");
  assert.ok(barButton("cardapio.bulk.resume"));
  await view.unmount();
});

test("Voltar a vender separa quem esta fora do cardapio antes do lote", async () => {
  const view = await open();
  await markGroup(view.element, "Bebidas");
  const groupBox = [...view.element.querySelectorAll(".cdp-grp-h .cdp-ck input")].find((box) =>
    box.getAttribute("aria-label").includes("Bebidas"),
  );
  assert.equal(groupBox.checked, true);
  assert.ok(document.querySelector(".cdp-bulk strong").textContent === "cardapio.bulk.count|2");
  await click(barButton("cardapio.bulk.resume"));
  await waitFor(() => document.querySelector(".cdp-bulk .cdp-line.is-warn"), "o aviso de quem ficou de fora");
  assert.deepEqual(writes(), [["fetch", "PATCH", "/products/bulk", { productIds: ["p2"], action: "resume" }]]);
  assert.match(document.querySelector(".cdp-bulk .cdp-line.is-warn").textContent, /skippedResume\|1\|Bolo/);
  assert.equal(row(view.element, "p3").querySelector(".cdp-ck input").checked, true, "Bolo continua marcado");
  assert.equal(row(view.element, "p2").querySelector(".cdp-ck input").checked, false, "Suco saiu da selecao");
  assert.equal(row(view.element, "p2").querySelector('[role="switch"]').getAttribute("aria-checked"), "true");
  assert.equal(document.querySelectorAll(".ros-toast, [data-toast]").length, 0, "sem toast");
  await view.unmount();
});

test("pausar 101 produtos vai em dois lotes (100 + 1) e o Desfazer volta num lote", async () => {
  const extra = Array.from({ length: 98 }, (_, index) =>
    product({ id: `x${String(index).padStart(3, "0")}`, name: `Lanche ${index}`, categoryId: "c1", category: pizzas }),
  );
  const view = await open(extra);
  await markGroup(view.element, "Pizzas");
  await markRow(view.element, "p2");
  await markRow(view.element, "p3");
  assert.ok(document.querySelector(".cdp-bulk strong").textContent === "cardapio.bulk.count|101");
  await click(barButton("cardapio.bulk.pause"));
  await waitFor(() => !document.querySelector(".cdp-bulk") || document.querySelector(".cdp-bulk .cdp-line"), "terminou");
  const batches = writes().filter(([, , path]) => path === "/products/bulk");
  // p3 esta fora do cardapio (fica de fora) e p2 ja estava pausado (nao muda):
  // 101 marcados, so 99 mudam, um lote. Agora com 101 que mudam de verdade.
  assert.deepEqual(
    batches.map(([, , , body]) => [body.action, body.productIds.length]),
    [["pause", 99]],
  );
  await view.unmount();

  const more = Array.from({ length: 101 }, (_, index) =>
    product({ id: `y${String(index).padStart(3, "0")}`, name: `Doce ${index}`, categoryId: "c2", category: bebidas }),
  );
  const second = await open(more);
  await markGroup(second.element, "Bebidas");
  await click(barButton("cardapio.bulk.pause"));
  await waitFor(() => writes().filter(([, , path]) => path === "/products/bulk").length === 2, "dois lotes");
  assert.deepEqual(
    writes().map(([, , , body]) => [body.action, body.productIds.length]),
    [["pause", 100], ["pause", 1]],
  );
  await waitFor(() => undoButton(second.element).disabled === false, "o lote entrou no Desfazer");
  assert.match(undoButton(second.element).title, /cardapio\.history\.bulk\.pause\|101/);
  await click(undoButton(second.element));
  await waitFor(() => writes().length === 4, "desfez em lote");
  assert.deepEqual(
    writes().slice(2).map(([, , path, body]) => [path, body.action, body.productIds.length]),
    [["/products/bulk", "resume", 100], ["/products/bulk", "resume", 1]],
  );
  await second.unmount();
});

test("reajuste nunca vira lote: um PATCH por produto; a falha vem com o nome, no dialogo", async () => {
  const view = await open();
  await markRow(view.element, "p1");
  await markRow(view.element, "p2");
  await click(barButton("cardapio.bulk.reajuste"));
  await waitFor(() => document.querySelector(".cdp-dlg"), "o dialogo abriu");
  const dialog = document.querySelector(".cdp-dlg");
  assert.equal(dialog.querySelectorAll("tbody tr").length, 2);
  const valueField = dialog.querySelector(".cdp-dlg-val");
  await input(valueField, "20");
  const round = dialog.querySelector(".cdp-ckl input");
  await click(round);
  const cells = [...dialog.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll("td")[2].textContent.replace(/\s/g, " "));
  assert.deepEqual(cells, ["R$ 59,90", "R$ 9,90"]);
  server.failPatch.add("p2");
  const applyButton = [...dialog.querySelectorAll("footer button")].at(-1);
  assert.equal(applyButton.textContent, "cardapio.reajuste.apply|2");
  await click(applyButton);
  await waitFor(() => dialog.querySelector('.cdp-line[role="alert"]'), "a falha com o nome");
  assert.match(dialog.querySelector('.cdp-line[role="alert"]').textContent, /cardapio\.bulk\.failed\|1\|Suco/);
  assert.deepEqual(writes(), [
    ["patch", "p1", { priceCents: 5990 }],
    ["patch", "p2", { priceCents: 990 }],
  ]);
  assert.equal(writes().some(([kind]) => kind === "fetch"), false, "nenhum /products/bulk");
  assert.equal(dialog.querySelectorAll("tbody tr").length, 1, "so o que falta");
  assert.equal([...dialog.querySelectorAll("footer button")].at(-1).textContent, "cardapio.reajuste.retry|1");
  server.failPatch.clear();
  await click([...dialog.querySelectorAll("footer button")].at(-1));
  await waitFor(() => !document.querySelector(".cdp-dlg"), "fechou depois de salvar tudo");
  assert.ok(document.querySelector(".cdp-bulk") === null, "a selecao limpou");
  // Desfazer: o ultimo lote (Suco) volta um produto por vez.
  await waitFor(() => undoButton(view.element).disabled === false, "o reajuste entrou no Desfazer");
  assert.ok(view.element.querySelector(".cdp-undo-note"), "avisa que volta um por vez");
  await click(undoButton(view.element));
  await waitFor(() => writes().length === 4, "desfez");
  assert.deepEqual(writes().at(-1), ["patch", "p2", { priceCents: 800 }]);
  await view.unmount();
});

test("Tirar do cardapio confirma na propria barra; trocar estacao manda um PATCH por produto", async () => {
  const view = await open();
  await markRow(view.element, "p1");
  await markRow(view.element, "p2");
  await click(barButton("cardapio.bulk.off"));
  assert.equal(writes().length, 0, "so pediu confirmacao");
  assert.match(document.querySelector(".cdp-bulk-ask").textContent, /askOff\|2/);
  await click(barButton("cardapio.bulk.keep"));
  assert.ok(document.querySelector(".cdp-bulk-ask") === null, "voltou as acoes");
  await click(barButton("cardapio.bulk.station"));
  const menu = document.querySelector('.cdp-pop[role="menu"]');
  await click([...menu.querySelectorAll("button")].find((item) => item.textContent === "Bar"));
  await waitFor(() => writes().length === 2, "dois PATCH");
  assert.deepEqual(writes(), [
    ["patch", "p1", { kitchenStationId: "st2" }],
    ["patch", "p2", { kitchenStationId: "st2" }],
  ]);
  await markRow(view.element, "p1");
  await click(barButton("cardapio.bulk.off"));
  await click(barButton("cardapio.bulk.confirmOff"));
  await waitFor(() => writes().length === 3, "tirou");
  assert.deepEqual(writes().at(-1), ["fetch", "PATCH", "/products/bulk", { productIds: ["p1"], action: "deactivate" }]);
  await act(async () => undefined);
  await flush();
  await view.unmount();
});

test("marcados que o filtro esconde saem da selecao: a barra so age sobre o que esta na tela", async () => {
  const view = await open();
  await markGroup(view.element, "Bebidas");
  assert.ok(document.querySelector(".cdp-bulk strong").textContent === "cardapio.bulk.count|2");
  // Filtra pela categoria Pizzas: Suco e Bolo somem da tela.
  await click(view.element.querySelector(".cdp-catbtn"));
  const menu = document.querySelector('.cdp-pop[role="menu"]');
  await click([...menu.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.includes("Pizzas")));
  assert.ok(document.querySelector(".cdp-bulk") === null, "os escondidos sairam da selecao");
  await markRow(view.element, "p1");
  assert.ok(document.querySelector(".cdp-bulk strong").textContent === "cardapio.bulk.count|1");
  await click(barButton("cardapio.bulk.pause"));
  await waitFor(() => writes().length === 1, "pausou");
  assert.deepEqual(writes(), [["fetch", "PATCH", "/products/bulk", { productIds: ["p1"], action: "pause" }]], "so o que se via");
  // A busca tambem tira da selecao.
  await click(view.element.querySelector(".cdp-catbtn"));
  const all = document.querySelector('.cdp-pop[role="menu"]').querySelectorAll('[role="menuitemradio"]')[0];
  await click(all);
  await markRow(view.element, "p2");
  await input(view.element.querySelector('.cdp-search input[type="search"]'), "Calab");
  await waitFor(() => !row(view.element, "p2"), "a busca escondeu o Suco");
  assert.equal(document.querySelectorAll(".cdp-bulk").length, 0, "o Suco saiu da selecao");
  await view.unmount();
});

test("enquanto o lote roda, as linhas do lote ficam travadas; ao terminar, a tela rele o servidor", async () => {
  const view = await open();
  await markRow(view.element, "p1");
  await markRow(view.element, "p2");
  await click(barButton("cardapio.bulk.reajuste"));
  await waitFor(() => document.querySelector(".cdp-dlg"), "o dialogo abriu");
  let release;
  server.gate = new Promise((done) => {
    release = done;
  });
  await click([...document.querySelectorAll(".cdp-dlg footer button")].at(-1));
  await waitFor(() => writes().length === 2, "os dois PATCH sairam");
  const priceField = () => row(view.element, "p1").querySelector("input.cdp-money");
  assert.equal(priceField().readOnly, true, "a linha do produto do lote nao aceita edicao");
  assert.equal(row(view.element, "p2").querySelector('[role="switch"]').getAttribute("aria-busy"), "true", "a chave tambem trava");
  // Outro aparelho muda o preco do p1 logo depois do PATCH do lote, antes de o lote acabar.
  server.afterPatch = (id) => {
    if (id === "p1") server.products.find((item) => item.id === "p1").priceCents = 6100;
  };
  server.gate = null;
  release();
  await waitFor(() => !document.querySelector(".cdp-dlg"), "o lote terminou");
  await waitFor(() => !priceField().readOnly, "a linha destravou");
  assert.equal(priceField().value, "61,00", "a tela mostra o que o servidor tem, nao o valor do lote escrito por cima");
  await view.unmount();
});

test("reajuste sem piso nao existe: baixar 100% ou R$ 50 trava o Aplicar e diz quem zeraria", async () => {
  const view = await open();
  await markRow(view.element, "p1");
  await markRow(view.element, "p2");
  await click(barButton("cardapio.bulk.reajuste"));
  await waitFor(() => document.querySelector(".cdp-dlg"), "o dialogo abriu");
  const dialog = document.querySelector(".cdp-dlg");
  const applyButton = () => [...dialog.querySelectorAll("footer button")].at(-1);
  await click([...dialog.querySelectorAll(".cdp-dlg-ctl button")].find((button) => button.textContent === "cardapio.reajuste.down"));
  await input(dialog.querySelector(".cdp-dlg-val"), "100");
  assert.equal(applyButton().disabled, true, "100% zera os dois: nao aplica");
  assert.match(dialog.querySelector('.cdp-line[role="alert"]').textContent, /cardapio\.reajuste\.zeroed\|2\|/);
  await click([...dialog.querySelectorAll(".cdp-dlg-ctl button")].find((button) => button.textContent === "R$"));
  await input(dialog.querySelector(".cdp-dlg-val"), "10");
  assert.equal(applyButton().disabled, true, "R$ 10 a menos zera o Suco (R$ 8,00)");
  assert.match(dialog.querySelector('.cdp-line[role="alert"]').textContent, /zeroed\|1\|Suco/);
  await click(applyButton());
  assert.equal(writes().length, 0, "nada foi ao servidor");
  await input(dialog.querySelector(".cdp-dlg-val"), "5");
  assert.equal(applyButton().disabled, false, "R$ 5 a menos deixa todos acima de zero");
  assert.ok(dialog.querySelector('.cdp-line[role="alert"]') === null);
  await view.unmount();
});
