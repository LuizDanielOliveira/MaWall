import assert from "node:assert/strict";
import test from "node:test";
import { findRecorded, resetRecordedElements } from "./testing/jsx-recorder.mjs";
import { initPtBrI18n, registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/*
 * PEDIDOS: O PEDIDO DE BALCAO QUE FICOU A RECEBER TEM PORTA PARA RECEBER, E O
 * DETALHE DIZ O QUE A CONTA RECEBEU (revisao W0-W3, achados 21 e L2-9).
 *
 * "Cobrar depois" (ou o recebimento que falhou) deixava o pedido de balcao
 * sem nenhuma acao: o caixa ia a Contas pela barra lateral e cacava a conta.
 * Agora o detalhe oferece "Receber R$ X", que abre ESSA conta em Contas (o
 * caminho de registrar pagamento que ja existe), so para quem registra
 * pagamento. E quando a conta recebeu por outra forma ("Outra forma" ->
 * Debito), a forma gravada no pedido vira "Combinado ao criar" e a conta diz
 * "Recebido: Debito R$ 28,90".
 */
registerTsxHooks({
  recordJsx: true,
  stubs: {
    "/lib/api.ts": "export const api = {}; export class ApiError extends Error {}",
  },
});

const { OrderDetailPanel } = await import("../components/orders/OrderDetailPanel.tsx");
const { BillReceivedLine, PaymentIntentDetailRow } = await import("../components/orders/PaymentIntentField.tsx");
const { createElement } = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const i18n = await initPtBrI18n();
const { default: ptBROrdersEdit } = await import("../i18n/locales/parts/pt-BR.ordersEdit.ts");
i18n.addResourceBundle("pt-BR", "translation", ptBROrdersEdit, true, true);

if (globalThis.navigator && globalThis.navigator.onLine !== true) {
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => true });
}

const BILL = { id: "bill-1", status: "PAYMENT_REQUESTED", totalCents: 2890, paidCents: 0, payments: [] };

function balcao(extra = {}) {
  return {
    id: "ord-b1",
    code: "B-4F21A",
    origin: "INTERNAL",
    originRef: null,
    channel: "COUNTER",
    status: "SENT",
    customerName: "Rita",
    customerPhone: null,
    fulfillmentNote: null,
    subtotalCents: 2890,
    totalCents: 2890,
    createdAt: "2026-11-09T15:00:00.000Z",
    sentAt: "2026-11-09T15:00:05.000Z",
    session: null,
    delivery: null,
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: 5000,
    bill: BILL,
    items: [
      { id: "i1", productId: "p1", quantity: 1, unitPriceCents: 2890, status: "SENT", product: { name: "Batata Trufada" } },
    ],
    channelLink: null,
    kitchenTickets: [],
    ...extra,
  };
}

async function painel(order, extra = {}) {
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
        ...extra,
      }),
    ),
  );
}

const textOf = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const receive = () => findRecorded((props) => props.id === "order-detail-receive");

test("21: balcao a receber: 'Receber R$ 28,90' abre ESSA conta em Contas", async () => {
  const opened = [];
  const markup = await painel(balcao(), { onOpenBill: (billId) => opened.push(billId) });
  assert.match(textOf(markup), /Receber R\$\s28,90/);
  receive().props.onClick();
  assert.deepEqual(opened, ["bill-1"]);
});

test("21: retirada paga em parte: o Receber diz o que falta", async () => {
  const markup = await painel(
    balcao({ channel: "TAKEAWAY", bill: { ...BILL, status: "PARTIALLY_PAID", paidCents: 1000 } }),
    { onOpenBill() {} },
  );
  assert.match(textOf(markup), /Receber R\$\s18,90/);
});

test("21: sem a permissao (Pedidos nao passa a acao), conta paga, mesa ou entrega: nenhum Receber", async () => {
  await painel(balcao());
  assert.equal(receive(), undefined, "sem bill.payment.register o Receber apareceu");
  await painel(balcao({ bill: { ...BILL, status: "PAID", paidCents: 2890 } }), { onOpenBill() {} });
  assert.equal(receive(), undefined, "conta paga com Receber");
  await painel(balcao({ bill: { ...BILL, status: "PARTIALLY_PAID", paidCents: 2890 } }), { onOpenBill() {} });
  assert.equal(receive(), undefined, "nada a receber com Receber");
  await painel(balcao({ channel: "DELIVERY" }), { onOpenBill() {} });
  assert.equal(receive(), undefined, "entrega se cobra na porta");
  await painel(
    balcao({ channel: "DINE_IN", session: { id: "s1", table: { id: "t1", code: "M4", status: "OCCUPIED" }, bill: BILL } }),
    { onOpenBill() {} },
  );
  assert.equal(receive(), undefined, "mesa paga na mesa");
});

test("L2-9: a conta recebeu em Debito: a forma do pedido vira 'Combinado ao criar' e a conta diz o recebido", async () => {
  const debit = { id: "p1", method: "DEBIT_MACHINE", amountCents: 2890, reversals: [] };
  const reversed = { id: "p0", method: "CASH", amountCents: 1000, reversals: [{ amountCents: 1000 }] };
  await painel(balcao({ bill: { ...BILL, status: "PAID", paidCents: 2890, payments: [reversed, debit] } }), { onOpenBill() {} });
  const intent = findRecorded((props) => props.paymentIntent === "CASH_ON_DELIVERY");
  assert.equal(intent?.props.agreed, true, "a forma combinada continuou dizendo 'Pagamento'");
  const received = findRecorded((props) => Array.isArray(props.payments));
  assert.deepEqual(
    received?.props.payments.map((payment) => payment.method),
    ["DEBIT_MACHINE"],
    "o pagamento estornado contou como recebido",
  );
  // Sem pagamento, a linha segue "Pagamento" e a conta nao diz recebido.
  await painel(balcao(), { onOpenBill() {} });
  assert.equal(findRecorded((props) => props.paymentIntent === "CASH_ON_DELIVERY")?.props.agreed, false);
  assert.equal(findRecorded((props) => Array.isArray(props.payments)), undefined);
});

test("L2-9: o texto: 'Recebido: Debito R$ 28,90' e 'Combinado ao criar'", async () => {
  const line = textOf(await staticMarkup(createElement(BillReceivedLine, {
    payments: [
      { method: "CASH", amountCents: 1000 },
      { method: "DEBIT_MACHINE", amountCents: 1500 },
      { method: "DEBIT_MACHINE", amountCents: 390, reversals: [] },
    ],
  })));
  assert.match(line, /Recebido: Dinheiro R\$\s10,00 · Débito R\$\s18,90/);
  const row = textOf(await staticMarkup(createElement(PaymentIntentDetailRow, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: 5000,
    agreed: true,
  })));
  assert.match(row, /Combinado ao criar/);
  assert.match(row, /Dinheiro · troco para R\$\s50,00/);
});
