import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * COMO O PEDIDO DO LINK FOI PAGO, decidido (PR S2, 12/11/2026).
 *
 * Uma linha de tabela por regra: as 7 da comanda do pedido aceito e as 3 do
 * ticket que espera aceite. O texto sai do catalogo REAL da parte da rota
 * (`parts/pt-BR.ordersQueue.ts`) com o formatador de dinheiro da tela.
 */
registerTsxHooks();

const {
  orderLinkPaymentStamp,
  orderLinkStampText,
  ticketLinkPaymentStamp,
  ticketLinkStampText,
} = await import("../components/orders/link-payment.ts");
const { configureFormatting, formatCurrency } = await import("../ui/formatters.ts");
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const ptBR = (await import("../i18n/locales/parts/pt-BR.ordersQueue.ts")).default;

/** O `t` do i18next, so o que o modulo usa: caminho e `{{chave}}`. */
function t(key, options = {}) {
  const value = key.split(".").reduce((node, part) => node?.[part], ptBR);
  assert.equal(typeof value, "string", `chave ausente na parte da rota: ${key}`);
  return value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name]));
}
// O formatador separa "R$" do valor com espaco nao quebravel: o teste le
// com espaco comum.
const money = (cents) => formatCurrency(cents).replace(/ /g, " ");

const conta = (totalCents, paidCents, status = "OPEN") => ({ totalCents, paidCents, status });
const link = (paymentIntent, extra = {}) => ({
  paymentIntent,
  cashTenderedCents: null,
  onlinePaid: paymentIntent.endsWith("_ONLINE") ? true : null,
  ...extra,
});

const PEDIDO = [
  {
    regra: "1. cancelado: o CANCELADO que existe vence",
    input: { linkPayment: link("CASH_ON_DELIVERY"), bill: conta(6490, 0), cancelled: true, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "2. linkPayment nulo: como hoje",
    input: { linkPayment: null, bill: conta(6490, 0), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "2. linkPayment AUSENTE (API antiga) vale como nulo",
    input: { bill: conta(6490, 0), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "3. Pix online confirmado e conta quitada: PAGO NO LINK",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(6490, 6490), cancelled: false, channel: "DELIVERY" },
    kind: "PAID_LINK",
    texto: { stamp: "PAGO NO LINK", tone: "success", note: "Pix — já pago no link" },
  },
  {
    regra: "3. cartao online confirmado e conta quitada: a nota diz Cartao",
    input: { linkPayment: link("CARD_ONLINE"), bill: conta(6490, 7000), cancelled: false, channel: "TAKEAWAY" },
    kind: "PAID_LINK",
    texto: { stamp: "PAGO NO LINK", tone: "success", note: "Cartão — já pago no link" },
  },
  {
    regra: "4. online confirmado com saldo na conta: pago, em atencao, nunca COBRAR",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(6490, 0), cancelled: false, channel: "DELIVERY" },
    kind: "PAID_UNSETTLED",
    texto: {
      stamp: "PAGO NO LINK",
      tone: "warning",
      note: "Pago no link. A conta ainda não registrou: conferir no caixa antes de cobrar.",
    },
  },
  {
    regra: "5. Pix online sem dinheiro confirmado: carimbo da conta e a ressalva",
    input: { linkPayment: link("PIX_ONLINE", { onlinePaid: false }), bill: conta(6490, 0), cancelled: false, channel: "DELIVERY" },
    kind: "ONLINE_PENDING",
    texto: { stamp: null, tone: "warning", note: "Pix no link: o pagamento ainda não caiu." },
  },
  {
    regra: "5. sem confirmacao e SEM saldo (pagaram no caixa): nem pago nem ressalva, como hoje",
    input: { linkPayment: link("CARD_ONLINE", { onlinePaid: false }), bill: conta(6490, 6490, "PAID"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "online com onlinePaid null (fora do contrato): como hoje, nunca pago",
    input: { linkPayment: link("PIX_ONLINE", { onlinePaid: null }), bill: conta(6490, 0), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta NAO lida com Pix online pago: como hoje (nao pisca conferir no caixa)",
    input: { linkPayment: link("PIX_ONLINE"), bill: null, cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta AUSENTE com Pix online pago: como hoje",
    input: { linkPayment: link("PIX_ONLINE"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta NAO lida com dinheiro: como hoje",
    input: { linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }), bill: null, cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta NAO lida com Pix online sem confirmacao: como hoje",
    input: { linkPayment: link("PIX_ONLINE", { onlinePaid: false }), bill: null, cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta PERDOADA (fechar sem receber, entregue): CANCELLED cheia e paga 0, nunca COBRAR",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }),
      bill: conta(6490, 0, "CANCELLED"),
      cancelled: false,
      channel: "DELIVERY",
    },
    kind: null,
  },
  {
    regra: "conta CANCELLED com Pix pago e saldo: nem conferir no caixa",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(6490, 0, "CANCELLED"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta CANCELLED com Pix sem confirmacao: sem ressalva",
    input: { linkPayment: link("PIX_ONLINE", { onlinePaid: false }), bill: conta(6490, 0, "CANCELLED"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta CLOSED com saldo e cartao na entrega: nao cobra",
    input: { linkPayment: link("CARD_ON_DELIVERY"), bill: conta(6490, 0, "CLOSED"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta CLOSED com saldo e Pix pago: nem conferir no caixa",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(6490, 0, "CLOSED"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta CLOSED com saldo e Pix sem confirmacao: sem ressalva",
    input: { linkPayment: link("PIX_ONLINE", { onlinePaid: false }), bill: conta(6490, 0, "CLOSED"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "conta CLOSED quitada e Pix pago: continua PAGO NO LINK",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(6490, 6490, "CLOSED"), cancelled: false, channel: "DELIVERY" },
    kind: "PAID_LINK",
  },
  {
    regra: "mesa (DINE_IN): como hoje, mesmo com linkPayment",
    input: { linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }), bill: conta(6490, 0), cancelled: false, channel: "DINE_IN" },
    kind: null,
  },
  {
    regra: "mesa com Pix pago e saldo: como hoje",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(6490, 0), cancelled: false, channel: "DINE_IN" },
    kind: null,
  },
  {
    regra: "paidCents NEGATIVO conta zero (via impressa): cobra o total",
    input: { linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }), bill: conta(6490, -500), cancelled: false, channel: "DELIVERY" },
    kind: "COLLECT",
    campos: { dueCents: 6490, changeCents: 3510 },
  },
  {
    regra: "paidCents NEGATIVO nao inventa saldo: total 0 e Pix pago continua PAGO NO LINK",
    input: { linkPayment: link("PIX_ONLINE"), bill: conta(0, -500), cancelled: false, channel: "DELIVERY" },
    kind: "PAID_LINK",
  },
  {
    regra: "6. dinheiro na entrega com troco: COBRAR o que falta e levar o troco",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }),
      bill: conta(6490, 0),
      cancelled: false,
      channel: "DELIVERY",
    },
    kind: "COLLECT",
    campos: { dueCents: 6490, tenderedCents: 10000, changeCents: 3510, pickup: false },
    texto: {
      stamp: "COBRAR R$ 64,90",
      tone: "danger",
      note: "Dinheiro na entrega. Troco para R$ 100,00 — levar R$ 35,10.",
    },
  },
  {
    regra: "6. na RETIRADA a nota diz na retirada",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }),
      bill: conta(6490, 0),
      cancelled: false,
      channel: "TAKEAWAY",
    },
    kind: "COLLECT",
    texto: {
      stamp: "COBRAR R$ 64,90",
      tone: "danger",
      note: "Dinheiro na retirada. Troco para R$ 100,00 — levar R$ 35,10.",
    },
  },
  {
    regra: "6. o valor e o troco sao sobre o que FALTA (conta parcialmente paga)",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 5000 }),
      bill: conta(6490, 2000),
      cancelled: false,
      channel: "DELIVERY",
    },
    kind: "COLLECT",
    campos: { dueCents: 4490, changeCents: 510 },
    texto: { stamp: "COBRAR R$ 44,90", tone: "danger", note: "Dinheiro na entrega. Troco para R$ 50,00 — levar R$ 5,10." },
  },
  {
    regra: "6. paga com IGUAL ao que falta: sem troco",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 6490 }),
      bill: conta(6490, 0),
      cancelled: false,
      channel: "DELIVERY",
    },
    kind: "COLLECT",
    campos: { changeCents: null },
    texto: { stamp: "COBRAR R$ 64,90", tone: "danger", note: "Dinheiro na entrega." },
  },
  {
    regra: "6. paga com MENOR que o que falta (conta editada para mais): sem troco",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 5000 }),
      bill: conta(6490, 0),
      cancelled: false,
      channel: "DELIVERY",
    },
    kind: "COLLECT",
    campos: { changeCents: null },
    texto: { stamp: "COBRAR R$ 64,90", tone: "danger", note: "Dinheiro na entrega." },
  },
  {
    regra: "6. cartao na entrega",
    input: { linkPayment: link("CARD_ON_DELIVERY"), bill: conta(7400, 0), cancelled: false, channel: "DELIVERY" },
    kind: "COLLECT",
    texto: { stamp: "COBRAR R$ 74,00", tone: "danger", note: "Cartão na entrega." },
  },
  {
    regra: "6. Pix na entrega",
    input: { linkPayment: link("PIX_ON_DELIVERY"), bill: conta(7400, 0), cancelled: false, channel: "DELIVERY" },
    kind: "COLLECT",
    texto: { stamp: "COBRAR R$ 74,00", tone: "danger", note: "Pix na entrega." },
  },
  {
    regra: "6. vale na retirada",
    input: { linkPayment: link("VOUCHER_ON_DELIVERY"), bill: conta(7400, 0), cancelled: false, channel: "TAKEAWAY" },
    kind: "COLLECT",
    texto: { stamp: "COBRAR R$ 74,00", tone: "danger", note: "Vale na retirada." },
  },
  {
    regra: "7. forma da porta e paidCents MAIOR que o total: como hoje",
    input: { linkPayment: link("PIX_ON_DELIVERY"), bill: conta(6490, 7000, "PAID"), cancelled: false, channel: "DELIVERY" },
    kind: null,
  },
  {
    regra: "6. balcao (COUNTER) diz na retirada: so DELIVERY diz na entrega",
    input: { linkPayment: link("CARD_ON_DELIVERY"), bill: conta(7400, 0), cancelled: false, channel: "COUNTER" },
    kind: "COLLECT",
    texto: { stamp: "COBRAR R$ 74,00", tone: "danger", note: "Cartão na retirada." },
  },
  {
    regra: "6. canal ausente diz na retirada",
    input: { linkPayment: link("CARD_ON_DELIVERY"), bill: conta(7400, 0), cancelled: false },
    kind: "COLLECT",
    texto: { stamp: "COBRAR R$ 74,00", tone: "danger", note: "Cartão na retirada." },
  },
  {
    regra: "7. forma da porta e conta sem saldo: como hoje",
    input: {
      linkPayment: link("CASH_ON_DELIVERY", { cashTenderedCents: 10000 }),
      bill: conta(6490, 6490),
      cancelled: false,
      channel: "DELIVERY",
    },
    kind: null,
  },
];

for (const linha of PEDIDO) {
  test(`pedido: ${linha.regra}`, () => {
    const stamp = orderLinkPaymentStamp(linha.input);
    assert.equal(stamp?.kind ?? null, linha.kind);
    for (const [campo, valor] of Object.entries(linha.campos ?? {})) {
      assert.equal(stamp[campo], valor, `${campo}`);
    }
    if (linha.texto) assert.deepEqual(orderLinkStampText(stamp, t, money), linha.texto);
  });
}

const TICKET = [
  {
    regra: "online e onlinePaid true: PAGO NO LINK",
    input: { paymentIntent: "PIX_ONLINE", onlinePaid: true },
    texto: { stamp: "PAGO NO LINK", tone: "success", note: null },
  },
  {
    regra: "online e onlinePaid false: PAGAMENTO PENDENTE, nunca pago",
    input: { paymentIntent: "CARD_ONLINE", onlinePaid: false },
    texto: {
      stamp: "PAGAMENTO PENDENTE",
      tone: "warning",
      note: "Cartão no link: o pagamento ainda não caiu.",
    },
  },
  {
    regra: "online e onlinePaid AUSENTE (API antiga): como hoje, PAGO NO LINK",
    input: { paymentIntent: "PIX_ONLINE" },
    texto: { stamp: "PAGO NO LINK", tone: "success", note: null },
  },
  {
    regra: "forma da porta: COBRAR o total, como hoje",
    input: { paymentIntent: "CASH_ON_DELIVERY", onlinePaid: null },
    texto: { stamp: "COBRAR R$ 76,40", tone: "danger", note: null },
  },
];

for (const linha of TICKET) {
  test(`ticket: ${linha.regra}`, () => {
    const stamp = ticketLinkPaymentStamp(linha.input);
    assert.deepEqual(ticketLinkStampText(stamp, t, money, 7640), linha.texto);
  });
}

test("ticket sem forma: sem carimbo, como hoje", () => {
  assert.equal(ticketLinkPaymentStamp({}), null);
});
