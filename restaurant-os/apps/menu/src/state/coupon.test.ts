import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_MONEY_INPUT_CENTS } from '../format.ts';
import {
  checkoutTotals,
  discountFor,
  serverUnderstandsCoupons,
  totalWithCoupon,
} from './coupon.ts';
import type { Quote } from '../api.ts';

/**
 * O CUPOM NA TELA. Estes casos existem porque esta e uma SEGUNDA copia da conta
 * que o servidor faz — e duas copias de uma conta de dinheiro so continuam
 * iguais se as duas tiverem teste.
 *
 * O que cada divergencia custaria, na ordem em que doi:
 *
 *   - arredondar para cima aqui e para baixo la: o botao promete um centavo a
 *     menos do que a conta cobra, em todo pedido com percentual quebrado;
 *   - deixar o desconto passar do subtotal: a tela mostra a entrega de graca e
 *     o servidor cobra a taxa;
 *   - zerar o desconto quando a regra nao veio: ele SOME da tela no caminho
 *     degradado, e o cliente envia achando que pagara mais.
 */

function cotacao(coupon: Quote['coupon'], totals?: Quote['totals']): Quote {
  return {
    address: {
      street: 'Rua da Prova',
      district: 'Centro',
      city: 'Sao Paulo',
      state: 'SP',
      postalCode: '01310100',
    },
    coordinate: { latitude: -23.55, longitude: -46.63 },
    precision: { source: 'GEOCODE', meters: 15, preciseEnough: true },
    delivery: {
      withinRange: true,
      feeCents: 800,
      distanceMeters: 2_000,
      etaMinutes: 25,
    },
    coupon,
    totals,
    quoteToken: 'token',
  };
}

test('percentual arredonda para BAIXO, como no servidor', () => {
  const off = discountFor(
    {
      type: 'PERCENT',
      percentOff: 15,
      amountOffCents: null,
      minSubtotalCents: 0,
    },
    { subtotalCents: 3_333, feeCents: 0 },
  );
  // 499,95 centavos. Para cima daria 500 e a tela prometeria um centavo a mais
  // de desconto do que a conta vai dar.
  assert.equal(off, 499);
});

test('o desconto nao passa da comida: a entrega continua sendo paga', () => {
  const off = discountFor(
    {
      type: 'FIXED',
      percentOff: null,
      amountOffCents: 5_000,
      minSubtotalCents: 0,
    },
    { subtotalCents: 3_000, feeCents: 800 },
  );
  assert.equal(off, 3_000);
  assert.equal(
    totalWithCoupon({ subtotalCents: 3_000, feeCents: 800, discountCents: off }),
    800,
  );
});

test('frete gratis tira exatamente a taxa', () => {
  const off = discountFor(
    {
      type: 'FREE_SHIPPING',
      percentOff: null,
      amountOffCents: null,
      minSubtotalCents: 8_000,
    },
    { subtotalCents: 8_000, feeCents: 1_250 },
  );
  assert.equal(off, 1_250);
});

test('abaixo do piso, o desconto e zero — e a tela nao promete nada', () => {
  const regra = {
    type: 'FREE_SHIPPING' as const,
    percentOff: null,
    amountOffCents: null,
    minSubtotalCents: 8_000,
  };
  assert.equal(discountFor(regra, { subtotalCents: 7_999, feeCents: 800 }), 0);
  assert.equal(discountFor(regra, { subtotalCents: 8_000, feeCents: 800 }), 800);
});

test('o desconto acompanha a sacola sem pedir outra cotacao', () => {
  const quote = cotacao({
    applied: true,
    code: 'BEMVINDO10',
    discountCents: 1_000,
    rule: {
      type: 'PERCENT',
      percentOff: 10,
      amountOffCents: null,
      minSubtotalCents: 0,
    },
  });

  // A cotacao foi feita com R$ 100 na sacola. O cliente acrescentou uma
  // sobremesa e agora sao R$ 130 — sem esta conta local, a tela mostraria o
  // desconto de R$ 10 ate alguem gastar outra cotacao paga da loja.
  const totais = checkoutTotals({
    subtotalCents: 13_000,
    feeCents: 800,
    quote,
  });
  assert.equal(totais.discountCents, 1_300);
  assert.equal(totais.totalCents, 12_500);
});

test('sem a regra, vale o valor congelado — o desconto nao some da tela', () => {
  // O caminho degradado: a loja estourou o teto de consultas pagas e o servidor
  // devolveu a cotacao que ela ja pagou, sem reenviar a regra.
  const quote = cotacao({
    applied: true,
    code: 'BEMVINDO10',
    discountCents: 1_000,
    rule: null,
  });
  const totais = checkoutTotals({
    subtotalCents: 10_000,
    feeCents: 800,
    quote,
  });
  assert.equal(totais.discountCents, 1_000);
  assert.equal(totais.totalCents, 9_800);
});

test('cupom recusado nao desconta nada', () => {
  const quote = cotacao({
    applied: false,
    code: null,
    discountCents: 0,
    rule: null,
  });
  const totais = checkoutTotals({
    subtotalCents: 10_000,
    feeCents: 800,
    quote,
  });
  assert.equal(totais.discountCents, 0);
  assert.equal(totais.totalCents, 10_800);
});

test('sem cotacao nenhuma, a conta e subtotal + taxa', () => {
  const totais = checkoutTotals({
    subtotalCents: 10_000,
    feeCents: 0,
    quote: null,
  });
  assert.equal(totais.discountCents, 0);
  assert.equal(totais.totalCents, 10_000);
});

test('total acima do teto monetario de entrada falha fechado', () => {
  assert.throws(() =>
    totalWithCoupon({
      subtotalCents: MAX_MONEY_INPUT_CENTS,
      feeCents: 1,
      discountCents: 0,
    }),
  );
});

test('o campo do cupom so aparece quando o servidor devolve o eco', () => {
  // Uma rota que ainda nao repassa `subtotalCents` devolve zero no eco. Oferecer
  // o campo contra ela faria TODO codigo — inclusive os validos — responder
  // "nao foi possivel aplicar", e o cliente concluiria que a promocao que ele
  // viu no Instagram e mentira da loja.
  assert.equal(serverUnderstandsCoupons(null), false);
  assert.equal(serverUnderstandsCoupons(cotacao(null)), false);
  assert.equal(
    serverUnderstandsCoupons(
      cotacao(null, {
        subtotalCents: 0,
        feeCents: 800,
        discountCents: 0,
        totalCents: 800,
      }),
    ),
    false,
  );
  assert.equal(
    serverUnderstandsCoupons(
      cotacao(null, {
        subtotalCents: 10_000,
        feeCents: 800,
        discountCents: 0,
        totalCents: 10_800,
      }),
    ),
    true,
  );
});
