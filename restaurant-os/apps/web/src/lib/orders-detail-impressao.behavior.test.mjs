import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A COMANDA IMPRIME NO DETALHE DE VERDADE (Onda 3, PR 3.3, decisao A10).
 *
 * O painel monta num DOM com um motor WAAPI falso e prende a LIGACAO:
 *  - escolher um pedido imprime (papel, carimbo e a coluna da acao);
 *  - o mesmo pedido de novo do servidor (tempo real, refetch, troca de
 *    estado) e o relogio da fila nunca reimprimem;
 *  - escolher outro pedido no meio cancela a impressao anterior;
 *  - a impressao nao poe trava de interacao: durante o movimento nenhum
 *    `inert`, `disabled`, `aria-hidden`, `aria-busy` ou `pointer-events`
 *    aparece na folha (comparado com a mesma folha sem motor), e o foco fica
 *    onde estava. O jsdom nao pinta: que o `clip-path` do papel tambem
 *    recorta o clique na parte ainda nao revelada nao se prova aqui.
 *
 * Asserts com no do DOM so com `assert.ok`.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_t, key) => (...args) => globalThis.__ordersApi[key](...args) }); export class ApiError extends Error {}",
    "/components/remote-data/use-online-status.ts":
      "export function useOnlineStatus() { return true; }",
  },
});
const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { OrderDetailPanel } = await import("../components/orders/OrderDetailPanel.tsx");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
await initPtBrI18n();

const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60_000).toISOString();

function pedido(extra = {}) {
  return {
    id: "ord-1",
    code: "4821",
    origin: "INTERNAL",
    channel: "TAKEAWAY",
    status: "IN_PREPARATION",
    customerName: "Marina Couto",
    customerPhone: null,
    fulfillmentNote: null,
    subtotalCents: 3000,
    totalCents: 3000,
    createdAt: ago(10),
    sentAt: ago(9),
    session: null,
    delivery: null,
    bill: { id: "b1", status: "PAID", totalCents: 3000, paidCents: 3000 },
    items: [
      { id: "a", productId: "a", quantity: 1, unitPriceCents: 3000, status: "SENT", product: { name: "Pizza" } },
    ],
    kitchenTickets: [],
    ...extra,
  };
}

async function montar(t, order, { motor = true } = {}) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/orders",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 20, y: 20, top: 20, left: 20, bottom: 520, right: 560, width: 540, height: 500,
  });
  const animations = [];
  if (motor) dom.window.HTMLElement.prototype.animate = function (frames, options) {
    const animation = {
      element: this, frames, options, cancelled: false, onfinish: null, oncancel: null,
      cancel() { this.cancelled = true; this.oncancel?.(); },
    };
    animations.push(animation);
    return animation;
  };
  globalThis.__ordersApi = {};
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  let closed = 0;
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, value] of originals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  const draw = (props) =>
    root.render(
      React.createElement(QueryClientProvider, { client },
        React.createElement(OrderDetailPanel, {
          token: "t", now: NOW, order, loading: false, canCancel: true, cancelling: false,
          canReview: true, canSignalReady: true, canConfirmDelivery: true, canDispatch: true,
          remoteAuthorityKnown: true, reviewing: false,
          onAccept: async () => true, onReject: async () => true, onCancel: async () => true,
          onCancelChannel: async () => true, onOpenTable() {}, onGoToKitchen() {},
          onGoToBar() {}, onGoToBilling() {}, onClose() { closed += 1; },
          ...props,
        })),
    );
  await React.act(async () => draw({}));
  await settle();
  return {
    document: dom.window.document,
    animations,
    closed: () => closed,
    papers: () => animations.filter((a) => a.element.matches(".order-paper")),
    async rerender(props) {
      await React.act(async () => draw(props));
      await settle();
    },
  };
}

async function settle() {
  await React.act(async () => new Promise((done) => setTimeout(done, 20)));
}

test("escolher o pedido imprime: papel, carimbo e a coluna da acao", async (t) => {
  const view = await montar(t, pedido());
  const [papel] = view.papers();
  assert.ok(papel, "o papel saiu da fenda");
  assert.ok(papel.element.closest(".order-sheet .order-comanda"), "o papel e o da comanda do detalhe");
  assert.ok(
    view.animations.some((a) => a.element.matches(".order-paper .order-stamp")),
    "o carimbo da conta bate",
  );
  const acao = view.document.querySelector(".order-action");
  assert.ok(
    view.animations.some((a) => a.element.parentElement === acao),
    "a coluna da acao entra",
  );
});

test("o mesmo pedido de novo (tempo real, refetch, troca de estado, relogio) nunca reimprime", async (t) => {
  const view = await montar(t, pedido());
  const total = view.animations.length;
  await view.rerender({ order: pedido() });
  await view.rerender({ order: pedido({ status: "READY" }) });
  await view.rerender({ order: pedido({ status: "READY" }), now: NOW + 60_000 });
  assert.equal(view.animations.length, total);
  assert.equal(view.papers().length, 1);
});

test("outro pedido imprime de novo e cancela a impressao anterior no meio", async (t) => {
  const view = await montar(t, pedido());
  await view.rerender({ order: pedido({ id: "ord-2", code: "4822" }) });
  const papers = view.papers();
  assert.equal(papers.length, 2);
  assert.ok(papers[0].cancelled, "a impressao de ord-1 parou");
  assert.ok(!papers[1].cancelled, "a de ord-2 corre");
});

test("troca direta A -> B: nenhum elemento recebe dois movimentos de opacity/transform ao mesmo tempo", async (t) => {
  const view = await montar(t, pedido());
  await view.rerender({ order: pedido({ id: "ord-2", code: "4822" }) });
  const vivas = view.animations.filter((a) => !a.cancelled);
  assert.ok(vivas.some((a) => a.element.matches(".order-paper")), "B imprimiu");
  const porElemento = new Map();
  for (const a of vivas) {
    const chaves = a.frames.flatMap((f) => Object.keys(f));
    if (!chaves.some((k) => k === "opacity" || k === "transform")) continue;
    porElemento.set(a.element, (porElemento.get(a.element) ?? 0) + 1);
  }
  const brigas = [...porElemento].filter(([, n]) => n > 1).map(([el]) => el.className);
  assert.ok(brigas.length === 0, `dois movimentos no mesmo elemento: ${brigas.join(", ")}`);
});

/** O que poderia travar a interacao, elemento a elemento, na folha inteira. */
function travas(doc) {
  return [...doc.querySelectorAll(".order-sheet, .order-sheet *")].map((el) =>
    [
      el.tagName,
      el.getAttribute("class") ?? "",
      ...["inert", "disabled", "aria-hidden", "aria-busy", "aria-disabled", "tabindex"].map(
        (name) => (el.hasAttribute(name) ? `${name}=${el.getAttribute(name)}` : ""),
      ),
      el.style?.pointerEvents ? `pointer-events=${el.style.pointerEvents}` : "",
    ].join("|"),
  );
}

let folhaSemMotor = null;
test("a folha sem motor (a referencia do proximo teste)", async (t) => {
  const view = await montar(t, pedido(), { motor: false });
  assert.equal(view.animations.length, 0);
  folhaSemMotor = travas(view.document);
  assert.ok(folhaSemMotor.length > 10, "a folha montou");
});

test("durante o movimento nenhuma trava de interacao aparece na folha (igual a folha sem motor)", async (t) => {
  const view = await montar(t, pedido());
  assert.ok(
    view.animations.length > 0 && view.animations.every((a) => !a.cancelled),
    "o movimento ainda corre",
  );
  assert.ok(folhaSemMotor, "a referencia rodou antes");
  assert.deepEqual(travas(view.document), folhaSemMotor);
});

test("o foco fica onde estava quando outro pedido imprime", async (t) => {
  const view = await montar(t, pedido());
  const doc = view.document;
  const fechar = doc.querySelector(".order-detail-close");
  await React.act(async () => fechar.focus());
  assert.ok(doc.activeElement === fechar, "o foco chegou no fechar");
  await view.rerender({ order: pedido({ id: "ord-2", code: "4822" }) });
  assert.ok(view.papers().some((a) => !a.cancelled), "B imprimiu");
  assert.ok(doc.activeElement === fechar, "imprimir nao move o foco");
});
