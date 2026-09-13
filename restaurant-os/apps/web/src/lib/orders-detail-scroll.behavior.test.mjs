import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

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
await initPtBrI18n();

test("janela baixa revela nova selecao uma vez, sem rolar em atualizacoes do mesmo pedido", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://mawall.test/app/orders", pretendToBeVisual: true });
  let shortViewport = true;
  const revealed = [];
  dom.window.matchMedia = (query) => ({
    matches: query.includes("max-height: 700px") ? shortViewport : true,
    addEventListener() {}, removeEventListener() {},
  });
  dom.window.HTMLElement.prototype.scrollIntoView = function (options) {
    revealed.push({ code: this.querySelector(".order-detail-code")?.textContent, options });
  };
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
  const render = async (id, status = "SENT") => {
    await React.act(async () => root.render(
    React.createElement(QueryClientProvider, { client }, React.createElement(OrderDetailPanel, {
      token: "t", order: { id, code: id, origin: "INTERNAL", channel: "COUNTER", status,
        createdAt: new Date().toISOString(), totalCents: 1000, items: [], kitchenTickets: [] },
      loading: false, canCancel: false, cancelling: false, canReview: false,
      canSignalReady: false, canConfirmDelivery: false, canDispatch: false,
      remoteAuthorityKnown: true, reviewing: false,
      onAccept: async () => true, onReject: async () => true, onCancel: async () => true,
      onCancelChannel: async () => true, onOpenTable() {}, onGoToKitchen() {},
      onGoToBar() {}, onGoToBilling() {}, onClose() {},
    })),
    ));
    await React.act(async () => new Promise((done) => setTimeout(done, 25)));
  };
  await render("A");
  assert.deepEqual(revealed, [{ code: "#A", options: { block: "nearest", behavior: "instant" } }]);
  await render("A", "READY");
  assert.equal(revealed.length, 1, "poll/realtime do mesmo pedido moveu a leitura");
  await render("B");
  assert.equal(revealed.length, 2);
  assert.equal(revealed[1].code, "#B");
  shortViewport = false;
  await render("C");
  assert.equal(revealed.length, 2, "janela alta ganhou rolagem automatica");
});
