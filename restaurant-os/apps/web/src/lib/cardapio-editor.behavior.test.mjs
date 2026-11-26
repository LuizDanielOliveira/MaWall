import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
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

const opt = (id, priceCents) => ({ id, name: id, priceCents, isActive: true, priceMultiplierBps: 10000, sortOrder: 0 });
const borda = {
  id: "g-borda",
  name: "Borda",
  builderRole: "STANDARD",
  isRequired: false,
  minSelected: 0,
  maxSelected: 1,
  isActive: true,
  sortOrder: 1,
  modifiers: [opt("Catupiry", 800)],
};
const metades = {
  id: "g-metades",
  name: "Sabores",
  builderRole: "HALVES",
  pricingMode: "MAX_OF_SELECTED",
  isRequired: true,
  minSelected: 1,
  maxSelected: 2,
  isActive: true,
  sortOrder: 2,
  modifiers: [opt("Calabresa", 4990), opt("Mussarela", 4590)],
};

const server = { products: [], calls: [], groups: [], links: {} };
function reset({ priceCents = 4990, links = [{ modifierGroupId: "g-borda", sortOrder: 1 }] } = {}) {
  server.groups = [borda, metades];
  server.links = { p1: links };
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
      priceCents,
      costCents: 1500,
      preparationTimeMinutes: 20,
      isActive: true,
      isAvailable: true,
      sortOrder: 0,
      modifierGroups: priceCents === 0 ? links.map((link) => ({ ...link, modifierGroup: { id: link.modifierGroupId } })) : [],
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
  modifierGroups: async () => server.groups,
  productModifierGroups: async (_token, id) => {
    server.calls.push(["get-links", id]);
    return (server.links[id] ?? []).map((link) => ({ ...link }));
  },
  updateProductModifierGroups: async (_token, id, groups) => {
    server.calls.push(["put-groups", id, groups]);
    server.links[id] = groups;
    return groups;
  },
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

async function open(fixture) {
  reset(fixture);
  window.history.replaceState(null, "", "/app/menu?tab=produtos");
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
  assert.equal(writes().length, 1, "so o PATCH: os grupos nao mudaram");
  assert.equal(writes()[0][0], "patch");
  assert.deepEqual(writes()[0][2], expected);
  assert.deepEqual(writes()[0][2].tags, ["Novo"]);
  assert.deepEqual(writes()[0][2].galleryImageUrls, ["https://cdn.exemplo.com/cal2.jpg"]);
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
  assert.deepEqual(
    writes().map(([kind]) => kind),
    ["post", "put-groups"],
    "a copia leva os grupos ligados: POST e depois PUT",
  );
  assert.equal(writes()[0][1].sku, null);
  assert.equal(writes()[0][1].name, "cardapio.editor.copyName|Calabresa");
  assert.deepEqual(writes()[0][1].galleryImageUrls, ["https://cdn.exemplo.com/cal2.jpg"]);
  assert.deepEqual(writes()[1].slice(1), ["p9", [{ modifierGroupId: "g-borda", sortOrder: 1 }]]);
  await flush();
  await view.unmount();
});

const writes = () => server.calls.filter(([kind]) => kind !== "get-links");
const compSection = (root) => page(root).querySelector('section[id$="-comp"]');

test("complementos: ligar o grupo de metades libera o meio a meio; grava PUT e depois PATCH", async () => {
  const view = await open();
  await click(view.element.querySelector('[data-product="p1"] .cdp-go'));
  await waitFor(() => page(view.element), "a pagina abriu");
  await waitFor(() => server.calls.some(([kind]) => kind === "get-links"), "leu a lista ordenada");
  const halvesSwitch = () => compSection(view.element).querySelector('[role="switch"]');
  assert.equal(halvesSwitch().disabled, true, "sem grupo de metades, a chave nao liga");
  assert.ok(compSection(view.element).querySelector(".cdp-note"), "e diz o porque");
  const linkButton = [...compSection(view.element).querySelectorAll("button")].find((button) =>
    button.textContent.includes("cardapio.editor.comp.link"),
  );
  await click(linkButton);
  const box = [...compSection(view.element).querySelectorAll(".cdp-linkbox .cdp-ckl")].find((label) =>
    label.textContent.includes("Sabores"),
  );
  await click(box.querySelector("input"));
  await click(
    [...compSection(view.element).querySelectorAll("button")].find((button) =>
      button.textContent.includes("cardapio.editor.comp.linkPicked"),
    ),
  );
  assert.equal(halvesSwitch().disabled, false, "com metades pronto, liga");
  await click(halvesSwitch());
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "salvou e voltou");
  assert.deepEqual(
    writes().map(([kind]) => kind),
    ["put-groups", "patch"],
    "meio a meio ligado: grupos antes do produto",
  );
  assert.deepEqual(writes()[0][2], [
    { modifierGroupId: "g-borda", sortOrder: 1 },
    { modifierGroupId: "g-metades", sortOrder: 2 },
  ]);
  assert.equal(writes()[1][2].builderKind, "HALF_AND_HALF");
  await view.unmount();
});

/** O tempo de preparo do unico produto do catalogo de teste: e o de costume da loja. */
const TYPICAL_PREP = "20";

test("produto novo: tempo de preparo obrigatorio, depois so o POST (sem grupos)", async () => {
  const view = await open();
  const newButton = [...view.element.querySelectorAll(".cdp-head button")].find((button) =>
    button.textContent.includes("cardapio.produtos.new"),
  );
  await click(newButton);
  await waitFor(() => page(view.element), "a pagina abriu");
  await input(page(view.element).querySelector('input[data-field="name"]'), "Pastel");
  const price = page(view.element).querySelector('section[id$="-ess"] input.cdp-money');
  await act(async () => price.focus());
  await input(price, "12,50");
  await act(async () => price.blur());
  await flush();
  // O produto novo ja traz o tempo de preparo de costume da loja (o mais comum do catalogo).
  const prep = () => page(view.element).querySelector('input[data-field="prepTime"]');
  assert.equal(prep().value, TYPICAL_PREP, "o tempo de costume ja vem escrito");
  // Apagou o tempo: salvar nao vai ao servidor, a pagina explica e poe a mao no campo que falta.
  await input(prep(), "");
  await click(stateButton(view.element, "cardapio.editor.save"));
  assert.match(page(view.element).querySelector(".cdp-ederr").textContent, /cardapio\.editor\.errors\.prepTime/);
  assert.equal(writes().length, 0, "nada foi ao servidor");
  assert.equal(document.activeElement, prep(), "o foco cai no campo que falta");
  assert.equal(prep().getAttribute("aria-invalid"), "true", "e o campo fica marcado");
  await input(prep(), "15");
  await flush();
  assert.equal(prep().getAttribute("aria-invalid"), null, "mexeu: a marca sai");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "criou");
  assert.deepEqual(writes().map(([kind]) => kind), ["post"]);
  assert.equal(writes()[0][1].priceCents, 1250);
  assert.equal(writes()[0][1].preparationTimeMinutes, 15);
  assert.equal(writes()[0][1].kitchenStationId, "st1", "nasce na estacao padrao");
  await view.unmount();
});

test("Editar grupo leva a Complementos com aquele grupo ja aberto, sem gravar nada", async () => {
  const view = await open();
  await click(view.element.querySelector('[data-product="p1"] .cdp-go'));
  await waitFor(
    () => page(view.element)?.querySelector('[aria-label="cardapio.editor.comp.editGroupLabel|Borda"]'),
    "o grupo ligado apareceu na pagina",
  );
  await click(page(view.element).querySelector('[aria-label="cardapio.editor.comp.editGroupLabel|Borda"]'));
  await waitFor(() => view.element.querySelector('[data-group="g-borda"] .cdp-gb'), "o grupo abriu em Complementos");
  assert.equal(view.element.querySelector('.cdp-nav [aria-current="page"]').dataset.place, "complementos");
  assert.ok(page(view.element) === null, "a pagina do produto fechou");
  assert.ok(view.element.querySelector('[data-group="g-metades"] .cdp-gb') === null, "so o grupo pedido abre");
  assert.equal(writes().length, 0);
  await view.unmount();
});

test("preco 0 salva (como a tela antiga), com o aviso no proprio campo; produto novo e copia de pizza tambem", async () => {
  const view = await open();
  const newButton = [...view.element.querySelectorAll(".cdp-head button")].find((button) =>
    button.textContent.includes("cardapio.produtos.new"),
  );
  await click(newButton);
  await waitFor(() => page(view.element), "a pagina abriu");
  await input(page(view.element).querySelector('input[data-field="name"]'), "Pizza da casa");
  await input(page(view.element).querySelector('input[data-field="prepTime"]'), "20");
  const ess = () => page(view.element).querySelector('section[id$="-ess"]');
  assert.match(ess().querySelector(".cdp-note.is-warn").textContent, /cardapio\.editor\.ess\.priceZero/, "avisa que o cliente vera R$ 0,00");
  assert.equal(stateButton(view.element, "cardapio.editor.save").disabled, false, "preco 0 nao trava o Salvar");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "criou");
  assert.deepEqual(writes().map(([kind]) => kind), ["post"]);
  assert.equal(writes()[0][1].priceCents, 0);
  await view.unmount();
});

test("copia de pizza de preco 0: o 'a partir de' sai dos grupos do rascunho e Salvar cria", async () => {
  const view = await open({ priceCents: 0, links: [{ modifierGroupId: "g-metades", sortOrder: 1 }] });
  await click(view.element.querySelector('[data-product="p1"] .cdp-go'));
  await waitFor(() => page(view.element), "a pagina abriu");
  await waitFor(() => server.calls.some(([kind]) => kind === "get-links"), "leu os grupos");
  await waitFor(() => page(view.element).querySelector('section[id$="-ess"] .cdp-note:not(.is-warn)'), "o preco vem do sabor");
  await click(stateButton(view.element, "cardapio.editor.duplicate"));
  const ess = page(view.element).querySelector('section[id$="-ess"]');
  assert.match(ess.textContent, /cardapio\.editor\.ess\.priceFromFlavor/, "a copia continua com o 'a partir de'");
  assert.equal(stateButton(view.element, "cardapio.editor.save").disabled, false, "a copia salva");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "criou a copia");
  assert.deepEqual(writes().map(([kind]) => kind), ["post", "put-groups"]);
  assert.equal(writes()[0][1].priceCents, 0);
  await view.unmount();
});

async function typeMoney(root, section, text) {
  const field = page(root).querySelector(`section[id$="-${section}"] input.cdp-money`);
  await act(async () => field.focus());
  await input(field, text);
  await act(async () => field.blur());
  await flush();
}

test("preco ou custo com texto invalido: Salvar nao grava o valor velho e diz qual campo", async () => {
  const view = await open();
  await click(view.element.querySelector('[data-product="p1"] .cdp-go'));
  await waitFor(() => page(view.element), "a pagina abriu");
  await typeMoney(view.element, "ess", "29,9O");
  await input(page(view.element).querySelector("textarea"), "Outra descricao");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await flush();
  assert.equal(writes().length, 0, "nada foi ao servidor com o preco invalido");
  assert.match(page(view.element).querySelector(".cdp-ederr").textContent, /cardapio\.editor\.errors\.price/);
  await typeMoney(view.element, "ess", "29,90");
  await typeMoney(view.element, "prep", "12,345");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await flush();
  assert.equal(writes().length, 0, "nem com o custo invalido");
  assert.match(page(view.element).querySelector(".cdp-ederr").textContent, /cardapio\.editor\.errors\.cost/);
  await typeMoney(view.element, "prep", "12,34");
  await click(stateButton(view.element, "cardapio.editor.save"));
  await waitFor(() => !page(view.element), "salvou com os dois validos");
  assert.equal(writes()[0][2].priceCents, 2990);
  assert.equal(writes()[0][2].costCents, 1234);
  await view.unmount();
});
