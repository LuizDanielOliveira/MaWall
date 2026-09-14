import assert from "node:assert/strict";
import test from "node:test";

import {
  PUBLIC_LINK_COUPON,
  PUBLIC_LINK_JOURNEY_IDS,
  driveDeliveryToCheckout,
  publicLinkRules,
} from "../check-menu-browser-quality.mjs";

/*
 * As regras puras do dublê do link publico (parede BLK-PUBLIC-LINK-001). A
 * fabrica `publicLinkRules` e serializada e injetada na pagina: o que este
 * arquivo prova e literalmente o que o navegador executa nos percursos
 * `coupon-applied`, `coupon-refused` e `voucher-on-delivery`.
 */
const rules = publicLinkRules(PUBLIC_LINK_COUPON);

test("o cupom conhecido e aplicado com a regra PERCENT e desconto arredondado para baixo", () => {
  const coupon = rules.quoteCoupon("QUALIDADE10", 2_999);
  assert.deepEqual(coupon, {
    applied: true,
    code: "QUALIDADE10",
    // 10% de 2999 = 299,9 -> 299 (a mesma conta de discountFor em coupon.ts)
    discountCents: 299,
    rule: {
      type: "PERCENT",
      percentOff: 10,
      minSubtotalCents: 0,
      amountOffCents: null,
    },
  });
});

test("o codigo e normalizado como o servidor faz: espacos e caixa nao contam", () => {
  assert.equal(rules.quoteCoupon("  qualidade10 ", 1_000).applied, true);
});

test("qualquer outro codigo e recusado com a resposta unica do contrato", () => {
  const refused = {
    applied: false,
    code: null,
    discountCents: 0,
    rule: null,
  };
  assert.deepEqual(rules.quoteCoupon("EXPIRADO", 2_999), refused);
  assert.deepEqual(rules.quoteCoupon("", 2_999), refused);
  assert.deepEqual(rules.quoteCoupon(undefined, 2_999), refused);
  assert.deepEqual(rules.quoteCoupon(null, 2_999), refused);
});

test("sem subtotal nao ha desconto: sacola vazia ou eco ausente recusam", () => {
  assert.equal(rules.quoteCoupon("QUALIDADE10", 0).applied, false);
  assert.equal(rules.quoteCoupon("QUALIDADE10", undefined).applied, false);
  assert.equal(rules.quoteCoupon("QUALIDADE10", -5).applied, false);
  assert.equal(rules.quoteCoupon("QUALIDADE10", 12.5).applied, false);
});

test("o token da cotacao leva o cupom dentro, e so ele: o corpo do pedido nao tem codigo", () => {
  const applied = rules.quoteCoupon("QUALIDADE10", 2_990);
  const refused = rules.quoteCoupon("EXPIRADO", 2_990);
  assert.equal(
    rules.quoteToken("PICKUP", applied),
    "quality-quote-token-PICKUP+coupon:QUALIDADE10",
  );
  assert.equal(
    rules.quoteToken("DELIVERY", refused),
    "quality-quote-token-DELIVERY",
  );
  assert.equal(
    rules.couponFromToken("quality-quote-token-PICKUP+coupon:QUALIDADE10"),
    "QUALIDADE10",
  );
  assert.equal(rules.couponFromToken("quality-quote-token-PICKUP"), null);
  assert.equal(rules.couponFromToken("outro-token"), null);
  assert.equal(rules.couponFromToken(undefined), null);
});

test("o livro do pedido desconta so o cupom que veio no token, e nunca a taxa de entrega", () => {
  const token = rules.quoteToken(
    "DELIVERY",
    rules.quoteCoupon("QUALIDADE10", 2_990),
  );
  const withCoupon = rules.orderOutcome(
    { quoteToken: token, paymentIntent: "CASH_ON_DELIVERY" },
    2_990,
    790,
  );
  assert.deepEqual(withCoupon, {
    paymentIntent: "CASH_ON_DELIVERY",
    quoteToken: token,
    couponCode: "QUALIDADE10",
    subtotalCents: 2_990,
    feeCents: 790,
    discountCents: 299,
    totalCents: 2_990 + 790 - 299,
  });
  // Um `couponCode` solto no corpo NAO vale — como no servidor, que so le o
  // cupom de dentro do token assinado.
  const loose = rules.orderOutcome(
    { couponCode: "QUALIDADE10", quoteToken: "quality-quote-token-PICKUP" },
    2_990,
    0,
  );
  assert.equal(loose.couponCode, null);
  assert.equal(loose.discountCents, 0);
  assert.equal(loose.totalCents, 2_990);
  const none = rules.orderOutcome({}, 2_990, 790);
  assert.equal(none.couponCode, null);
  assert.equal(none.quoteToken, null);
  assert.equal(none.totalCents, 3_780);
});

test("a forma de pagamento pedida e registrada como veio, e ausente vira null", () => {
  assert.equal(
    rules.orderOutcome({ paymentIntent: "VOUCHER_ON_DELIVERY" }, 1_000, 790)
      .paymentIntent,
    "VOUCHER_ON_DELIVERY",
  );
  assert.equal(rules.orderOutcome({}, 1_000, 0).paymentIntent, null);
  assert.equal(
    rules.orderOutcome({ paymentIntent: "" }, 1_000, 0).paymentIntent,
    null,
  );
  assert.equal(
    rules.orderOutcome({ paymentIntent: 42 }, 1_000, 0).paymentIntent,
    null,
  );
});

test("a fabrica e autocontida: serializada, reconstruida e ainda a mesma regra", () => {
  // E assim que ela viaja para dentro da pagina (deterministicEnvironmentSource).
  const rebuilt = new Function(
    `return (${publicLinkRules.toString()})(${JSON.stringify(PUBLIC_LINK_COUPON)});`,
  )();
  assert.deepEqual(
    rebuilt.quoteCoupon("QUALIDADE10", 2_999),
    rules.quoteCoupon("QUALIDADE10", 2_999),
  );
  assert.deepEqual(
    rebuilt.orderOutcome({ paymentIntent: "VOUCHER_ON_DELIVERY" }, 500, 790),
    rules.orderOutcome({ paymentIntent: "VOUCHER_ON_DELIVERY" }, 500, 790),
  );
  assert.equal(
    rebuilt.couponFromToken(
      rebuilt.quoteToken("PICKUP", rebuilt.quoteCoupon("qualidade10", 100)),
    ),
    "QUALIDADE10",
  );
});

test("os tres percursos da parede sao os que o registro nomeia", () => {
  assert.deepEqual(
    [...PUBLIC_LINK_JOURNEY_IDS],
    ["coupon-applied", "coupon-refused", "voucher-on-delivery"],
  );
});

for (const priorQuotes of [0, 1]) {
  for (const adjustPin of [false, true]) {
    test(`entrega completa CEP e numero antes de esperar resposta (anteriores=${priorQuotes}, pino=${adjustPin})`, async () => {
      let quotes = priorQuotes;
      let postalCode = "";
      let number = "";
      let resolved = false;
      let submitted = false;
      const waited = [];
      const session = {
        async visible() { return false; },
        async probe() {},
        async waitFor(selector) {
          if (selector === ".shop-resolved" || selector === ".shop-quote") {
            assert.equal(postalCode, "01001000", "nao esperar endereco sem CEP");
            assert.equal(number, "1024", "nao esperar endereco sem numero");
            assert.equal(resolved, true);
          }
        },
        async tap(selector) {
          if (selector === ".shop-bar button[type='submit']") {
            assert.equal(resolved, true);
            assert.equal(quotes, priorQuotes + 1 + Number(adjustPin));
            submitted = true;
          }
        },
        async tapByText(_selector, text) {
          if (text === "Confirmar ponto") {
            assert.equal(resolved, true);
            quotes++;
          }
        },
        async fill(selector, value) {
          if (selector.includes("postal-code")) {
            postalCode = value;
            return; // CEP sozinho nao dispara cotacao.
          }
          assert.match(selector, /inputmode='numeric'/u);
          number = value;
          assert.equal(postalCode.length, 8);
          // O fill real termina com blur, gatilho do numero no AddressStep.
          quotes++;
          resolved = true;
        },
        async quoteCount() { return quotes; },
        async waitForQuote(expected, { requireCta }) {
          assert.equal(requireCta, true);
          assert.equal(resolved, true, "resposta anterior de retirada nao serve");
          assert.equal(quotes, expected);
          waited.push(expected);
        },
        async recordPinAvailability() { return { adjustable: true }; },
        mark() {},
        measureFrom() {},
      };
      await driveDeliveryToCheckout(session, { adjustPin });
      assert.equal(submitted, true);
      assert.deepEqual(waited, adjustPin
        ? [priorQuotes + 1, priorQuotes + 2]
        : [priorQuotes + 1]);
    });
  }
}
