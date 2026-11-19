import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * A CASCA DO CARDAPIO NOVO montada de verdade (jsdom, onda 1): seis lugares
 * no topo com `aria-current="page"` no ativo, setas e Home/End trocam de
 * lugar, o lugar vai para a URL (`?tab=production` abre Producao), Produtos
 * lista os produtos reais agrupados por categoria e "Voltar" grava "antigo".
 * O cliente HTTP e trocado por um falso; o resto (consultas, recorte,
 * estado de venda) e o codigo de verdade.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) =>
  options && typeof options === "object" && options.count !== undefined
    ? `${key}:${options.count}`
    : options && typeof options === "object" && options.name !== undefined
      ? `${key}:${options.name}`
      : key;

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1 };
const pizzas = { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [] };
const bebidas = { id: "c2", name: "Bebidas", sortOrder: 2, isActive: true, brands: [] };

function product(overrides) {
  return {
    type: "SIMPLE",
    sku: null,
    description: "Boa",
    imageUrl: null,
    priceCents: 1000,
    costCents: 0,
    preparationTimeMinutes: 10,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    kitchenStationId: "st1",
    kitchenStation: station,
    modifierGroups: [],
    ...overrides,
  };
}

const PRODUCTS = [
  product({ id: "p1", name: "Calabresa", categoryId: "c1", category: pizzas, priceCents: 4990, imageUrl: "/p1.jpg" }),
  product({ id: "p2", name: "Suco", categoryId: "c2", category: bebidas, isAvailable: false }),
  product({ id: "p3", name: "Agua", categoryId: "c2", category: bebidas, description: null }),
];

const fakeApi = {
  products: async () => PRODUCTS,
  categories: async () => [bebidas, pizzas],
  kitchenStations: async () => [station],
  modifierGroups: async () => [],
};

const preference = loadComponent("features/cardapio/cardapio-preference.ts");
const formatting = loadComponent("ui/formatters.ts", {
  "react-i18next": { initReactI18next: { type: "3rdParty", init() {} } },
});
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { CardapioScreen } = loadComponent("features/cardapio/CardapioScreen.tsx", {
  "react-i18next": {
    useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
    initReactI18next: { type: "3rdParty", init() {} },
  },
  "../../lib/api": { api: fakeApi },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open(search = "") {
  window.history.replaceState(null, "", `/app/menu${search}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage: false, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelectorAll(".cdp-count").length > 0, "o dado chegou");
  return view;
}

const places = (root) => [...root.querySelectorAll(".cdp-nav button")];
const current = (root) => places(root).filter((button) => button.getAttribute("aria-current") === "page");

test("seis lugares, Hoje aberto por padrao, com as contagens reais", async () => {
  const view = await open();
  const buttons = places(view.element);
  assert.deepEqual(
    buttons.map((button) => button.dataset.place),
    ["hoje", "produtos", "categorias", "complementos", "pizza", "producao"],
  );
  assert.equal(current(view.element).length, 1);
  assert.equal(current(view.element)[0].dataset.place, "hoje");
  assert.ok(view.element.querySelector(".cdp-hoje"), "Hoje e o lugar inicial");
  assert.equal(buttons[1].querySelector(".cdp-count").textContent, "3");
  assert.equal(buttons[2].querySelector(".cdp-count").textContent, "2");
  // Hoje conta o que pede atencao: o pausado e o sem descricao.
  assert.equal(buttons[0].querySelector(".cdp-count").textContent, "2");
  assert.ok(view.element.querySelector(".cdp-ind"), "o indicador existe");
  // O resumo do topo: 2 vendendo, 1 fora de venda.
  assert.match(view.element.querySelector(".cdp-ttl p").textContent, /cardapio\.sum\.selling:2.*cardapio\.sum\.off:1/);
  await view.unmount();
});

test("Produtos agrupa por categoria na ordem da vitrine e mostra o estado", async () => {
  const view = await open("?tab=produtos");
  const groups = [...view.element.querySelectorAll(".cdp-grp")];
  assert.deepEqual(
    groups.map((group) => group.querySelector("h4").textContent),
    ["Pizzas", "Bebidas"],
  );
  assert.deepEqual(
    [...groups[1].querySelectorAll(".cdp-nm b")].map((name) => name.textContent),
    ["Agua", "Suco"],
  );
  const suco = view.element.querySelector('[data-product="p2"]');
  assert.ok(suco.classList.contains("is-off"));
  assert.match(suco.textContent, /cardapio\.state\.paused/);
  assert.match(suco.textContent, /cardapio\.state\.backWhenOn/);
  const agua = view.element.querySelector('[data-product="p3"]');
  assert.match(agua.querySelector(".is-miss").textContent, /cardapio\.row\.missing/);
  await view.unmount();
});

test("clique, setas e Home/End trocam o lugar e escrevem na URL", async () => {
  const view = await open();
  await click(places(view.element)[2]);
  assert.equal(current(view.element)[0].dataset.place, "categorias");
  assert.equal(window.location.search, "?tab=categorias");
  await waitFor(() => view.element.querySelector(".cdp-cats"), "Categorias chegou (pedaco proprio)");
  const key = async (name) => {
    await act(async () => {
      current(view.element)[0].dispatchEvent(
        new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
      );
    });
    await flush();
  };
  await key("ArrowRight");
  assert.equal(current(view.element)[0].dataset.place, "complementos");
  assert.ok(document.activeElement === current(view.element)[0], "o foco vai junto");
  await key("End");
  assert.equal(current(view.element)[0].dataset.place, "producao");
  assert.equal(window.location.search, "?tab=production");
  await key("ArrowRight");
  assert.equal(current(view.element)[0].dataset.place, "hoje");
  await key("Home");
  assert.equal(current(view.element)[0].dataset.place, "hoje");
  await click(places(view.element)[1]);
  assert.equal(window.location.search, "?tab=produtos");
  await click(places(view.element)[0]);
  assert.equal(window.location.search, "", "Hoje e o padrao: sai da URL");
  await view.unmount();
});

test("?tab=production abre direto em Producao", async () => {
  const view = await open("?tab=production");
  assert.equal(current(view.element)[0].dataset.place, "producao");
  await waitFor(() => view.element.querySelector(".cdp-prod"), "Producao chegou (pedaco proprio)");
  await view.unmount();
});

test("'Voltar ao Cardapio de antes' grava 'antigo'", async () => {
  preference.setCardapioExperience("novo");
  const view = await open();
  const back = [...view.element.querySelectorAll(".cdp-top button")].find(
    (button) => button.textContent === "cardapio.backToOld",
  );
  await click(back);
  assert.equal(preference.readCardapioExperience(), "antigo");
  await view.unmount();
});
