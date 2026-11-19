import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * COMPLEMENTOS E PIZZA DO CARDAPIO NOVO montados de verdade (jsdom, onda 8),
 * com um cliente HTTP falso:
 * - Pizza: a tabela junta Grande e Pequena por nome; pausar o sabor manda um
 *   PATCH `isActive` por tamanho e entra no historico como uma mudanca so;
 *   a conta dos dois sabores cobra o mais caro; a chave do meio a meio so
 *   liga com o grupo de metades pronto;
 * - Complementos: o grupo abre no lugar; pausar uma opcao grava `isActive`;
 *   vindo de Pizza com um grupo, ele ja abre.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  if (options.count !== undefined) return `${key}:${options.count}`;
  if (options.name !== undefined) return `${key}:${options.name}`;
  return key;
};

const server = { groups: [], products: [], calls: [] };

function option(id, groupId, name, priceCents, extra = {}) {
  return { id, modifierGroupId: groupId, name, priceCents, isActive: true, sortOrder: 0, description: null, ...extra };
}

function reset() {
  const cat = { id: "c1", name: "Pizzas Tradicionais", sortOrder: 1, isActive: true, brands: [] };
  server.groups = [
    {
      id: "g-grande",
      name: "Sabores (grande)",
      builderRole: "HALVES",
      pricingMode: "MAX_OF_SELECTED",
      minSelected: 1,
      maxSelected: 2,
      isRequired: true,
      isActive: true,
      sortOrder: 1,
      modifiers: [option("o1", "g-grande", "Calabresa", 6000), option("o2", "g-grande", "Margherita", 6500)],
    },
    {
      id: "g-pequena",
      name: "Sabores (pequena)",
      builderRole: "STANDARD",
      pricingMode: "ADDITIVE",
      minSelected: 1,
      maxSelected: 1,
      isRequired: true,
      isActive: true,
      sortOrder: 2,
      modifiers: [option("p1", "g-pequena", "Calabresa", 4000), option("p2", "g-pequena", "Margherita", 4500)],
    },
  ];
  const base = {
    type: "SIMPLE",
    description: "Boa",
    imageUrl: "/x.jpg",
    priceCents: 0,
    isActive: true,
    isAvailable: true,
    categoryId: "c1",
    category: cat,
    kitchenStationId: null,
    updatedAt: "2026-11-19T10:00:00.000Z",
  };
  server.products = [
    { ...base, id: "pz-g", name: "Pizza Grande", sortOrder: 1, builderKind: "NONE", modifierGroups: [{ modifierGroupId: "g-grande", modifierGroup: { id: "g-grande" }, sortOrder: 1 }] },
    { ...base, id: "pz-p", name: "Pizza Pequena", sortOrder: 2, builderKind: "NONE", modifierGroups: [{ modifierGroupId: "g-pequena", modifierGroup: { id: "g-pequena" }, sortOrder: 1 }] },
  ];
  server.calls = [];
}

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  product: async (_token, id) => ({ ...server.products.find((item) => item.id === id) }),
  categories: async () => [server.products[0].category],
  kitchenStations: async () => [],
  modifierGroups: async () => server.groups.map((group) => ({ ...group, modifiers: group.modifiers.map((item) => ({ ...item })) })),
  updateModifier: async (_token, groupId, id, body) => {
    server.calls.push(["modifier", id, body]);
    const found = server.groups.find((group) => group.id === groupId).modifiers.find((item) => item.id === id);
    Object.assign(found, body);
    return { ...found };
  },
  updateProduct: async (_token, id, body) => {
    server.calls.push(["product", id, body]);
    const found = server.products.find((item) => item.id === id);
    Object.assign(found, body);
    return { ...found };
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
  "../../lib/api": { api: fakeApi, apiFetch: async () => ({}) },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open(search) {
  reset();
  window.history.replaceState(null, "", `/app/menu${search}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage: true, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
}

const undoButton = (root) =>
  [...root.querySelectorAll(".cdp-undo button")].find((button) => button.textContent.includes("cardapio.undo"));

test("Pizza: Grande e Pequena na mesma linha; pausar o sabor manda um PATCH por tamanho", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector('[data-flavor="calabresa"]'), "a tabela chegou");
  const row = () => view.element.querySelector('[data-flavor="calabresa"]');
  assert.equal(row().querySelectorAll("input.cdp-money").length, 2, "um preco por tamanho");
  await click(row().querySelector('[role="switch"]'));
  await waitFor(() => server.calls.length === 2, "os dois PATCH");
  assert.deepEqual(
    server.calls.map(([, id, body]) => [id, body]).sort((a, b) => a[0].localeCompare(b[0])),
    [
      ["o1", { isActive: false }],
      ["p1", { isActive: false }],
    ],
  );
  await waitFor(() => row().classList.contains("is-off"), "a linha ficou pausada");
  await waitFor(() => undoButton(view.element).disabled === false, "uma mudanca no historico");
  await view.unmount();
});

test("Pizza: a conta dos dois sabores cobra o mais caro, na coluna de metades", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector(".cdp-calc"), "a conta chegou");
  const calc = view.element.querySelector(".cdp-calc");
  assert.ok(calc.querySelector("s"), "o mais barato aparece riscado");
  assert.match(calc.querySelector("b").textContent, /65,00/);
  await view.unmount();
});

test("Pizza: meio a meio liga com o grupo pronto e fica travado sem ele", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector('[data-pizza="pz-g"]'), "a lista chegou");
  const grande = view.element.querySelector('[data-pizza="pz-g"] [role="switch"]');
  const pequena = view.element.querySelector('[data-pizza="pz-p"] [role="switch"]');
  assert.equal(pequena.disabled, true, "sem grupo de metades nao liga");
  assert.equal(grande.disabled, false);
  await click(grande);
  await waitFor(() => server.calls.length === 1, "gravou");
  assert.deepEqual(server.calls[0], ["product", "pz-g", { builderKind: "HALF_AND_HALF" }]);
  await view.unmount();
});

test("Complementos: vindo de Pizza o grupo ja abre; pausar a opcao grava isActive", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector('[data-pizza="pz-p"]'), "a lista chegou");
  const go = [...view.element.querySelectorAll('[data-pizza="pz-p"] button')].find(
    (button) => button.textContent === "cardapio.pizza.openComplementos",
  );
  await click(go);
  await waitFor(() => view.element.querySelector('[data-group="g-pequena"] .cdp-gb'), "o grupo abriu");
  const optionRow = view.element.querySelector('[data-option="p2"]');
  await act(async () => optionRow.querySelector('[role="switch"]').click());
  await flush();
  await waitFor(() => server.calls.length === 1, "gravou");
  assert.deepEqual(server.calls[0], ["modifier", "p2", { isActive: false }]);
  await view.unmount();
});
