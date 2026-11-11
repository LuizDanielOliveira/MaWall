import assert from "node:assert/strict";
import test from "node:test";
import {
  filterRecorded,
  findRecorded,
  resetRecordedElements,
} from "./testing/jsx-recorder.mjs";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * A COLUNA DA ACAO, montada (Onda 1, 11/11/2026, prototipo aprovado).
 *
 * O que se prende aqui: com varias decisoes ao mesmo tempo ha UMA em frente
 * (a precedencia e a ordem do corpo) e nenhum botao some; o numero grande le
 * o relogio da fila; o caminho do pedido so aparece fora das decisoes do
 * iFood; e a comanda corta os itens em quatro ANUNCIANDO o resto.
 */
registerTsxHooks({
  recordJsx: true,
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const { OrderDetailPanel } = await import(
  "../components/orders/OrderDetailPanel.tsx"
);
const { createElement } = await import("react");
const { QueryClient, QueryClientProvider } = await import(
  "@tanstack/react-query"
);
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const i18n = await initPtBrI18n();

if (globalThis.navigator && globalThis.navigator.onLine !== true) {
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    get: () => true,
  });
}

const NOW = Date.parse("2026-11-11T20:00:00.000Z");
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const ahead = (min) => new Date(NOW + min * 60_000).toISOString();

function item(id, quantity = 1) {
  return {
    id,
    productId: id,
    quantity,
    unitPriceCents: 1000,
    status: "SENT",
    product: { name: `Produto ${id}` },
  };
}

function pedido(extra = {}) {
  return {
    id: "ord-1",
    code: "4821",
    origin: "IFOOD",
    originRef: "ifood-4821",
    channel: "TAKEAWAY",
    status: "READY",
    customerName: "Marina Couto",
    customerPhone: null,
    fulfillmentNote: "Pago no aplicativo — NAO cobrar na entrega.",
    subtotalCents: 3000,
    totalCents: 3000,
    createdAt: ago(30),
    sentAt: ago(29),
    session: null,
    delivery: null,
    bill: null,
    items: [item("a"), item("b"), item("c")],
    channelLink: { orderTiming: "IMMEDIATE", deliveredBy: null, cancellation: null },
    kitchenTickets: [
      {
        id: "kt1",
        status: "READY",
        readyAt: ago(2),
        createdAt: ago(29),
        kitchenStation: { name: "Cozinha", type: "KITCHEN" },
      },
    ],
    ...extra,
  };
}

function logistica(extra = {}) {
  return {
    pickupCode: null,
    customerPhoneLocalizer: null,
    deliveredBy: null,
    courier: null,
    timeline: [],
    trackingAvailable: false,
    schedule: null,
    payment: { methods: [] },
    benefits: [],
    customerDocument: null,
    dispute: null,
    cancellationQuota: [],
    cancellation: null,
    consumerCancellation: null,
    ...extra,
  };
}

async function painel(order, logistics, props = {}) {
  resetRecordedElements();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["channel-orders", "logistics", order.id], logistics);
  return staticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(OrderDetailPanel, {
        token: "t",
        order,
        loading: false,
        canCancel: true,
        cancelling: false,
        canReview: true,
        canSignalReady: true,
        canConfirmDelivery: true,
        canDispatch: true,
        remoteAuthorityKnown: true,
        reviewing: false,
        onAccept: async () => true,
        onReject: async () => true,
        onCancel: async () => true,
        onCancelChannel: async () => true,
        onOpenTable: () => {},
        onGoToKitchen: () => {},
        onGoToBar: () => {},
        onGoToBilling: () => {},
        onClose: () => {},
        now: NOW,
        ...props,
      }),
    ),
  );
}

const textOf = (markup) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const temClasse = (nome) => (props) =>
  String(props.className ?? "").split(" ").includes(nome);

test("disputa, cancelamento do cliente e pronto ao mesmo tempo: a disputa na frente e nada some", async () => {
  const markup = await painel(
    pedido(),
    logistica({
      dispute: {
        disputeId: "d1",
        action: null,
        scenario: "DELAY",
        expiresAt: ahead(4),
        alternatives: [],
        acceptReasons: [],
        timeoutAction: null,
      },
      consumerCancellation: {
        state: "PENDING",
        requestedAt: ago(1),
        expiresAt: ahead(3),
        reason: null,
        code: null,
        decision: null,
        partnerReason: null,
        canDecide: true,
      },
    }),
  );
  const text = textOf(markup);

  const corpo = findRecorded(temClasse("order-detail-body"));
  assert.equal(corpo.props["data-lead"], "dispute", "a disputa nao ficou na frente");

  // Todas as decisoes continuam alcancaveis, cada uma com o proprio botao.
  assert.ok(text.includes(i18n.t("orders.channelDispute.accept")));
  assert.ok(text.includes(i18n.t("orders.channelDispute.reject")));
  assert.ok(text.includes(i18n.t("orders.consumerCancel.accept")));
  assert.ok(text.includes(i18n.t("orders.consumerCancel.deny")));
  assert.ok(text.includes(i18n.t("orders.channelReady.button")));

  // O prazo grande e o da propria disputa: o numero grande nao repete, e o
  // caminho do pedido espera a decisao.
  assert.equal(filterRecorded(temClasse("order-action-lead")).length, 0);
  assert.equal(filterRecorded(temClasse("order-path")).length, 0);
});

test("sem decisao do iFood: o numero grande le o relogio da fila e o caminho aparece", async () => {
  const markup = await painel(pedido(), logistica());
  const lead = findRecorded(temClasse("order-action-lead"));
  assert.ok(lead, "o numero grande nao montou");
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.lead.readySince")));
  assert.match(text, /02:00/, "o relogio nao e o da fila");

  const corpo = findRecorded(temClasse("order-detail-body"));
  assert.equal(corpo.props["data-lead"], undefined);

  const passos = filterRecorded(temClasse("order-path-step"));
  assert.deepEqual(
    passos.map((passo) => passo.props["data-state"]),
    ["done", "done", "now", "todo"],
  );
  assert.ok(text.includes(i18n.t("orders.detail.path.pickedUp")));
});

test("cancelado: o numero grande e a hora do cancelamento; o papel leva o carimbo", async () => {
  const markup = await painel(
    pedido({
      origin: "INTERNAL",
      channel: "COUNTER",
      status: "CANCELLED",
      cancelledAt: ago(5),
      fulfillmentNote: null,
      channelLink: null,
      kitchenTickets: [],
    }),
    logistica(),
  );
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.lead.cancelledAt")));
  const carimbo = findRecorded(temClasse("order-stamp"));
  assert.equal(carimbo?.props["data-tone"], "danger");
  assert.ok(text.includes(i18n.t("orders.detail.path.cancelled")));
});

test("a comanda mostra quatro itens e anuncia o resto", async () => {
  const markup = await painel(
    pedido({ items: ["a", "b", "c", "d", "e", "f"].map((id) => item(id)) }),
    logistica(),
  );
  const text = textOf(markup);
  assert.equal(filterRecorded(temClasse("order-detail-item")).length, 4);
  assert.ok(text.includes(i18n.t("orders.detail.moreItems", { count: 2 })));
  const botao = findRecorded(temClasse("order-items-toggle"));
  assert.equal(botao.props.type, "button");
  assert.equal(botao.props["aria-expanded"], false);

  // Quatro ou menos: nenhum botao.
  await painel(pedido(), logistica());
  assert.equal(filterRecorded(temClasse("order-items-toggle")).length, 0);
});

test("o primario vem antes do fantasma: Aceitar antes de Recusar", async () => {
  const markup = await painel(
    pedido({ status: "DRAFT", sentAt: null, kitchenTickets: [] }),
    logistica(),
  );
  const aceitar = markup.indexOf(i18n.t("orders.review.accept"));
  const recusar = markup.indexOf(`>${i18n.t("orders.review.reject")}<`);
  assert.ok(aceitar > 0 && recusar > aceitar, "o primario saiu de cima");
  const corpo = findRecorded(temClasse("order-detail-body"));
  assert.equal(corpo.props["data-lead"], "review");
});
