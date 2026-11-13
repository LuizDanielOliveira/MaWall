import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A COMANDA EM TELA BAIXA MOSTRA TRES ITENS (PR 3.4, decisao A4, 13/11/2026).
 *
 * Ate 819 px de altura, com 1280 px ou mais de largura, o papel
 * mostra 3 itens e ANUNCIA o resto ("+N itens"), o mesmo mecanismo dos 4 de
 * sempre, quando o resto e de 2 itens ou mais (com 4 itens, os 4). Com 820
 * px ou mais (ou abaixo de 1280 de largura) continuam 4. A
 * janela que muda de tamanho muda a conta sem recarregar o pedido.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts": "export const api = {}; export class ApiError extends Error {}",
    "/components/remote-data/use-online-status.ts": "export function useOnlineStatus() { return true; }",
  },
});
const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { OrderDetailPanel } = await import("../components/orders/OrderDetailPanel.tsx");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const i18n = await initPtBrI18n();

const BAIXA = "(min-width: 1280px) and (max-height: 819px)";

test("tela baixa: 3 itens e o resto anunciado; tela alta: 4", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://mawall.test/app/orders", pretendToBeVisual: true });
  let baixa = true;
  const ouvintes = new Set();
  const consultas = [];
  dom.window.matchMedia = (query) => {
    consultas.push(query);
    return {
      get matches() { return query === BAIXA ? baixa : false; },
      addEventListener(_tipo, fn) { if (query === BAIXA) ouvintes.add(fn); },
      removeEventListener(_tipo, fn) { ouvintes.delete(fn); },
    };
  };
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear(); dom.window.close();
    for (const [key, value] of originals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  const item = (orderId) => (id) => ({
    id: orderId + id, orderId, productId: id, product: { name: "Produto " + id }, quantity: 1,
    unitPriceCents: 1000, status: "SENT", notes: null, modifiers: [],
  });
  const render = (id, ids) => React.act(async () => root.render(
    React.createElement(QueryClientProvider, { client }, React.createElement(OrderDetailPanel, {
      token: "t", order: { id, code: id, origin: "INTERNAL", channel: "COUNTER", status: "SENT",
        createdAt: new Date().toISOString(), totalCents: 5000, items: ids.map(item(id)), kitchenTickets: [] },
      loading: false, canCancel: false, cancelling: false, canReview: false,
      canSignalReady: false, canConfirmDelivery: false, canDispatch: false,
      remoteAuthorityKnown: true, reviewing: false,
      onAccept: async () => true, onReject: async () => true, onCancel: async () => true,
      onCancelChannel: async () => true, onOpenTable() {}, onGoToKitchen() {},
      onGoToBar() {}, onGoToBilling() {}, onClose() {},
    })),
  ));
  await render("A", ["a", "b", "c", "d", "e"]);
  const d = dom.window.document;
  const itens = () => d.querySelectorAll(".order-paper .order-detail-item").length;
  const botao = () => d.querySelector(".order-items-toggle")?.textContent ?? null;
  assert.ok(consultas.includes(BAIXA), "o painel nao pergunta pela tela baixa");
  assert.equal(itens(), 3);
  assert.equal(botao(), i18n.t("orders.detail.moreItems", { count: 2 }));

  // A janela cresce (820 px de altura): volta a regra de sempre, sem recarregar.
  baixa = false;
  await React.act(async () => { for (const fn of ouvintes) fn(); });
  assert.equal(itens(), 4);
  assert.equal(botao(), i18n.t("orders.detail.moreItems", { count: 1 }));

  // Aberta, a lista mostra tudo nas duas alturas.
  await React.act(async () => d.querySelector(".order-items-toggle").click());
  assert.equal(itens(), 5);
  baixa = true;
  await React.act(async () => { for (const fn of ouvintes) fn(); });
  assert.equal(itens(), 5);

  // Com 4 itens na tela baixa: "+1 item" mediria o mesmo que a linha que ele
  // esconde. Mostra os 4, sem botao.
  await render("B", ["a", "b", "c", "d"]);
  assert.equal(itens(), 4);
  assert.equal(botao(), null);
});
