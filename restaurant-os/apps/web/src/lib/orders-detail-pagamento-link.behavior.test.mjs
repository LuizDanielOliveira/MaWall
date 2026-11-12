import assert from "node:assert/strict";
import test from "node:test";
import { findRecorded, resetRecordedElements } from "./testing/jsx-recorder.mjs";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * O CARIMBO DO PEDIDO DA LOJA ONLINE JA ACEITO, montado (PR S2, 12/11/2026).
 *
 * O servidor manda `linkPayment` (forma, "paga com" e se o dinheiro online
 * foi confirmado); a comanda diz "COBRAR R$ X" com o troco sobre o que falta,
 * "PAGO NO LINK" so com dinheiro confirmado E conta quitada, e nunca "pago"
 * sem confirmacao. Sem o dado (API antiga, pedido do painel, cancelado), o
 * papel fica exatamente como era.
 *
 * Texto lido da marcacao (string): nenhum `assert.equal` com no.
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
await initPtBrI18n();

if (globalThis.navigator && globalThis.navigator.onLine !== true) {
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    get: () => true,
  });
}

const NOW = Date.now();
const ago = (min) => new Date(NOW - min * 60_000).toISOString();

const conta = (extra = {}) => ({
  id: "b1",
  status: "OPEN",
  totalCents: 6490,
  paidCents: 0,
  payments: [],
  ...extra,
});

function pedidoDoLink(extra = {}) {
  return {
    id: "ord-l1",
    code: "D-63A2",
    origin: "PUBLIC_LINK",
    originRef: "tk1",
    channel: "DELIVERY",
    status: "SENT",
    customerName: "Otavio Mendes",
    customerPhone: null,
    fulfillmentNote: null,
    paymentIntent: null,
    cashTenderedCents: null,
    subtotalCents: 6490,
    totalCents: 6490,
    createdAt: ago(10),
    sentAt: ago(9),
    session: null,
    delivery: null,
    bill: conta(),
    items: [
      {
        id: "i1",
        productId: "p1",
        quantity: 1,
        unitPriceCents: 6490,
        status: "SENT",
        product: { name: "Pizza Calabresa" },
      },
    ],
    channelLink: null,
    kitchenTickets: [],
    linkPayment: {
      paymentIntent: "CASH_ON_DELIVERY",
      cashTenderedCents: 10000,
      onlinePaid: null,
    },
    ...extra,
  };
}

async function painel(order, props = {}) {
  resetRecordedElements();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

const limpar = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Os carimbos do papel: tom e texto, na ordem. */
function carimbos(markup) {
  return [...markup.matchAll(/<span class="order-stamp"([^>]*)>([\s\S]*?)<\/span>/g)].map(
    ([, attrs, inner]) => ({
      tone: /data-tone="([^"]+)"/.exec(attrs)?.[1] ?? null,
      text: limpar(inner),
    }),
  );
}

/** A nota do pagamento do link (so ela). */
function notaDoLink(markup) {
  const hit = /<span class="order-comanda-pay-note" data-link-pay="([^"]+)">([\s\S]*?)<\/span>/.exec(markup);
  return hit ? { kind: hit[1], text: limpar(hit[2]) } : null;
}

test("dinheiro 64,90 pago com 100,00: COBRAR R$ 64,90 e levar R$ 35,10", async () => {
  const markup = await painel(pedidoDoLink());
  assert.deepEqual(carimbos(markup), [{ tone: "danger", text: "COBRAR R$ 64,90" }]);
  assert.deepEqual(notaDoLink(markup), {
    kind: "COLLECT",
    text: "Dinheiro na entrega. Troco para R$ 100,00 — levar R$ 35,10.",
  });
  // A nota do total da conta continua.
  assert.ok(limpar(markup).includes("Total da conta: R$ 64,90"), "a nota do total sumiu");
});

test("retirada: a nota diz na retirada", async () => {
  const markup = await painel(pedidoDoLink({ channel: "TAKEAWAY" }));
  assert.equal(
    notaDoLink(markup)?.text,
    "Dinheiro na retirada. Troco para R$ 100,00 — levar R$ 35,10.",
  );
});

test("online confirmado e conta quitada: PAGO NO LINK em verde", async () => {
  const markup = await painel(
    pedidoDoLink({
      bill: conta({ status: "PAID", paidCents: 6490 }),
      linkPayment: { paymentIntent: "PIX_ONLINE", cashTenderedCents: null, onlinePaid: true },
    }),
  );
  assert.deepEqual(carimbos(markup), [{ tone: "success", text: "PAGO NO LINK" }]);
  assert.deepEqual(notaDoLink(markup), { kind: "PAID_LINK", text: "Pix — já pago no link" });
});

test("online confirmado com saldo na conta: pago em atencao, a ressalva, e nunca COBRAR", async () => {
  const markup = await painel(
    pedidoDoLink({
      linkPayment: { paymentIntent: "PIX_ONLINE", cashTenderedCents: null, onlinePaid: true },
    }),
  );
  assert.deepEqual(carimbos(markup), [{ tone: "warning", text: "PAGO NO LINK" }]);
  assert.deepEqual(notaDoLink(markup), {
    kind: "PAID_UNSETTLED",
    text: "Pago no link. A conta ainda não registrou: conferir no caixa antes de cobrar.",
  });
  assert.ok(!limpar(markup).includes("COBRAR"), "mandou cobrar um dinheiro ja confirmado");
});

test("online sem confirmacao: o carimbo da conta, a ressalva, e nunca pago", async () => {
  const markup = await painel(
    pedidoDoLink({
      linkPayment: { paymentIntent: "CARD_ONLINE", cashTenderedCents: null, onlinePaid: false },
    }),
  );
  assert.deepEqual(carimbos(markup), [{ tone: "warning", text: "Conta aberta" }]);
  assert.deepEqual(notaDoLink(markup), {
    kind: "ONLINE_PENDING",
    text: "Cartão no link: o pagamento ainda não caiu.",
  });
  assert.ok(!limpar(markup).includes("PAGO NO LINK"), "disse pago sem o dinheiro confirmado");
});

test("linkPayment AUSENTE (API antiga) e nulo: o papel de hoje, igual nos dois", async () => {
  const semCampo = pedidoDoLink();
  delete semCampo.linkPayment;
  const ausente = await painel(semCampo);
  const nulo = await painel(pedidoDoLink({ linkPayment: null }));
  assert.deepEqual(carimbos(ausente), [{ tone: "warning", text: "Conta aberta" }]);
  assert.equal(notaDoLink(ausente), null);
  assert.ok(!limpar(ausente).includes("COBRAR"), "carimbo novo sem o dado novo");
  assert.ok(ausente === nulo, "ausente e nulo deram papeis diferentes");
});

test("pedido do painel (INTERNAL): a linha da forma DELE continua, sem nota do link", async () => {
  const markup = await painel(
    pedidoDoLink({
      origin: "INTERNAL",
      originRef: null,
      channel: "COUNTER",
      paymentIntent: "CASH_ON_DELIVERY",
      cashTenderedCents: 10000,
      linkPayment: null,
    }),
  );
  assert.deepEqual(carimbos(markup), [{ tone: "warning", text: "Conta aberta" }]);
  assert.equal(notaDoLink(markup), null);
  assert.ok(!markup.includes("data-link-pay"), "nota do link num pedido do painel");
  // A linha da forma do painel (pedaco sob demanda) foi montada com a forma
  // e o "paga com" do proprio pedido.
  const linha = findRecorded(
    (props) => props.paymentIntent === "CASH_ON_DELIVERY" && "agreed" in props,
  );
  assert.ok(linha, "a linha da forma do pedido do painel sumiu");
  assert.ok(linha.props.cashTenderedCents === 10000, "a linha da forma perdeu o paga com");
});

test("conta PERDOADA (fechar sem receber com o pedido entregue): Conta cancelada, nunca COBRAR", async () => {
  const markup = await painel(
    pedidoDoLink({ status: "DELIVERED", bill: conta({ status: "CANCELLED", totalCents: 6490, paidCents: 0 }) }),
  );
  assert.deepEqual(carimbos(markup), [{ tone: "danger", text: "Conta cancelada" }]);
  assert.equal(notaDoLink(markup), null);
  assert.ok(!limpar(markup).includes("COBRAR"), "mandou cobrar o que a casa perdoou");
});

test("retirada paga no link e conta sem o registro: sem Receber ao lado do conferir no caixa", async () => {
  const pix = { paymentIntent: "PIX_ONLINE", cashTenderedCents: null, onlinePaid: true };
  await painel(pedidoDoLink({ channel: "TAKEAWAY", linkPayment: pix }), { onOpenBill() {} });
  assert.ok(!findRecorded((props) => props.id === "order-detail-receive"), "Receber ao lado do pago no link");
  // Controle: a mesma retirada com dinheiro na retirada continua com o Receber.
  await painel(pedidoDoLink({ channel: "TAKEAWAY" }), { onOpenBill() {} });
  assert.ok(findRecorded((props) => props.id === "order-detail-receive"), "o Receber da retirada sumiu");
});

test("cancelado: o CANCELADO vence, sem COBRAR nem nota do link", async () => {
  const markup = await painel(
    pedidoDoLink({ status: "CANCELLED", cancelledAt: ago(1), cancelReason: "cliente desistiu" }),
  );
  assert.deepEqual(carimbos(markup), [{ tone: "danger", text: "Cancelado" }]);
  assert.equal(notaDoLink(markup), null);
  assert.ok(!limpar(markup).includes("COBRAR"), "mandou cobrar um pedido cancelado");
});
