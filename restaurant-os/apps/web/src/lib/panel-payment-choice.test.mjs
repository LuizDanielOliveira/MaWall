import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_PAYMENT,
  changePreview,
  changeSuggestions,
  panelChangeLimit,
  paymentBody,
  paymentIssue,
} from "../components/orders/payment-choice.ts";

/*
 * A forma de pagamento do pedido feito no painel (07/11/2026). O dono: "em
 * criar pedidos, tanto balcao, retirada e principalmente entrega, nao tem como
 * colocar opcao de pagamento". A tela so avisa antes do clique; quem decide e
 * o servidor (`resolvePanelPaymentIntent`), com as mesmas regras.
 */

test("teto de troco: entrega leva o teto da filial; balcao e retirada seguem o caixa", () => {
  const settings = { publicOrderMaxChangeCents: 10_000, allowOverpayment: false };
  assert.equal(panelChangeLimit(settings, "delivery"), 10_000);
  assert.equal(panelChangeLimit(settings, "counter"), 0);
  assert.equal(
    panelChangeLimit({ ...settings, allowOverpayment: true }, "counter"),
    10_000,
  );
  // Sem configuracao lida ainda: o padrao do servidor (R$ 100).
  assert.equal(panelChangeLimit(null, "delivery"), 10_000);
});

test("notas sugeridas: as proximas de 20, 50, 100 e 200 que cabem no teto", () => {
  assert.deepEqual(changeSuggestions(3_750, 10_000), [4_000, 5_000, 10_000]);
  // R$ 80: so a de 100 (200 daria R$ 120 de troco, acima do teto de R$ 100).
  assert.deepEqual(changeSuggestions(8_000, 10_000), [10_000]);
  assert.deepEqual(changeSuggestions(3_000, 0), []);
  assert.deepEqual(changeSuggestions(0, 10_000), []);
});

test("entrega exige a forma; balcao nao", () => {
  const rules = { totalCents: 3_390, maxChangeCents: 10_000 };
  assert.deepEqual(paymentIssue(EMPTY_PAYMENT, { ...rules, required: true }), {
    key: "pickOne",
  });
  assert.equal(paymentIssue(EMPTY_PAYMENT, { ...rules, required: false }), null);
});

test("dinheiro: nota menor que o total e troco acima do teto barram o envio", () => {
  const rules = { totalCents: 3_390, maxChangeCents: 1_000, required: true };
  const cash = (cents) => ({
    paymentIntent: "CASH_ON_DELIVERY",
    cashTenderedCents: cents,
  });
  assert.deepEqual(paymentIssue(cash(2_000), rules), {
    key: "belowTotal",
    totalCents: 3_390,
  });
  assert.deepEqual(paymentIssue(cash(5_000), rules), {
    key: "aboveMax",
    maxChangeCents: 1_000,
  });
  assert.equal(paymentIssue(cash(4_000), rules), null);
  assert.equal(paymentIssue(cash(null), rules), null, "leva contado");
  assert.equal(changePreview(cash(4_000), 3_390), 610);
  assert.equal(changePreview(cash(null), 3_390), null);
});

test("o corpo so leva troco no dinheiro e nada sem escolha", () => {
  assert.equal(paymentBody(EMPTY_PAYMENT), undefined);
  assert.deepEqual(
    paymentBody({ paymentIntent: "CARD_ON_DELIVERY", cashTenderedCents: 5_000 }),
    { paymentIntent: "CARD_ON_DELIVERY", cashTenderedCents: null },
  );
  assert.deepEqual(
    paymentBody({ paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5_000 }),
    { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5_000 },
  );
});
