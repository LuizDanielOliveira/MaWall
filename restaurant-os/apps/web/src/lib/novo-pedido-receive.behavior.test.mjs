import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * "COBRAR AGORA" NO BALCAO (W2, 08/11/2026).
 *
 * A comanda vai a cozinha ANTES de pagar (decisao do dono): o pedido nasce e
 * so depois o caixa recebe, com as MESMAS duas chamadas do Vender
 * (`registerBillPayment` + `confirmBillPaymentIntent`). O que estes casos
 * prendem:
 * - as duas chamadas, nesta ordem, com a chave que a primeira devolve;
 * - o troco e o maior numero da sacola (M4) e o cartao que pousa diz o troco;
 * - dinheiro sem `allowOverpayment` registra o total (Q1); com ele, o recebido;
 * - falhar no recebimento NUNCA recria o pedido (Tentar de novo, Outra forma,
 *   Cobrar depois);
 * - sem caixa aberto, o motivo da carteira (como o Vender);
 * - sem `bill.payment.register`, o "Cobrar agora" nao existe.
 */

// A conta do servidor NAO e o total da sacola (2890): receber o valor errado
// aparece (revisao 35).
const BILL = { id: "bill-1", totalCents: 3190, paidCents: 0, status: "OPEN" };

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

async function chargeCash(np, chip) {
  await click(tile("Batata Trufada"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"), "o dinheiro nao abriu as notas");
  await click(button(chip, $(".np-cash")));
}

test("dinheiro: cria, recebe nas duas chamadas e o troco e o numero grande", async () => {
  const np = setupNovoPedido({ directResults: [{ bill: BILL }] });
  const view = await np.open();
  await chargeCash(np, "R$ 50");
  assert.match($(".np-chg").textContent, /novoPedido\.totals\.change/);
  assert.match($(".np-chg").textContent, /R\$ 21,10/);
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.chargeAndProduce/);
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao terminou de receber");
  assert.equal(np.calls.direct.length, 1);
  assert.deepEqual(np.calls.direct[0].body.payment, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: null,
  });
  assert.deepEqual(np.calls.payments, [{ billId: "bill-1", body: { method: "CASH", amountCents: 3190 } }]);
  assert.deepEqual(np.calls.confirms, [
    { billId: "bill-1", body: { method: "CASH", amountCents: 3190 }, key: "pay-1" },
  ]);
  assert.equal(np.outcomes[0].kind, "created");
  assert.equal(np.outcomes[0].tone, "ok");
  assert.match(np.outcomes[0].feedback, /novoPedido\.landed\.change R\$ 18,10/);
  await view.unmount();
});

test("Q1: com allowOverpayment registra o valor recebido", async () => {
  const np = setupNovoPedido({ directResults: [{ bill: BILL }], allowOverpayment: true });
  const view = await np.open();
  await chargeCash(np, "R$ 50");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.payments[0].body, { method: "CASH", amountCents: 5000 });
  assert.deepEqual(np.calls.direct[0].body.payment, {
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: 5000,
  });
  await view.unmount();
});

test("o pagamento que falha nunca recria o pedido; Tentar de novo so recebe; Cobrar depois fecha devendo", async () => {
  const declined = Object.assign(new Error("A maquininha recusou."), { status: 422 });
  const np = setupNovoPedido({ directResults: [{ bill: BILL }], paymentResults: [{ error: declined }, { error: declined }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  assert.match($(".np-falta").textContent, /novoPedido\.missing\.cardKind/);
  await click(button("novoPedido.pay.debit"));
  await click($(".np-primary"));
  await waitFor(() => $("#np-retry-pay"), "a falha do pagamento nao apareceu");
  assert.equal(np.calls.direct.length, 1);
  assert.equal(np.calls.payments[0].body.method, "DEBIT_MACHINE");
  assert.match($(".np-paystat").textContent, /#B-4F21A/);
  await click($("#np-retry-pay"));
  await waitFor(() => np.calls.payments.length === 2 && $("#np-retry-pay"));
  assert.equal(np.calls.direct.length, 1, "Tentar de novo nao cria outro pedido");
  await click($("#np-pay-later"));
  assert.equal(np.outcomes.length, 1);
  assert.equal(np.outcomes[0].tone, "warn");
  assert.match(np.outcomes[0].feedback, /novoPedido\.landed\.due R\$ 31,90/);
  assert.equal(np.calls.direct.length, 1);
  await view.unmount();
});

test("sem caixa aberto: pede o motivo e recebe na carteira com ele", async () => {
  const closed = Object.assign(new Error("Nao ha caixa aberto"), {
    status: 409,
    payload: { code: "CASH_REGISTER_REQUIRED" },
  });
  const np = setupNovoPedido({ directResults: [{ bill: BILL }], paymentResults: [{ error: closed }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.pix"));
  await click($(".np-primary"));
  await waitFor(() => $("#np-wallet"), "o motivo da carteira nao apareceu");
  assert.match($(".np-falta").textContent, /novoPedido\.missing\.walletReason/);
  await input($("#np-wallet"), "caixa abre as 18h");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct.length, 1);
  assert.deepEqual(np.calls.payments[1].body, {
    method: "PIX_EXTERNAL",
    amountCents: 3190,
    walletReason: "caixa abre as 18h",
  });
  await view.unmount();
});

test("sem bill.payment.register o Cobrar agora some: o balcao so cria", async () => {
  const np = setupNovoPedido({ receive: false });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  assert.equal($(".np-payopts"), null);
  assert.match($(".np-pay").textContent, /novoPedido\.pay\.noReceive/);
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.createAndProduce/);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.payments.length, 0);
  assert.equal("payment" in np.calls.direct[0].body, false);
  await view.unmount();
});

test("Cobrar depois (padrao) cria sem receber e o cartao diz que foi para a cozinha", async () => {
  const np = setupNovoPedido({ directResults: [{ bill: BILL }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.payments.length, 0);
  assert.match(np.outcomes[0].feedback, /novoPedido\.landed\.created/);
  await view.unmount();
});

test("conta ja paga em parte: recebe so o que falta (3190 - 1000 = 2190)", async () => {
  const np = setupNovoPedido({ directResults: [{ bill: { ...BILL, paidCents: 1000 } }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.pix"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.deepEqual(np.calls.payments[0].body, { method: "PIX_EXTERNAL", amountCents: 2190 });
  await view.unmount();
});
