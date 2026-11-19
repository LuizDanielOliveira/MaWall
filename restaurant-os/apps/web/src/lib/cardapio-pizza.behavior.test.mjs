import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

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
      // Tres sabores em comum: a regra da familia pede no minimo 3 (e metade do menor grupo).
      modifiers: [
        option("o1", "g-grande", "Calabresa", 6000),
        option("o2", "g-grande", "Margherita", 6500),
        option("o3", "g-grande", "Mussarela", 5800),
      ],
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
      modifiers: [
        option("p1", "g-pequena", "Calabresa", 4000),
        option("p2", "g-pequena", "Margherita", 4500),
        option("p3", "g-pequena", "Mussarela", 3800),
      ],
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
  productModifierGroups: async (_token, id) =>
    (server.products.find((item) => item.id === id)?.modifierGroups ?? []).map((link) => ({ ...link })),
  updateProduct: async (_token, id, body) => {
    server.calls.push(["product", id, body]);
    const found = server.products.find((item) => item.id === id);
    Object.assign(found, body);
    return { ...found };
  },
};

// Criar grupo e criar opcao (sabor) passam pelo cliente do pedaco novo (`apiFetch`).
async function apiFetch(path, options = {}) {
  server.calls.push([options.method ?? "GET", path, options.body]);
  if (path === "/modifier-groups" && options.method === "POST") {
    const created = { id: `g-new-${server.groups.length + 1}`, sortOrder: server.groups.length + 1, modifiers: [], ...options.body };
    server.groups.push(created);
    return { ...created };
  }
  const match = /^\/modifier-groups\/([^/]+)\/modifiers$/.exec(path);
  if (match && options.method === "POST") {
    const group = server.groups.find((item) => item.id === match[1]);
    const created = option(`opt-new-${group.modifiers.length + 1}`, group.id, options.body.name, options.body.priceCents, options.body);
    group.modifiers.push(created);
    return { ...created };
  }
  throw new Error(`rota inesperada ${path}`);
}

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

test("Pizza: Desfazer o 'meio a meio desligado' sem o grupo de metades pronto recusa e nao religa", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector('[data-pizza="pz-g"]'), "a lista chegou");
  const grande = () => view.element.querySelector('[data-pizza="pz-g"] [role="switch"]');
  await click(grande());
  await waitFor(() => server.calls.length === 1 && !grande().disabled, "ligou");
  await click(grande());
  await waitFor(() => server.calls.length === 2, "desligou");
  assert.deepEqual(server.calls[1], ["product", "pz-g", { builderKind: "NONE" }]);
  // Depois, alguem tira o papel de metades do grupo (Complementos).
  Object.assign(server.groups[0], { builderRole: "STANDARD", pricingMode: "ADDITIVE" });
  await waitFor(() => undoButton(view.element).disabled === false, "o desligar esta no Desfazer");
  await click(undoButton(view.element));
  await waitFor(() => view.element.querySelector(".cdp-undo .cdp-err"), "recusou com a frase");
  assert.match(view.element.querySelector(".cdp-undo .cdp-err").textContent, /cardapio\.undoHalves/);
  assert.equal(server.calls.length, 2, "nenhum PATCH religou o meio a meio");
  assert.match(view.element.querySelector('[data-pizza="pz-g"]').textContent, /cardapio\.undoHalves/, "a frase aparece no proprio item");
  await view.unmount();
});

test("Complementos: troca de papel recusada pelo servidor volta TODOS os campos que a troca mudou", async () => {
  const view = await open("?tab=complementos");
  await waitFor(() => view.element.querySelector('[data-group="g-pequena"]'), "os grupos chegaram");
  const card = () => view.element.querySelector('[data-group="g-pequena"]');
  await click(card().querySelector("button[aria-expanded]"));
  await waitFor(() => card().querySelector(".cdp-gb"), "o grupo abriu");
  const roleButton = [...card().querySelectorAll("button")].find((button) => button.textContent === "cardapio.editor.comp.role.HALVES");
  await click(roleButton);
  await waitFor(() => card().querySelector(".cdp-gb .cdp-err"), "o erro da recusa");
  assert.deepEqual(server.calls.at(-1).slice(0, 2), ["PATCH", "/modifier-groups/g-pequena"], "tentou gravar o papel");
  const maxField = card().querySelector('input[aria-label="cardapio.complementos.max"]');
  assert.ok(maxField, "voltou ao papel padrao (campos de minimo e maximo de novo)");
  assert.equal(maxField.value, "1", "o maximo voltou ao do servidor, nao ficou o 2 da troca");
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

const byText = (root, text) => [...root.querySelectorAll("button")].find((item) => item.textContent.includes(text));
const field = (root, label) => root.querySelector(`input[aria-label="${label}"]`);

test("Complementos: criar grupo manda POST e abre o grupo novo; criar opcao manda POST no grupo", async () => {
  const view = await open("?tab=complementos");
  await waitFor(() => view.element.querySelector('[data-group="g-grande"]'), "os grupos chegaram");
  await click(byText(view.element, "cardapio.complementos.new"));
  await input(field(view.element, "cardapio.complementos.newLabel"), "Bordas");
  await click(byText(view.element, "cardapio.complementos.create"));
  await waitFor(() => view.element.querySelector('[data-group="g-new-3"] .cdp-gb'), "o grupo novo abriu");
  assert.deepEqual(server.calls[0], [
    "POST",
    "/modifier-groups",
    {
      name: "Bordas",
      minSelected: 0,
      maxSelected: 1,
      isRequired: false,
      isActive: true,
      builderRole: "STANDARD",
      pricingMode: "ADDITIVE",
    },
  ]);
  const group = () => view.element.querySelector('[data-group="g-new-3"]');
  await input(field(group(), "cardapio.complementos.optionNew"), "Catupiry");
  await input(field(group(), "cardapio.complementos.optionPrice"), "8,00");
  await click(byText(group(), "cardapio.complementos.addOption"));
  await waitFor(() => server.calls.length === 2, "a opcao foi gravada");
  assert.deepEqual(server.calls[1], [
    "POST",
    "/modifier-groups/g-new-3/modifiers",
    { name: "Catupiry", priceCents: 800, isActive: true, sortOrder: 1 },
  ]);
  await waitFor(() => group().querySelector('[data-option="opt-new-1"]'), "a opcao apareceu no grupo");
  await view.unmount();
});

test("Pizza: novo sabor manda POST no grupo do tamanho escolhido", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector('[data-flavor="calabresa"]'), "a tabela chegou");
  await click(byText(view.element, "cardapio.pizza.newFlavor"));
  await input(field(view.element, "cardapio.pizza.newLabel"), "Portuguesa");
  await input(field(view.element, "cardapio.pizza.newPrice"), "70,00");
  await click(byText(view.element, "cardapio.pizza.addFlavor"));
  await waitFor(() => server.calls.length === 1, "gravou");
  assert.deepEqual(server.calls[0], [
    "POST",
    "/modifier-groups/g-grande/modifiers",
    { name: "Portuguesa", priceCents: 7000, isActive: true, sortOrder: 1 },
  ]);
  await waitFor(() => view.element.querySelector('[data-flavor="portuguesa"]'), "o sabor novo entrou na tabela");
  await view.unmount();
});

test("Pizza: reajustar a coluna manda um PATCH de preco por sabor daquele tamanho", async () => {
  const view = await open("?tab=pizza");
  await waitFor(() => view.element.querySelector('[data-flavor="calabresa"]'), "a tabela chegou");
  await click(byText(view.element, "cardapio.pizza.reajuste"));
  await waitFor(() => document.body.querySelectorAll(".cdp-dlg tbody tr").length === 3, "o dialogo abriu com os 3 sabores");
  await click(document.body.querySelector(".cdp-dlg footer .cdp-btn.is-pri"));
  await waitFor(() => server.calls.length === 3, "os tres PATCH");
  assert.deepEqual(
    server.calls.map(([kind, id, body]) => [kind, id, body]).sort((a, b) => a[1].localeCompare(b[1])),
    [
      ["modifier", "o1", { priceCents: 6600 }],
      ["modifier", "o2", { priceCents: 7150 }],
      ["modifier", "o3", { priceCents: 6380 }],
    ],
  );
  await waitFor(() => !document.body.querySelector(".cdp-dlg"), "o dialogo fechou");
  await view.unmount();
});
