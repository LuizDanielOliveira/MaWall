import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A PAGINA DO PRODUTO NO CARDAPIO NOVO (onda 4), montada de verdade (jsdom):
 * - abre pelo nome e pela seta da linha; a lista fica montada por baixo;
 * - Salvar manda PATCH com o corpo de `buildProductInput` (o mesmo do
 *   formulario de antes, provado no teste de paridade);
 * - sair com mudanca pergunta na propria barra; Desfazer volta ao salvo;
 * - Duplicar abre a copia sem identidade e Salvar CRIA (POST, sem SKU);
 * - o celular do cliente acompanha o rascunho.
 */
registerTsxHooks();
const { buildProductInput, draftOf } = await import("../features/cardapio/model/product-payload.ts");

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  const values = Object.entries(options)
    .filter(([name]) => name !== "defaultValue")
    .map(([, value]) => value);
  return values.length ? `${key}|${values.join("|")}` : key;
};

const station = { id: "st1", name: "Cozinha", isActive: true, isDefault: true, type: "KITCHEN", sortOrder: 1 };
const pizzas = { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [] };

const server = { products: [], calls: [] };
function reset() {
  server.products = [
    {
      id: "p1",
      tenantId: "t1",
      branchId: "b1",
      name: "Calabresa",
      categoryId: "c1",
      category: pizzas,
      kitchenStationId: "st1",
      kitchenStation: station,
      type: "SIMPLE",
      sku: "CAL-1",
      description: "Boa",
      imageUrl: "https://cdn.exemplo.com/cal.jpg",
      galleryImageUrls: ["https://cdn.exemplo.com/cal2.jpg"],
      videoUrl: null,
      tags: ["Novo"],
      builderKind: "NONE",
      priceCents: 4990,
      costCents: 1500,
      preparationTimeMinutes: 20,
      isActive: true,
      isAvailable: true,
      sortOrder: 0,
      modifierGroups: [],
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-19T10:00:00.000Z",
    },
  ];
  server.calls = [];
}

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  product: async (_token, id) => ({ ...server.products.find((item) => item.id === id) }),
  categories: async () => [pizzas],
  kitchenStations: async () => [station],
  modifierGroups: async () => [],
  updateProduct: async (_token, id, body) => {
    server.calls.push(["patch", id, body]);
    const current = server.products.find((item) => item.id === id);
    Object.assign(current, body);
    return { ...current };
  },
  createProduct: async (_token, body) => {
    server.calls.push(["post", body]);
    const created = { ...server.products[0], ...body, id: "p9" };
    server.products.push(created);
    return { ...created };
  },
  apiFetch: async () => {
    throw new Error("rota inesperada");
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
  "../../lib/api": { api: fakeApi, apiFetch: fakeApi.apiFetch, ApiError: Error },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open() {
  reset();
  window.history.replaceState(null, "", "/app/menu");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage: true, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelectorAll(".cdp-row").length === 1, "a lista chegou");
  return view;
}

const page = (root) => root.querySelector(".cdp-edpage");
const stateButton = (root, label) =>
  [...page(root).querySelectorAll(".cdp-edstate button")].find((button) => button.textContent.includes(label));

test("abre pela seta, salva com o corpo de buildProductInput e volta para a lista", async () => {
  const view = await open();
  await click(view.element.querySelector('[data-product="p1"] .cdp-go'));
  await waitFor(() => page(view.element), "a pagina abriu");
  assert.equal(view.element.querySelector(".cdp-place").hidden, true, "a lista ficou montada por baixo");
  assert.match(page(view.element).querySelector("h2").textContent, /Calabresa/);
  assert.equal(stateButton(view.element, "cardapio.editor.save").disabled, true, "nada mudou: Salvar apagado");
  const description = page(view.element).querySelector("textarea");
  await input(description, "Molho, calabresa e cebola");
  assert.match(page(view.element).querySelector(".cdp-phone").textContent, /Molho, calabresa e cebola/, "o celular acompanha");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "voltou para a lista");
  const expected = buildProductInput({ ...draftOf(server.products[0]), description: "Molho, calabresa e cebola" }, {
    ...server.products[0],
  });
  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0][0], "patch");
  assert.deepEqual(server.calls[0][2], expected);
  assert.deepEqual(server.calls[0][2].tags, ["Novo"]);
  assert.deepEqual(server.calls[0][2].galleryImageUrls, ["https://cdn.exemplo.com/cal2.jpg"]);
  await view.unmount();
});

test("sair com mudanca pergunta na barra; Desfazer volta; Duplicar cria sem SKU", async () => {
  const view = await open();
  await click(view.element.querySelector('[data-product="p1"] .cdp-nm-b'));
  await waitFor(() => page(view.element), "a pagina abriu");
  await input(page(view.element).querySelector('input[data-field="name"]'), "Calabresa especial");
  assert.ok(page(view.element).querySelector(".cdp-state-warn"), "alteracoes nao salvas");
  await click(page(view.element).querySelector(".cdp-edbar-a > button"));
  assert.ok(stateButton(view.element, "cardapio.editor.keep"), "perguntou na propria barra");
  await click(stateButton(view.element, "cardapio.editor.keep"));
  await click(stateButton(view.element, "cardapio.editor.reset"));
  assert.equal(page(view.element).querySelector('input[data-field="name"]').value, "Calabresa");
  await click(stateButton(view.element, "cardapio.editor.duplicate"));
  assert.equal(page(view.element).querySelector('input[data-field="name"]').value, "cardapio.editor.copyName|Calabresa");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "salvou a copia");
  assert.equal(server.calls[0][0], "post");
  assert.equal(server.calls[0][1].sku, null);
  assert.equal(server.calls[0][1].name, "cardapio.editor.copyName|Calabresa");
  assert.deepEqual(server.calls[0][1].galleryImageUrls, ["https://cdn.exemplo.com/cal2.jpg"]);
  await flush();
  await view.unmount();
});
