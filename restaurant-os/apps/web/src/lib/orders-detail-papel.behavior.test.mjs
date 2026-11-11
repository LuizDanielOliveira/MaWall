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
 * O PAPEL DA COMANDA, montado (passe de acabamento, 11/11/2026).
 *
 * Prende: o cancelamento so vira CANCELADO com o parceiro confirmando (A5);
 * a conta vinculada volta ao papel (A6); a familia de fundo e os destaques
 * de comanda do papel (A7, A9); a fenda que nao encolhe (B12); e o pedido a
 * cobrar que abre pelo pagamento quando a folha empilha (C1).
 *
 * (cabecalho herdado de orders-detail-acao.behavior:)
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

// Relogio real: com prazo correndo (disputa, cliente) o painel le o proprio
// relogio de 1 s, nao o `now` da fila.
const NOW = Date.now();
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


const { readFileSync } = await import("node:fs");
const folha = readFileSync(new URL("../components/orders/orders-v3.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const bancada = readFileSync(new URL("../components/orders/orders-workbench.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
function regra(css, seletor) {
  const de = css.indexOf(`${seletor} {`);
  assert.ok(de >= 0, `nao achei ${seletor}`);
  return css.slice(de, css.indexOf("}", de));
}
const cancelamento = (state) => ({
  state, requestedAt: ago(3), requestedByName: "Luiz", reason: "Item indisponivel",
  cancellationCode: "501", partnerReason: null, canReopen: false,
});
const entregaIfood = (extra = {}) => pedido({
  channel: "DELIVERY",
  status: "CANCELLED",
  cancelledAt: ago(3),
  kitchenTickets: [],
  ...extra,
});

for (const state of ["REQUESTED", "REFUSED_BY_PARTNER", "UNCONFIRMED_BY_PARTNER"]) {
  test(`A5: iFood CANCELLED com o cancelamento ${state}: nada diz "cancelado"`, async () => {
    const markup = await painel(entregaIfood(), logistica({ cancellation: cancelamento(state) }));
    const text = textOf(markup);
    const papel = findRecorded(temClasse("order-paper"));
    assert.equal(papel.props["data-cancelled"], undefined, "o papel carimbou CANCELADO");
    assert.equal(
      filterRecorded((props) => temClasse("order-stamp")(props) && props["data-tone"] === "danger").length,
      0,
      "carimbo CANCELADO com o iFood sem confirmar",
    );
    assert.ok(!text.includes(i18n.t("orders.detail.lead.cancelledAt")), "'Cancelado as' sem o iFood confirmar");
    const passos = filterRecorded(temClasse("order-path-step"));
    assert.notEqual(passos.at(-1)?.key, "cancelled");
    assert.ok(!text.includes(`>${i18n.t("orders.detail.path.cancelled")}<`));
    assert.ok(findRecorded(temClasse("channel-cancellation-chip")), "o selo do cancelamento sumiu");
  });
}

test("A5: confirmado pelo iFood (ou pedido da casa), ai sim CANCELADO e 'Cancelado as'", async () => {
  const markup = await painel(entregaIfood(), logistica({ cancellation: cancelamento("CANCELLED_BY_PARTNER") }));
  assert.equal(findRecorded(temClasse("order-paper")).props["data-cancelled"], "true");
  assert.ok(textOf(markup).includes(i18n.t("orders.detail.lead.cancelledAt")));
});

test("A6: pedido do iFood com conta mostra a conta vinculada (situacao e total)", async () => {
  const markup = await painel(
    pedido({ bill: { id: "b1", status: "PAID", totalCents: 3000, paidCents: 3000, payments: [] } }),
    logistica({ payment: { methods: [{ method: "CREDIT", brand: "Visa", prepaid: true, changeForCents: null }] } }),
  );
  const text = textOf(markup);
  assert.ok(text.includes(i18n.t("orders.detail.linkedBill")), "a conta vinculada sumiu do pedido do iFood");
  assert.ok(text.includes(i18n.t("orders.detail.billStatus.paid")));
  assert.ok(text.includes(i18n.t("orders.detail.billTotal", { amount: "R$ 30,00" })) || /Total da conta/.test(text));
});

test("A6: pedido da casa cancelado com conta PAGA diz que a conta foi paga (a pista do estorno)", async () => {
  const markup = await painel(
    pedido({
      origin: "INTERNAL", channel: "COUNTER", status: "CANCELLED", cancelledAt: ago(5),
      fulfillmentNote: null, channelLink: null, kitchenTickets: [],
      bill: { id: "b1", status: "PAID", totalCents: 3000, paidCents: 3000, payments: [] },
    }),
    logistica(),
  );
  const text = textOf(markup);
  assert.equal(findRecorded(temClasse("order-stamp")).props["data-tone"], "danger");
  assert.ok(text.includes(i18n.t("orders.detail.billStatus.paid")), "a situacao da conta paga sumiu atras do CANCELADO");
});

test("C1: pedido a cobrar marca o papel; empilhado, o pagamento sobe para logo abaixo do cabecalho", async () => {
  await painel(
    pedido({ channel: "DELIVERY", fulfillmentNote: "A receber na entrega: R$ 30,00" }),
    logistica({ payment: { methods: [{ method: "CASH", brand: null, prepaid: false, changeForCents: 5000 }] } }),
  );
  assert.equal(findRecorded(temClasse("order-paper")).props["data-collect"], "true");
  await painel(pedido(), logistica({ payment: { methods: [{ method: "CREDIT", brand: "Visa", prepaid: true, changeForCents: null }] } }));
  assert.equal(findRecorded(temClasse("order-paper")).props["data-collect"], undefined);

  // As duas larguras que empilham (761-1279 e ate 760) poem o PAGAMENTO na
  // linha 2 da grade do papel, logo depois do cabecalho.
  const blocos = [...bancada.matchAll(/@media[^{]*\{([\s\S]*?)\n\}/g)]
    .filter(([cabeca]) => /max-width:\s*1279px|max-width:\s*760px/.test(cabeca));
  const comCobrar = blocos.filter(([, corpo]) =>
    /\.order-paper\[data-collect="true"\] > \.channel-payment \{\s*grid-row:\s*2;/.test(corpo));
  assert.equal(comCobrar.length, 2, "uma das larguras que empilham perdeu o pagamento primeiro");
});

test("A7: o papel redefine a familia de fundo (os estados da fronteira nao pintam escuro sobre claro)", () => {
  const papel = regra(folha, ".orders-center .order-paper");
  for (const token of ["--ros-canvas", "--ros-canvas-soft", "--ros-surface-raised", "--ros-surface-soft"]) {
    assert.match(papel, new RegExp(`${token}:`), `${token} nao e do papel`);
  }
});

test("A9: divergencia, observacoes da entrega e troco a cobrar tem destaque de comanda", () => {
  const destaque = folha.slice(folha.indexOf(".orders-center .order-paper .channel-payment-divergence,"));
  const corpo = destaque.slice(0, destaque.indexOf("}"));
  assert.match(corpo, /\.order-paper > \.channel-delivery-observations/);
  assert.match(corpo, /channel-payment-change/);
  assert.match(corpo, /border:\s*2px solid var\(--orders-paper-ink\)/);
  assert.match(corpo, /font-weight:\s*800/);
  // O ponto do ultimo evento nao cai sobre a hora.
  assert.doesNotMatch(regra(folha, ".orders-center .order-paper .channel-event-latest"), /padding:\s*0;/);
});

test("B12: a fenda e o papel nao encolhem na coluna flex", () => {
  assert.match(regra(folha, ".orders-center .order-comanda::before"), /flex:\s*none/);
  assert.match(regra(folha, ".orders-center .order-paper"), /flex:\s*none/);
});
