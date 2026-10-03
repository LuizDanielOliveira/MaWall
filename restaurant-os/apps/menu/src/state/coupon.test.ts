import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_MONEY_INPUT_CENTS } from '../format.ts';
import {
  checkoutTotals,
  discountFor,
  serverUnderstandsCoupons,
  totalWithCoupon,
  couponNeedsRefresh,
  requestedCouponApplied,
  restoreCouponRule,
  askedCouponOf,
  couponRefusalOf,
  couponRefusalText,
  couponSelectionState,
  couponMissingCents,
  couponFloors,
  normalizeCouponCode,
  rememberAskedCoupon,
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

test('a product reward never discounts another product with the same subtotal', () => {
  const quote = cotacao({ applied: true, code: 'CLUBE-VALE', discountCents: 800, rule: { type: 'FIXED', percentOff: null, amountOffCents: 800, minSubtotalCents: 0, rewardProductId: 'p-reward' } });
  const totals = { subtotalCents: 4000, feeCents: 500, quote };
  assert.equal(checkoutTotals(totals).discountCents, 0);
  assert.equal(checkoutTotals({ ...totals, items: [{ productId: 'p-other', quantity: 1 }] }).discountCents, 0);
  assert.equal(checkoutTotals({ ...totals, items: [{ productId: 'p-reward', quantity: 1 }] }).discountCents, 800);
});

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

test('an automatic free shipping fallback does not accept an invalid typed code', () => {
  const automatic = cotacao({ applied: true, code: 'FRETECASA', discountCents: 800,
    rule: { type: 'FREE_SHIPPING', percentOff: null, amountOffCents: null, minSubtotalCents: 0 } });
  assert.equal(requestedCouponApplied('INVALID', automatic), false);
  assert.equal(requestedCouponApplied('', automatic), false);
  assert.equal(requestedCouponApplied(' frête casa ', automatic), true);
  assert.equal(requestedCouponApplied('FRETECASA', cotacao({ ...automatic.coupon!, applied: false })), false);
});

test('a degraded coupon cannot crash a reduced basket or silently authorize its stale total', () => {
  const quote = cotacao({ applied: true, code: 'FIXO', discountCents: 2_000, rule: null },
    { subtotalCents: 3_000, feeCents: 800, discountCents: 2_000, totalCents: 1_800 });
  assert.equal(couponNeedsRefresh(quote, 3_000), false);
  assert.equal(couponNeedsRefresh(quote, 500), true);
  assert.equal(checkoutTotals({ subtotalCents: 500, feeCents: 800, quote }).totalCents, 0);
});

test('restore the known coupon rule only for the same degraded quote', () => {
  const previous = cotacao({ applied: true, code: 'CASA10', discountCents: 1_000,
    rule: { type: 'PERCENT', percentOff: 10, amountOffCents: null, minSubtotalCents: 5_000 } },
    { subtotalCents: 10_000, feeCents: 800, discountCents: 1_000, totalCents: 9_800 });
  const degraded = { ...previous, coupon: { ...previous.coupon!, rule: null } };
  const restored = restoreCouponRule(previous, degraded);
  assert.equal(restored.coupon!.rule, previous.coupon!.rule);
  assert.equal(checkoutTotals({ subtotalCents: 13_000, feeCents: 800, quote: restored }).discountCents, 1_300);
  assert.equal(couponNeedsRefresh(restored, 13_000), false);
  assert.equal(restoreCouponRule(undefined, degraded), degraded);
  const different = { ...degraded, coupon: { ...degraded.coupon, code: 'OTHER' } };
  assert.equal(restoreCouponRule(previous, different), different);
  const changed = { ...degraded, totals: { ...degraded.totals!, subtotalCents: 20_000 } };
  assert.equal(restoreCouponRule(previous, changed), changed);
  const changedFee = { ...degraded, delivery: { ...degraded.delivery, feeCents: 900 } };
  assert.equal(restoreCouponRule(previous, changedFee), changedFee);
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

/*
 * O CUPOM ESCOLHIDO PERANTE A COTACAO (02/10/2026). O defeito de 01/10: o
 * codigo escolhido era apagado pela troca de modalidade, as cotacoes do login
 * sairam sem ele e o pedido nasceu pelo preco cheio — calado. Agora o estado e
 * DERIVADO da cotacao da tela e do codigo que ELA perguntou.
 */
test('o cupom escolhido so e "aplicado" quando o token o carrega, e so e "recusado" pela cotacao que perguntou por ele', () => {
  assert.deepEqual(couponSelectionState('', null), { kind: 'none' });
  assert.deepEqual(couponSelectionState('  ', cotacao(null)), { kind: 'none' });
  // Escolhido no pop-up, sem cotacao ainda: conferindo.
  assert.deepEqual(couponSelectionState('bemvindo10', null), { kind: 'pending', code: 'BEMVINDO10' });

  const aplicado = cotacao({ applied: true, code: 'BEMVINDO10', discountCents: 300, rule: null });
  // Aplicado vale venha a cotacao de onde vier: o token carrega o codigo.
  assert.deepEqual(couponSelectionState(' bem vindo10 ', aplicado), { kind: 'applied', code: 'BEMVINDO10' });

  // A cotacao do login que saiu SEM o codigo nao fala por ele: conferindo,
  // nunca "recusado" e nunca o preco cheio calado.
  const semCupom = cotacao(null);
  rememberAskedCoupon(semCupom, '');
  assert.deepEqual(couponSelectionState('BEMVINDO10', semCupom), { kind: 'pending', code: 'BEMVINDO10' });
  // Sem registro (outra porta) tambem nao decide.
  assert.deepEqual(couponSelectionState('BEMVINDO10', cotacao({ applied: false, code: null, discountCents: 0, rule: null })),
    { kind: 'pending', code: 'BEMVINDO10' });

  // Perguntada COM o codigo e recusada: recusado, com o motivo da conta dona.
  const recusada = cotacao({ applied: false, code: null, discountCents: 0, rule: null, reason: 'FIRST_ORDER_ONLY' });
  rememberAskedCoupon(recusada, 'bemvindo10');
  assert.equal(askedCouponOf(recusada), 'BEMVINDO10');
  const recusa = couponSelectionState('BEMVINDO10', recusada);
  assert.deepEqual(recusa, { kind: 'refused', code: 'BEMVINDO10', reason: 'FIRST_ORDER_ONLY' });
  assert.deepEqual(couponRefusalOf(recusa), { code: 'BEMVINDO10', reason: 'FIRST_ORDER_ONLY' });
  assert.equal(couponRefusalText('FIRST_ORDER_ONLY'), 'Só no 1º pedido — esta conta ou este telefone já fez pedido aqui');
  assert.equal(couponRefusalText('PER_CUSTOMER_LIMIT'), 'Você já usou este cupom o máximo de vezes');

  // Anonimo: sem motivo (nenhum oraculo) — a frase generica de sempre.
  const anonima = cotacao({ applied: false, code: null, discountCents: 0, rule: null });
  rememberAskedCoupon(anonima, 'BEMVINDO10');
  assert.deepEqual(couponSelectionState('BEMVINDO10', anonima), { kind: 'refused', code: 'BEMVINDO10', reason: null });
  assert.match(couponRefusalText(null), /Confira o código com a loja/);
  // Motivo desconhecido de uma API futura vira "sem motivo", nunca erro.
  const futura = cotacao({ applied: false, code: null, discountCents: 0, rule: null, reason: 'NOVO_MOTIVO' as never });
  rememberAskedCoupon(futura, 'BEMVINDO10');
  assert.deepEqual(couponSelectionState('BEMVINDO10', futura), { kind: 'refused', code: 'BEMVINDO10', reason: null });

  // A promocao automatica no lugar do codigo pedido NAO e o codigo pedido.
  const automatica = cotacao({ applied: true, code: 'FRETEGRATIS', discountCents: 800, rule: null });
  rememberAskedCoupon(automatica, 'BEMVINDO10');
  assert.deepEqual(couponSelectionState('BEMVINDO10', automatica), { kind: 'refused', code: 'BEMVINDO10', reason: null });
  // E sem codigo escolhido ela continua sendo so a promocao da casa.
  assert.deepEqual(couponSelectionState('', automatica), { kind: 'none' });

  // Tirar um recusado reaproveita a mesma cotacao: o token nunca o carregou.
  rememberAskedCoupon(recusada, '');
  assert.deepEqual(couponSelectionState('', recusada), { kind: 'none' });
  assert.equal(normalizeCouponCode(' Bem Vindo10 '), 'BEMVINDO10');
});

test('c7: a recusa por piso diz QUANTO falta, com o subtotal que a propria cotacao ecoou', () => {
  const totals = { subtotalCents: 3_200, feeCents: 0, discountCents: 0, totalCents: 3_200 } as Quote['totals'];
  const abaixo = cotacao({ applied: false, code: null, discountCents: 0, rule: null, reason: 'MIN_SUBTOTAL', minSubtotalCents: 4_000 }, totals);
  rememberAskedCoupon(abaixo, 'CASA40');
  assert.equal(couponMissingCents(abaixo), 800);
  const recusa = couponSelectionState('CASA40', abaixo);
  assert.deepEqual(recusa, { kind: 'refused', code: 'CASA40', reason: 'MIN_SUBTOTAL', missingCents: 800 });
  assert.deepEqual(couponRefusalOf(recusa), { code: 'CASA40', reason: 'MIN_SUBTOTAL', missingCents: 800 });
  assert.equal(couponRefusalText('MIN_SUBTOTAL', 'R$ 8,00'), 'Faltam R$ 8,00 em itens para este cupom valer');
  // Sem o valor formatado, a frase de sempre.
  assert.equal(couponRefusalText('MIN_SUBTOTAL'), 'Falta valor em itens para este cupom valer');
  // API anterior (sem o piso): igual a antes, sem campo novo na recusa.
  const antiga = cotacao({ applied: false, code: null, discountCents: 0, rule: null, reason: 'MIN_SUBTOTAL' }, totals);
  rememberAskedCoupon(antiga, 'CASA40');
  assert.deepEqual(couponSelectionState('CASA40', antiga), { kind: 'refused', code: 'CASA40', reason: 'MIN_SUBTOTAL' });
  // Cotacao velha (o subtotal ja cobre o piso) ou outro motivo: nada de "faltam".
  assert.equal(couponMissingCents(cotacao({ applied: false, code: null, discountCents: 0, rule: null, reason: 'MIN_SUBTOTAL', minSubtotalCents: 3_000 }, totals)), null);
  const outro = cotacao({ applied: false, code: null, discountCents: 0, rule: null, reason: 'FIRST_ORDER_ONLY', minSubtotalCents: 4_000 }, totals);
  rememberAskedCoupon(outro, 'CASA40');
  assert.deepEqual(couponSelectionState('CASA40', outro), { kind: 'refused', code: 'CASA40', reason: 'FIRST_ORDER_ONLY' });
});

/*
 * M6 (revisao de UX da R1): o VISITANTE nao recebe o motivo (o anonimo segue
 * sem oraculo), mas o piso e PUBLICO — a lista de cupons e o cupom de
 * boas-vindas o mostram a qualquer um. Na recusa sem motivo, com um piso ja
 * visto acima do subtotal que a cotacao ecoou, a sacola diz quanto falta.
 */
test('M6: visitante com piso publico conhecido ouve quanto falta, e nao "pode ter vencido"', () => {
  const totals = { subtotalCents: 3_200, feeCents: 0, discountCents: 0, totalCents: 3_200 } as Quote['totals'];
  const recusa = cotacao({ applied: false, code: null, discountCents: 0, rule: null }, totals);
  rememberAskedCoupon(recusa, 'MINIMO50');
  // Sem piso conhecido: a frase generica de sempre.
  assert.deepEqual(couponSelectionState('MINIMO50', recusa), { kind: 'refused', code: 'MINIMO50', reason: null });
  assert.equal(couponRefusalText(null), 'Confira o código com a loja: ele pode ter vencido, ter acabado ou não valer para este pedido.');
  couponFloors.set('MINIMO50', 5_000);
  try {
    const state = couponSelectionState('MINIMO50', recusa);
    assert.deepEqual(state, { kind: 'refused', code: 'MINIMO50', reason: null, missingCents: 1_800 });
    assert.equal(couponRefusalText(null, 'R$ 18,00'), 'Faltam R$ 18,00 em itens para este cupom valer');
    // O subtotal ja cobre o piso: a recusa e por outra coisa, e a frase volta a generica.
    const coberta = cotacao({ applied: false, code: null, discountCents: 0, rule: null }, { ...totals, subtotalCents: 6_000 } as Quote['totals']);
    rememberAskedCoupon(coberta, 'MINIMO50');
    assert.deepEqual(couponSelectionState('MINIMO50', coberta), { kind: 'refused', code: 'MINIMO50', reason: null });
  } finally { couponFloors.delete('MINIMO50'); }
});
