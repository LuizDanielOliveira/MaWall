import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { SHOP_REFUSED, ShopError } from '../api.ts';
import { t } from '../strings.ts';
import {
  CHECKOUT_FAILURE_CODES,
  describeCheckoutFailure,
  hasServerVerdict,
} from './checkout-failure.ts';

/**
 * A frase do checkout nasce do `code`, nunca do status — e nunca do
 * transporte (auditoria de microcopy, 02/09/2026).
 */

const ctx = { delivering: false, hasActiveOrder: false };

/** Erro como `attempt()` em api.ts o constroi: `userMessage` so com frase do corpo. */
function shopError(
  status: number,
  {
    kind = 'validation',
    code = `http_${status}`,
    userMessage = null,
    retryAfterSeconds = null,
    message = userMessage ?? 'unavailable',
  }: {
    kind?: ShopError['kind'];
    code?: string;
    userMessage?: string | null;
    retryAfterSeconds?: number | null;
    message?: string;
  } = {},
) {
  return new ShopError(
    status,
    message,
    retryAfterSeconds,
    kind,
    code,
    null,
    userMessage,
  );
}

const TRANSPORTE = /^(unavailable|malformed|timeout|network_failure|offline|HTTP \d+|http_\d+)$/;

test('rejeição da conta de pagamento não culpa o cartão nem o endereço', () => {
  const error = shopError(422, {
    code: CHECKOUT_FAILURE_CODES.paymentAccount,
    userMessage: 'Conta incompatível.',
  });
  assert.equal(hasServerVerdict(error), true);
  for (const delivering of [true, false]) {
    const copy = describeCheckoutFailure(error, { ...ctx, delivering });
    assert.match(copy!.title, /conta conectada/);
    assert.match(copy!.hint!, /outra forma de pagamento/);
    assert.notEqual(copy!.title, t.errors.quoteStale);
    assert.notEqual(copy!.title, t.errors.cardDeclined);
  }
});

test('cartão não processado oferece outra forma sem inventar recusa do banco ou problema no endereço', () => {
  const error = shopError(422, {
    code: CHECKOUT_FAILURE_CODES.cardMethodUnresolved,
    userMessage: 'Cannot infer Payment Method. 2131',
  });
  assert.equal(hasServerVerdict(error), true);
  for (const delivering of [true, false]) {
    const copy = describeCheckoutFailure(error, { ...ctx, delivering });
    assert.equal(copy?.title, t.errors.cardMethodUnresolved);
    assert.match(copy!.hint!, /outra forma de pagamento/);
    assert.doesNotMatch(`${copy!.title} ${copy!.hint}`, /2131|infer|banco|estorno|devolv/i);
    assert.notEqual(copy!.title, t.errors.quoteStale);
    assert.notEqual(copy!.title, t.errors.cardDeclined);
  }
});

test('coupon 422 directs the customer to the coupon even during delivery', () => {
  for (const delivering of [true, false]) {
    const copy = describeCheckoutFailure(shopError(422, {
      code: CHECKOUT_FAILURE_CODES.coupon, userMessage: 'Confira ou remova o cupom.',
    }), { ...ctx, delivering });
    assert.equal(copy?.title, 'Confira ou remova o cupom.');
    assert.equal(copy?.hint, t.errors.couponUnavailableHint);
    assert.notEqual(copy?.title, t.errors.quoteStale);
  }
  assert.equal(describeCheckoutFailure(shopError(422, {
    code: CHECKOUT_FAILURE_CODES.coupon,
  }), { ...ctx, delivering: true })?.title, t.coupon.refused);
});

test('string de transporte nunca vira titulo: sem veredito, a tela nao fala', () => {
  const casos = [
    shopError(503, { kind: 'unavailable', message: 'unavailable' }),
    shopError(502, { kind: 'malformed', code: 'unexpected_content_type', message: 'malformed' }),
    shopError(0, { kind: 'timeout', code: 'request_timeout', message: 'timeout' }),
    shopError(0, { kind: 'network', code: 'network_failure', message: 'network_failure' }),
    shopError(500, { kind: 'unavailable', message: 'HTTP 500' }),
  ];
  for (const error of casos) {
    assert.match(error.message, TRANSPORTE, 'fixture representa o transporte');
    assert.equal(error.userMessage, null);
    const copy = describeCheckoutFailure(error, ctx);
    assert.equal(copy, null, `${error.message}: quem fala e o bloco de transacao unknown`);
  }
});

test('titulo nunca e uma palavra de transporte nem nome de cabecalho, mesmo com status 4xx', () => {
  const casos = [
    shopError(403, { kind: 'permission', message: 'HTTP 403' }),
    shopError(409, { kind: 'conflict', message: 'HTTP 409' }),
    shopError(400, { message: 'HTTP 400' }),
    shopError(409, {
      kind: 'conflict',
      code: CHECKOUT_FAILURE_CODES.idempotency,
      userMessage: 'Idempotency-Key deve ser igual ao clientRequestId deste pedido.',
    }),
  ];
  for (const error of casos) {
    const copy = describeCheckoutFailure(error, ctx);
    assert.ok(copy, `${error.code}: 4xx e veredito, precisa de frase`);
    assert.doesNotMatch(copy.title, TRANSPORTE);
    assert.doesNotMatch(copy.title, /Idempotency-Key|clientRequestId/);
    assert.ok(copy.hint, `${error.code}: toda recusa diz o proximo passo`);
  }
  const chave = describeCheckoutFailure(
    shopError(409, {
      kind: 'conflict',
      code: CHECKOUT_FAILURE_CODES.idempotency,
      userMessage: 'Idempotency-Key deve ser igual ao clientRequestId deste pedido.',
    }),
    ctx,
  );
  assert.equal(chave?.title, t.errors.sendRefused);
  assert.equal(chave?.hint, t.errors.sendRefusedHint);
});

test('409 ramifica pelo code: so loja fechada recebe a dica de loja fechada', () => {
  const pix = describeCheckoutFailure(
    shopError(409, {
      kind: 'conflict',
      code: CHECKOUT_FAILURE_CODES.payment,
      userMessage: 'O Pix online não está disponível agora. Escolha outra forma de pagamento e envie de novo — nada foi cobrado e sua sacola continua igual.',
    }),
    ctx,
  );
  assert.match(pix!.title, /Pix online/);
  assert.equal(pix!.hint, t.errors.paymentUnavailableHint);
  assert.notEqual(pix!.hint, t.errors.storeClosedHint);

  const entrega = describeCheckoutFailure(
    shopError(409, {
      kind: 'conflict',
      code: CHECKOUT_FAILURE_CODES.fulfillment,
      userMessage: 'A entrega não está disponível agora. Você ainda pode retirar no balcão.',
    }),
    ctx,
  );
  assert.equal(entrega!.hint, t.errors.fulfillmentUnavailableHint);

  const fechada = describeCheckoutFailure(
    shopError(409, {
      kind: 'conflict',
      code: CHECKOUT_FAILURE_CODES.storeClosed,
      userMessage: 'A loja está fechada no momento. Voltamos a receber hoje às 18:00.',
    }),
    ctx,
  );
  assert.match(fechada!.title, /fechada/);
  assert.equal(fechada!.hint, t.errors.storeClosedHint);

  // 409 desconhecido com frase do servidor: a frase e o titulo, dica generica.
  const outro = describeCheckoutFailure(
    shopError(409, { kind: 'conflict', code: 'PUBLIC_ORDER_SOMETHING_ELSE', userMessage: 'Este pedido já foi enviado com outro conteúdo' }),
    ctx,
  );
  assert.equal(outro!.title, 'Este pedido já foi enviado com outro conteúdo');
  assert.equal(outro!.hint, t.errors.serverRefusedHint);
  assert.notEqual(outro!.hint, t.errors.storeClosedHint);
});

test('400 ramifica pelo code: captcha nao manda revisar a sacola', () => {
  const captcha = describeCheckoutFailure(
    shopError(400, { code: CHECKOUT_FAILURE_CODES.captcha, userMessage: 'Precisamos confirmar que é você.' }),
    ctx,
  );
  assert.equal(captcha!.title, t.errors.captcha);
  assert.equal(captcha!.hint, t.errors.captchaHint);
  assert.notEqual(captcha!.hint, t.errors.itemGoneHint);

  const item = describeCheckoutFailure(
    shopError(400, { code: CHECKOUT_FAILURE_CODES.itemGone, userMessage: 'Um item da sacola não está mais disponível.' }),
    ctx,
  );
  assert.equal(item!.hint, t.errors.itemGoneHint);

  const minimo = describeCheckoutFailure(
    shopError(400, { code: CHECKOUT_FAILURE_CODES.belowMinimum, userMessage: 'x' }),
    ctx,
  );
  assert.equal(minimo!.title, t.errors.minimumOrder);

  // 400 sem code e sem frase: nunca "HTTP 400"; nunca a dica errada da sacola.
  const cru = describeCheckoutFailure(shopError(400, { message: 'HTTP 400' }), ctx);
  assert.equal(cru!.title, t.errors.network);
});

test('limite de tentativas diz se ha cobranca em aberto e quanto esperar', () => {
  const error = shopError(429, {
    kind: 'rate',
    code: CHECKOUT_FAILURE_CODES.attempts,
    userMessage: 'Muitas tentativas de pagamento em pouco tempo.',
    retryAfterSeconds: 300,
  });
  // A frase cabe em duas linhas a 360 px desde 03/10/2026 (pedido do dono),
  // mas as verdades continuam as mesmas: sem pedido em andamento NADA foi
  // cobrado e ha quanto esperar; com pedido em andamento so ESTA tentativa nao
  // foi cobrada e o lugar de pagar e o pedido que ja existe, nunca um novo.
  const sem = describeCheckoutFailure(error, { ...ctx, hasActiveOrder: false });
  assert.equal(sem!.title, t.errors.tooManyAttempts);
  assert.match(sem!.hint!, /Nada foi cobrado/);
  assert.match(sem!.hint!, /5 minutos/);
  assert.match(sem!.hint!, /pague na entrega/);

  const com = describeCheckoutFailure(error, { ...ctx, hasActiveOrder: true });
  // "Confira", e nao "pague": o pedido em andamento pode ser em dinheiro ou
  // ja pago (revisao de UX da R3, m8).
  assert.match(com!.hint!, /Este envio não foi cobrado/);
  assert.match(com!.hint!, /Confira o pedido em andamento/);
  assert.doesNotMatch(com!.hint!, /Nada foi cobrado/);

  // Sem Retry-After a tela nao inventa tempo.
  const semEspera = describeCheckoutFailure(
    shopError(429, { kind: 'rate', code: CHECKOUT_FAILURE_CODES.attempts, userMessage: 'x' }),
    ctx,
  );
  assert.match(semEspera!.hint!, /alguns minutos/);
});

test('503 com code e veredito (loja lotada), 503 vazio nao e', () => {
  const lotada = shopError(503, {
    kind: 'unavailable',
    code: CHECKOUT_FAILURE_CODES.capacity,
    userMessage: 'A loja recebeu muitos pedidos agora.',
    retryAfterSeconds: 240,
  });
  assert.equal(hasServerVerdict(lotada), true);
  const copy = describeCheckoutFailure(lotada, ctx);
  assert.equal(copy!.title, t.errors.storeBusy);
  assert.match(copy!.hint!, /4 minutos/);
  assert.match(copy!.hint!, /Nada foi cobrado/);

  assert.equal(hasServerVerdict(shopError(503, { kind: 'unavailable' })), false);
  assert.equal(hasServerVerdict(shopError(0, { kind: 'network', code: 'network_failure' })), false);
  assert.equal(
    hasServerVerdict(shopError(200, { kind: 'malformed', code: 'schema_mismatch' })),
    false,
  );
});

test('cartao, cotacao velha, agenda e recusa opaca continuam com as frases certas', () => {
  assert.equal(
    describeCheckoutFailure(shopError(402, { code: 'PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED', userMessage: 'x' }), ctx)!.title,
    t.errors.cardChallenge,
  );
  assert.equal(
    describeCheckoutFailure(shopError(402, { code: 'PUBLIC_ORDER_CARD_DECLINED', userMessage: 'x' }), ctx)!.title,
    t.errors.cardDeclined,
  );
  assert.equal(
    describeCheckoutFailure(shopError(422, { userMessage: 'A cotação de entrega expirou.' }), { ...ctx, delivering: true })!.title,
    t.errors.quoteStale,
  );
  const agenda = describeCheckoutFailure(
    shopError(409, { kind: 'conflict', code: CHECKOUT_FAILURE_CODES.schedule, userMessage: 'A loja não está aberta no horário escolhido. Escolha outro horário.' }),
    ctx,
  );
  assert.match(agenda!.title, /horário escolhido/);
  assert.equal(agenda!.hint, t.schedule.refusedHint);
  assert.equal(
    describeCheckoutFailure(new ShopError(SHOP_REFUSED, t.errors.notPlaced), ctx)!.title,
    t.errors.notPlaced,
  );
});

test('contrato de fonte: nenhuma tela renderiza `caught.message` como titulo', () => {
  const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const checkout = read('../screens/CheckoutScreen.tsx');
  const address = read('../screens/AddressStep.tsx');
  assert.doesNotMatch(checkout, /title:\s*caught\.message/);
  assert.doesNotMatch(address, /title:\s*caught\.message/);
  assert.match(checkout, /describeCheckoutFailure\(caught/);
  assert.match(address, /caught\.userMessage \?\?/);
  // O App so trata como "desfecho desconhecido" o que NAO tem veredito.
  assert.match(read('../App.tsx'), /!hasServerVerdict\(caught\) &&/);
});
