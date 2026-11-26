import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, deferred, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/**
 * AS ACOES DE PRODUTOS DO CARDAPIO NOVO montadas de verdade (jsdom, onda 2),
 * com um cliente HTTP falso que grava cada chamada:
 * - a chave troca na hora e manda `/availability` com `{ isAvailable }`;
 * - o preco manda SO `{ priceCents }` (Enter ou sair do campo);
 * - a recusa do servidor volta o estado e mostra o erro no proprio elemento;
 * - "Por de volta" manda `isActive` com a disponibilidade;
 * - Desfazer (botao e Ctrl Z) le o servidor antes e recusa se ele mudou;
 * - filtro de situacao, menu de categoria e modo Fotos.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key, options) => {
  if (!options || typeof options !== "object") return key;
  if (options.count !== undefined) return `${key}:${options.count}`;
  if (options.name !== undefined) return `${key}:${options.name}`;
  return key;
};

const station = { id: "st1", name: "Cozinha", isActive: true, type: "KITCHEN", sortOrder: 1 };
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

const server = { products: [], calls: [], next: null };
function reset() {
  server.products = [
    product({ id: "p1", name: "Calabresa", categoryId: "c1", category: pizzas, priceCents: 4990 }),
    product({ id: "p2", name: "Suco", categoryId: "c2", category: bebidas, isAvailable: false }),
    product({ id: "p3", name: "Bolo", categoryId: "c2", category: bebidas, isActive: false, isAvailable: false }),
  ];
  server.calls = [];
  server.next = null;
  server.listGate = null;
}

class ApiError extends Error {}

/** A proxima mutacao espera esta promessa (para ver o estado otimista) ou falha. */
async function mutation(id, change) {
  if (server.next) {
    const gate = server.next;
    server.next = null;
    await gate;
  }
  const current = server.products.find((item) => item.id === id);
  Object.assign(current, change, { updatedAt: "2026-11-19T10:05:00.000Z" });
  return { ...current };
}

const fakeApi = {
  products: async () => {
    // A releitura da lista pode ficar esperando (rede lenta): `server.listGate`.
    if (server.listGate) await server.listGate;
    return server.products.map((item) => ({ ...item }));
  },
  product: async (_token, id) => {
    server.calls.push(["get", id]);
    return { ...server.products.find((item) => item.id === id) };
  },
  categories: async () => [bebidas, pizzas],
  kitchenStations: async () => [station],
  modifierGroups: async () => [],
  updateProductAvailability: (token, id, isAvailable) => {
    server.calls.push(["availability", token, id, isAvailable]);
    return mutation(id, { isAvailable });
  },
  updateProduct: (token, id, body) => {
    server.calls.push(["patch", token, id, body]);
    const change = { ...body };
    if (body.isActive === false && body.isAvailable === undefined) change.isAvailable = false;
    return mutation(id, change);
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
  "../../lib/api": { api: fakeApi, ApiError },
  "./cardapio-preference": preference,
  "../../ui/formatters": formatting,
});

async function open({ canManage = true } = {}) {
  reset();
  window.history.replaceState(null, "", "/app/menu?tab=produtos");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const view = await mount(
    CardapioScreen,
    { token: "tk", canView: true, canManage, canViewInventory: false, canManageInventory: false, realtimeActive: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelectorAll(".cdp-row").length === 3, "a lista chegou");
  return view;
}

const row = (root, id) => root.querySelector(`[data-product="${id}"]`);
const switchOf = (root, id) => row(root, id).querySelector('[role="switch"]');
const undoButton = (root) =>
  [...root.querySelectorAll(".cdp-undo button")].find((button) => button.textContent.includes("cardapio.undo"));
const mutations = () => server.calls.filter(([kind]) => kind !== "get");

async function typePrice(root, id, text) {
  const field = row(root, id).querySelector("input.cdp-money");
  await act(async () => field.focus());
  await input(field, text);
  await act(async () => field.blur());
  await flush();
  return field;
}

test("a chave troca na hora, manda /availability com { isAvailable } e entra no Desfazer", async () => {
  const view = await open();
  assert.equal(undoButton(view.element).disabled, true, "nada para desfazer ainda");
  const gate = deferred();
  server.next = gate.promise;
  await click(switchOf(view.element, "p1"));
  assert.equal(switchOf(view.element, "p1").getAttribute("aria-checked"), "false", "otimista: trocou antes da resposta");
  assert.deepEqual(mutations(), [["availability", "tk", "p1", false]]);
  gate.resolve();
  await waitFor(() => undoButton(view.element).disabled === false, "o Desfazer acendeu");
  assert.equal(switchOf(view.element, "p1").getAttribute("aria-checked"), "false");
  assert.match(undoButton(view.element).title, /cardapio\.undoTitle/);
  await view.unmount();
});

test("recusa do servidor: a chave volta e o erro aparece na propria linha", async () => {
  const view = await open();
  server.next = Promise.reject(new Error("caiu"));
  server.next.catch(() => undefined);
  await click(switchOf(view.element, "p1"));
  await waitFor(() => row(view.element, "p1").querySelector('[role="alert"]'), "o erro apareceu");
  assert.equal(switchOf(view.element, "p1").getAttribute("aria-checked"), "true", "voltou ao que era");
  assert.equal(row(view.element, "p1").querySelector('[role="alert"]').textContent, "cardapio.errors.generic");
  assert.equal(undoButton(view.element).disabled, true, "recusa nao entra no historico");
  assert.equal(document.querySelectorAll(".ros-toast, [data-toast]").length, 0, "sem toast");
  await view.unmount();
});

test("o preco manda SO { priceCents } ao sair do campo e acende o selo de salvo", async () => {
  const view = await open();
  const field = await typePrice(view.element, "p1", "55,90");
  await waitFor(() => row(view.element, "p1").querySelector(".cdp-mw.is-ok"), "o selo de salvo");
  assert.deepEqual(mutations(), [["patch", "tk", "p1", { priceCents: 5590 }]]);
  assert.equal(field.value, "55,90");
  // Mesmo valor de novo: nenhuma chamada.
  await typePrice(view.element, "p1", "55,90");
  assert.equal(mutations().length, 1);
  await view.unmount();
});

test("Enter grava o preco; valor invalido nao chama o servidor e explica no campo", async () => {
  const view = await open();
  const field = row(view.element, "p1").querySelector("input.cdp-money");
  await act(async () => field.focus());
  await input(field, "abc");
  await act(async () => field.blur());
  await flush();
  assert.equal(mutations().length, 0);
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.match(row(view.element, "p1").querySelector('[role="alert"]').textContent, /cardapio\.price\./);
  await act(async () => field.focus());
  await input(field, "60");
  await act(async () => {
    field.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flush();
  await waitFor(() => mutations().length === 1, "Enter gravou");
  assert.deepEqual(mutations()[0], ["patch", "tk", "p1", { priceCents: 6000 }]);
  await view.unmount();
});

test("preco recusado: o valor volta e o erro fica embaixo do campo", async () => {
  const view = await open();
  server.next = Promise.reject(new Error("409"));
  server.next.catch(() => undefined);
  const field = await typePrice(view.element, "p1", "70");
  await waitFor(() => row(view.element, "p1").querySelector('[role="alert"]'), "o erro apareceu");
  assert.equal(field.value, "49,90");
  assert.equal(row(view.element, "p1").querySelector('[role="alert"]').textContent, "cardapio.errors.generic");
  await view.unmount();
});

test("Por de volta manda isActive com a disponibilidade", async () => {
  const view = await open();
  const back = [...row(view.element, "p3").querySelectorAll("button")].find(
    (button) => button.textContent === "cardapio.produtos.putBack",
  );
  await click(back);
  await waitFor(() => switchOf(view.element, "p3"), "voltou com a chave");
  assert.deepEqual(mutations(), [["patch", "tk", "p3", { isActive: true, isAvailable: true }]]);
  await view.unmount();
});

test("Desfazer le o servidor e manda a inversa; Ctrl Z faz o mesmo fora de campo", async () => {
  const view = await open();
  await click(switchOf(view.element, "p2"));
  await waitFor(() => undoButton(view.element).disabled === false, "o Desfazer acendeu");
  await click(undoButton(view.element));
  await waitFor(() => undoButton(view.element).disabled === true, "desfeito");
  assert.deepEqual(server.calls, [
    ["availability", "tk", "p2", true],
    ["get", "p2"],
    ["availability", "tk", "p2", false],
  ]);
  assert.equal(switchOf(view.element, "p2").getAttribute("aria-checked"), "false");
  await typePrice(view.element, "p1", "51");
  await waitFor(() => undoButton(view.element).disabled === false, "o preco entrou no historico");
  await act(async () => {
    document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await waitFor(() => mutations().length === 4, "Ctrl Z desfez");
  assert.deepEqual(mutations().at(-1), ["patch", "tk", "p1", { priceCents: 4990 }]);
  await view.unmount();
});

test("Desfazer recusa quando alguem mudou o produto no meio", async () => {
  const view = await open();
  await click(switchOf(view.element, "p1"));
  await waitFor(() => undoButton(view.element).disabled === false, "o Desfazer acendeu");
  // Outro aparelho ligou de novo.
  server.products.find((item) => item.id === "p1").isAvailable = true;
  await click(undoButton(view.element));
  await waitFor(() => view.element.querySelector(".cdp-undo [role='alert']"), "o aviso da recusa");
  assert.equal(view.element.querySelector(".cdp-undo [role='alert']").textContent, "cardapio.undoRefused:Calabresa");
  assert.deepEqual(mutations(), [["availability", "tk", "p1", false]], "nenhuma inversa por cima");
  await view.unmount();
});

test("enquanto o item grava, o campo de preco trava: a segunda edicao nunca some em silencio", async () => {
  const view = await open();
  const gate = deferred();
  server.next = gate.promise;
  const field = await typePrice(view.element, "p1", "50");
  assert.deepEqual(mutations(), [["patch", "tk", "p1", { priceCents: 5000 }]]);
  assert.equal(field.readOnly, true, "gravando: nao aceita outra edicao");
  assert.equal(field.disabled, false, "gravando: o campo nao some de baixo do foco");
  gate.resolve();
  await waitFor(() => !row(view.element, "p1").querySelector("input.cdp-money").readOnly, "voltou a aceitar");
  assert.equal(row(view.element, "p1").querySelector("input.cdp-money").value, "50,00");
  // A chave do mesmo produto gravando tambem trava o preco (o item esta ocupado).
  const second = deferred();
  server.next = second.promise;
  await click(switchOf(view.element, "p1"));
  assert.equal(row(view.element, "p1").querySelector("input.cdp-money").readOnly, true, "item ocupado: preco travado");
  second.resolve();
  await waitFor(() => !row(view.element, "p1").querySelector("input.cdp-money").readOnly, "liberou");
  await view.unmount();
});

test("a releitura depois de gravar nao congela a tela: sem faixa, sem inert, e o clique seguinte vale", async () => {
  const view = await open();
  // A lista demora a voltar (rede de producao): a releitura fica em voo.
  const slow = deferred();
  server.listGate = slow.promise;
  try {
    await click(switchOf(view.element, "p1"));
    await waitFor(() => mutations().length === 1, "a chave gravou");
    await flush();
    assert.equal(view.element.querySelector(".remote-data-state.is-stale"), null, "nenhuma faixa de atualizando empurra a lista");
    assert.equal(view.element.querySelector(".remote-data-content[inert]"), null, "a lista continua valendo o toque");
    // O toque seguinte, noutro produto, entra enquanto a releitura ainda voa.
    await click(switchOf(view.element, "p2"));
    await waitFor(() => mutations().length === 2, "a segunda chave tambem gravou");
    assert.deepEqual(mutations()[1], ["availability", "tk", "p2", true]);
  } finally {
    // Falhando ou nao, a releitura assenta e a tela desmonta (nada fica rodando atras).
    slow.resolve();
    await flush();
    await view.unmount();
  }
});

const keyOn = (field, key, extra = {}) =>
  act(async () => {
    field.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  });

test("preco zero nao entra pela linha: nada vai ao servidor e o campo explica a chave", async () => {
  const view = await open();
  const field = await typePrice(view.element, "p1", "0");
  assert.equal(mutations().length, 0, "zero por engano nao chega ao servidor");
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(row(view.element, "p1").querySelector('[role="alert"]').textContent, "cardapio.price.zero");
  // Esc desiste e o preco de antes volta.
  await act(async () => field.focus());
  await keyOn(field, "Escape");
  await flush();
  assert.equal(field.value, "49,90");
  assert.equal(row(view.element, "p1").querySelector('[role="alert"]'), null);
  await view.unmount();
});

test("ponto do teclado numerico vale como virgula: 55.9 grava 55,90 e 1.250 continua milhar", async () => {
  const view = await open();
  await typePrice(view.element, "p1", "55.9");
  await waitFor(() => mutations().length === 1, "gravou");
  assert.deepEqual(mutations()[0], ["patch", "tk", "p1", { priceCents: 5590 }]);
  await waitFor(() => !row(view.element, "p1").querySelector("input.cdp-money").readOnly, "liberou");
  await typePrice(view.element, "p1", "1.250");
  await waitFor(() => mutations().length === 2, "gravou o milhar");
  assert.deepEqual(mutations()[1], ["patch", "tk", "p1", { priceCents: 125000 }]);
  await view.unmount();
});

test("Enter com valor que nao se le fica no campo; com valor bom desce para o preco de baixo", async () => {
  const view = await open();
  // "De baixo" e o proximo campo de preco na ordem da tela, seja de qual categoria for.
  const [first, second] = view.element.querySelectorAll("input.cdp-money");
  assert.equal(first, row(view.element, "p1").querySelector("input.cdp-money"));
  await act(async () => first.focus());
  await input(first, "abc");
  await keyOn(first, "Enter");
  await flush();
  const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName;
  assert.equal(focused(), first.getAttribute("aria-label"), "valor ruim: a mao continua no campo");
  assert.equal(first.getAttribute("aria-invalid"), "true");
  assert.equal(mutations().length, 0);
  await input(first, "52");
  await keyOn(first, "Enter");
  await flush();
  assert.equal(focused(), second.getAttribute("aria-label"), "valor bom: Enter desce");
  await waitFor(() => mutations().length === 1, "o de cima gravou ao sair");
  assert.deepEqual(mutations()[0], ["patch", "tk", "p1", { priceCents: 5200 }]);
  // Seta para cima volta; Shift+Enter tambem.
  await keyOn(second, "ArrowUp");
  await flush();
  assert.equal(focused(), first.getAttribute("aria-label"), "seta para cima volta");
  await view.unmount();
});

test("o foco marca o preco inteiro: digitar ja troca o valor", async () => {
  const view = await open();
  const field = row(view.element, "p1").querySelector("input.cdp-money");
  await act(async () => field.focus());
  assert.equal(field.selectionStart, 0);
  assert.equal(field.selectionEnd, field.value.length);
  await view.unmount();
});

const pressUndo = () =>
  act(async () => {
    document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
  });

test("Ctrl Z nao desfaz por tras da pagina do produto nem de um dialogo aberto", async () => {
  const view = await open();
  await typePrice(view.element, "p1", "51");
  await waitFor(() => undoButton(view.element).disabled === false, "o preco entrou no historico");
  await click(row(view.element, "p1").querySelector(".cdp-go"));
  await waitFor(() => view.element.querySelector(".cdp-edpage"), "a pagina abriu");
  await pressUndo();
  await flush();
  assert.equal(mutations().length, 1, "com a pagina do produto aberta, Ctrl Z nao mexe no preco dela");
  assert.equal(server.calls.filter(([kind]) => kind === "get").length, 0, "nem leu o servidor para desfazer");
  await click(view.element.querySelector(".cdp-edbar-a > button"));
  await waitFor(() => !view.element.querySelector(".cdp-edpage"), "fechou");
  // Um dialogo modal qualquer aberto por cima da tela.
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  document.body.appendChild(dialog);
  await pressUndo();
  await flush();
  assert.equal(mutations().length, 1, "com dialogo aberto, Ctrl Z nao desfaz o que esta por tras");
  dialog.remove();
  await pressUndo();
  await waitFor(() => mutations().length === 2, "livre, Ctrl Z desfaz");
  assert.deepEqual(mutations().at(-1), ["patch", "tk", "p1", { priceCents: 4990 }]);
  await view.unmount();
});

test("quem so ve: sem chave, sem campo de preco, sem Desfazer", async () => {
  const view = await open({ canManage: false });
  assert.equal(view.element.querySelectorAll('[role="switch"]').length, 0);
  assert.equal(view.element.querySelectorAll("input.cdp-money").length, 0);
  assert.ok(undoButton(view.element) === undefined, "sem Desfazer");
  await view.unmount();
});

test("filtro Fora de venda, menu de categoria e modo Fotos", async () => {
  const view = await open();
  const seg = (label) =>
    [...view.element.querySelectorAll(".cdp-seg button")].find((button) => button.textContent.startsWith(label));
  assert.equal(seg("cardapio.produtos.statusOff").querySelector("b").textContent, "2");
  await click(seg("cardapio.produtos.statusOff"));
  assert.equal(seg("cardapio.produtos.statusOff").getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    [...view.element.querySelectorAll(".cdp-row")].map((item) => item.dataset.product),
    ["p3", "p2"],
  );
  await click(seg("cardapio.produtos.statusAll"));
  const catButton = view.element.querySelector(".cdp-catbtn");
  await click(catButton);
  const menu = document.querySelector('.cdp-pop[role="menu"]');
  assert.ok(menu, "o menu abriu");
  const pizzaItem = [...menu.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.includes("Pizzas"));
  await click(pizzaItem);
  assert.ok(document.querySelector(".cdp-pop") === null, "o menu fechou");
  assert.deepEqual(
    [...view.element.querySelectorAll(".cdp-row")].map((item) => item.dataset.product),
    ["p1"],
  );
  await click(seg("cardapio.produtos.viewPhotos"));
  assert.equal(view.element.querySelectorAll(".cdp-pcard").length, 1);
  assert.equal(view.element.querySelectorAll(".cdp-row").length, 0);
  await view.unmount();
});
