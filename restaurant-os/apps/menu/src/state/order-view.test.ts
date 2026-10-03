import assert from 'node:assert/strict';
import test from 'node:test';
import { doneViewFor } from './order-view.ts';

/**
 * QUAL TELA DESENHA O PEDIDO — a matriz (revisao de engenharia da R3, E9).
 *
 * E o caminho do Pix pago: a regra que manda o pedido para a `PixScreen`
 * (copia-e-cola) ou para o acompanhamento. Ate a R3 so uma expressao regular
 * sobre o JSX do App a prendia. `pixCode` e o bloco do copia-e-cola que o
 * `DoneScreen` monta: ele so existe com a frase de pagamento nula (nunca para
 * cartao, pago, estornado ou vencido) — por isso os estados sem codigo usam
 * `null`, como o `DoneScreen` entrega.
 */
const CODE = 'copia-e-cola';
const view = (overrides: Partial<Parameters<typeof doneViewFor>[0]>) => ({
  pixCode: null,
  onlineMethod: null,
  awaitingPayment: false,
  paymentStatus: null,
  ...overrides,
}) as Parameters<typeof doneViewFor>[0];

test('avaliacao aberta vence tudo: a tela de avaliar', () => {
  assert.equal(doneViewFor(view({ pixCode: CODE, onlineMethod: 'PIX', paymentStatus: 'PENDING' }), true), 'rate');
});

test('codigo pagavel em maos SEMPRE abre o Pix', () => {
  assert.equal(doneViewFor(view({ pixCode: CODE, onlineMethod: 'PIX', paymentStatus: 'PENDING', awaitingPayment: true }), false), 'pix');
  // O estado estranho: o servidor diz `paymentStatus: null` e a aba guarda o QR.
  assert.equal(doneViewFor(view({ pixCode: CODE, paymentStatus: null }), false), 'pix');
  // Quem reabriu o link nao sabe a forma (`onlineMethod: null`), mas o codigo esta ai.
  assert.equal(doneViewFor(view({ pixCode: CODE, onlineMethod: null, paymentStatus: 'PENDING' }), false), 'pix');
});

test('Pix esperando pagamento sem codigo nesta aba tambem abre a tela do Pix (com a frase no lugar do codigo)', () => {
  assert.equal(doneViewFor(view({ onlineMethod: 'PIX', awaitingPayment: true }), false), 'pix');
  assert.equal(doneViewFor(view({ onlineMethod: 'PIX', paymentStatus: 'PENDING' }), false), 'pix');
  // Desfecho ruim com o Pix ainda PENDING: a frase de pagamento ja nao e nula
  // (sem codigo), e a tela continua a do Pix, como antes da R3.
  assert.equal(doneViewFor(view({ onlineMethod: 'PIX', paymentStatus: 'PENDING', awaitingPayment: false }), false), 'pix');
});

test('cartao, em qualquer estado, vai ao acompanhamento (nunca tem codigo)', () => {
  for (const paymentStatus of [null, 'PENDING', 'PAID', 'EXPIRED', 'REFUNDED', 'REFUND_PENDING'] as const) {
    assert.equal(doneViewFor(view({ onlineMethod: 'CARD', paymentStatus, awaitingPayment: true }), false), 'tracking', String(paymentStatus));
  }
});

test('Pix pago, vencido ou estornado vai ao acompanhamento', () => {
  for (const paymentStatus of ['PAID', 'EXPIRED', 'REFUNDED', 'REFUND_PENDING'] as const) {
    assert.equal(doneViewFor(view({ onlineMethod: 'PIX', paymentStatus }), false), 'tracking', paymentStatus);
  }
});

test('pedido sem pagamento online vai ao acompanhamento', () => {
  assert.equal(doneViewFor(view({}), false), 'tracking');
  assert.equal(doneViewFor(view({ paymentStatus: 'PENDING' }), false), 'tracking');
});
