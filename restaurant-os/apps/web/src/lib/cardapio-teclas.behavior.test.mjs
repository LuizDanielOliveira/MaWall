import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * A BUSCA UNIVERSAL DO CARDAPIO NOVO pelas teclas (jsdom, onda 9):
 * - Ctrl K abre a paleta e NAO chega ao atalho do shell (captura + parar a
 *   propagacao), com o foco no campo;
 * - setas escolhem, Enter roda (pausar o produto achado grava a
 *   disponibilidade), Esc fecha e devolve o foco a quem abriu;
 * - a secao guardada (`inert`) nao rouba o atalho: o shell recebe;
 * - escolher um produto abre a pagina dele; uma categoria filtra Produtos.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  for (const field of ["name", "place", "count", "query"]) if (options[field] !== undefined) return `${key}:${options[field]}`;
  return key;
};

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1 };
const bebidas = { id: "c1", name: "Bebidas", sortOrder: 1, isActive: true, brands: [] };
const doces = { id: "c2", name: "Doces", sortOrder: 2, isActive: true, brands: [] };

function product(overrides) {
  return {
    type: "SIMPLE",
    sku: null,
    description: "Bom",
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
    category: bebidas,
    modifierGroups: [],
    updatedAt: "2026-11-19T10:00:00.000Z",
    ...overrides,
  };
}

const server = { products: [], calls: [] };
function reset() {
  server.products = [
    product({ id: "p1", name: "Suco de laranja" }),
    product({ id: "p2", name: "Agua com gas" }),
    product({ id: "p3", name: "Pudim", categoryId: "c2", category: doces }),
  ];
  server.calls = [];
}

const fakeApi = {
  products: async () => server.products.map((item) => ({ ...item })),
  product: async (_token, id) => ({ ...server.products.find((item) => item.id === id) }),
  categories: async () => [bebidas, doces],
  kitchenStations: async () => [station],
  modifierGroups: async () => [],
  productModifierGroups: async () => [],
  updateProductAvailability: async (_token, id, isAvailable) => {
    server.calls.push(["availability", id, isAvailable]);
    const current = server.products.find((item) => item.id === id);
    Object.assign(current, { isAvailable, updatedAt: "2026-11-19T10:05:00.000Z" });
    return { ...current };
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

async function open(search = "?tab=produtos") {
  reset();
  window.history.replaceState(null, "", `/app/menu${search}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage: true, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelectorAll(".cdp-row").length === 3, "a lista chegou");
  return view;
}

/** O ouvinte do shell: bolha na janela, como o do AppShell. */
function shellSpy() {
  const seen = [];
  const listener = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") seen.push(event.key);
  };
  window.addEventListener("keydown", listener);
  return { seen, stop: () => window.removeEventListener("keydown", listener) };
}

async function press(target, key, init = {}) {
  await act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
  await flush();
}

const palette = () => document.body.querySelector(".cdp-kp");
const field = () => palette()?.querySelector('input[role="combobox"]') ?? null;
const options = () => [...(palette()?.querySelectorAll('[role="option"]') ?? [])];
const kbtn = (root) => root.querySelector(".cdp-kbtn");

test("o botao mostra a dica da tecla; Ctrl K abre a paleta, com o foco no campo, e o shell nao recebe", async () => {
  const view = await open();
  const spy = shellSpy();
  try {
    assert.match(kbtn(view.element).textContent, /cardapio\.busca\.button/);
    assert.ok(kbtn(view.element).querySelector("kbd"), "a dica da tecla");
    await press(document.body, "k", { ctrlKey: true });
    await waitFor(() => field(), "a paleta abriu");
    assert.ok(document.activeElement === field(), "o foco foi para o campo");
    assert.equal(palette().closest("[data-ui-version]").getAttribute("data-ui-version"), "2", "escopo dos tokens");
    assert.deepEqual(spy.seen, [], "o atalho nao chegou ao shell");
    // Sem busca: as acoes (novo produto, ir para cada lugar).
    assert.ok(options().length >= 7);
  } finally {
    spy.stop();
  }
  await view.unmount();
});

test("setas e Enter: pausar o produto achado grava a disponibilidade e fecha", async () => {
  const view = await open();
  await press(document.body, "k", { ctrlKey: true });
  await waitFor(() => field(), "a paleta abriu");
  await input(field(), "agua");
  await waitFor(() => options().length > 0, "achou");
  assert.equal(options()[0].getAttribute("aria-selected"), "true", "o primeiro ja vem escolhido");
  assert.match(options()[0].textContent, /cardapio\.busca\.pause:Agua com gas/);
  await press(field(), "ArrowDown");
  assert.equal(options()[1].getAttribute("aria-selected"), "true");
  assert.equal(field().getAttribute("aria-activedescendant"), options()[1].id);
  await press(field(), "ArrowUp");
  await press(field(), "Enter");
  await waitFor(() => server.calls.length === 1, "gravou");
  assert.deepEqual(server.calls[0], ["availability", "p2", false]);
  assert.ok(palette() === null, "a paleta fechou");
  await view.unmount();
});

test("Esc fecha e devolve o foco ao botao que abriu", async () => {
  const view = await open();
  const button = kbtn(view.element);
  button.focus();
  await click(button);
  await waitFor(() => field(), "a paleta abriu");
  await press(field(), "Escape");
  await waitFor(() => palette() === null, "fechou");
  await waitFor(() => document.activeElement === button, "o foco voltou ao botao");
  await view.unmount();
});

test("secao guardada (inert): o atalho segue para o shell e a paleta nao abre", async () => {
  const view = await open();
  const spy = shellSpy();
  try {
    view.element.parentElement.setAttribute("inert", "");
    await press(document.body, "k", { ctrlKey: true });
    await flush();
    assert.ok(palette() === null, "a paleta nao abriu");
    assert.deepEqual(spy.seen, ["k"], "o shell recebeu o atalho");
  } finally {
    view.element.parentElement.removeAttribute("inert");
    spy.stop();
  }
  await view.unmount();
});

test("escolher um produto abre a pagina dele; uma categoria filtra Produtos", async () => {
  const view = await open();
  await press(document.body, "k", { ctrlKey: true });
  await waitFor(() => field(), "a paleta abriu");
  await input(field(), "doces");
  await waitFor(() => options().some((item) => item.textContent.includes("Doces")), "achou a categoria");
  await click(options().find((item) => item.textContent.includes("Doces")));
  await waitFor(() => view.element.querySelectorAll(".cdp-row").length === 1, "so os doces");
  assert.ok(view.element.querySelector('[data-product="p3"]'));
  await press(document.body, "k", { ctrlKey: true });
  await waitFor(() => field(), "a paleta abriu de novo");
  await input(field(), "suco");
  const suco = () => options().find((item) => item.textContent === "Suco de laranja" || item.querySelector("b")?.textContent === "Suco de laranja");
  await waitFor(() => suco(), "achou o produto");
  await click(suco());
  await waitFor(() => view.element.querySelector(".cdp-edpage"), "a pagina do produto abriu");
  assert.match(view.element.querySelector(".cdp-edpage h2").textContent, /Suco de laranja/);
  await view.unmount();
});
